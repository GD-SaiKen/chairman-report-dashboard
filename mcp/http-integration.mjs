import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../server/app.mjs";

test("Docker MCP authenticates local clients, rejects browser origins and returns the reader URL", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "docker-daily-"));
  const token = randomBytes(32).toString("hex");
  const secret = randomBytes(32).toString("hex");
  const site = createApp({ storageRoot: dir, dailyToken: token });
  const client = new Client({ name: "docker-check", version: "1.0" });
  let http;
  t.after(async () => {
    await client.close();
    for (const app of [site, http]) {
      app?.close();
      app?.closeAllConnections();
    }
    await rm(dir, { recursive: true, force: true });
  });
  site.listen(0, "127.0.0.1");
  await once(site, "listening");
  process.env.DAILY_BASE_URL = "http://127.0.0.1:" + site.address().port;
  process.env.DAILY_PUBLIC_URL = "http://127.0.0.1:5175";
  process.env.DAILY_REPORT_DIR = dir;
  process.env.DAILY_PUBLISH_TOKEN = token;
  const { createHttpApp } = await import("./http.mjs");
  assert.throws(() => createHttpApp(""), /MCP/);
  http = createHttpApp(secret).listen(0, "127.0.0.1");
  await once(http, "listening");
  const url = new URL("http://127.0.0.1:" + http.address().port + "/mcp");
  const headers = { authorization: "Bearer " + secret };
  assert.equal((await fetch(url, { method: "POST" })).status, 401);
  assert.equal((await fetch(url, { method: "POST", headers: { authorization: "Bearer " + token } })).status, 401);
  assert.equal(
    (await fetch(url, { method: "POST", headers: { ...headers, origin: "https://example.org" } })).status,
    403,
  );
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    assert.ok(!res.isError, res.content[0].text);
    return JSON.parse(res.content[0].text);
  };
  assert.equal((await call("check_connection")).ok, true);
  const date = "2026-01-05";
  await writeFile(join(dir, "Git开发日报_" + date + ".html"), "<html><body><p>Docker sample</p></body></html>");
  assert.equal((await call("upload_daily_report", { date })).url, "http://127.0.0.1:5175/daily/?date=" + date);
  assert.equal((await call("get_report_status", { date })).published, true);
});

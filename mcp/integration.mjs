import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createApp } from "../server/app.mjs";

test("WorkBuddy stdio client checks, publishes and confirms an exact local daily file", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "workbuddy-mcp-"));
  const token = randomBytes(32).toString("hex");
  const app = createApp({ storageRoot: dir, dailyToken: token });
  const client = new Client({ name: "local-test", version: "1.0.0" });
  t.after(async () => {
    await client.close();
    app.close();
    app.closeAllConnections();
    await rm(dir, { recursive: true, force: true });
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const base = "http://127.0.0.1:" + app.address().port;
  const envFile = join(dir, "workbuddy test.env");
  await writeFile(envFile, "DAILY_PUBLISH_TOKEN=" + token + "\n");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--env-file=" + envFile, fileURLToPath(new URL("server.mjs", import.meta.url))],
    env: { DAILY_REPORT_DIR: dir, DAILY_BASE_URL: base },
  });
  await client.connect(transport);
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.ok(names.includes("upload_daily_report"));
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const result = async (name, args) => {
    const res = await call(name, args);
    assert.ok(!res.isError, res.content[0].text);
    return JSON.parse(res.content[0].text);
  };
  const date = "2026-12-17";
  assert.equal((await result("check_connection")).ok, true);
  assert.equal((await result("get_report_status", { date })).published, false);
  assert.equal((await call("upload_daily_report", { date })).isError, true);
  assert.equal((await call("upload_daily_report", { date: "../secret" })).isError, true);
  const path = join(dir, "Git开发日报_" + date + ".html");
  await writeFile(path, "<html><p>日报测试</p></html>");
  const first = await result("upload_daily_report", { date });
  assert.equal(first.url, base + "/daily/?date=" + date);
  assert.equal(first.duplicate, false);
  assert.equal((await result("get_report_status", { date })).sha256, first.sha256);
  assert.equal((await result("upload_daily_report", { date })).duplicate, true);
  await writeFile(path, "<html><p>另一份日报</p></html>");
  const conflict = await call("upload_daily_report", { date });
  assert.equal(conflict.isError, true);
  assert.match(conflict.content[0].text, /409/);
  assert.ok(!conflict.content[0].text.includes(token));
});

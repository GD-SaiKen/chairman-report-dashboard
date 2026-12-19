import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.mjs";
import { FileImportStore } from "../server/import/store.mjs";

const token = "a".repeat(64);
const date = "2026-12-17";
const headers = { "x-daily-token": token, "content-type": "text/html" };
const html = "<html><body><h1>开发日报</h1><p>完成验收</p></body></html>";

test("the static server never exposes the private daily storage", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "daily-static-"));
  const storageRoot = join(root, "storage");
  const app = createApp({ root, storageRoot, dailyToken: token });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(async () => {
    app.close();
    app.closeAllConnections();
    await rm(root, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + app.address().port;
  await writeFile(join(root, ".env"), "private");
  assert.equal((await fetch(base + "/.env")).status, 404);
  await fetch(base + "/api/daily/publish?date=" + date, { method: "POST", headers, body: html });
  assert.equal((await fetch(base + "/storage/daily/" + date + "/report.html")).status, 404);
});

async function setup(t, dailyToken = token) {
  const storageRoot = await mkdtemp(join(tmpdir(), "daily-"));
  const app = createApp({ storageRoot, dailyToken });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(async () => {
    app.close();
    app.closeAllConnections();
    await rm(storageRoot, { recursive: true, force: true });
  });
  const get = (path, options) => fetch("http://127.0.0.1:" + app.address().port + "/api/daily" + path, options);
  const publish = (body = html, day = date, auth = headers) =>
    get("/publish?date=" + day, { method: "POST", headers: auth, body });
  return { storageRoot, get, publish };
}

test("machine publishing fails closed and checks token even on status reads", async (t) => {
  const disabled = await setup(t, "");
  assert.equal((await disabled.publish()).status, 503);
  const { get, publish } = await setup(t);
  assert.equal((await publish(html, date, {})).status, 401);
  assert.equal((await get("/publish")).status, 401);
  assert.equal((await get("/publish", { headers })).status, 200);
  assert.equal((await publish(html, "2026-02-29")).status, 400);
  assert.equal((await publish("not html")).status, 422);
  assert.equal((await publish(Buffer.from([255]))).status, 422);
  assert.deepEqual((await (await get("")).json()).reports, []);
});

test("same-day weekly draft is untouched, parallel retries publish only once", async (t) => {
  const { get, publish, storageRoot } = await setup(t);
  const weekly = new FileImportStore(storageRoot);
  const initial = await weekly.createPeriod({ id: date });
  const results = await Promise.all([publish(), publish()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
  assert.equal((await publish(html + "changed")).status, 409);
  assert.deepEqual(await weekly.getPeriod(date), initial);
  assert.equal((await publish(html, "2026-12-15")).status, 201);
  const { reports } = await (await get("")).json();
  assert.deepEqual(
    reports.map((r) => r.date),
    [date, "2026-12-15"],
  );
  assert.equal((await (await get("/publish?date=" + date, { headers })).json()).sha256, reports[0].sha256);
  assert.equal((await get("/2026-12-14")).status, 404);
});

test("static reports lose active content and are served in a sandbox", async (t) => {
  const { get, publish } = await setup(t);
  assert.equal(
    (await publish(html.replace("</body>", '<script>alert(1)</script><img onerror="x"></body>'))).status,
    201,
  );
  const res = await get("/" + date + "/html");
  assert.match(res.headers.get("content-security-policy"), /sandbox/);
  const body = await res.text();
  assert.match(body, /完成验收/);
  assert.doesNotMatch(body, /script|onerror/);
});

test("incomplete, misdated and unsupported dynamic reports never reserve the date", async (t) => {
  const { get, publish } = await setup(t);
  for (const bad of [
    html.replace("<body>", "<head><title>Git 开发日报｜2026-12-15</title></head><body>"),
    html.replace("</html>", ""),
    html.replace("</body>", "<script>render()</script></body>").replace("<p>完成验收</p>", ""),
    '<html><script id="report-data">{"date":"2026-12-17","metrics":{"commits":0},"commits":[]}</script>',
    "<html><body><div>  </div></body></html>",
  ])
    assert.equal((await publish(bad)).status, 422);
  assert.equal((await get("/" + date)).status, 404);
  assert.equal((await publish()).status, 201);
});

test("interactive WorkBuddy data is validated and returned without executable code", async (t) => {
  const { get, publish } = await setup(t);
  const commit = { r: "示例", a: "作者", y: "功能", h: "abc", s: "完成验收" };
  const source = (day) =>
    '<html><body><script type="application/json" id="report-data">' +
    JSON.stringify({ date: day, metrics: { commits: 1, active: 1, authors: 1 }, commits: [commit] }) +
    "</script><script>doNotRun()</script></body></html>";
  assert.equal((await publish(source("2026-12-16"))).status, 422);
  assert.equal((await publish(source(date).replace('"commits":1', '"commits":2'))).status, 422);
  assert.equal((await publish(source(date))).status, 201);
  const result = await (await get("/" + date)).json();
  assert.equal(result.report.commits[0].s, commit.s);
  assert.doesNotMatch(JSON.stringify(result), /doNotRun/);
  assert.equal((await get("/" + date + "/html")).status, 404);
});

test("weekly, daily and detail views have explicit navigation", async () => {
  const page = (name) => readFile(new URL("../" + name, import.meta.url), "utf8");
  const home = await page("index.html");
  assert.match(home, /href="daily\/"/);
  assert.match(home, /href="weekly.html"/);
  assert.doesNotMatch(home, /id="sidebar"/);
  assert.match(await page("weekly.html"), /href="index.html"[^>]*>.*返回首页/);
  const daily = await page("daily/index.html");
  assert.match(daily, /href="\.\.\/index.html"/);
  assert.match(daily, /返回首页/);
  assert.match(daily, /返回日报列表/);
});

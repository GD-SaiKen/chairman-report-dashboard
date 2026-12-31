import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "parse5";
import { SNAPSHOT_FILE_KEYS } from "../js/core/dashboard-schema.js";
import { installDom } from "./helpers/dom-stub.mjs";
import { archivedPdf, dailyLink } from "../js/core/daily-links.js";

test("HTML is primary for each date and only local PDFs are linked from the archive", () => {
  const item = { date: "2026-01-02", original: "/reports/editions/day.pdf" };
  assert.equal(dailyLink(item, true), "?date=2026-01-02");
  assert.equal(archivedPdf(item), item.original);
  assert.equal(archivedPdf({}), null);
  assert.equal(archivedPdf({ original: "https://example.org/day.pdf" }), null);
  assert.equal(dailyLink({ ...item, htmlPath: item.original }), "daily/?date=2026-01-02");
  assert.equal(dailyLink({ ...item, htmlPath: "/reports/editions/day.html" }, true), "/reports/editions/day.html");
});

async function openHome(t, responses) {
  const restore = installDom();
  const originalFetch = globalThis.fetch;
  t.after(() => {
    restore();
    globalThis.fetch = originalFetch;
    delete globalThis.location;
  });
  const tree = parse(await readFile(new URL("../index.html", import.meta.url), "utf8"));
  function copy(node, parent) {
    const el = node.tagName ? document.createElement(node.tagName) : parent;
    for (const { name, value } of node.attrs || []) el.setAttribute(name, value);
    for (const child of node.childNodes || []) copy(child, el);
    if (el !== parent) parent.append(el);
  }
  copy(tree, document.body);
  document.documentElement = document.body.querySelector("html");
  document.querySelector = (selector) => document.getElementById(selector.slice(1));
  globalThis.location = { search: "?theme=light", hash: "" };
  globalThis.fetch = async (url) => ({ ok: !!responses[url], json: async () => responses[url] });
  await import("../js/home.js?" + encodeURIComponent(t.name));
  await new Promise((resolve) => setImmediate(resolve));
  return [document.getElementById("day"), document.getElementById("week")];
}

const manifest = {
  defaultPeriodId: "2026-12-07",
  periods: [
    {
      id: "2026-12-07",
      label: "第 50 周",
      window: "2026-12-07 ～ 2026-12-13",
      asOf: "2026-12-13",
      files: Object.fromEntries(SNAPSHOT_FILE_KEYS.map((name) => [name, name + ".json"])),
    },
  ],
};

test("both cards link to their own latest edition and show its source counts", async (t) => {
  const [day, week] = await openHome(t, {
    "/api/daily": { reports: [{ date: "2026-12-18", metrics: { commits: 33, active: 5, authors: 5 } }] },
    "data/manifest.json": manifest,
    "overview.json": {
      report: { sourceMetrics: { validDemands: 544, activeDepartments: 6, activeUsers: 18 } },
      kpis: { validDemands: 14 },
    },
  });
  assert.equal(day.querySelector(".edition-read").href, "daily/?date=2026-12-18");
  assert.equal(week.querySelector(".edition-read").href, "weekly.html?period=2026-12-07");
  assert.match(day.textContent, /提交次数33活跃产品5提交者5/);
  assert.match(week.textContent, /2026.12.07 – 12.13有效需求544活跃部门6活跃人员18/);
  assert.deepEqual(week.querySelectorAll("option").map(option => option.getAttribute("value")), ["", "2026-12-07"]);
});

test("weekly reports still load on a static site without a daily API", async (t) => {
  const [day, week] = await openHome(t, {
    "data/manifest.json": manifest,
    "overview.json": { kpis: { validDemands: 0 } },
  });
  assert.match(day.textContent, /暂时无法加载/);
  assert.match(week.textContent, /需求条目0/);
});

test("selecting a day or topic updates the summary and original together", async t => {
  const reports = [
    {date:"2026-01-03", htmlPath:"/reports/b.html", original:"/reports/b.pdf", metrics:{commits:0,repos:20}, summary:"无新增提交"},
    {date:"2026-01-02", original:"/reports/a.pdf", metrics:{commits:4}, summary:"修复同步"}
  ];
  const briefs = ["开发","使用"].map((group,i) => ({
    group, title:group+"周报", path:"reports/"+i+".html", metrics:[["次数",i]], highlights:[group+"摘要"]
  }));
  const [day, week] = await openHome(t, {
    "/api/daily":{reports}, "data/manifest.json":manifest, "overview.json":{briefs}
  });
  assert.match(day.textContent,/提交次数0扫描仓库20无新增提交/);
  assert.equal(day.querySelector(".edition-read").href, reports[0].htmlPath);
  day.querySelector(".day-trend").querySelector("button").listeners.get("click")();
  assert.match(day.textContent,/提交次数4修复同步/);
  assert.equal(day.querySelector(".edition-read").href, "daily/?date=2026-01-02");
  assert.match(week.textContent,/次数0开发摘要/);
  week.querySelector(".brief-switch").querySelectorAll("button")[1].listeners.get("click")();
  assert.match(week.textContent,/次数1使用摘要/);
  assert.equal(week.querySelector(".brief").querySelector("a").getAttribute("href"), briefs[1].path);
  assert.doesNotMatch(day.textContent + week.textContent,/—|undefined|NaN/);
});

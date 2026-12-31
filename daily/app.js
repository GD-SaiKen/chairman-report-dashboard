import { h, mount, qs } from "../js/core/dom.js";
import { archivedPdf, dailyLink } from "../js/core/daily-links.js";

const main = qs("#main");
const date = new URLSearchParams(location.search).get("date");
const detail = date !== null;
qs("#to-list").hidden = !detail;
let theme;
try {
  theme = localStorage.getItem("crd:theme");
} catch {}
document.documentElement.dataset.theme =
  theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

const dayLabel = (date) =>
  new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
    timeZone: "Asia/Shanghai",
  }).format(new Date(date));
const muted = (text) => h("p", { class: "day-muted", text });
const number = (value) => value.toLocaleString("zh-CN");
const metric = (value, unit) => Number.isFinite(value) ? number(value) + unit : "";

function summary(metrics, kind) {
  if (!metrics) return muted("静态 HTML 全文");
  return h(
    "div",
    { class: "day-stats" },
    [
      ["提交", metrics.commits],
      [kind === "static" ? "活跃仓库" : "活跃产品", metrics.active],
      ["提交者", metrics.authors],
      ["变更文件", metrics.files],
    ].filter(([,value]) => Number.isFinite(value)).map(([text, value]) => h("div", null, muted(text), h("strong", { text: number(value) }))),
  );
}

function archive(reports) {
  if (!reports.length) {
    mount(
      main,
      h("h1", { text: "日报归档" }),
      h(
        "section",
        { class: "day-panel" },
        h("h2", { text: "暂无日报" }),
        muted("首份开发日报发布后，会按日期显示在这里。"),
      ),
    );
    return;
  }
  const [latest] = reports;
  const month = h(
    "select",
    { "aria-label": "按月份筛选", class: "field__select" },
    h("option", { value: "", text: "全部月份" }),
    [...new Set(reports.map((r) => r.date.slice(0, 7)))].map((value) => h("option", { value, text: value })),
  );
  const list = h("div", { class: "day-list" });
  function showMonth() {
    const rows = reports.filter((r) => r.date.startsWith(month.value));
    mount(
      list,
      ...rows.map(item => {
        const { date, metrics, kind } = item;
        const pdf = archivedPdf(item);
        return h(
          "div",
          { class: "day-row" },
          h("a", { class: "day-read", href: dailyLink(item, true) },
            h("strong", { text: dayLabel(date) }),
            muted(
              metrics
                ? [metric(metrics.commits, " 次提交"), metric(metrics.active, kind === "static" ? " 个仓库" : " 个产品"),
                    metric(metrics.authors, " 位提交者")].filter(Boolean).join(" · ")
                : "静态 HTML 全文",
            ),
            h("span", { text: "阅读 HTML →" }),
          ),
          pdf && h("a", { class: "day-pdf", href: pdf, text: "PDF", "aria-label": date + " 日报 PDF" }),
        );
      }),
    );
  }
  month.addEventListener("change", showMonth);
  mount(
    main,
    h(
      "section",
      { class: "day-panel" },
      h(
        "div",
        { class: "day-line" },
        h("span", { class: "day-label", text: "最新日报" }),
        h("a", { class: "day-open", href: dailyLink(latest, true), text: "阅读日报 →" }),
      ),
      h("h1", { text: dayLabel(latest.date) }),
      latest.summary && muted(latest.summary),
      summary(latest.metrics, latest.kind),
    ),
    h("div", { class: "day-line" }, h("h2", { text: "日报归档 · " + reports.length + " 份" }), month),
    list,
  );
  showMonth();
}

function commitRow(c) {
  return h(
    "li",
    null,
    h("div", null, h("span", { class: "day-label", text: c.y }), h("strong", { text: c.s })),
    muted([c.t, c.r, c.a, c.h, c.f && c.f + " 文件", c.d].filter(Boolean).join("  ·  ")),
    c.o && c.o !== c.s ? h("details", null, h("summary", { text: "原始说明" }), h("pre", { text: c.o })) : null,
  );
}

function groupHeading(name, items, total) {
  const counts = new Map();
  for (const item of items) {
    const type = item.y || "其他";
    counts.set(type, (counts.get(type) || 0) + 1);
  }
  const types = [...counts].sort((a, b) => b[1] - a[1]).map(([type, count]) => type + " " + count);
  return h(
    "summary",
    null,
    h("strong", { text: name }),
    h("span", { class: "day-count", text: items.length + " 条" }),
    h(
      "span",
      { class: "day-breakdown" },
      h("progress", { max: total, value: items.length, "aria-label": name + " 提交占比" }),
      types.join("　"),
    ),
  );
}

function reader(item) {
  const { report, kind } = item;
  document.title = date + " · 开发日报";
  const title = h("h1", { text: dayLabel(date) });
  if (kind === "static") {
    mount(main, title, h("iframe", { title: "日报全文", sandbox: "", src: "/api/daily/" + date + "/html" }));
    return;
  }
  const groups = h("div", { class: "day-groups" });
  const search = h("input", {
    type: "search",
    placeholder: "搜索产品、作者、提交说明或 SHA",
    "aria-label": "搜索日报",
  });
  const counter = h("span", { "aria-live": "polite", class: "day-muted" });
  let field = "r";
  const tabs = [
    ["r", "按产品"],
    ["a", "按作者"],
  ].map(([key, text]) =>
    h("button", {
      type: "button",
      text,
      onClick: () => {
        field = key;
        update();
      },
    }),
  );
  function update() {
    const query = search.value.trim().toLowerCase();
    tabs.forEach((tab, i) => tab.setAttribute("aria-pressed", String(i === (field === "r" ? 0 : 1))));
    const map = new Map();
    let count = 0;
    for (const c of report.commits) {
      if (query && ![c.r, c.a, c.s, c.o, c.h, c.y].join(" ").toLowerCase().includes(query)) continue;
      if (!map.has(c[field])) map.set(c[field], []);
      map.get(c[field]).push(c);
      count++;
    }
    counter.textContent = count + " 条提交";
    const sorted = [...map].sort((a, b) => b[1].length - a[1].length);
    mount(
      groups,
      ...sorted.map(([key, items]) =>
        h(
          "details",
          { class: "day-group", open: !!query || sorted.length === 1 },
          groupHeading(key, items, count),
          h("ul", null, items.map(commitRow)),
        ),
      ),
    );
    if (!count) mount(groups, muted(query ? "没有匹配的提交，请更换关键词。" : "本期统计窗口内没有提交。"));
  }
  search.addEventListener("input", update);
  const m = report.metrics;
  mount(
    main,
    h(
      "section",
      { class: "day-panel" },
      title,
      muted([report.window, report.scope, report.generated].filter(Boolean).join(" · ")),
      summary(m),
      muted(
        [metric(m.releases, " 个发布包"), metric(m.newFiles, " 个新增文件"), m.changes].filter(Boolean).join(" · "),
      ),
    ),
    h("div", { class: "day-tools" }, h("div", { class: "day-tabs" }, tabs), counter, search),
    groups,
  );
  update();
}

async function boot() {
  if (detail && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("日期格式不正确");
  const response = await fetch("/api/daily" + (detail ? "/" + date : ""), { redirect: "error" });
  if (response.status === 404) throw new Error("未找到日报，请检查日期或服务版本。");
  if (!response.ok) throw new Error("读取失败，HTTP " + response.status);
  const data = await response.json();
  if (detail) reader(data);
  else archive(data.reports);
}
boot().catch((error) =>
  mount(
    main,
    h("h1", { text: "无法加载日报" }),
    muted(error.message),
    h("a", { href: location.href, text: "重新加载" }),
  ),
);

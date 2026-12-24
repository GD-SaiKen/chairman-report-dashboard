import { h, qs, mount } from "./core/dom.js";
import { ROUTES } from "./core/dashboard-schema.js";
import { loadManifest, selectPeriod } from "./core/dashboard-data.js";
import { briefCard } from "./ui/briefs.js";

const weekLink = (id) => "weekly.html?period=" + encodeURIComponent(id);
const shanghai = { timeZone: "Asia/Shanghai" };

function setupHeader() {
  qs("#today").textContent = new Intl.DateTimeFormat("zh-CN", { ...shanghai, dateStyle: "full" }).format(
    new Date(),
  );
  const theme = qs("#theme");
  const root = document.documentElement;
  let initial = new URLSearchParams(location.search).get("theme");
  try {
    initial ||= localStorage.getItem("crd:theme");
  } catch {}
  function setTheme(value) {
    root.dataset.theme = value;
    theme.setAttribute("aria-label", value === "dark" ? "切换浅色主题" : "切换深色主题");
  }
  setTheme(
    ["light", "dark"].includes(initial)
      ? initial
      : matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light",
  );
  theme.addEventListener("click", () => {
    setTheme(root.dataset.theme === "dark" ? "light" : "dark");
    try {
      localStorage.setItem("crd:theme", root.dataset.theme);
    } catch {}
  });
}

async function json(url) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

function stats(card, values) {
  mount(
    qs(".edition-stats", card),
    ...values.filter(([, value]) => Number.isFinite(value)).map(([label, value]) =>
      h(
        "div",
        null,
        h("dt", { text: label }),
        h("dd", { text: value.toLocaleString("zh-CN") }),
      ),
    ),
  );
}

function note(card, text, message, showHistory = false) {
  qs(".edition-date", card).textContent = text;
  mount(
    qs(".edition-stats", card),
    h(
      "div",
      { class: "edition-note" },
      h("dt", { text: "报告状态", class: "sr-only" }),
      h("dd", { text: message }),
    ),
  );
  qs(".edition-history", card).hidden = !showHistory;
}

async function daily(card) {
  const { reports } = await json("/api/daily");
  const [latest] = reports;
  if (!latest) return note(card, "暂无日报", "发布后将自动显示最新一期。");
  const history = reports.filter(r => Number.isFinite(r.metrics?.commits)).slice(0, 8).reverse();
  const peak = Math.max(1, ...history.map(r => r.metrics.commits));
  const buttons = history.map(r => h("button", {
    type: "button", onClick: () => show(r),
    "aria-label": r.date + "，" + r.metrics.commits + " 次提交",
  }, h("b", {text:r.metrics.commits}),
    h("i", {style:{height: (r.metrics.commits / peak * 54) + "px"}}),
    h("span", {text:r.date.slice(5).replace("-", "/")})));
  function show(item) {
    buttons.forEach((button,i) => button.setAttribute("aria-pressed", String(history[i] === item)));
    const read = qs(".edition-read", card);
    read.href = item.original || "daily/?date=" + encodeURIComponent(item.date);
    read.textContent = item.original ? "日报原文 · PDF" : "阅读日报";
    const day = new Intl.DateTimeFormat("zh-CN", { ...shanghai, weekday: "short" }).format(new Date(item.date));
    const date = item.date.replaceAll("-", ".") + "  " + day;
    qs(".day-focus",card).textContent = item.summary || "";
    if (!item.metrics) return note(card, date, "本期提供 HTML 全文", true);
    qs(".edition-date", card).textContent = date;
    const { commits, active, authors, repos, releases } = item.metrics;
    const extra = commits === 0 && repos != null ? ["扫描仓库", repos]
      : authors == null ? ["发布包", releases] : ["提交者", authors];
    stats(card, [
      ["提交次数", commits],
      [item.kind === "static" ? "活跃仓库" : "活跃产品", active],
      extra,
    ]);
  }
  show(latest);
  if (buttons.length > 1) mount(qs(".day-trend",card),
    h("p",{text:"各期提交次数 · 选择日期查看摘要"}), h("div",null,buttons));
}

async function weekly(card) {
  const manifest = await loadManifest();
  const period = selectPeriod(manifest);
  if (!period) return note(card, "暂无周报", "发布后将自动显示最新一期。");
  const history = qs(".edition-history", card);
  for (const item of manifest.periods) {
    history.append(h("option", { value: item.id, text: item.label + " · " + item.window }));
  }
  history.hidden = false;
  history.addEventListener("change", () => {
    if (history.value) location.assign(weekLink(history.value));
    history.value = "";
  });
  qs(".edition-read", card).href = weekLink(period.id);
  const dates = period.window.match(/\d{4}-\d{2}-\d{2}/g);
  qs(".edition-date", card).textContent =
    dates?.length === 2
      ? [dates[0], dates[1].slice(dates[0].slice(0, 4) === dates[1].slice(0, 4) ? 5 : 0)]
          .join(" – ")
          .replaceAll("-", ".")
      : period.window;
  const { report, kpis = {}, briefs } = await json(period.files.overview);
  if (briefs?.length) {
    const host = qs(".edition-stats", card);
    host.hidden = true;
    const groups = [...new Set(briefs.map(b => b.group))];
    const body = h("div", { "aria-live": "polite" });
    const switches = groups.map(group => h("button", {
      type: "button", text: group, onClick: () => select(group)
    }));
    function select(group) {
      switches.forEach((el, i) => el.setAttribute("aria-pressed", String(groups[i] === group)));
      mount(body, ...briefs.filter(b => b.group === group).map(b => briefCard(b, true)));
    }
    select(groups[0]);
    mount(qs(".brief-list", card), groups.length > 1 && h("div", { class: "brief-switch" }, switches), body);
    qs(".edition-read",card).textContent = "查看周报汇总";
    return;
  }
  const source = report?.sourceMetrics || {};
  stats(card, [
    [source.validDemands == null ? "需求条目" : "有效需求", source.validDemands ?? kpis.validDemands],
    ["活跃部门", source.activeDepartments ?? kpis.activeDepartments],
    ["活跃人员", source.activeUsers ?? kpis.activeUsers],
  ]);
}

// 兼容旧版周报的专题书签。
if (ROUTES.includes(location.hash.slice(1).split("?")[0])) {
  location.replace("weekly.html" + location.search + location.hash);
} else {
  setupHeader();
  for (const [id, load] of [
    ["#day", daily],
    ["#week", weekly],
  ]) {
    const card = qs(id);
    load(card).catch(() => note(card, "暂时无法加载摘要", "可进入栏目查看报告。"));
  }
}

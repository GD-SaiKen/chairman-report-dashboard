import { h, qs, mount } from "./core/dom.js";
import { ROUTES } from "./core/dashboard-schema.js";
import { loadManifest, selectPeriod } from "./core/dashboard-data.js";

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
    ...values.map(([label, value]) =>
      h(
        "div",
        null,
        h("dt", { text: label }),
        h("dd", { text: Number.isFinite(value) ? value.toLocaleString("zh-CN") : "—" }),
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
  const {
    reports: [latest],
  } = await json("/api/daily");
  if (!latest) return note(card, "暂无日报", "发布后将自动显示最新一期。");
  qs(".edition-read", card).href = "daily/?date=" + encodeURIComponent(latest.date);
  const day = new Intl.DateTimeFormat("zh-CN", { ...shanghai, weekday: "short" }).format(new Date(latest.date));
  const date = latest.date.replaceAll("-", ".") + "  " + day;
  if (!latest.metrics) return note(card, date, "本期提供 HTML 全文", true);
  qs(".edition-date", card).textContent = date;
  const { commits, active, authors } = latest.metrics;
  stats(card, [
    ["提交次数", commits],
    ["活跃产品", active],
    ["提交者", authors],
  ]);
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
  const { report, kpis = {} } = await json(period.files.overview);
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

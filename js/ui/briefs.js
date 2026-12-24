import { h } from "../core/dom.js";
import { section, bar } from "./shared.js";

export function briefCard(brief, compact = false) {
  const { title, path, metrics, highlights, breakdown } = brief;
  const values = metrics.filter(([, value]) => Number.isFinite(value));
  const rows = breakdown?.rows || [];
  const max = Math.max(0, ...rows.map(([, value]) => value));
  return h("article", { class: "brief" },
    h("header", null, h("h3", { text: title }),
      h("a", { href: path, "aria-label": title + "原文", text: "周报原文 →" })),
    h("dl", null, (compact ? values.slice(0, 3) : values).map(([label, value]) =>
      h("div", null, h("dt", { text: label }), h("dd", { text: value.toLocaleString("zh-CN") })))),
    compact ? h("p", { text: highlights[0] }) :
      h("ul", { class: "digest-list" }, highlights.map(text => h("li", { text }))),
    !compact && rows.length ? h("div", { class: "dash-bars" },
      h("h4", { text: breakdown.title }),
      rows.map(([label,value]) => bar(value, max, label))) : null
  );
}

export function renderBriefs(snapshot) {
  const { briefs, digest } = snapshot.overview;
  return h("div", { class: "dashboard-page brief-page" },
    h("section", { class: "dashboard-hero digest-hero" }, h("div", null,
      h("p", { class: "hero__eyebrow", text: snapshot.period.window }),
      h("h1", { text: digest.headline }),
      h("p", { class: "hero__sub", text: digest.summary }))),
    section("周报要点", "各报告按原文口径统计，数据不跨平台相加。",
      h("div", { class: "brief-grid" }, briefs.map(item => briefCard(item))))
  );
}

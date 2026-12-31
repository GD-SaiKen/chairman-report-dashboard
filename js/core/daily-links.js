// 手工归档可提供站内 HTML 原文。自动发布的日报继续使用站内阅读器。
export function dailyLink({ date, htmlPath }, fromArchive = false) {
  if (/^\/reports\/(?:[\w-]+\/)*[\w-]+\.html$/.test(htmlPath)) return htmlPath;
  return (fromArchive ? "" : "daily/") + "?date=" + encodeURIComponent(date);
}

export function archivedPdf({ original }) {
  return /^\/?reports\/(?:[\w-]+\/)*[\w-]+\.pdf$/i.test(original)
    ? "/" + original.replace(/^\//, "")
    : null;
}

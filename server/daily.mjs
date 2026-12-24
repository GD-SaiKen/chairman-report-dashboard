import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "parse5";
import { HttpError, json } from "./import/http.mjs";
import { sanitizeHtml } from "./import/sanitize.mjs";
import { detectHtmlEncoding } from "./import/upload.mjs";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function checkDate(date) {
  if (
    !DATE.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  ) {
    throw new HttpError(400, "INVALID_DATE", "请使用有效的 YYYY-MM-DD 日期");
  }
  return date;
}

function authorize(req, token) {
  if (!token || token.length < 32) throw new HttpError(503, "DAILY_DISABLED", "日报发布密钥尚未配置");
  const given = Buffer.from(req.headers["x-daily-token"] || "");
  const expected = Buffer.from(token);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, "DAILY_UNAUTHORIZED", "日报发布凭据无效");
  }
}

async function readUpload(req, limit) {
  if (!/^text\/html(?:;|$)/i.test(req.headers["content-type"] || "")) {
    throw new HttpError(415, "HTML_REQUIRED", "请上传单文件 HTML");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "FILE_TOO_LARGE", "日报超过大小限制");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  detectHtmlEncoding(bytes);
  let source;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new HttpError(422, "BAD_ENCODING", "请使用 UTF-8 编码");
  }
  return { source, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function invalid(message) {
  throw new HttpError(422, "INVALID_DAILY", message);
}

// 交互版只取数据，绝不在报告站执行上传者的脚本。
export function extractReport(source, date) {
  if (!/<\/html\s*>\s*$/i.test(source)) invalid("请等待完整 HTML 日报生成");
  const doc = parse(source);
  const stack = [doc];
  let data;
  let titleDate;
  let hasText = false;
  while (stack.length) {
    const node = stack.pop();
    if (node.tagName === "title") titleDate = node.childNodes[0]?.value?.match(/\d{4}-\d{2}-\d{2}/)?.[0];
    if (node.tagName === "script" && node.attrs.some((a) => a.name === "id" && a.value === "report-data")) {
      if (data !== undefined) invalid("报告数据重复");
      try {
        data = JSON.parse(node.childNodes[0]?.value);
      } catch {
        invalid("report-data 不是完整的 JSON");
      }
    }
    if (
      ["title", "script", "style", "h1", "form", "iframe", "object", "noscript", "template"].includes(node.tagName)
    )
      continue;
    if (node.nodeName === "#text" && node.value.trim() && node.parentNode.tagName !== "body") hasText = true;
    for (const child of node.childNodes || []) stack.push(child);
  }
  if (titleDate && titleDate !== date) invalid("日报标题日期与发布日不一致");
  if (data === undefined) {
    if (!hasText) invalid("日报正文为空或缺少 report-data");
    const { html } = sanitizeHtml(source);
    return { kind: "static", html };
  }
  if (data?.date !== date) invalid("日报内日期与发布日不一致");
  const { metrics, commits } = data;
  if (
    !Array.isArray(commits) ||
    metrics?.commits !== commits.length ||
    !commits.every((item) => ["r", "a", "h", "s", "y"].every((key) => typeof item?.[key] === "string"))
  ) {
    invalid("提交数量或明细字段不完整");
  }
  return { kind: "git", report: data };
}

async function readMeta(dir) {
  try {
    return JSON.parse(await readFile(join(dir, "meta.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function publish(root, date, source, sha256) {
  const target = join(root, date);
  const existing = await readMeta(target);
  function replay(meta) {
    if (meta.sha256 !== sha256) throw new HttpError(409, "DATE_CONFLICT", "该日期已有另一份日报，已保留原版");
    return { ...meta, duplicate: true };
  }
  if (existing) return replay(existing);
  const { kind, report, html } = extractReport(source, date);
  const meta = { date, kind, sha256, publishedAt: new Date().toISOString(), metrics: report?.metrics };
  await mkdir(root, { recursive: true });
  // 同一文件系统内原子安装非空目录，防止重试或并发写入覆盖已发布内容。
  const temp = await mkdtemp(join(root, ".stage-"));
  try {
    await writeFile(join(temp, "meta.json"), JSON.stringify(meta));
    if (report) await writeFile(join(temp, "report.json"), JSON.stringify(report));
    else await writeFile(join(temp, "report.html"), html);
    await rename(temp, target);
    return { ...meta, duplicate: false };
  } catch (error) {
    const winner = await readMeta(target);
    if (winner) return replay(winner);
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function dailyRoutes(req, res, url, config) {
  const root = join(config.storageRoot, "daily");
  const path = url.pathname.slice("/api/daily".length);
  if (path === "/publish") {
    authorize(req, config.dailyToken);
    const date = url.searchParams.get("date");
    if (req.method === "GET" && date === null) return json(res, 200, { service: "daily", ok: true });
    checkDate(date);
    if (req.method === "GET") {
      const meta = await readMeta(join(root, date));
      return json(res, 200, { date, published: !!meta, ...meta });
    }
    if (req.method !== "POST") throw new HttpError(405, "METHOD", "仅支持 GET 和 POST");
    const { source, sha256 } = await readUpload(req, config.maxFileBytes);
    const result = await publish(root, date, source, sha256);
    return json(res, result.duplicate ? 200 : 201, result);
  }

  if (req.method === "GET" && !path) {
    const entries = await readdir(root).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const reports = await Promise.all(
      entries
        .filter((d) => DATE.test(d))
        .sort()
        .reverse()
        .map((d) => readMeta(join(root, d))),
    );
    return json(res, 200, { reports: reports.filter(Boolean) });
  }
  const match = path.match(/^\/(\d{4}-\d{2}-\d{2})(\/html)?$/);
  if (req.method === "GET" && match) {
    const dir = join(root, checkDate(match[1]));
    const meta = await readMeta(dir);
    if (meta && !match[2]) {
      const report = meta.kind === "git" ? JSON.parse(await readFile(join(dir, "report.json"), "utf8")) : null;
      return json(res, 200, { ...meta, report });
    }
    if (meta?.kind === "static") {
      const html = await readFile(join(dir, "report.html"));
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      });
      return res.end(html);
    }
  }
  throw new HttpError(404, "DAILY_NOT_FOUND", "未找到该日报");
}

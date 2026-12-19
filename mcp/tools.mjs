import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";

const root = process.env.DAILY_REPORT_DIR || join(homedir(), "deepseek-harness", "reports");
const base = new URL(process.env.DAILY_BASE_URL || "https://report.globalsino.com.cn");
const reader = new URL(process.env.DAILY_PUBLIC_URL || base);
const dockerSite = base.origin === "http://dashboard:5175" && reader.origin === "http://127.0.0.1:5175";
if (
  base.href !== base.origin + "/" ||
  !(dockerSite || base.protocol === "https:" || (base.protocol === "http:" && base.hostname === "127.0.0.1")) ||
  !(reader.origin === base.origin || reader.origin === "http://127.0.0.1:5175")
) {
  throw new Error("DAILY_BASE_URL 必须是 HTTPS 站点根地址，本机调试可用 http://127.0.0.1");
}

async function request(date, body) {
  const token = process.env.DAILY_PUBLISH_TOKEN;
  if (!token || token.length < 32) throw new Error("请配置 DAILY_PUBLISH_TOKEN");
  const url = new URL("/api/daily/publish", base);
  if (date) url.searchParams.set("date", date);
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    body,
    headers: { "x-daily-token": token, "content-type": "text/html; charset=utf-8" },
    redirect: "manual",
    signal: AbortSignal.timeout(30000),
  });
  if (res.status >= 300 && res.status < 400) throw new Error("站点重定向，请检查日报发布接口的 Nginx 配置");
  const value = await res.json().catch(() => null);
  if (!res.ok) throw new Error("HTTP " + res.status + " " + (value?.error?.message || "日报接口请求失败"));
  if (!date) {
    if (value?.service !== "daily" || value.ok !== true) throw new Error("未检测到日报服务");
    return value;
  }
  if (value?.date !== date) throw new Error("日报日期校验失败");
  if (value.published === false && !body) return { date, published: false };
  if (!value.sha256 || (body && createHash("sha256").update(body).digest("hex") !== value.sha256)) {
    throw new Error("服务端未确认收到该文件，请查询发布状态");
  }
  return {
    date,
    published: true,
    duplicate: value.duplicate,
    sha256: value.sha256,
    publishedAt: value.publishedAt,
    url: reader.origin + "/daily/?date=" + date,
  };
}

async function getFile(date) {
  const dir = await realpath(root);
  const filename = "Git开发日报_" + date + ".html";
  const path = join(dir, filename);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1 || relative(dir, await realpath(path)) !== filename) {
    throw new Error("只允许读取日报目录内的普通 HTML 文件");
  }
  if (!stat.size || stat.size > 10 * 1024 * 1024) throw new Error("日报为空或超过 10 MiB");
  const body = await readFile(path);
  const after = await lstat(path);
  if (stat.mtimeMs !== after.mtimeMs || stat.ino !== after.ino || stat.size !== body.length) {
    throw new Error("日报仍在生成，请稍后重试");
  }
  return body;
}

export function createDailyServer() {
  const server = new McpServer({ name: "workbuddy-daily-report", version: "1.0.0" });
  const dateInput = { date: z.iso.date().describe("报告文件名中的日期，YYYY-MM-DD") };
  function tool(name, description, inputSchema, readOnlyHint, run) {
    server.registerTool(
      name,
      {
        description,
        inputSchema,
        annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true },
      },
      async (args) => {
        try {
          return { content: [{ type: "text", text: JSON.stringify(await run(args)) }] };
        } catch (error) {
          const text = error.code === "ENOENT" ? "未找到指定日期的 Git 开发日报或日报目录" : error.message;
          return { isError: true, content: [{ type: "text", text }] };
        }
      },
    );
  }
  tool("check_connection", "检查日报服务及发布密钥，不上传文件", {}, true, () => request());
  tool("get_report_status", "查询指定日期是否已发布，返回文件摘要和阅读链接", dateInput, true, ({ date }) =>
    request(date),
  );
  tool(
    "upload_daily_report",
    "读取 Git开发日报_YYYY-MM-DD.html 并立即发布到日报栏目。同一文件可安全重试，同日不同文件拒绝覆盖。",
    dateInput,
    false,
    async ({ date }) => request(date, await getFile(date)),
  );

  return server;
}

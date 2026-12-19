import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { timingSafeEqual } from "node:crypto";
import { createDailyServer } from "./tools.mjs";

export function createHttpApp(token) {
  if (!token || token.length < 32) throw new Error("MCP_ACCESS_TOKEN 未配置或长度不足");
  const expected = Buffer.from("Bearer " + token);
  const app = createMcpExpressApp({ allowedHosts: ["127.0.0.1", "localhost"] });
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/mcp", (req, res, next) => {
    if (req.headers.origin) return res.sendStatus(403);
    const provided = Buffer.from(req.headers.authorization || "");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return res.set("WWW-Authenticate", "Bearer").sendStatus(401);
    }
    if (req.method !== "POST") return res.set("Allow", "POST").sendStatus(405);
    next();
  });
  app.post("/mcp", async (req, res) => {
    const server = createDailyServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => server.close().catch(() => {}));
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.sendStatus(500);
    }
  });
  return app;
}

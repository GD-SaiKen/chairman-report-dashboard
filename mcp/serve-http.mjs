import { createHttpApp } from "./http.mjs";

createHttpApp(process.env.MCP_ACCESS_TOKEN).listen(5176, "0.0.0.0");

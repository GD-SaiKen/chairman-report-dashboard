import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createDailyServer } from "./tools.mjs";

await createDailyServer().connect(new StdioServerTransport());

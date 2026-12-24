// Docker Desktop only. The two services use separate credentials, never the ECS key.
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

async function loadOrCreate(file, name) {
  const path = "/config/" + file;
  try {
    await writeFile(path, name + "=" + randomBytes(32).toString("hex") + "\n", { flag:"wx", mode:0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const line = (await readFile(path, "utf8")).trim();
  if (!line.startsWith(name + "=") || !/^[0-9a-f]{64}$/.test(line.slice(name.length + 1))) {
    throw new Error("无效的本机密钥文件 " + file);
  }
  return line.slice(name.length + 1);
}

await loadOrCreate("site.env","DAILY_PUBLISH_TOKEN");
const token = await loadOrCreate("mcp.env","MCP_ACCESS_TOKEN");
const config = {
  mcpServers: {
    "chairman-daily-local": {
      type: "streamableHttp",
      url: "http://127.0.0.1:5176/mcp",
      headers: { Authorization: "Bearer " + token },
      disabled: false
    }
  }
};
await writeFile("/config/workbuddy.local.json", JSON.stringify(config,null,2) + "\n", {mode:0o600});
execFileSync(process.execPath, ["scripts/init-data.mjs"], {stdio:"inherit"});

FROM node:24-bookworm-slim AS base
WORKDIR /app

FROM base AS web-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --fetch-retries=1

FROM base AS mcp-deps
WORKDIR /app/mcp
COPY mcp/package.json mcp/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --fetch-retries=1

FROM web-deps AS dashboard
COPY index.html weekly.html server.mjs ./
COPY css/ css/
COPY js/ js/
COPY server/ server/
COPY daily/ daily/
COPY manage/ manage/
COPY scripts/init-data.mjs scripts/
COPY scripts/docker-init.mjs /opt/docker-init.mjs
# A single filesystem keeps the weekly snapshot rename atomic.
RUN mkdir -p /runtime/data /runtime/reports /runtime/storage && chown -R node:node /runtime \
 && ln -s /runtime/data data && ln -s /runtime/reports reports
USER node
CMD ["node","--env-file=/config/site.env","server.mjs"]

FROM mcp-deps AS mcp
COPY mcp/server.mjs mcp/tools.mjs mcp/http.mjs mcp/serve-http.mjs ./
USER node
CMD ["node","--env-file=/config/site.env","--env-file=/config/mcp.env","serve-http.mjs"]

FROM dashboard AS checks
COPY scripts/collect-radar.mjs scripts/
COPY --from=mcp-deps /app/mcp/node_modules/ mcp/node_modules/
COPY mcp/*.mjs mcp/package.json mcp/
COPY tests/ tests/
CMD ["sh","-c","npm run check && npm test --prefix mcp"]

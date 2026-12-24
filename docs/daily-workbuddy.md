# WorkBuddy 开发日报部署与验证

报告中心 `/` 并列展示日报和周报。日报归档为 `/daily/`，日报详情为 `/daily/?date=YYYY-MM-DD`，周报导读为 `/weekly.html?period=YYYY-MM-DD`。周报仍走原审核流程。日报通过一次带密钥的 POST 自动发布，无需浏览器登录、SSH 或人工审批。日报只写入 `AI_COCKPIT_STORAGE/daily/YYYY-MM-DD/`，不改周报 manifest、快照、草稿或默认期次。

## Docker Desktop

在本机项目根目录运行。看板和 MCP 的 Linux 依赖分别安装在镜像中，宿主机不必安装 Node。WorkBuddy 在 Windows 上执行已有的定时采集、HTML / PDF 生成和归档流程。容器不会额外调度采集或监控目录，只有调用上传工具时才会读取指定日期的文件。

```powershell
docker compose up -d --build --wait
docker compose ps -a
docker compose logs --tail 30 dashboard mcp
```

- `dashboard` 提供 [周报](http://127.0.0.1:5175/)、[日报](http://127.0.0.1:5175/daily/)、[导入管理台](http://127.0.0.1:5175/manage/import/) 和发布 API。本机未部署 ECS 登录网关，页面仅绑定回环地址。请使用 127.0.0.1，管理台写操作会校验来源。
- `mcp` 提供 `http://127.0.0.1:5176/mcp`，使用 Streamable HTTP 和独立的 Bearer 凭据。[健康检查](http://127.0.0.1:5176/health) 仅确认进程可用。MCP 通过 Docker 内网访问看板，阅读链接返回本机 5175 地址。
- `initialize` 是一次性初始化容器。`Exited (0)` 表示成功。它会保留已有密钥，并在空卷中初始化合成周报。日报从本机发布后才显示。旧版 `compose.preview.yaml` 和宿主机 `npm start` 使用相同端口，请勿同时启动。
- `chairman-report_runtime` 保存周报清单、快照、全文、导入存储及日报。重建容器会保留此卷。停止使用 `docker compose stop`，恢复使用 `docker compose up -d --wait`。不要加 `down -v`，它会删除存档卷。容器不自动同步 ECS 或 Windows 版的历史归档。

默认只读挂载当前用户目录下的 `deepseek-harness\reports` 到 MCP 的 `/inbox`。更换目录时，先在 PowerShell 设置 `$env:WORKBUDDY_REPORT_DIR = "D:\实际报告目录"`，然后执行上面的启动命令。也可以在项目根目录的本地 `.env` 中设置 `WORKBUDDY_REPORT_DIR=D:/实际报告目录`。目录应已存在。

### WorkBuddy 本机连接

1. 初始化会生成 `.local-data/docker/workbuddy.local.json`。它包含本机访问密钥，已排除在 Git 与镜像构建上下文之外。请勿分享到聊天、日志或版本库。`site.env` 和 `mcp.env` 分别用于内部发布和 MCP 访问，和生产环境密钥独立。
2. 进入「专家·技能·连接器 → 连接器 → 自定义连接器 → 添加 MCP」，仅将配置文件中的 `chairman-daily-local` 条目合并到现有 `mcpServers`，保留已有服务。这个连接器**只发布到本机**。不要在同一任务中同时启用本机和生产发布步骤。
3. 先让 WorkBuddy 仅调用 `chairman-daily-local` 的 `check_connection`，再调用 `get_report_status` 查询一个报告日。两者不发布文件。确认客户端可用后，可按下文任务指令测试本机发布，服务名改为 `chairman-daily-local`。已经配置为用户级的本机连接器对多个项目可见，建议先在单次对话中验证。

### Docker 内测试

```powershell
docker compose --profile test run --rm --build checks
```

测试容器禁用外网，使用临时目录验证看板、HTTP MCP 和 stdio MCP，不读取真实报告，也不写入看板的存档卷。

## 可选的宿主机 Node 验收

在项目根目录用 PowerShell 执行。建议本机使用 Node 22 或更新版本，下面的 WorkBuddy 配置使用 Node 的 `--env-file`。ECS 不需要安装 MCP 依赖。

```powershell
npm.cmd ci --ignore-scripts
npm.cmd ci --prefix mcp --ignore-scripts
npm.cmd run check
npm.cmd test --prefix mcp
```

最后一条命令会启动隔离的本机服务和真实 stdio MCP 子进程，使用合成文件验证工具发现、首次发布、状态查询、重复发布与同日冲突，结束后清理临时目录。

如需在本机看页面，可用以下命令运行站点。仅空白的本地开发库需先运行 `npm.cmd run data:init` 初始化周报。

```powershell
$env:AI_COCKPIT_ORIGIN = "http://127.0.0.1:5175"
npm.cmd start
```

打开 http://127.0.0.1:5175/daily/ 。归档默认位于 `.local-data/import-storage/daily/`，不随 Git 分发，新克隆时为空。若需本地联调发布，在启动前为服务端和 MCP 进程设置同一临时 `DAILY_PUBLISH_TOKEN`，将 MCP 的 `DAILY_BASE_URL` 指向 `http://127.0.0.1:5175`，使用单独的测试目录作为 `DAILY_REPORT_DIR`。请勿在开发环境使用生产密钥。

## ECS 上线顺序

1. 先备份线上代码、Nginx 配置、环境文件、`AI_COCKPIT_STORAGE`、`data/` 和 `reports/`。确认部署路径与服务名。以下以仓库的 systemd 示例为准。按原部署方式同步本版代码，保留运行期数据。**不要在 ECS 执行 data:init，也不要用本机示例数据覆盖线上目录。**
2. 在受控终端生成一份随机密钥，例如 `openssl rand -hex 32`。使用安全渠道在 ECS 和本机保存相同的值，不要通过聊天、URL、Git 或任务提示词传递。将 `DAILY_PUBLISH_TOKEN=<生成的64位十六进制值>` 追加到现有 systemd 环境文件（示例路径 `/etc/company-ai-cockpit/import.env`），保留原有变量。限制文件的读取权限。缺失或少于 32 个字符时机器接口返回 503。
3. 确认 `AI_COCKPIT_STORAGE` 是站点根目录之外的持久目录，示例为 `/var/lib/company-ai-cockpit`，运行账号可写。Node 只监听回环地址，ECS 安全组不开放 5175。若有旧的备份任务，确保覆盖该目录下新增的 `daily/`。
4. 在 ECS 项目根目录检查并更新服务。以下命令假定已切换到新代码，且环境文件已由原 unit 引用。

```bash
npm ci --ignore-scripts
npm run check
sudo systemctl restart ai-cockpit
sudo systemctl is-active ai-cockpit
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5175/api/daily/publish
```

上述无密钥请求应返回 401。若返回 503，先检查环境变量。若返回 404，先检查服务版本和端口。

5. 将 [精确匹配的 Nginx 配置](../deploy/nginx/daily-publish.conf.example) 合入 `report.globalsino.com.cn` 的 HTTPS server。现有站点的健康检查会跳到 `/_gate/login.html`。仅允许 `/api/daily/publish` 由 Node 校验 `X-Daily-Token`。如登录跳转位于 server 级重写或上游网关，也只对该精确路径调整规则。保留 `/daily/`、`/api/daily`、详情、全文和周报的登录保护。确认这些路径均反代到 Node，禁止在日志里记录发布密钥或请求正文。不要用本仓库的整个示例 server 替换现有站点。
6. 检查配置并重载。不要跟随重定向，分别检查机器接口和读者入口。

```bash
sudo nginx -t && sudo systemctl reload nginx
for route in /api/daily/publish /daily/ /api/daily /api/import/health; do
  curl -sS -o /dev/null -w "%{http_code} $route\n" "https://report.globalsino.com.cn$route"
done
```

机器接口无密钥应为 401。其余路径未登录应被现有门禁拦截，登录后可访问。机器接口如果仍为 302，请检查登录网关。MCP 不跟随重定向。若前置网关为所有响应注入 `X-Frame-Options: DENY`，请在受保护的日报静态全文路径上允许同源嵌入并保留后端的 CSP 沙箱。

## 生产 WorkBuddy 配置（Docker stdio 或 Windows stdio）

以下为生产接入步骤。先完成 ECS 部署和登录网关检查。本机 `compose.preview.yaml` 仅提供只读预览，不能用它验证写入。

优先使用 [生产 Docker 配置](../mcp/workbuddy.docker-ecs.example.json)。先在项目根目录运行 `docker compose build mcp`。生产连接器由 WorkBuddy 通过本机 Docker CLI 启动独立的 stdio 容器，按需运行，退出即清理。只读挂载日报和生产密钥，不需要在宿主机安装 Node。它不改变常驻的本机测试服务及其目标地址。如果不用 Docker，可改用 [Windows Node 配置](../mcp/workbuddy.example.json)。两种生产配置二选一。

1. 在仓库之外创建 `C:\Users\ch\.config\chairman-daily.env`，仅允许当前账号等必要主体读取。文件内写入一行 `DAILY_PUBLISH_TOKEN=<与 ECS 相同的值>`。不要复用网站登录密码。若启动 WorkBuddy 的进程已设置同名变量，先清除旧值。
2. WorkBuddy 5.13.2 的入口为「专家·技能·连接器 → 连接器 → 自定义连接器 → 添加 MCP」。界面显示的文件是 `C:\Users\ch\.workbuddy\mcp.json`，对所有项目生效。将所选生产配置中的 `chairman-daily` 条目合并到 `mcpServers` 下，保留原有条目和开关状态。不要把 JSON 示例整份覆盖到已有文件上。仅限单项目时也可使用 [官方文档的项目级配置](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide)，先确认任务执行目录再配置，避免同名服务重复注册。
3. 在「我的 MCP」中确认服务可用。先单独测试「仅调用 chairman-daily 的 check_connection 和 get_report_status（日期 2026-12-17），不要调用上传工具」。预期连接返回 `ok=true`，查不到当日记录时 `published=false` 属正常。确认这两个只读操作成功后再接入正式任务。
4. 进入「定时任务 → Git提交历史日报（每日17:20，周一至周六）→ 更多 → 编辑」。查看提示词下方「更多操作 → 连接器」，若列出该连接器则选中它。若未列出，先确认任务所在分组可发现 MCP 工具。保留原有 reports 分组、周一至周六 17:20 调度、采集脚本、文件展示与归档。无需新建另一条定时任务。详见 [WorkBuddy 定时任务说明](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Automation-Guide)。
5. 将下面这段插在原第四步归档之后、第五步最终回复之前。首次正式运行后，在任务的「运行记录」中确认调用成功，并打开返回链接核对报告日、提交数和活跃产品数。

```text
四点五、自动发布到开发日报栏目
沿用第零步确定的报告日 $D，补跑时也不改用系统当天。仅发布本次生成、已保存且通过第三步 STATS 校验的 reports 根目录下 Git开发日报_$D.html。
调用 chairman-daily 的 upload_daily_report，参数 {"date":"$D"}，务必将 $D 替换为实际的 YYYY-MM-DD。
只传日期，不传文件正文、凭据、PDF、Markdown 或归档副本。HTML 缺失或校验失败时跳过，不用旧文件兜底。PDF 单独失败不阻断已核验的 HTML 发布。
以 published=true 且日期一致为成功，duplicate=true 视为已发布。若网络超时，用 get_report_status 查询同一日期，再用同一文件重试一次以核对摘要。
若收到 409、鉴权错误、格式错误或工具不可用，停止发布，保留本地产物，不修改日期、不覆盖、不改用其他上传方式。
将发布结果与成功返回的 url 合并到第五步第 4 条归档结果中；失败或跳过的原因并入第 5 条风险说明。保持原有回复顺序与条数。
```

## 文件与故障处理

- 仅识别 `C:\Users\ch\deepseek-harness\reports\Git开发日报_YYYY-MM-DD.html`。日期必填，按日报业务日取值，跨午夜运行也沿用文件日期。文件需为完整的 UTF-8 单文件 HTML，默认上限 10 MiB。
- 交互版读取 `script#report-data` 中的 JSON。要求 `date` 与发布日期一致、`metrics.commits` 与 `commits` 长度一致，每条提交含字符串字段 `r/a/h/s/y`。站点使用自己的界面显示摘要与明细，不运行上传的脚本。静态版保存净化后的 HTML，使用隔离阅读框显示。原始 HTML、PDF 和 Markdown 留在本机。
- 相同日期和相同 SHA-256 返回 200 及 `duplicate=true`，首次发布返回 201。不同内容返回 409，自动化没有覆盖或删除工具。修订时由运维先暂停任务、备份该日期目录并移到归档目录外，再重新发布并验证。若失败，恢复原日期目录。
- 413 表示超过限制，422 表示内容不完整、编码或日期有误。401 检查双方密钥和代理请求头。密钥泄露时应立即轮换两端并重启相应服务。
- 停用时先暂停 WorkBuddy 发布步骤，移除 Nginx 精确路由并恢复原门禁，撤销密钥并重启服务。若需回退版本，恢复原代码和配置，保留已归档日报及周报数据。

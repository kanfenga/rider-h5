# 鹭岛骑手 · 骑手报名 H5（可运行成果）

面向骑手招聘的移动端 H5 报名助手：

**渠道入口 → 阅读授权与同意 → 与 AI 助手对话完成 7 项报名信息 → 政策问答（带出处与免责声明）→ 选择站点与时段 → 预约结果 / 改约 / 取消 → 个人信息自助（查看、更正、下载副本、撤回、联系人工）**

本仓库是 ClawHunt 任务 1807「[客户代发] 骑手招聘 Agent 化信息收集平台 · 任务 2/5：求职者端 H5 / 小程序」的独立可运行实现。前端是 React 19 + TypeScript + Vite 8 的移动端 H5；后端是 FastAPI 本地 mock 服务（内存存储，无外部依赖），用于完整演示与自动化验证。所有岗位、站点、名额、政策、号码均为合成示例，不包含真实个人信息。

## 界面预览（390px 宽）

[观看约 60 秒真实操作录屏（WebM）](docs/demo-60s.webm) · [GitHub CI 自动化验证](https://github.com/kanfenga/rider-h5/actions)

录屏从授权同意开始，演示政策问答、七项报名、站点预约及个人信息自助撤回，使用合成数据和本地 mock。

| 授权同意 | 对话与政策问答卡 | 选站点与时段 | 预约结果 |
| --- | --- | --- | --- |
| ![授权同意](docs/screenshots/01-consent-390.png) | ![政策问答](docs/screenshots/03-policy-390.png) | ![选站点](docs/screenshots/04-stations-390.png) | ![预约结果](docs/screenshots/05-result-390.png) |

其余截图（含 150% 字体、375 / 390 / 414 宽度）在 [`docs/screenshots/`](docs/screenshots/)。

## 快速开始

依赖要求：Node.js 20+、Python 3.11+；端到端测试默认使用本机 Google Chrome。

### 本地一键启动（H5 + mock 服务）

```powershell
npm install
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r api\requirements-dev.txt
npm run dev:all
```

macOS / Linux 将虚拟环境安装改为：

```bash
python3 -m venv .venv && .venv/bin/python -m pip install -r api/requirements-dev.txt
npm run dev:all
```

打开 <http://127.0.0.1:5173/?channel=qr_siming>（也可用 `qr_huli` / `qr_jimei` / `direct_web` / `shortlink` / `direct`）。

### Docker Compose

```bash
docker compose up --build
```

打开 <http://127.0.0.1:8080>。镜像内前端构建产物由 FastAPI 直接托管；数据仍在内存中，重启即清空。

### 测试

```powershell
npm run test:all   # API 测试 + Playwright E2E
npm run build      # TypeScript 检查和前端生产构建
```

`npm run test:all` 会自动通过 `scripts/run-pytest.mjs` 寻找 `.venv` 中的 Python 执行 pytest，并由 Playwright 配置自动拉起 mock API（8000）与 Vite（5173）。

E2E 默认使用 `channel: "chrome"`。如果机器没有 Chrome，可以安装 Playwright 自带 Chromium 并切换：

```powershell
npx playwright install chromium
$env:PLAYWRIGHT_CHANNEL = "chromium"
npm run test:e2e
```

截图可在 `npm run dev:all` 运行时生成：

```powershell
npm run screenshots
```

## 需求覆盖

| 验收条目 | 实现与证据 |
| --- | --- |
| 0) 成果优先：可运行源码 + 启动说明 | 本仓库、`README.md` 的启动说明、`docs/verification.md` 的验证记录、E2E 用例与截图 |
| 1) 一条命令启动 H5 + mock，并走完主流程 | 安装依赖后 `npm run dev:all` 同时拉起前后端；E2E 用例 1 覆盖同意 → 政策问答 → 7 项 → 站点 → 预约 → 结果 |
| 2) 不勾选同意无法开始；拒绝同意有电话出口；回传同意版本与时间 | `ConsentPage` 在未勾选时禁用主按钮；拒绝面板提供 `tel:4008001234` 电话出口；`POST /api/v1/consents` 回传 `consent_version="2025-11"` 与会话内 `consent` 时间信息；E2E 用例 1、API 测试覆盖 |
| 3) AI 身份标识每屏可见 | `App` 的 `.app-topbar` 常驻「本服务由 AI 提供 · 可随时转人工」。E2E 对授权、对话、政策、站点、结果、个人信息及拒绝、未成年人、转人工、离线、撤回状态验证准确文案、整块在视口内且中心未被遮挡；375/390/414px × 150% 字体重复验证关键六屏，详见[第 7 节](docs/verification.md#7-2026-12-19-增强版复验) |
| 4) 个人信息自助四项功能；撤回后清空本地缓存与会话 | 「我的报名信息」页支持修改保存、下载 JSON 副本、撤回授权并删除、联系人工；撤回后清理 `rider_h5_session_v1` 并回到同意页；E2E 用例 5 与 `test_self_service_export_patch_withdraw` 覆盖 |
| 5) 375 / 390 / 414 宽度无错位；150% 字体不溢出 | 响应式样式与 150% 字体用例；E2E 用例 8 断言各宽度关键页面 `scrollWidth ≤ clientWidth + 1`；`docs/screenshots/font150-*.png` 附截图 |
| 6) 断网 10 秒后恢复，会话与进度不丢失 | 前端监听 `online/offline`，离线时保留 localStorage 并禁用输入，恢复后自动拉取会话；E2E 用例 7 真实模拟离线 10 秒并继续完成报名 |
| 7) 关键流程 E2E，一条命令全绿，附验证记录 | `npm run test:all`：API 28 passed，Playwright 13 passed；详细记录见 [`docs/verification.md`](docs/verification.md) |

任务说明书中的功能点也已覆盖：

- 入口 `source_channel` 参数透传，并回传到同意记录。
- 对话页：气泡、快捷选项、进度条（x/7 + 已收集字段）、语音输入（Web Speech API，失败自动回退文字）、转人工、断网重连与会话恢复。
- 站点推荐卡：距离、剩余名额（在招人数）、可约时段。
- 预约结果页：高德地图导航链接、改约、取消、到站须知、站长虚拟号 `tel:` 拨打按钮。
- 同意页一屏说明：收集范围、不收集项、用途、90 天保存期限、求职者权利。
- 全流程演示数据为合成数据；候选人记录中姓名/手机号以令牌形式保存，手机号默认掩码展示。

## 架构与目录

```text
api/
  main.py             FastAPI 接口：同意、会话、消息、站点、预约、me、vault、SPA 托管
  agent.py            规则/模板对话引擎：7 槽位、校验、未满 18 周岁终止、政策卡、转人工
  store.py            内存数据、站点名额、时隙、HMAC 事件
  tests/test_api.py   11 个 pytest 用例（主流程、错误形状、OpenAPI 契约、事件签名等）
src/
  App.tsx             屏幕路由、会话恢复、离线处理、顶栏 AI 标识与通知
  components/         ConsentPage / ChatPage / StationPicker / ProfilePage / ResultPage / Icon
  api.ts              REST 客户端（统一错误形状与网络错误提示）
  storage.ts          localStorage 会话持久化
  styles.css          移动端样式与 150% 字体适配
e2e/
  helpers.ts / app.spec.ts   8 个 Playwright 端到端用例
scripts/
  dev.mjs / api-server.mjs   一键启动前后端 / 仅启动 API
  run-pytest.mjs             自动使用 .venv 的 Python 跑 pytest
  screenshots.mjs            生成文档截图
docs/
  verification.md      验证记录与验收对照
  openapi.json         OpenAPI 契约快照（运行时也可访问 /openapi.json 与 /docs）
  screenshots/         界面截图
```

### API 概览

- 统一前缀 `/api/v1`，错误体 `{ code, message }`。
- 会话鉴权：`Authorization: Bearer <session_token>`（求职者会话令牌）。
- 接口文档：运行时 `/docs`、`/openapi.json`；仓库内 `docs/openapi.json`。
- 主要接口：
  - `POST /api/v1/consents`：创建同意记录与会话。
  - `POST /api/v1/agent/sessions`、`GET /api/v1/agent/sessions/{session_id}`、`POST /api/v1/agent/sessions/{session_id}/messages`：对话会话与消息。
  - `POST /api/v1/handoff`：转人工。
  - `GET /api/v1/stations`：按区域与距离排序的站点、剩余名额、可约时段。
  - `POST /api/v1/bookings`、`GET /api/v1/bookings/{booking_id}`、`POST /api/v1/bookings/{booking_id}/reschedule`、`POST /api/v1/bookings/{booking_id}/cancel`：预约、改约、取消。
  - `GET/PATCH /api/v1/me`、`GET /api/v1/me/export`、`POST /api/v1/me/withdraw`：个人信息自助。
  - `POST /api/v1/vault/tokenize`、`POST /api/v1/vault/detokenize`：手机号令牌化演示（detokenize 需要员工 `X-Staff-Key` 与理由）。
  - `GET /api/v1/health`：健康检查。
- 事件（HMAC-SHA256 签名，演示性 outbox）：`candidate.created`、`candidate.updated`、`candidate.completed`、`booking.created`、`booking.updated`、`booking.cancelled`、`handoff.requested`、`vault.detokenized`。

### 数据与隐私说明（演示实现）

- 同意版本 `2025-11`；保存期限为报名后 90 天，`retention_until` 记录在候选人记录里。
- 撤回授权会删除该候选人的预约、会话、令牌与候选人记录，同时前端清除 localStorage。
- 手机号 token 化，正文与界面只展示掩码 `138****8000`；`detokenize` 需要员工密钥并填写理由。
- 对话助手为确定性规则引擎（mock 模式），不调用外部大模型，不存在将个人信息发送到境外 LLM 的路径。
- 后端为内存存储，重启后数据清空；90 天到期后由下一次 API 请求触发清理。客户端在下次打开时清除超过 24 小时未更新或已过保留期的缓存。只使用合成数据，不要填写真实个人信息。未配置 STAFF_KEY 时员工解密默认关闭。未配置 WEBHOOK_SECRET 时进程使用随机演示签名密钥。

## 已知边界

- 按要求交付 H5；Taro 同源代码出微信小程序为加分项，本次未包含。
- 后端为任务 2/5 本地联调用的 mock 服务，不替代任务 1/3/5 的真实服务；接口形状按共享契约中的必要字段做了演示实现。
- 本机无 Docker 引擎；初版的 [GitHub CI](https://github.com/kanfenga/rider-h5/actions/runs/50093223197) 已实际构建及启动 Docker Compose，并通过容器 smoke test。新版以对应提交的 CI 运行记录为准。本地生产静态托管路径通过 uvicorn + `STATIC_DIR=dist` 验证。
- 截图脚本为了展示长页面隐藏了吸顶/悬浮效果（`.app-topbar`、`.composer-shell` 设为 static），不改变产品实现。

## 验证记录

测试命令、输出摘要、截图清单与验收逐项对照见 [`docs/verification.md`](docs/verification.md)。

## License

[MIT](LICENSE)

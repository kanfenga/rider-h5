# 验证记录（Verification Record）

任务：ClawHunt 任务 1807「[客户代发] 骑手招聘 Agent 化信息收集平台 · 任务 2/5：求职者端 H5 / 小程序」

验证日期：2026-12-17（Asia/Shanghai，初版历史记录）；2026-12-19 增强版复验见第 7 节。

验证环境：

| 组件 | 版本 / 说明 |
| --- | --- |
| 操作系统 | Windows 11 |
| Node.js | v24.21.0 |
| npm | 11.19.0 |
| Python（.venv） | 3.14.6 |
| Google Chrome（E2E channel=chrome） | 159.0.8154.60 |
| Shell | Windows PowerShell 5.1 |

## 1. 自动化测试：一条命令全绿

执行命令：

```powershell
npm run test:all
```

实际输出摘要：

```text
> rider-h5@0.1.0 test:api
> node scripts/run-pytest.mjs api/tests

...........                                                              [100%]
11 passed, 1 warning in 0.65s

> rider-h5@0.1.0 test:e2e
> playwright test

Running 8 tests using 1 worker

  ok 1 e2e\app.spec.ts:13:1 › 完整流程：同意 -> 政策问答 -> 7 项信息 -> 选站预约 -> 结果页 (5.6s)
  ok 2 e2e\app.spec.ts:65:1 › 政策问答展示出处与免责声明 (666ms)
  ok 3 e2e\app.spec.ts:75:1 › 未满 18 周岁会终止报名并给出人工出口 (738ms)
  ok 4 e2e\app.spec.ts:85:1 › 聊天页转人工后显示接入提示并锁定输入 (574ms)
  ok 5 e2e\app.spec.ts:95:1 › 我的信息：修改保存、刷新恢复、下载副本、撤回并清缓存 (1.5s)
  ok 6 e2e\app.spec.ts:148:1 › 结果页：改约站点与时段、取消预约后返回对话 (1.4s)
  ok 7 e2e\app.spec.ts:179:1 › 断网 10 秒后恢复：进度保留并可以刷新恢复 (11.1s)
  ok 8 e2e\app.spec.ts:205:1 › 150% 字体：375/390/414 宽度下关键页面无横向溢出 (1.7s)

  8 passed (28.1s)
```

说明：

- pytest 的 1 条 warning 是 `StarletteDeprecationWarning: Using 'httpx' with 'starlette.testclient' is deprecated; install 'httpx2' instead.`，不影响功能与断言。
- API 测试 11 项：完整候选人流程、政策问答、未满 18 终止、转人工与事件、无同意创建 agent 会话、自助查看/更正/导出/撤回、保险箱权限与理由、Webhook 事件签名、错误体形状、OpenAPI 契约发布等。详见 `api/tests/test_api.py`。
- E2E 由 Playwright 配置自动启动 mock API（127.0.0.1:8000）与 Vite（127.0.0.1:5173）。

## 2. 生产构建

执行命令：

```powershell
npm run build
```

实际输出摘要：

```text
> tsc --noEmit && vite build

vite v8.4.4 building client environment for production...
✓ 26 modules transformed.
dist/index.html                   0.86 kB │ gzip:  0.51 kB
dist/assets/index-gaLEi3z0.css   23.21 kB │ gzip:  5.24 kB
dist/assets/index-DNZZ8mWC.js   261.23 kB │ gzip: 80.73 kB
✓ built in 149ms
```

## 3. 生产静态托管路径验证

本机没有 Docker 引擎，因此用与 Dockerfile 运行时等价的方式验证：构建后以 `STATIC_DIR=dist` 启动 FastAPI，由后端托管 SPA 与静态资源。

执行方式：`uvicorn api.main:app --host 127.0.0.1 --port 8080`，环境变量 `STATIC_DIR=C:\Users\潘俊龙\Desktop\money\projects\rider-h5\dist`。

验证结果：

| 检查 | 结果 |
| --- | --- |
| `GET /api/v1/health` | `200`，`{"status":"ok","service":"rider-h5-api","mode":"mock",...}` |
| `GET /` | `200`，包含 `<div id="root">` |
| `GET /some/deep/link`（SPA 深链） | `200`，返回 `index.html` |
| 静态 JS 资源 | `200`，约 261 KB |

## 4. 截图（375 / 390 / 414 与 150% 字体）

全部位于 `docs/screenshots/`，由 `npm run screenshots` 在 `npm run dev:all` 运行时生成。

常规 390px 宽：

- `01-consent-390.png`：告知同意页（收集/不收集/用途/90 天期限/权利、拒绝电话出口）
- `02-chat-initial-390.png`：对话起始状态
- `03-policy-390.png`：政策回答卡（出处标签 + 免责声明）
- `04-stations-390.png`：站点推荐卡（距离、剩余名额、可约时段）
- `05-result-390.png`：预约结果、导航、改约/取消、站长虚拟号拨打、到站须知
- `06-profile-390.png`：个人信息自助（更正、下载副本、撤回、联系人工）
- `07-handoff-390.png`：转人工卡片
- `08-minor-390.png`：未满 18 周岁终止报名提示

150% 系统字体：

- 375px：`font150-375-consent.png`、`font150-375-chat.png`、`font150-375-policy.png`、`font150-375-stations.png`、`font150-375-result.png`、`font150-375-profile.png`
- 390px：`font150-390-consent.png`、`font150-390-chat.png`、`font150-390-policy.png`
- 414px：`font150-414-consent.png`、`font150-414-chat.png`、`font150-414-policy.png`

E2E 用例 8 在 375 / 390 / 414 三个宽度 + `html { font-size: 150% !important; }` 下，逐页断言 `document.documentElement.scrollWidth ≤ clientWidth + 1`，并对 375px 额外覆盖站点选择、预约结果、我的信息页面，全部通过。

## 5. 验收条目逐项对照

| 编号 | 任务要求 | 证据 |
| --- | --- | --- |
| 0 | 成果优先：源码仓库 + 启动说明 | 本仓库（源码、`README.md`、`Dockerfile`、`docker-compose.yml`、测试、截图、本验证记录） |
| 1 | 一条命令启动 H5 + mock，完整主流程 | 安装依赖后 `npm run dev:all`；E2E 用例 1 覆盖 渠道入口 → 同意 → 7 项 → 政策问答 → 选站点 → 预约 → 结果页 |
| 2 | 不勾选同意无法开始；拒绝出口可用；同意版本与时间回传 | `ConsentPage.tsx`；E2E 用例 1（按钮禁用/拒绝面板 `tel:` 链接）；`test_full_candidate_flow` 与同意接口断言 |
| 3 | AI 身份标识每一屏可见 | `App.tsx` 顶栏 `data-testid="ai-identity"` 常驻；E2E 在同意页、对话页、结果页断言 |
| 4 | 个人信息自助四项功能可用；撤回后前端清空缓存与会话 | `ProfilePage.tsx`；E2E 用例 5：修改保存、刷新恢复、下载 JSON 副本、联系人工、撤回并清空 localStorage；`test_self_service_export_patch_withdraw` |
| 5 | 375 / 390 / 414 无错位；150% 字体不溢出（附截图） | E2E 用例 8；`docs/screenshots/font150-*.png` |
| 6 | 断网 10 秒恢复，会话与进度不丢失 | E2E 用例 7（真实 `context.setOffline(true)` 10 秒后恢复，进度 3/7 保留，继续完成并刷新恢复） |
| 7 | 关键流程 E2E，一条命令全绿，附验证记录 | `npm run test:all`：11 API passed + 8 E2E passed；本文件 |

任务正文功能点核对：

- 来源渠道参数：`?channel=` 或 `?source_channel=` 进入并在同意记录中回传（`source_channel`）。
- 对话：气泡、快捷选项、进度（x/7 + 已收集字段 chips）、语音输入（Web Speech API，不支持/失败回退文字）、转人工按钮、离线提示/重连/本地恢复。
- 卡片：政策卡带出处与「免责声明」；站点卡带距离、剩余名额、时段；预约结果带高德地图链接、改约、取消、到站须知、站长虚拟号 `tel:` 按钮。
- 自助：查看/更正、下载副本、撤回授权删除、联系人工。
- 适配：mobile-first 布局，375–414px；150% 字体测试通过；Vite 生产包 gzip 约 81 KB JS + 5.2 KB CSS。
- 共享接口契约：`/api/v1` 前缀、`{code,message}` 错误体、会话令牌、OpenAPI（`/docs`、`/openapi.json`、`docs/openapi.json`）、事件 HMAC 签名（`test_webhook_events_signed`）、vault tokenize/detokenize 权限与理由校验（`test_vault_permissions_and_reason`）。

## 6. 未执行项与说明

- **Docker 镜像构建未在本机执行**：本机没有 Docker 引擎。`Dockerfile`（Node 24 构建前端 → Python 3.12 运行 FastAPI 并托管 `/app/static`）与 `docker-compose.yml` 已静态检查；第 3 节用相同的 `STATIC_DIR` 运行方式验证了托管与 SPA 深链。
- **真实大模型未接入**：对话助手是确定性规则/模板 mock（`mode: mock`），不调用外部 LLM；政策为合成演示政策。任务 2/5 的联调依赖按契约使用 mock，本实现满足独立演示。
- **Taro 微信小程序**：可选加分项，未实现。
- **内存存储**：mock 服务数据在进程重启后清空；`retention_until` 只是记录，未实现后台到期自动清理。
- 截图脚本为了长页面展示，将 `.app-topbar` / `.composer-shell` 临时设为 static，避免吸顶元素在整页截图中的覆盖伪影；产品运行时仍为吸顶。


## 7. 2026-12-19 增强版复验

在 Windows 11、Edge、项目 Python 虚拟环境中重新运行：

```powershell
$env:PLAYWRIGHT_CHANNEL = "msedge"
npm run test:all
npm run build
```

实际结果：API 28 项通过（1 条测试依赖弃用警告）、Playwright 13 项通过、TypeScript 检查与 Vite 生产构建通过。

新增/强化回归覆盖：会话字段并发校验、预约改约及过期名额、取消后断网恢复、个人信息存储期限与缓存清理、语音无法使用时回退文字、接口暂时失败后的同步重试。授权撤回、7 项信息、政策出处、三种屏宽及 150% 字体、真实模拟断网 10 秒等主验收用例继续通过。

交付资料：

- [约 60 秒真实操作演示](demo-60s.webm)，使用本地准备好的 H5 + mock，全部为合成资料。
- [初版公开版 CI（2accb5d）](https://github.com/kanfenga/rider-h5/actions/runs/50093223197)，API、E2E、构建、Docker Compose 构建启动与容器 smoke test 均成功。
- [当前提交对应的 CI 与 Docker 验证](https://github.com/kanfenga/rider-h5/actions)，按对应 commit 的实际状态检查。

增强版的候选人及关联数据到期后在下一次 API 请求时清除；客户端超过 24 小时未更新或到保留期时下次打开清理缓存。员工解密在未配置密钥时关闭，容器以非 root 用户运行且默认只绑定本机。真实招聘、真机语音测试、生产环境集成、真实个人信息处理均尚未验证。

### 验收 3 专项复核：每一屏的 AI 身份标识

`src/App.tsx` 中 `.app-topbar` 位于业务视图切换之外，采用 sticky 顶栏，公共 `data-testid="ai-identity"` 文案为「本服务由 AI 提供 · 可随时转人工」。新增 `e2e/helpers.ts` 的 `expectAiIdentity` 同时断言元素可见、准确文本、整个元素在视口内（ratio=1）、中心点未被其他元素遮挡。

`e2e/app.spec.ts` 在默认手机视口检查授权、拒绝、聊天、政策、站点、结果、个人信息、撤回、离线、未成年人和转人工等状态，并在 375/390/414px 三种宽度、150% 字体下检查授权、聊天、政策、站点、结果、个人信息六个界面。执行 `PLAYWRIGHT_CHANNEL=msedge npm run test:e2e`（PowerShell 设置方式见上），本地 13 项 E2E 全通过。对应公开 CI 同样执行完整 Playwright 回归。

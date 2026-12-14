# FUNCTION.md — 心桥 MindBridge Edge Function 契约与边界

服务端（Edge Function，runtime `edge` / Deno）实现「AI 心理对话（寄信给小桥）」模块的调用编排。
前端（`src/`、`vite.config.ts`、`package.json`）未被修改；本文件只描述 `functions/` 与 `dev/` 的行为契约。

## 1. 文件清单

| 路径 | 作用 | 是否进部署包 |
|---|---|---|
| `functions/index.ts` | 入口，逻辑名 `app`，`Deno.serve(handler)`，仅 3 行有效代码 | 是（ZIP 根 `functions/index.ts`） |
| `functions/app.mjs` | 业务层：路由、校验、护栏调用、上游编排、错误投影 | 是 |
| `functions/cloud-agents.mjs` | Qoder 官方 skill 资产逐字副本（`md5 14ad0040f7f2cf3c7e9c2e8f53a999be`），内容未改动 | 是 |
| `functions/guardrails.mjs` | 服务端护栏，`src/content/guardrails.json` 的内联副本 | 是 |
| `dev/function-local.ts` | Deno 本地入口（注入假 client），验证路由/护栏/投影 | 否（在 `functions/` 之外） |
| `dev/check.mjs` | Node 20 断言脚本（33 条），不依赖 Deno | 否 |

导入全部为相对路径 + 显式扩展名（`./app.mjs`、`./cloud-agents.mjs`、`./guardrails.mjs`）；
运行时只使用 Deno 内建能力：`fetch` / `crypto`（`crypto.subtle.digest`、`crypto.getRandomValues`）/ `Deno.env` / `Response`。
无 `npm:` 说明符、无第三方包、无 Express、无常驻进程、无构建产物。

## 2. 服务端配置（写死，不派生自请求）

```
QCA 固定目的地        https://api.qoder.com.cn      （唯一可信目的地；绝不接受请求里带来的 URL/host）
applicationScope      mindbridge-site-v1            （稳定字面量，不从 Host、访客输入或时间派生）
Agent 名称            MindBridge 小桥 v1            （model 为发现到的启用 id；system = persona.json systemPrompt 逐字；tools: []）
Environment 名称      MindBridge environment v1     （config: { type: 'cloud' }）
业务 metadata         { app: 'mindbridge', purpose: 'peer-support-chat' }   只有这两个非保留键
模型偏好              启用列表里若有 'ultimate' 优先，否则取 id 字典序第一个；进程内缓存，保持稳定
凭证                  QODER_PAT 仅在 Function 内 Deno.env.get('QODER_PAT') 读取，绝不出现在响应/日志/上游 body
```

限额（`LIMITS`）：body 32KB、输入 800 码点、history ≤12 条且每条 ≤800 码点、回复投影 400 码点、
轮询间隔 1200ms、回复总预算 20000ms、单次上游超时 15000ms、限流 30 次/分钟/IP、事件翻页上限 5 页。

## 3. HTTP 契约

浏览器只调用同源 `/functions/v1/app`，动作走 query（`?action=health` / `?action=reply`），由 `src/lib/ai.ts` 决定，本次未改。
路由不假设路径里一定出现逻辑名 `app`：`parseRoute()` 依次剥掉已知前缀 `/functions/v1`、`/functions`、`/api`、`/app`，
再剥掉尾部 `app` 段，然后按 `?action=` 优先、末段兜底（`health|check` → health，`reply|chat` → reply）匹配。
因此 `/functions/v1/app`、`/functions/v1/app/reply`、`/api/app`、`/app`、`/` 都能被正确分类，
而 **未匹配的路径一律 404**（`{ error: 'not_found' }`），绝不会返回笼统成功，也不会把 `/functions/v1/app/orders` 之类的未知子路径当成功。

### 3.1 `GET ?action=health`（零凭证、零上游）

```jsonc
{ "ok": true, "mode": "live" | "unconfigured", "service": "mindbridge" }
```

`mode` 只由 `QODER_PAT` 是否存在（非空白）决定。响应里不含密钥值、不含变量名摘要、不含异常文本。
health 是只读探测，**不做同源检查**（信息量只有「配没配凭证」，不做任何写操作，也不被 CSRF 保护要求覆盖）。
`HEAD` 回 200 空 body；非 GET/HEAD 回 405 `{ error: 'method_not_allowed' }`。

### 3.2 `POST ?action=reply`

请求体：`{ text, history, sessionId?, token? }`（`Content-Type: application/json`）。

**校验顺序（全部在上游调用之前，任一失败即返回，零上游请求）：**

1. `POST` 方法 → 否则 405
2. 同源检查（Origin/Referer vs 请求 host）→ 否则 403 `{ error: 'forbidden_origin' }`
3. `content-type` 含 `application/json` → 否则 415
4. `content-length` 与**实际读取字节数** ≤ 32KB → 否则 413 `{ error: 'payload_too_large' }`
5. JSON 可解析、body 非空 → 否则 400 `{ error: 'invalid_json' }`
6. `validateReplyPayload`：
   - `text` 去空白后非空且 ≤800 码点 → 空/纯空白 400 `{ error:'invalid_text' }`；超长 413 `{ error:'text_too_long', copy }`（应用文案）
   - `history` 为数组、≤12 条、每条 `role ∈ {user, assistant}` 且 `text` ≤800 → 否则 400 `{ error:'invalid_history' }`
   - `sessionId`（可缺省）匹配 `/^sess_[A-Za-z0-9_-]+$/` → 否则 400 `{ error:'invalid_session_id' }`
   - `token`（可缺省）为 64 位十六进制 → 否则 400 `{ error:'invalid_token' }`
   - **只有 `sessionId` 没有 `token` = 无法校验归属 → 403 `{ error:'conversation_forbidden' }`**
7. **服务端护栏**：命中 → HTTP 200 `{ blocked: true, tier, copy, interceptCopy, actionLabel, channels }`，**完全不发起任何上游调用**
8. `QODER_PAT` 缺失 → HTTP 200 `{ ok:false, unknown:true, code:'ai_not_configured' }`，零上游调用
9. 限流（单实例、按 IP）超限 → 429 `{ error: 'rate_limited' }`
10. 之后才允许进入上游编排

成功（HTTP 200）：

```jsonc
{ "ok": true, "reply": "≤400 码点的纯文本", "sessionId": "sess_…", "token": "64位hex", "source": "model" }
```

任何上游失败 / 超时 / 结构无法解析 / 初始化未完成 / 冲突（HTTP 200）：

```jsonc
{ "ok": false, "unknown": true, "code": "<白名单码>" }
```

**错误码白名单（严格封闭，映射不到的一律降级为 `ai_service_unavailable`；绝不透传原始错误、堆栈、上游响应体）：**
`ai_not_configured`、`ai_access_denied`、`ai_rate_limited`、`ai_service_unavailable`、`ai_request_rejected`、
`ai_response_invalid`、`ai_initialization_pending`、`ai_initialization_conflict`、`ai_timeout`、`conversation_forbidden`。

`conversation_forbidden` 作为「归属校验结论」时回 HTTP **403**（前端 `res.status === 403` 分支对应），其余失败都回 HTTP 200 + `unknown`。

### 3.3 CORS 与安全头

- 不发 `Access-Control-Allow-Origin: *`，不发任何 ACAO；本 Function 不是通用代理，不转发任意 URL。
- 响应头固定 `content-type: application/json; charset=utf-8`、`cache-control: no-store`、`x-content-type-options: nosniff`、`vary: Origin`。
- POST 必须同源：比较 `Origin`（缺失时回退 `Referer`）的 `hostname` + **原始端口字符串** 与请求 URL 的 `hostname` + 原始端口。
  有意不做 http→https 端口折叠：TLS 终结后 scheme 被网关升级仍判为同源，而显式端口不同（如 `localhost:3000` vs `localhost:8787`）判为不同源 → 403。
- 限流 key 依次取 `x-forwarded-for` 首项 → `x-real-ip` → `info.remoteAddr.hostname` → `'anonymous'`。

## 4. 护栏（服务端硬规则）

`functions/guardrails.mjs` 头部有注释「与 content/guardrails.json 同步，改词表两处都要改」。
判定与前端 `src/lib/guardrails.ts` 完全镜像：`text.toLowerCase()` 后对 pattern 做**子串匹配**（不分词），
按 `direct > vague > indirect` 取最高严重档，返回该档 `reply` 作为 `copy` 与 `actionLabel`。
拦截文案 `interceptCopy` 与站点 JSON 逐字一致；`channels` 为三条真人渠道（12356 / 12355 / 校内心理辅导室），
只投影展示所需字段，不含内容组内部复核备注。
`dev/check.mjs` 第 [2] 节逐档比对 `patterns` / `reply`，任何一侧改动忘了同步另一侧会测试失败。

## 5. 上游编排（一次 reply 的实际请求序列）

```
1) GET  /api/v1/cloud/models                                  → 发现启用模型 id（进程内缓存）
2) ensureCloudResources({client, coordinator, applicationScope, agent, environment})
   由 cloud-agents.mjs 负责：findResources / POST agents / POST environments，metadata 加 qsites_scope|kind|config 保留键
3a) 续写（带 sessionId+token）：GET /api/v1/cloud/sessions/{id}
    → 取 metadata.owner_proof（64hex）与 sha256(token) 定长逐位比对；不等 → 403，且**绝不发送事件**
3b) 新会话：先在内存生成 token = crypto.getRandomValues(32).hex，
    POST /api/v1/cloud/sessions  body { agent, environment_id, title, metadata:{app,purpose,owner_proof:sha256(token)} }
    → metadata 只存 sha256(token)，token 本身只回给浏览器，绝不落上游、绝不落日志
4) GET  /api/v1/cloud/sessions/{id}/events?order=desc&limit=1   → 发送前的尾部游标（best-effort，失败忽略）
5) POST /api/v1/cloud/sessions/{id}/events
   body { events: [ { type: 'user.message', content: [ { type:'text', text: <校验过的原文> } ] } ] }
6) 每 1200ms 轮询 GET /api/v1/cloud/sessions/{id}/events?order=asc&limit=100&after_id=<cursor>
   （`page` 游标与 `after_id` 互斥，因此翻页只用 after_id，最多 5 页），总预算 20s
7) 投影：只取本轮 `user.message`（边界 id）之后的 agent.message 文本块，取最后一条完整事件，截 400 码点
```

**history 不重新塞进 prompt**：会话记忆由 QCA Session 上下文承载（同一 `sessionId` 的服务端事件历史），
每次只发送本轮新增文本。理由：(a) 避免同一内容被重复计费；(b) 避免前端可变的历史与 Session 已有历史串话；
(c) 前端 `history` 只用于界面连续性，服务端仅做形状校验后丢弃。`dev/check.mjs` 第 [7] 节断言 events body 里不含历史文本。

**防串话**：发送前先取尾部游标，轮询窗口只含新事件；`projectTurn` 再按本轮 `user.message` 的 id 丢弃边界之前的行；
边界 id 不在窗口内时**不猜位置**（只信游标），避免把上一轮回复当本轮结果。
`session.status_idle` / `session.thread_status_idle` 视为本轮结束；遇到终止态（`session.status_terminated`、`session.deleted`、
`session.status_failed`、`session.error`）且无文本 → `ai_service_unavailable`；
预算耗尽仍无文本 → `ai_timeout`；已有文本但未等到 idle 时，在预算耗尽那一次仍把文本回给用户（buffered `agent.message` 是完整事件而非增量）。
只投影 text 块：`agent.thinking` 无内容、`tool_use`/`tool_result` 块一律不透传。

## 6. 已核实 vs 未核实

已核实（来自官方 Cloud Agents 文档正文，字段结构逐个对照）：

- `GET /api/v1/cloud/models` → `{ data: [ { id, type:'model', display_name, source, is_enabled, is_new, price_factor, efforts, default_effort, max_input_tokens, default_context_window, available_context_windows } ], has_more }`；只返回启用模型；401/503 为错误。
- `POST /api/v1/cloud/agents` 请求 `{ name, model(string|object), system, description, tools, mcp_servers, skills, metadata, multiagent }` → 响应含 `{ type,id,name,description,model,system,tools,skills,metadata,multiagent,version,archived_at,created_at,updated_at }`。
- `POST /api/v1/cloud/sessions` 请求 `{ agent(id 或 {id,type:'agent',version}), environment_id, title, metadata, budget, environment_variables, resources, vault_ids }` → Session `{ id, type:'session', agent, environment_id, title, status:'idle', metadata, … }`；`GET /api/v1/cloud/sessions/{id}` 返回同结构（含 `metadata`）。
- `POST /api/v1/cloud/sessions/{id}/events` 请求 `{ events:[{ type:'user.message', content:[{ type:'text', text }] }] }` → `{ data:[{ id, type, content, processed_at }] }`；会话忙时 409 `invalid_request_error`。
- `GET /api/v1/cloud/sessions/{id}/events` query `limit(1–100)/page/before_id/after_id/order(asc|desc)/types/created_at[gte|…]` → `{ data, first_id, has_more, last_id, next_page }`；`page` 与 `before_id`/`after_id` 互斥；`limit>100` → 400。
- 事件语义：buffered `agent.message` 是权威完整事件（非增量）；`session.status_idle` 表示本轮结束；`session.status_terminated` / `session.deleted` 为终止态；`agent.thinking` 不暴露内容。

未核实（推测 / 需要真实凭证验证，**因此不能说「应该可以工作」**）：

- **文档示例里的 origin 是 `https://api.qoder.com`，本次按任务给定的 `https://api.qoder.com.cn` 配置**。若该 origin 与实际站点后端网关不同（例如发布后需要走平台注入的 Cloud 基址），需要按发布后的控制台/文档复核这一常量。
- 上游真实响应**从未被调用过**（本机无 `QODER_PAT`，且任务明确禁止调用 Sites 写操作 / 发布）。所有 upstream 行为均由文档结构 + `dev/check.mjs` 的假上游/真实 client + stub fetch 验证。
- `metadata.owner_proof` 是否被平台原样保留、`GET session` 是否稳定回显自定义 metadata —— 结构上有 `metadata` 字段（已核实），但「自定义键读回」的端到端行为未实测。
- 回复的 `agent.message` 在 `order=asc` 列表里的 `content` 块顺序 / 是否分多条完整消息 —— 目前取「窗口内最后一条非空文本」，实测可能出现多气泡拼接需要复核。
- `PREFERRED_MODEL_ID = 'ultimate'`：文档确认列表只含启用模型且带 `id`，但账号实际有哪些 id 未验证；无匹配时回退排序第一个启用 id。
- 轮询间隔 1200ms + 20s 预算是客户端选择，未测量真实首 token / 本轮完成延迟分布；`src/lib/ai.ts` 前端超时是 60s，两者未做端到端时延实测。
- SSE（`openStream`）未被使用：官方资产提供，但本实现刻意走轮询，避免 Function 生命周期内持有长连接。SSE 路径未测试。
- `cloud-agents.mjs` 的 `ensureCloudResources` 幂等/修复语义按资产源码理解，但其与真实平台的并发行为未实测（见下条风险）。

## 7. 已知限制（必须让内容方与运维知道）

1. **Deno 未安装在本机**（`deno --version` → command not found）。因此 **`deno check --node-modules-dir=none functions/index.ts` 未执行**，`dev/function-local.ts` 也未运行。
   替代验证：`dev/check.mjs`（Node 20，33 条断言全通过，覆盖 Deno 专属校验之外的所有逻辑分支）+ `tsc` 扫描两个 TS 入口，
   唯一残留错误是预期的 `error TS2304: Cannot find name 'Deno'`（`Deno` 由运行时注入）。
   **Deno 专属校验（`Deno.env` 权限、`Deno.serve` 装配、`--node-modules-dir` 类型解析、ESM 相对扩展名解析）仍未执行。**
2. **协调器是进程内 Map，不是跨实例锁**：`createMemoryCoordinator()` 提供 `withLock` + lease（`read`/`write`/`assertHeld`）。
   实例冷启动或跨实例并发时，两个实例可能各自创建 Environment/Agent → 出现重复资源；
   若创建响应丢失但资源已建成，后续会走冲突路径并映射为 `ai_initialization_conflict`（HTTP 200 + `unknown`）。
   修复路径：按 metadata（`qsites_scope` + 业务 `app`/`purpose`）`findResources` 归并、归档多余副本，或换成持久化协调（平台 KV / 数据库）。当前未实现自动归并，只做进程内缓存。
3. **限流是单实例软限流**：30 次/分钟/IP，进程内存计数，不跨实例、不持久化，重启即清零。它只挡脚本刷，不是配额保证。
4. **bearer-token 归属模型**：站点没有账号体系，因此「持有 token = 拥有该会话」。token 只在首次响应里出现一次（浏览器存 localStorage），
   服务端只存 `sha256(token)`；token 泄露即会话可被续写，这是当前模型下无法消除的风险，需要登录体系才能收紧。
5. **共享资源在归属校验之前创建**：`ensureBindings()` 先跑（模型/Agent/Environment 是站点级共享资源），再校验会话归属；
   因此一个最终被 403 拒绝的请求仍可能触发共享资源创建（幂等，只影响首请求耗时）。
6. **建会话无幂等键约定**：POST `/sessions` 的响应若丢失，浏览器拿不到 sessionId/token，但服务端已存在一个孤立 Session（无 owner_proof 泄露风险，只是残留会话）。当前未做重试/幂等。
7. **护栏是子串匹配词表**：无分词、无语义模型。改写（如「不想活」→「不想活了」可命中；但「这个世界没有我也行」可能漏检）。
   词表变更需同时改 `src/content/guardrails.json` 与 `functions/guardrails.mjs`（第 [2] 节断言会失败提示）。漏检风险无法用词表穷尽，需依赖人设提示词的第 1 条安全规则 + 真人渠道常驻入口。
8. 上游 409（会话忙）按 `ai_request_rejected` 投影（走 `CODE_ALIASES`），不自动重试；连续快速寄信可能看到「未知」回复而不是排队等待。

## 8. 本地怎么跑

```bash
# A) 不依赖 Deno 的真实断言（Node 20）
node dev/check.mjs
# 期望末尾：全部 33 条断言用例通过 + 错误码覆盖清单

# B) 有 Deno 时：类型检查与真实 Edge 运行时冒烟
deno check --node-modules-dir=none functions/index.ts
deno run --allow-env --allow-net dev/function-local.ts        # 监听 127.0.0.1:8787（假上游，零真实请求）
curl 'http://127.0.0.1:8787/functions/v1/app?action=health'                                   # → mode=live
curl 'http://127.0.0.1:8787/functions/v1/app?action=reply' -H 'content-type: application/json' \
     -d '{"text":"我不想活了","history":[]}'                                                   # → blocked，且假 client 计数 0 次上游调用
curl -i 'http://127.0.0.1:8787/functions/v1/app/whatever'                                     # → 404
curl -i -X POST 'http://127.0.0.1:8787/functions/v1/app?action=reply' -H 'content-type: application/json' \
     -H 'Origin: https://evil.example' -d '{"text":"最近一考试就睡不着","history":[]}'          # → 403

# C) 站点前端联调（须保留原始 Host，否则同源检查会拒绝）
#    vite.config.ts 本次未改；如需代理，配置应为 changeOrigin: false：
#    '/functions/v1/app': { target: 'http://127.0.0.1:8787', changeOrigin: false }
```

发布前需要人工确认（本次按指令**未执行**任何 Sites 写操作 / prepare / publish / ensure_backend，也未改 `package.json`）：

1. 打包由 Sites 插件完成：入口 `functions/index.ts` 在 ZIP 根、逻辑名 `app`、runtime `edge`、`formatVersion: 2`、`databaseAccess: none`（本 Function 不依赖数据库/Storage）。
   `dev/` 与 `FUNCTION.md` 在 `functions/` 之外，不进包；`functions/_qoder` 未被创建（平台注入的 SDK 只在部署运行时解析）。
2. `QODER_PAT` 由 `qoder` backend 在开通站点后端时注入供运行时读取，**不是**在 Settings 里手填的应用 Secret，也不需要应用侧声明。
3. 发布后先 `GET ?action=health` 应为 `{ ok: true, mode: "live" }`；若为 `unconfigured`，说明后端未开通或凭证未注入，前端会自动退回演示回复（不是本 Function 的缺陷）。
4. 再手动寄一封信，确认 `source: "model"` 与 `sessionId`/`token` 落地，并复核第 6 节「未核实」条目：origin（`.com` vs `.com.cn`）、`metadata.owner_proof` 回显、事件顺序与首 token 延迟。
5. 多实例部署时复核第 7.2 条的重复资源风险（观察站点里是否出现多个 `MindBridge environment v1`）。

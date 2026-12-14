# 验收记录 · 心桥 MindBridge

一层一证：本地通过 ≠ 线上通过。每行只写「实际观察到什么」，不写「应该可以工作」。
最近一次发布：action `a1a935d0-45c2-4da0-9e9a-3fdc1da5bc44` · Site `01a208b0-40cb-7275-9c13-73d006d57e88` · 2026-11-23 21:57（本地时区）。

| 层 | 检查项 | 状态 | 目标版本 / 证据 |
| --- | --- | --- | --- |
| 本地 | `tsc --noEmit` + `npm run build` | passed | 构建产物 `dist/` 1.7 MB（index.html + 174.80 kB CSS + 673.30 kB JS），无警告；Node 20.19.5 / Vite 8.0.16 |
| 本地 | Edge Function 断言（`node dev/check.mjs`） | passed | 33 条全通过：同源/校验/限流顺序全在上游之前；护栏命中时上游调用数为 0；目的地固定 `https://api.qoder.com.cn` 且命中路径白名单；`owner_proof` 归属校验；10 个错误码全部落在白名单 |
| 本地 | 界面行为（127.0.0.1:4427 实机点击） | passed | 测评→回信报告（四维 25/25、转介提示+三渠道）、演示回复路径零网络请求、风险词拦截路径零网络请求、老师标签筛选与置顶、看板指标与漏斗、关于页知情同意状态与撤回 |
| 控制面 | 站点后端能力 | passed | `get_site(backend)`：`status: ready`、`capabilities: ["functions","qoder","storage"]`；操作 `01a208b0-9939-7923-b387-dc06920b4a40` 步骤 provision_backend / issue_qoder_pat / sync_secret 均 succeeded |
| 控制面 | Cloud Agents 目的地 | passed | `get_context.runtime.cloudAgents.apiOrigin = https://api.qoder.com.cn`、`configured: true`，与 Function 写死的 origin 一致（FUNCTION.md §6 未核实项 ① 已解决） |
| 控制面 | Function 部署与发布 | passed | `functions[0] = {name:"app", runtime:"edge", database_access:"none", required_secret_names:[], preparation_status:"ready", is_active:true}`、`functionPublicationStatus: "published"`；发布操作 `01a208b0-f711-773f-87d9-47a7176c5347` committed，`published: true` |
| 浏览器 | 已发布站点可访问 | pending | 站点为 `access_mode: private`，未登录时网关回「登录后即可访问」页；本轮自动化浏览器无 Qoder 登录态，无法代填账号 |
| 浏览器 | 真实云端对话（`?action=reply` → `source:"model"`） | pending | `get_function_logs(requests)` 近 1 小时 0 条记录，说明请求被网关挡在 Function 之前，线上链路尚未被真实调用过。复核方法见下 |
| 隔离性 | 跨访客/跨账号会话归属 | pending | 无账号体系下为「持 token 即拥有会话」；伪造 token→403、上游 404→403 已在本地断言，但线上双账号验证需要登录态 |

## 线上复核 5 步（需要站点所有者本人操作，约 2 分钟）

1. 用 Qoder 账号打开 https://mindbridge-zc3cb0sjblg.qoder.zone/ 完成平台登录。
2. 进「被陪伴 · 写信给小桥」，页面顶部服务状态应显示 **已连接云端模型**；若显示「未开启站点后端」，说明凭证未注入，此时前端自动退回演示回复，不是 Function 缺陷。
3. 寄一封普通信（例如「最近一考试就睡不着」）。期待：回信角标为 **AI 生成**、来源 `model`，并拿到 `sessionId`/`token`；首次请求会多花几秒建 Agent/Environment/Session。
4. 再寄一封含风险词的信。期待：立即出现护栏拦截与 12356 / 12355 / 校内心理辅导室入口，且 Function 日志里这条请求没有上游调用。
5. 关掉页面重新打开、在原会话里续写一次。期待：回复内容承接上文而不是重复首轮，且换用别人的 token 时返回 403 语义（前端表现为「无法判断」兜底）。

复核后若要看服务端证据：`get_function_logs(siteId, type:"requests")` 应出现 `POST /functions/v1/app?action=reply`；`type:"output"` 只会有固定安全事件，不含密钥、上游原始错误或学生原文之外的内容。

## 已知取舍（内容方与运维需知）

- 云函数协调器是进程内缓存，不是跨实例锁：极端并发下可能重复创建一个 `MindBridge environment v1`，或把丢失的创建响应投影为 `ai_initialization_conflict`。修复路径是按 `qsites_*` metadata 归并，或换持久协调（见 FUNCTION.md §7.2）。
- 限流 30 次/分钟/IP 为单实例软限流，只挡脚本刷，不是配额保证。
- 中文字体改为 983 字子集（334 KB，`/assets/mb-serif.ttf`）：界面用字保证字形一致，学生手写的生僻字按 `'Noto Serif SC' → 'Songti SC' → serif` 逐级回退到系统宋体。原来的整包 Noto Serif SC 是 14.7 MB，不适合站点直发。
- 打包已剔除模板遗留的死代码与素材（`Paper/Typewriter/Notebook/storage/layout/notebook.css`、`bouquet.png`、`garden.webp`、`leaf.svg`）；打字机械音、信纸纹理与西文斜体展示字仍在用，未删。

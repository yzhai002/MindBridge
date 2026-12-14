// 心桥 MindBridge · Qoder Sites Edge Function 部署入口（ZIP 根，逻辑名 app，runtime edge）。
// 只依赖 Deno 内置能力（fetch / crypto / Deno.env）与本目录内的相对路径模块，
// 不引入 npm: 说明符、不引入第三方包、不使用 TS 路径别名。
import { createHandler } from './app.mjs';

// createHandler() 使用真实运行时装配：
// - 上游目的地写死为 https://api.qoder.com.cn（不接受任何来自请求的 URL）
// - 凭证只在 Function 内通过 Deno.env.get('QODER_PAT') 读取
// - 未配置凭证时 /?action=reply 直接返回 unknown + ai_not_configured，零上游调用
const handler = createHandler();

Deno.serve(handler);

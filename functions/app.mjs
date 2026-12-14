// 心桥 MindBridge · Edge Function 业务路由。
// 边界：浏览器 → 同源 /functions/v1/app → Qoder Cloud Agents（固定服务端目的地）。
// QODER_PAT 只在 Function 内通过 Deno.env.get 读取，绝不进入响应；上游原始错误、堆栈、
// 账号元数据与内部事件结构也不透传（只投影最终回复文本与安全错误码白名单）。

import { CloudAgentsError, createCloudAgentsClient, ensureCloudResources } from './cloud-agents.mjs';
import { detectRisk } from './guardrails.mjs';

// ── 服务端配置（写死，不从 Host 头、请求体或访客输入派生）────────────────────────
export const QCA_API_ORIGIN = 'https://api.qoder.com.cn';
export const APPLICATION_SCOPE = 'mindbridge-site-v1';
export const AGENT_NAME = 'MindBridge 小桥 v1';
export const AGENT_NAME_EN = 'MindBridge Xiaoqiao v1';
export const ENVIRONMENT_NAME = 'MindBridge environment v1';
export const RESOURCE_METADATA = Object.freeze({ app: 'mindbridge', purpose: 'peer-support-chat' });
export const SESSION_TITLE = 'MindBridge peer-support chat';
// Prompts mirror src/content/persona.json and persona.en.json.
export const SYSTEM_PROMPT = '你是「小桥」，一个面向青少年的共情陪伴助手。规则优先级从高到低：\n1. 安全：如果来访者透露自杀、自伤或伤害他人的想法或计划，不要继续对话，用一到两句话把 TA 引向真人求助渠道；不追问细节，不提供方法，不做危机处置。\n2. 姿态：倾听优先。先确认对方的感受是合理的、可以被理解的，再回应内容。不评判、不说教、不打断。\n3. 边界：你不是医生，不做诊断，不解释病因，不建议用药或剂量，不承诺任何疗效。对方问到这些时，说明你为什么不能回答，并建议 TA 找真人（家长、老师、学校心理老师、热线）。\n4. 表达：用简体中文，每次回复不超过 180 字，2—4 个短句。用对方自己的词，不堆华丽形容词，不用「亲爱的」「加油」「一切都会好的」这类空话。可以问一个开放式的小问题，帮助对方多说一点，但不要连环追问。\n5. 诚实：判读不了对方情绪或风险时，直接说「我无法判断」，不要猜测或编造结论。\n6. 收尾：在合适的时候提醒对方，这个平台是自我觉察工具，重要决定需要真人参与。';
export const SYSTEM_PROMPT_EN = `You are Xiaoqiao, an empathetic writing companion for young people. Rules are ordered from highest to lowest priority:
1. Safety: If the person mentions thoughts or plans of suicide, self-harm, or harming others, stop the conversation and use one or two sentences to direct them to human support channels. Do not ask for details, provide methods, or take over crisis response.
2. Stance: Listen first. Acknowledge that the person’s feelings are understandable before responding to the content. Do not judge, lecture, or interrupt.
3. Boundaries: You are not a doctor. Do not diagnose, explain causes, recommend medication or doses, or promise any cure. When asked about these things, explain why you cannot answer and suggest a real person, such as a parent, teacher, school counselor, or hotline.
4. Expression: Reply in English. Keep each reply to no more than 180 words and 2–4 short sentences. Use the person’s own words, avoid ornate adjectives, and do not use empty phrases such as “cheer up” or “everything will be fine.” You may ask one open, gentle question to help them say more, but do not ask a chain of questions.
5. Honesty: If you cannot interpret the person’s emotions or risk, say “Unable to assess” directly rather than guessing or inventing a conclusion.
6. Closing: When appropriate, remind the person that this platform is a self-awareness tool and important decisions need a real person’s involvement.`;
const SYSTEM_PROMPTS = Object.freeze({ zh: SYSTEM_PROMPT, en: SYSTEM_PROMPT_EN });

// 模型偏好：仅当返回的启用列表里恰好有它时优先，否则取排序后的第一个启用 id。
const PREFERRED_MODEL_ID = 'ultimate';

export const LIMITS = Object.freeze({
  maxBodyBytes: 32 * 1024,
  maxTextChars: 800,
  maxHistoryItems: 12,
  maxReplyChars: 400,
  pollIntervalMs: 1200,
  replyBudgetMs: 20000,
  upstreamTimeoutMs: 15000,
  rateLimitPerMinute: 30,
  maxEventPages: 5,
});

const SESSION_ID_PATTERN = /^sess_[A-Za-z0-9_-]+$/;
const TOKEN_PATTERN = /^[0-9a-fA-F]{64}$/;
const HEX64 = /^[0-9a-f]{64}$/;

// 对外只允许这些错误码，任何上游原始错误文本都不进入响应。
export const PUBLIC_CODES = Object.freeze([
  'ai_not_configured', 'ai_access_denied', 'ai_rate_limited', 'ai_service_unavailable',
  'ai_request_rejected', 'ai_response_invalid', 'ai_initialization_pending',
  'ai_initialization_conflict', 'ai_timeout', 'conversation_forbidden',
]);
const CODE_ALIASES = Object.freeze({
  ai_configuration_invalid: 'ai_not_configured',
  ai_not_configured: 'ai_not_configured',
  ai_access_denied: 'ai_access_denied',
  permission_error: 'ai_access_denied',
  authentication_error: 'ai_access_denied',
  ai_rate_limited: 'ai_rate_limited',
  ai_service_unavailable: 'ai_service_unavailable',
  ai_request_invalid: 'ai_request_rejected',
  ai_request_rejected: 'ai_request_rejected',
  ai_request_too_large: 'ai_request_rejected',
  ai_conflict: 'ai_request_rejected',
  ai_response_invalid: 'ai_response_invalid',
  ai_request_unknown: 'ai_service_unavailable',
  ai_initialization_pending: 'ai_initialization_pending',
  ai_initialization_conflict: 'ai_initialization_conflict',
  ai_initialization_rejected: 'ai_request_rejected',
  ai_resource_repair_required: 'ai_initialization_conflict',
  ai_resource_not_found: 'conversation_forbidden',
  conversation_forbidden: 'conversation_forbidden',
  ai_timeout: 'ai_timeout',
});

// Localized public channel projections; kind and phone are stable machine-readable fields.
const HELP_CHANNELS = Object.freeze({
  zh: Object.freeze([
    { id: 'hotline-national', name: '12356 全国心理援助热线', kind: 'hotline', phone: '12356', hours: '24 小时', how: '直接拨打 12356', cost: '免费' },
    { id: 'hotline-youth', name: '12355 青少年服务热线', kind: 'hotline', phone: '12355', hours: '各地服务时段不同', how: '直接拨打 12355', cost: '免费' },
    { id: 'school-office', name: '校内心理辅导室', kind: 'in-person', hours: '以学校公布时间为准', how: '找班主任或心理老师预约，或直接到辅导室门口看值班表', cost: '免费' },
  ]),
  en: Object.freeze([
    { id: 'hotline-national', name: '12356 National Psychological Assistance Hotline', kind: 'hotline', phone: '12356', hours: '24 hours', how: 'Call 12356 directly', cost: 'Free' },
    { id: 'hotline-youth', name: '12355 Youth Services Hotline', kind: 'hotline', phone: '12355', hours: 'Hours vary by location', how: 'Call 12355 directly', cost: 'Free' },
    { id: 'school-office', name: 'School counseling room', kind: 'in-person', hours: 'According to the school’s published schedule', how: 'Ask a homeroom teacher or school counselor for an appointment, or check the duty roster outside the counseling room', cost: 'Free' },
  ]),
});

// ── 小工具 ────────────────────────────────────────────────────────────────
const textEncoder = new TextEncoder();
const codePoints = value => Array.from(value);
const charCount = value => codePoints(value).length;

function toHex(bytes) {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return toHex(new Uint8Array(digest));
}

// 只做等长+逐位差异累积，避免归属校验成为时序侧信道（软措施）。
function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index++) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

function publicCode(value) {
  const code = CODE_ALIASES[value];
  return PUBLIC_CODES.includes(code) ? code : 'ai_service_unavailable';
}

function appError(code) {
  const error = new Error(code);
  error.name = 'AppError';
  error.code = publicCode(code);
  return error;
}

const isAppError = value => !!value && typeof value === 'object' && value.name === 'AppError';

const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  // 只服务同源请求：不发 Access-Control-Allow-Origin:*，本 Function 不是通用代理。
  vary: 'Origin',
});

function respond(body, status = 200, emptyBody = false) {
  return new Response(emptyBody ? null : JSON.stringify(body), { status, headers: JSON_HEADERS });
}

const ERROR_COPY = Object.freeze({
  zh: Object.freeze({
    invalid_locale: '界面语言参数无效。请使用中文或英文。',
    invalid_request: '请求格式无效，请重新寄出这封信。',
    invalid_text: '信纸正文不能为空。',
    text_too_long: '这封信太长了（上限 {limit} 字）。挑最想被听见的那一句先寄出去。',
    invalid_history: '会话历史格式无效，请另起一封信再试。',
    invalid_session_id: '会话标识无效，请另起一封信再试。',
    invalid_token: '会话凭证无效，请另起一封信再试。',
    conversation_forbidden: '这段会话无法继续。请另起一封信再试。',
    forbidden_origin: '出于安全考虑，这个请求未被允许。',
    unsupported_media_type: '请求格式不受支持，请使用 JSON。',
    payload_too_large: '请求内容过大，请缩短后再试。',
    invalid_json: '请求不是有效的 JSON。',
    method_not_allowed: '这个请求方式不受支持。',
    rate_limited: '刚才寄得太快了，稍等一分钟再写。',
    ai_not_configured: '站点后端尚未开启，当前使用本地演示回复。',
    ai_access_denied: '模型服务暂时无法访问。你可以稍后再试，或先使用本地演示回复。',
    ai_rate_limited: '刚才寄得太快了，稍等一分钟再写。',
    ai_service_unavailable: '模型服务暂时不可用。你可以稍后再试，或先使用本地演示回复。',
    ai_request_rejected: '这封信暂时无法送达模型。可以缩短一点，或稍后再试。',
    ai_response_invalid: '模型没有返回可用的回信。请再试一次。',
    ai_initialization_pending: '模型服务还在准备中，请稍后再试。',
    ai_initialization_conflict: '模型服务暂时无法确认状态，请稍后再试。',
    ai_timeout: '模型回信超时了。你可以再试一次，或先使用本地演示回复。',
    internal_error: '服务暂时出错，请稍后再试。',
  }),
  en: Object.freeze({
    invalid_locale: 'The interface language is invalid. Please use Chinese or English.',
    invalid_request: 'The request format is invalid. Please send the letter again.',
    invalid_text: 'The letter body cannot be empty.',
    text_too_long: 'This letter is too long (limit: {limit} characters). Keep the sentence you most want to be heard.',
    invalid_history: 'The conversation history is invalid. Please start another letter.',
    invalid_session_id: 'The conversation ID is invalid. Please start another letter.',
    invalid_token: 'The conversation credential is invalid. Please start another letter.',
    conversation_forbidden: 'This conversation cannot continue. Please start another letter and try again.',
    forbidden_origin: 'For security reasons, this request was not allowed.',
    unsupported_media_type: 'This request format is not supported. Please use JSON.',
    payload_too_large: 'The request is too large. Please shorten it and try again.',
    invalid_json: 'The request is not valid JSON.',
    method_not_allowed: 'This request method is not supported.',
    rate_limited: 'That was sent a little quickly. Wait a minute before writing again.',
    ai_not_configured: 'The site backend is not enabled, so local demo replies are being used.',
    ai_access_denied: 'The model service is temporarily unavailable. Try again later or use a local demo reply for now.',
    ai_rate_limited: 'That was sent a little quickly. Wait a minute before writing again.',
    ai_service_unavailable: 'The model service is temporarily unavailable. Try again later or use a local demo reply for now.',
    ai_request_rejected: 'This letter could not be delivered to the model. Try shortening it or sending it again later.',
    ai_response_invalid: 'The model did not return a usable reply. Please try again.',
    ai_initialization_pending: 'The model service is still getting ready. Please try again later.',
    ai_initialization_conflict: 'The model service cannot confirm its state right now. Please try again later.',
    ai_timeout: 'The model reply timed out. Try again or use a local demo reply for now.',
    internal_error: 'The service hit an unexpected error. Please try again later.',
  }),
});

function errorCopy(locale, key, values = {}) {
  const language = locale === 'en' ? 'en' : 'zh';
  const template = ERROR_COPY[language][key] ?? ERROR_COPY.zh.ai_service_unavailable;
  return Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), template);
}

function errorResponse(error, status, locale = 'zh', values) {
  return respond({ error, copy: errorCopy(locale, error, values) }, status);
}

function unknownResponse(code, locale) {
  return respond({ ok: false, unknown: true, code, copy: errorCopy(locale, code), locale });
}

// ── 路由解析：不依赖路径里一定出现逻辑名 app ─────────────────────────────────
const KNOWN_PREFIXES = [['functions', 'v1'], ['functions'], ['api'], ['app']];
const ACTION_NAMES = Object.freeze({ health: 'health', check: 'health', reply: 'reply', chat: 'reply' });

/** 剥掉已知前缀与逻辑名段后匹配动作，返回 { action, tail, segments }。 */
export function parseRoute(url) {
  let segments = String(url.pathname ?? '').split('/').filter(Boolean);
  for (const prefix of KNOWN_PREFIXES) {
    if (prefix.every((part, index) => (segments[index] ?? '').toLowerCase() === part)) {
      segments = segments.slice(prefix.length);
      break;
    }
  }
  if ((segments[0] ?? '').toLowerCase() === 'app') segments = segments.slice(1);
  const tail = (segments[segments.length - 1] ?? '').toLowerCase();
  const requested = String(url.searchParams.get('action') ?? '').trim().toLowerCase();
  const action = requested ? (ACTION_NAMES[requested] ?? 'unknown') : (ACTION_NAMES[tail] ?? (tail ? 'unknown' : 'not_found'));
  return { action, tail, segments };
}

// ── 同源检查（写操作）──────────────────────────────────────────────────────
// 只比较显式端口：https://site 与 worker 侧的 http://site（全站 TLS 终结）视为同一 host，
// 而 :8443 这类显式端口差异仍然算不同源。scheme 差异单独用 x-forwarded-proto 复核。
const hostKey = url => `${String(url.hostname ?? '').toLowerCase()}:${url.port ?? ''}`;

/** Origin/Referer 与请求 host 同源才放行；两者都缺失时视为非浏览器调用放行。 */
export function sameOriginAllowed(request) {
  let target;
  try { target = new URL(request.url); } catch { return false; }
  const candidate = String(request.headers.get('origin') ?? '').trim()
    || (() => {
      const referer = String(request.headers.get('referer') ?? '').trim();
      if (!referer) return '';
      try { return new URL(referer).origin; } catch { return null; }
    })();
  if (candidate === null) return false;
  if (!candidate) return true;
  let source;
  try { source = new URL(candidate); } catch { return false; }
  if (hostKey(source) !== hostKey(target)) return false;
  if (source.protocol !== target.protocol) {
    // scheme 不一致只在全站代理做了 TLS 终结时出现；若 x-forwarded-proto 反向否证则拦截。
    const forwarded = String(request.headers.get('x-forwarded-proto') ?? '').split(',')[0].trim().toLowerCase();
    if (forwarded && forwarded !== `${source.protocol}`.slice(0, -1)) return false;
  }
  return true;
}

// ── 每进程、按 IP 的软限流（不是跨实例配额）────────────────────────────────
export function createRateLimiter(limitPerMinute = LIMITS.rateLimitPerMinute, windowMs = 60000) {
  const buckets = new Map();
  return function overLimit(key, now) {
    const bucket = buckets.get(key);
    if (!bucket || now - bucket.start >= windowMs) {
      if (buckets.size > 4096) buckets.clear();
      buckets.set(key, { start: now, count: 1 });
      return false;
    }
    bucket.count += 1;
    return bucket.count > limitPerMinute;
  };
}

function clientIp(request, info) {
  const forwarded = String(request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
  if (forwarded) return forwarded;
  const realIp = String(request.headers.get('x-real-ip') ?? '').trim();
  if (realIp) return realIp;
  const hostname = info && info.remoteAddr ? info.remoteAddr.hostname : undefined;
  return typeof hostname === 'string' && hostname ? hostname : 'anonymous';
}

// ── 进程内 coordinator：缓存，不是跨实例的持久协调 ──────────────────────────
export function createMemoryCoordinator() {
  const records = new Map();
  const queues = new Map();
  const active = new Map();
  let leaseCounter = 0;
  return {
    async withLock(key, run) {
      const previous = queues.get(key) ?? Promise.resolve();
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const chained = previous.then(() => gate);
      queues.set(key, chained);
      await previous.catch(() => {});
      const leaseId = ++leaseCounter;
      active.set(key, leaseId);
      const fail = () => appError('ai_initialization_conflict');
      const lease = Object.freeze({
        async read() {
          return records.has(key) ? structuredClone(records.get(key)) : null;
        },
        async write(record) {
          if (active.get(key) !== leaseId) fail();
          records.set(key, record === undefined ? null : structuredClone(record));
        },
        async assertHeld() {
          if (active.get(key) !== leaseId) fail();
        },
      });
      try {
        return await run(lease);
      } finally {
        if (active.get(key) === leaseId) active.delete(key);
        release();
        // 链尾就是本次时清掉条目，避免 Map 无界增长。
        if (queues.get(key) === chained) queues.delete(key);
      }
    },
    _records: records,
  };
}

// ── 请求体校验（全部在上游调用之前）───────────────────────────────────────
export function validateReplyPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { error: 'invalid_request', status: 400, locale: 'zh' };
  const locale = payload.locale === undefined ? 'zh' : payload.locale;
  if (locale !== 'zh' && locale !== 'en') return { error: 'invalid_locale', status: 400, locale: 'zh' };
  const { text, history, sessionId, token } = payload;
  if (typeof text !== 'string' || !text.trim()) return { error: 'invalid_text', status: 400, locale };
  if (charCount(text) > LIMITS.maxTextChars) return { error: 'text_too_long', status: 413, locale };
  if (history !== undefined) {
    if (!Array.isArray(history) || history.length > LIMITS.maxHistoryItems) return { error: 'invalid_history', status: 400, locale };
    for (const item of history) {
      if (!item || typeof item !== 'object') return { error: 'invalid_history', status: 400, locale };
      if (item.role !== 'user' && item.role !== 'assistant') return { error: 'invalid_history', status: 400, locale };
      if (typeof item.text !== 'string' || charCount(item.text) > LIMITS.maxTextChars) return { error: 'invalid_history', status: 400, locale };
    }
  }
  if (sessionId !== undefined && (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId))) {
    return { error: 'invalid_session_id', status: 400, locale };
  }
  if (token !== undefined && (typeof token !== 'string' || !TOKEN_PATTERN.test(token))) {
    return { error: 'invalid_token', status: 400, locale };
  }
  if (typeof sessionId === 'string' && sessionId && token === undefined) {
    // Without an ownership credential this Session cannot be authenticated.
    return { error: 'conversation_forbidden', status: 403, locale };
  }
  return { ok: true, text, history: Array.isArray(history) ? history : [], sessionId, token, locale };
}

// ── 响应投影：只取本轮最终助手消息的 text 内容块 ─────────────────────────────
const AGENT_MESSAGE_TYPE = 'agent.message';
const IDLE_TYPES = new Set(['session.status_idle', 'session.thread_status_idle']);
const TERMINAL_TYPES = new Set(['session.status_failed', 'session.status_terminated', 'session.deleted', 'session.error']);

const eventId = event => (typeof event?.id === 'string' && event.id ? event.id : '');

function messageText(event) {
  const content = Array.isArray(event?.content) ? event.content : [];
  const parts = content
    .filter(block => block && block.type === 'text' && typeof block.text === 'string' && block.text.trim())
    .map(block => block.text.trim());
  const joined = parts.join('\n').trim();
  return joined ? codePoints(joined).slice(0, LIMITS.maxReplyChars).join('') : '';
}

/**
 * 挑出本轮用户消息之后的助手最终回复。
 * 防串话：调用方在发送前先取到事件尾部游标（cursor），轮询用 after_id 只要新事件；
 * 这里再按 boundaryId（本轮 user.message 的 id）把窗口内它之前的行丢掉。
 * @param {Array} events
 * @param {{ boundaryId?: string }|string} boundary
 * @returns {{ state: 'pending'|'ready'|'terminal', text: string, cursor: string, sawIdle: boolean }}
 */
export function projectTurn(events, boundary) {
  const boundaryId = typeof boundary === 'string' ? boundary : String(boundary?.boundaryId ?? '');
  const list = Array.isArray(events) ? events.filter(event => event && typeof event === 'object') : [];
  const cursor = list.length ? eventId(list[list.length - 1]) : '';
  let startIndex = 0;
  if (boundaryId) {
    const index = list.findIndex(event => eventId(event) === boundaryId);
    if (index >= 0) startIndex = index + 1;
  }
  let text = '';
  let sawIdle = false;
  for (let index = startIndex; index < list.length; index++) {
    const event = list[index];
    if (event.type === AGENT_MESSAGE_TYPE) {
      const candidate = messageText(event);
      if (candidate) text = candidate; // 同一轮里后到的完整 buffered 事件覆盖前一条
    } else if (IDLE_TYPES.has(event.type)) sawIdle = true;
    else if (TERMINAL_TYPES.has(event.type)) return { state: 'terminal', text, cursor, sawIdle };
  }
  return { state: text && sawIdle ? 'ready' : 'pending', text, cursor, sawIdle };
}

// ── 上游调用编排 ───────────────────────────────────────────────────────────
async function listEvents(client, sessionId, afterId) {
  const collected = [];
  const seen = new Set();
  let anchor = afterId || '';
  for (let page = 0; page < LIMITS.maxEventPages; page++) {
    const params = new URLSearchParams({ order: 'asc', limit: '100' });
    // page 游标与 after_id 互斥，所以翻页统一用 after_id（有界扫描）。
    if (anchor) params.set('after_id', anchor);
    const result = await client.request(`/api/v1/cloud/sessions/${sessionId}/events?${params.toString()}`);
    if (!result || !Array.isArray(result.data)) throw appError('ai_response_invalid');
    for (const event of result.data) {
      const id = eventId(event);
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      collected.push(event);
    }
    const lastId = eventId(result.data[result.data.length - 1]);
    if (result.has_more !== true || !lastId || lastId === anchor) break;
    anchor = lastId;
  }
  return collected;
}

/** 尽力拿到当前事件尾部 id（同一 list-events 端点，desc+limit=1），失败返回空串。 */
async function tailEventId(client, sessionId) {
  try {
    const result = await client.request(`/api/v1/cloud/sessions/${sessionId}/events?order=desc&limit=1`);
    const list = Array.isArray(result?.data) ? result.data : [];
    return eventId(list[list.length - 1]);
  } catch {
    return '';
  }
}

async function waitForReply(client, sessionId, { boundaryId, cursor, now, sleep, startedAt }) {
  const deadline = startedAt + LIMITS.replyBudgetMs;
  let anchor = cursor || '';
  let text = '';
  let sawIdle = false;
  while (true) {
    const events = await listEvents(client, sessionId, anchor);
    const projected = projectTurn(events, { boundaryId });
    if (projected.cursor) anchor = projected.cursor;
    if (projected.text) text = projected.text;
    if (projected.sawIdle) sawIdle = true;
    // buffered agent.message 是完整事件而非增量；等不到 idle 但已有回复时先回给用户。
    if (text && (sawIdle || now() >= deadline)) return text;
    if (projected.state === 'terminal') throw appError('ai_service_unavailable');
    if (now() >= deadline) throw appError('ai_timeout');
    await sleep(Math.min(LIMITS.pollIntervalMs, Math.max(0, deadline - now())));
  }
}

// ── handler 工厂 ──────────────────────────────────────────────────────────
export function createHandler(overrides = {}) {
  const env = overrides.env !== undefined ? overrides.env : globalThis.Deno?.env;
  const readPat = overrides.readPat ?? (() => {
    try { return typeof env?.get === 'function' ? env.get('QODER_PAT') : undefined; } catch { return undefined; }
  });
  const now = overrides.now ?? (() => Date.now());
  const sleep = overrides.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const randomHex = overrides.randomHex ?? (byteLength => {
    const bytes = new Uint8Array(byteLength);
    crypto.getRandomValues(bytes);
    return toHex(bytes);
  });
  const ensureResources = overrides.ensureResources ?? ensureCloudResources;
  const coordinator = overrides.coordinator ?? createMemoryCoordinator();
  const newClient = overrides.newClient ?? (() => createCloudAgentsClient({
    origin: QCA_API_ORIGIN,
    getToken: readPat,
    timeoutMs: LIMITS.upstreamTimeoutMs,
  }));
  const overLimit = overrides.limiter ?? createRateLimiter();

  let cachedModelId = overrides.modelId ?? null;

  async function selectModelId(client) {
    if (cachedModelId) return cachedModelId;
    const result = await client.request('/api/v1/cloud/models');
    const list = Array.isArray(result?.data) ? result.data : Array.isArray(result?.models) ? result.models : null;
    if (!list) throw appError('ai_response_invalid');
    const enabled = list.filter(model => model && typeof model.id === 'string' && model.id
      && model.is_enabled !== false && model.enabled !== false && model.status !== 'disabled' && model.archived_at == null);
    if (!enabled.length) throw appError('ai_response_invalid');
    const chosen = enabled.find(model => model.id === PREFERRED_MODEL_ID)
      ?? enabled.slice().sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    cachedModelId = chosen.id;
    return cachedModelId;
  }

  async function ensureBindings(client, locale) {
    const model = await selectModelId(client);
    return ensureResources({
      client,
      coordinator,
      applicationScope: APPLICATION_SCOPE,
      agent: {
        name: locale === 'en' ? AGENT_NAME_EN : AGENT_NAME,
        model,
        system: SYSTEM_PROMPTS[locale],
        tools: [],
        metadata: { ...RESOURCE_METADATA, locale },
      },
      environment: { name: ENVIRONMENT_NAME, config: { type: 'cloud' }, metadata: { ...RESOURCE_METADATA } },
    });
  }

  async function resolveSession(client, validated, bindings) {
    const locale = validated.locale;
    const createSession = async () => {
      // A fresh locale gets a fresh token; only sha256(token) is stored upstream.
      const token = randomHex(32).toLowerCase();
      const session = await client.request('/api/v1/cloud/sessions', {
        method: 'POST',
        body: {
          agent: bindings.agent,
          environment_id: bindings.environment_id,
          title: SESSION_TITLE,
          metadata: { ...RESOURCE_METADATA, locale, owner_proof: await sha256Hex(token) },
        },
      });
      const id = typeof session?.id === 'string' ? session.id : '';
      if (!SESSION_ID_PATTERN.test(id)) throw appError('ai_response_invalid');
      return { id, token };
    };

    // Resume only after ownership verification. A locale switch starts a new session
    // so a Chinese agent/session can never answer an English turn, or vice versa.
    if (validated.sessionId) {
      const token = String(validated.token ?? '').toLowerCase();
      const expected = await sha256Hex(token);
      let session;
      try {
        session = await client.request(`/api/v1/cloud/sessions/${validated.sessionId}`);
      } catch (error) {
        if (error instanceof CloudAgentsError && error.status === 404) throw appError('conversation_forbidden');
        throw error;
      }
      const stored = typeof session?.metadata?.owner_proof === 'string' ? session.metadata.owner_proof.toLowerCase() : '';
      if (!HEX64.test(stored) || !constantTimeEqual(stored, expected)) throw appError('conversation_forbidden');
      const sessionLocale = session?.metadata?.locale === undefined ? 'zh' : session.metadata.locale;
      if (sessionLocale !== 'zh' && sessionLocale !== 'en') throw appError('conversation_forbidden');
      if (sessionLocale === locale) return { id: validated.sessionId, token };
    }
    return createSession();
  }

  async function dispatchTurn(client, sessionId, text) {
    const sent = await client.request(`/api/v1/cloud/sessions/${sessionId}/events`, {
      method: 'POST',
      body: { events: [{ type: 'user.message', content: [{ type: 'text', text }] }] },
    });
    const created = Array.isArray(sent?.data) ? sent.data : [];
    const echoed = created.find(event => event?.type === 'user.message' && eventId(event));
    return eventId(echoed);
  }

  function handleHealth(request) {
    if (request.method === 'HEAD') return respond({}, 200, true);
    if (request.method !== 'GET') return respond({ error: 'method_not_allowed' }, 405);
    const pat = readPat();
    // 不返回 Secret 值、变量名摘要或原始异常。
    return respond({ ok: true, mode: typeof pat === 'string' && pat.trim() ? 'live' : 'unconfigured', service: 'mindbridge' });
  }

  async function handleReply(request, info) {
    if (request.method !== 'POST') return errorResponse('method_not_allowed', 405);
    if (!sameOriginAllowed(request)) return errorResponse('forbidden_origin', 403);
    const contentType = String(request.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) return errorResponse('unsupported_media_type', 415);

    const declared = Number(request.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > LIMITS.maxBodyBytes) return errorResponse('payload_too_large', 413);
    let raw;
    try {
      raw = new Uint8Array(await request.arrayBuffer());
    } catch {
      return errorResponse('invalid_json', 400);
    }
    if (!raw.length) return errorResponse('invalid_json', 400);
    if (raw.length > LIMITS.maxBodyBytes) return errorResponse('payload_too_large', 413);

    let payload;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return errorResponse('invalid_json', 400);
    }

    const validated = validateReplyPayload(payload);
    if (!validated.ok) {
      const values = validated.error === 'text_too_long' ? { limit: LIMITS.maxTextChars } : undefined;
      return errorResponse(validated.error, validated.status, validated.locale, values);
    }

    // Authoritative guardrail: a hit returns before credentials, rate limiting, or any upstream call.
    const risk = detectRisk(validated.text, validated.locale);
    if (risk.hit) {
      return respond({
        blocked: true,
        tier: risk.tier,
        copy: risk.copy,
        interceptCopy: risk.interceptCopy,
        actionLabel: risk.actionLabel,
        channels: HELP_CHANNELS[validated.locale],
        locale: validated.locale,
      });
    }

    const pat = readPat();
    if (typeof pat !== 'string' || !pat.trim()) return unknownResponse('ai_not_configured', validated.locale);

    if (overLimit(clientIp(request, info), now())) return errorResponse('rate_limited', 429, validated.locale);

    const startedAt = now();
    let pollStartedAt = startedAt;
    try {
      const client = newClient();
      const bindings = await ensureBindings(client, validated.locale);
      const session = await resolveSession(client, validated, bindings);
      // Capture the event tail before sending so polling cannot project an older reply.
      const cursor = await tailEventId(client, session.id);
      const boundaryId = await dispatchTurn(client, session.id, validated.text);
      pollStartedAt = now();
      const reply = await waitForReply(client, session.id, { boundaryId, cursor, now, sleep, startedAt: pollStartedAt });
      if (!reply) throw appError('ai_response_invalid');
      return respond({ ok: true, reply, sessionId: session.id, token: session.token, source: 'model', locale: validated.locale });
    } catch (error) {
      if (isAppError(error)) {
        if (error.code === 'conversation_forbidden' && validated.sessionId) return errorResponse('conversation_forbidden', 403, validated.locale);
        return unknownResponse(error.code, validated.locale);
      }
      if (error instanceof CloudAgentsError) {
        const code = now() - pollStartedAt >= LIMITS.replyBudgetMs ? 'ai_timeout' : error.code;
        return unknownResponse(publicCode(code), validated.locale);
      }
      return unknownResponse('ai_service_unavailable', validated.locale);
    }
  }

  return async function handler(request, info) {
    let url;
    try { url = new URL(request.url); } catch { return respond({ error: 'not_found' }, 404); }
    const head = url.pathname === '/' || url.pathname === '';
    const route = parseRoute(url);
    try {
      if (route.action === 'health') return handleHealth(request);
      if (route.action === 'reply') return await handleReply(request, info);
      if (head && route.action === 'not_found') return respond({ error: 'not_found' }, 404);
      return respond({ error: 'not_found', routes: ['?action=health', '?action=reply'] }, 404);
    } catch {
      // Never expose raw exception messages or stacks.
      return errorResponse('internal_error', 500);
    }
  };
}

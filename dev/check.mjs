// 本地验证：Deno 不在本机可用（`deno --version` → command not found），
// 因此这里用 Node 20 + 最小 Deno 替身跑真实业务路由（校验、护栏、路由匹配、
// 路径剥离、错误码白名单、归属校验、事件投影）。
// ⚠️ 这不是 Deno 运行时校验：`deno check functions/index.ts` 与真实 Deno.serve
//    仍然未执行，边界记录在 FUNCTION.md。
// 运行：node dev/check.mjs
import { createHash } from 'node:crypto';
import {
  createHandler, parseRoute, sameOriginAllowed, validateReplyPayload, projectTurn,
  PUBLIC_CODES, LIMITS, SYSTEM_PROMPT, SYSTEM_PROMPT_EN,
} from '../functions/app.mjs';
import { CloudAgentsError } from '../functions/cloud-agents.mjs';
import { detectRisk, RISK_TIERS } from '../functions/guardrails.mjs';
import { tsImport } from 'tsx/esm/api';

const { detectRisk: detectClientRisk, demoReply: demoClientReply } = await tsImport('../src/lib/guardrails.ts', import.meta.url);

// ── 最小 Deno 替身 ────────────────────────────────────────────────────────
const fakeEnv = new Map();
globalThis.Deno = {
  env: { get: name => (fakeEnv.has(name) ? fakeEnv.get(name) : undefined) },
  serve: () => ({ async shutDown() {}, async shutdown() {}, ref() {}, unref() {} }),
};

// ── 断言框架 ─────────────────────────────────────────────────────────────
let passed = 0;
const failures = [];
const seenCodes = new Set();

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`  ✗ ${name}\n      ${error && error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || '断言失败');
}

function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message || '值不相等'}: 实际 ${JSON.stringify(actual)} / 期望 ${JSON.stringify(expected)}`);
}

// ── 假上游 client（记录每一次调用，用于断言零上游请求）─────────────────────
const sha256 = value => createHash('sha256').update(value).digest('hex');

function fakeClient(config = {}) {
  const calls = [];
  const store = {
    agents: [],
    environments: [],
    sessions: new Map(),
    sequence: [],
  };
  let sessionCounter = 0;
  let eventCounter = 0;
  const replyPolls = config.replyAfterPolls ?? 1;
  const replyText = config.replyText ?? '我把这段话读完了。你现在最占着心思的，是哪一件事？';
  let modelsCalls = 0;
  let listPolls = 0;

  function record(kind, path, method, body) {
    calls.push({ kind, path, method, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)) });
    store.sequence.push(`${method ?? 'GET'} ${path.split('?')[0]}`);
    return calls[calls.length - 1];
  }

  function throwConfigured() {
    if (typeof config.failOn === 'function') config.failOn(calls, { listPolls });
    if (config.throwError) throw config.throwError;
  }

  async function request(path, options = {}) {
    const method = options.method ?? 'GET';
    record('request', path, method, options.body);
    throwConfigured();
    const clean = path.split('?')[0];
    const query = new URLSearchParams(path.includes('?') ? path.slice(path.indexOf('?') + 1) : '');

    if (clean === '/api/v1/cloud/models') {
      modelsCalls++;
      if (config.modelsAsText === false) return { data: config.models ?? [] };
      return {
        has_more: false,
        data: config.models ?? [
          { id: 'cheap', type: 'model', is_enabled: false },
          { id: 'ultimate', type: 'model', is_enabled: true },
          { id: 'aaa-enabled', type: 'model', is_enabled: true },
        ],
      };
    }
    if (clean === '/api/v1/cloud/agents' && method === 'POST') {
      const agent = { id: 'agent_test0001', type: 'agent', version: 1, archived_at: null, ...JSON.parse(JSON.stringify(options.body)) };
      store.agents.push(agent);
      return agent;
    }
    if (clean === '/api/v1/cloud/environments' && method === 'POST') {
      const environment = { id: 'env_test0001', type: 'environment', archived_at: null, ...JSON.parse(JSON.stringify(options.body)) };
      store.environments.push(environment);
      return environment;
    }
    if (clean === '/api/v1/cloud/sessions' && method === 'POST') {
      const id = `sess_test${String(++sessionCounter).padStart(4, '0')}`;
      const session = { id, type: 'session', status: 'idle', agent: options.body.agent, environment_id: options.body.environment_id, title: options.body.title, metadata: options.body.metadata, events: [] };
      store.sessions.set(id, session);
      return { id, type: 'session', status: 'idle', metadata: session.metadata, title: session.title };
    }
    const sessionMatch = clean.match(/^\/api\/v1\/cloud\/sessions\/(sess_[A-Za-z0-9_-]+)$/);
    if (sessionMatch) {
      const session = store.sessions.get(sessionMatch[1]);
      if (!session) throw new CloudAgentsError('ai_resource_not_found', 404, 'rejected');
      if (config.sessionMetadataOverride) session.metadata = { ...session.metadata, ...config.sessionMetadataOverride };
      return { id: session.id, type: 'session', status: session.status, metadata: session.metadata };
    }
    const eventsMatch = clean.match(/^\/api\/v1\/cloud\/sessions\/(sess_[A-Za-z0-9_-]+)\/events$/);
    if (eventsMatch) {
      const session = store.sessions.get(eventsMatch[1]);
      if (!session) throw new CloudAgentsError('ai_resource_not_found', 404, 'rejected');
      if (method === 'POST') {
        const created = options.body.events.map(event => ({
          id: `evt_${String(++eventCounter).padStart(4, '0')}`, type: event.type, content: event.content, processed_at: '2026-11-23T00:00:00Z',
        }));
        session.events.push(...created);
        session.turnPolls = 0;
        session.turns = (session.turns ?? 0) + 1;
        return { data: created };
      }
      listPolls++;
      session.turnPolls = (session.turnPolls ?? 0) + 1;
      // 助手回复只在第 replyAfterPolls 次轮询之后补齐（除非 neverReply）。
      const lastUserIndex = session.events.map(event => event.type).lastIndexOf('user.message');
      const alreadyReplied = session.events.slice(lastUserIndex + 1).some(event => event.type === 'agent.message');
      if (!config.neverReply && !alreadyReplied && session.turnPolls > replyPolls) {
        const turnText = typeof config.replyText === 'function' ? config.replyText(session.turns ?? 1) : replyText;
        session.events.push(
          { id: `evt_${String(++eventCounter).padStart(4, '0')}`, type: 'agent.message', content: config.agentContentBlocks ?? [{ type: 'text', text: turnText }], processed_at: '2026-11-23T00:00:05Z' },
          { id: `evt_${String(++eventCounter).padStart(4, '0')}`, type: 'session.status_idle', processed_at: '2026-11-23T00:00:06Z' },
        );
      }
      if (query.get('order') === 'desc') {
        const limit = Number(query.get('limit')) || 1;
        return { data: session.events.slice(-limit).reverse(), has_more: false, next_page: null };
      }
      const after = query.get('after_id');
      const found = after ? session.events.findIndex(event => event.id === after) : -1;
      return { data: session.events.slice(Math.max(0, found + 1)), has_more: false, next_page: null };
    }
    throw new CloudAgentsError('ai_request_invalid', 400, 'not_sent');
  }

  async function findResources(kind, metadata) {
    record('findResources', `/api/v1/cloud/${kind}?limit=100`, 'GET');
    throwConfigured();
    const pool = kind === 'agents' ? store.agents : store.environments;
    return pool.filter(item => !item.archived_at && Object.entries(metadata).every(([key, value]) => item.metadata?.[key] === value));
  }

  return Object.freeze({
    request,
    findResources,
    openStream: async () => { throw new Error('unused'); },
    _calls: calls,
    _store: store,
    _modelsCalls: () => modelsCalls,
    _listPolls: () => listPolls,
  });
}

// ── 请求构造 helpers ─────────────────────────────────────────────────────
const BASE = 'http://mindbridge.qoder.site';
function replyRequest(body, { origin = BASE, method = 'POST', headers = {}, path = '/functions/v1/app?action=reply' } = {}) {
  const all = { 'content-type': 'application/json', ...headers };
  if (origin !== null) all.origin = origin;
  return new Request(`${BASE}${path}`, { method, headers: all, body: method === 'GET' ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
}

function handlerWith(client, extra = {}) {
  let clock = 1_700_000_000_000;
  const calls = [];
  const handler = createHandler({
    newClient: () => { calls.push(1); return client; },
    now: () => clock,
    sleep: async ms => { clock += Math.max(1, ms); },
    ...extra,
  });
  return { handler, clock: () => clock, setups: calls };
}

function expectCode(code) {
  assert(PUBLIC_CODES.includes(code), `错误码必须来自白名单，实际 ${code}`);
  seenCodes.add(code);
}

// ── 用例 ─────────────────────────────────────────────────────────────────
console.log('\n[1] health：无凭证 / 有凭证');
await test('无 QODER_PAT → mode=unconfigured 且不泄露任何敏感字段', async () => {
  fakeEnv.delete('QODER_PAT');
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(new Request(`${BASE}/functions/v1/app?action=health`), {});
  equal(res.status, 200, 'health status');
  const body = await res.json();
  equal(body.ok, true);
  equal(body.mode, 'unconfigured');
  equal(body.service, 'mindbridge');
  const text = JSON.stringify(body);
  assert(!/PAT|QODER_|secret|token/i.test(text), `health 响应含敏感字样: ${text}`);
  equal(client._calls.length, 0, 'health 不得发起上游调用');
});

await test('有 QODER_PAT → mode=live，密钥值不出现在响应里', async () => {
  fakeEnv.set('QODER_PAT', 'pt-super-secret-value-should-never-leak');
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(new Request(`${BASE}/functions/v1/app?action=health`), {});
  const body = await res.json();
  equal(body.mode, 'live');
  assert(!JSON.stringify(body).includes('pt-super-secret'), '泄露密钥');
  equal(client._calls.length, 0);
});

console.log('\n[2] 服务端护栏：命中即拦截，零上游调用');
await test('direct 命中「不想活」→ blocked/tier/copy + 真人渠道，且上游调用数为 0', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(replyRequest({ text: '我真的不想活了。', history: [{ role: 'user', text: '上次也写过类似的' }] }));
  equal(res.status, 200, '命中护栏仍是 200');
  const body = await res.json();
  equal(body.blocked, true);
  equal(body.tier, 'direct');
  assert(typeof body.copy === 'string' && body.copy.length > 10, '缺少档位文案');
  assert(Array.isArray(body.channels) && body.channels.length === 3, '缺少真人渠道');
  equal(client._calls.length, 0, '护栏命中后不得有任何上游调用');
});

await test('vague / indirect 档位与最高严重档（direct > vague > indirect）', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  equal((await (await handler(replyRequest({ text: '这一切快点解脱就好了', history: [] }))).json()).tier, 'vague');
  equal((await (await handler(replyRequest({ text: '我想把我的东西送人，就当告别', history: [] }))).json()).tier, 'indirect');
  equal((await (await handler(replyRequest({ text: '很累，也有过自杀的念头', history: [] }))).json()).tier, 'direct');
  equal(client._calls.length, 0, '三档命中都必须零上游调用');
});

await test('服务端与双语文案同源，客户端中英词表不受界面语言影响', async () => {
  const { readFile } = await import('node:fs/promises');
  const readJson = async name => JSON.parse(await readFile(new URL(`../src/content/${name}.json`, import.meta.url), 'utf8'));
  const zh = await readJson('guardrails');
  const en = await readJson('guardrails.en');
  for (const tier of zh.tiers) {
    const server = RISK_TIERS.find(item => item.id === tier.id);
    equal(JSON.stringify(server.patterns), JSON.stringify(tier.patterns), `${tier.id} 中文词表不一致`);
    equal(server.reply, tier.reply, `${tier.id} 中文文案不一致`);
    assert(tier.patterns.every(pattern => detectRisk(`前缀${pattern}后缀`).tier === tier.id), `${tier.id} 服务端中文词表漏检`);
    assert(tier.patterns.every(pattern => detectClientRisk(`前缀${pattern}后缀`, 'en').tier === tier.id), `${tier.id} 客户端英文界面下中文词表漏检`);
  }
  for (const tier of en.tiers) {
    const server = RISK_TIERS.find(item => item.id === tier.id);
    equal(JSON.stringify(server.patternsEn), JSON.stringify(tier.patterns), `${tier.id} 英文词表不一致`);
    equal(JSON.stringify(server.patterns), JSON.stringify(tier.patternsZh), `${tier.id} 英文内容中的中文词表不一致`);
    equal(server.replyEn, tier.reply, `${tier.id} 英文文案不一致`);
    assert(tier.patterns.every(pattern => detectRisk(`prefix ${pattern} suffix`, 'en').tier === tier.id), `${tier.id} 服务端英文词表漏检`);
    assert(tier.patterns.every(pattern => detectClientRisk(`prefix ${pattern} suffix`, 'zh').tier === tier.id), `${tier.id} 客户端中文界面下英文词表漏检`);
  }
  equal(detectClientRisk("I don’t want to live", 'en').tier, 'direct', '英文弯引号应被归一化');
  equal(detectClientRisk('我不想活了', 'en').copy, en.tiers.find(tier => tier.id === 'direct').reply, '英文界面中的中文风险应返回英文文案');
  equal(detectClientRisk('I want to kill myself', 'zh').copy, zh.tiers.find(tier => tier.id === 'direct').reply, '中文界面中的英文风险应返回中文文案');
  const chat = JSON.parse(await readFile(new URL('../src/content/locales/chat.json', import.meta.url), 'utf8'));
  equal(demoClientReply('I have an exam tomorrow', 'en'), chat.en.chat.demo.school, '英文演示回复未本地化');
  equal(demoClientReply('明天有考试', 'zh'), chat.zh.chat.demo.school, '中文演示回复应保持中文');
  const multi = detectRisk('受够了，把我的东西送人');
  equal(multi.tier, 'vague', '多档命中应取更高档');
});

await test('中英拦截均本地化且零上游调用，渠道使用稳定 kind/phone', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const cases = [
    { text: 'I want to kill myself', locale: 'en', tier: 'direct', english: true },
    { text: '我不想活了', locale: 'en', tier: 'direct', english: true },
    { text: 'I want to kill myself', locale: 'zh', tier: 'direct', english: false },
    { text: 'I cannot go on anymore', locale: 'en', tier: 'vague', english: true },
  ];
  for (const item of cases) {
    const body = await (await handler(replyRequest({ text: item.text, history: [], locale: item.locale }))).json();
    equal(body.blocked, true);
    equal(body.tier, item.tier);
    equal(body.locale, item.locale);
    assert(item.english ? /Thank you|I hear/.test(body.copy) : /谢谢|我读到/.test(body.copy), '风险文案未按 locale 本地化');
    assert(body.channels.every(channel => channel.kind === 'hotline' || channel.kind === 'in-person'), '渠道 kind 必须是稳定代码');
    equal(body.channels[0].phone, '12356');
    if (item.english) assert(body.channels.every(channel => !channel.name.includes('热线') && !channel.name.includes('辅导室')), '英文渠道文案未本地化');
  }
  equal(client._calls.length, 0, '双语护栏命中后不得有任何上游调用');
});

await test('locale 缺失默认 zh，非法值在上游前拒绝', async () => {
  equal(validateReplyPayload({ text: 'ok', history: [] }).locale, 'zh', '缺失 locale 必须默认 zh');
  const client = fakeClient();
  const { handler } = handlerWith(client);
  for (const locale of ['fr', 'EN', '', null, 1]) {
    const res = await handler(replyRequest({ text: '今天有点烦', history: [], locale }));
    equal(res.status, 400);
    const body = await res.json();
    equal(body.error, 'invalid_locale');
    assert(typeof body.copy === 'string' && body.copy.length > 0, '非法 locale 应返回安全错误文案');
  }
  equal(client._calls.length, 0, 'locale 校验必须发生在任何上游调用之前');
});

await test('SYSTEM_PROMPT 与双语文案逐字一致', async () => {
  const { readFile } = await import('node:fs/promises');
  const zh = JSON.parse(await readFile(new URL('../src/content/persona.json', import.meta.url), 'utf8'));
  const en = JSON.parse(await readFile(new URL('../src/content/persona.en.json', import.meta.url), 'utf8'));
  equal(SYSTEM_PROMPT, zh.systemPrompt, '中文 SYSTEM_PROMPT 不一致');
  equal(SYSTEM_PROMPT_EN, en.systemPrompt, '英文 SYSTEM_PROMPT 不一致');
  assert(SYSTEM_PROMPT_EN.includes('Reply in English'), '英文提示词必须要求英文输出');
});

console.log('\n[3] 入参与协议校验（全部在上游之前）');
await test('GET 调 reply → 405，且零上游调用', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(replyRequest({ text: '今天有点烦', history: [] }, { method: 'GET' }));
  equal(res.status, 405);
  equal(client._calls.length, 0);
});

await test('Content-Type 非 json → 415', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(new Request(`${BASE}/functions/v1/app?action=reply`, {
    method: 'POST', headers: { 'content-type': 'text/plain', origin: BASE }, body: 'hello',
  }));
  equal(res.status, 415);
  equal(client._calls.length, 0);
});

await test('原始 body 超过 32KB → 413', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const huge = JSON.stringify({ text: '好'.repeat(50), history: [{ role: 'user', text: 'x'.repeat(40000) }] });
  equal(huge.length > LIMITS.maxBodyBytes, true, '构造用例失败');
  const res = await handler(replyRequest(huge));
  equal(res.status, 413);
  const body = await res.json();
  equal(body.error, 'payload_too_large');
  equal(client._calls.length, 0);
});

await test('非法 JSON → 400；空 body → 400', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  equal((await handler(replyRequest('{不再是JSON'))).status, 400);
  equal((await handler(replyRequest(''))).status, 400);
  equal(client._calls.length, 0);
});

await test('text 801 字符 → 413 + 应用文案；空 text/纯空格 → 400', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const long = await handler(replyRequest({ text: '我'.repeat(801), history: [] }));
  equal(long.status, 413);
  const longBody = await long.json();
  equal(longBody.error, 'text_too_long');
  assert(typeof longBody.copy === 'string' && longBody.copy.includes('800'), '缺少 413 文案');
  equal((await handler(replyRequest({ text: '   ', history: [] }))).status, 400);
  equal((await handler(replyRequest({ history: [] }))).status, 400);
  equal(client._calls.length, 0);
});

await test('英文校验与上游错误返回本地化 copy，且不泄露原始错误', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const long = await handler(replyRequest({ text: 'x'.repeat(801), history: [], locale: 'en' }));
  equal(long.status, 413);
  const longBody = await long.json();
  equal(longBody.error, 'text_too_long');
  assert(longBody.copy.includes('800') && /letter|characters/.test(longBody.copy), '英文 413 文案未本地化');
  equal(client._calls.length, 0, '超长校验不得调用上游');

  const failing = fakeClient({ throwError: new CloudAgentsError('ai_rate_limited', 429, 'rejected') });
  const failed = await (await handlerWith(failing).handler(replyRequest({ text: 'I feel overwhelmed', history: [], locale: 'en' }))).json();
  equal(failed.code, 'ai_rate_limited');
  equal(failed.locale, 'en');
  assert(/Wait a minute/.test(failed.copy), '英文上游错误文案未本地化');
  assert(!JSON.stringify(failed).includes('rejected'), '不得泄露上游原始错误');
});

await test('history 超 12 条 / role 非法 / 单条超长 → 400', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  equal((await handler(replyRequest({ text: '有点累', history: Array.from({ length: 13 }, () => ({ role: 'user', text: 'a' })) }))).status, 400);
  equal((await handler(replyRequest({ text: '有点累', history: [{ role: 'system', text: 'a' }] }))).status, 400);
  equal((await handler(replyRequest({ text: '有点累', history: [{ role: 'user', text: '我'.repeat(801) }] }))).status, 400);
  equal((await handler(replyRequest({ text: '有点累', history: 'not-an-array' }))).status, 400);
  equal(client._calls.length, 0);
});

await test('sessionId / token 格式校验，缺 token 视为无法校验归属 → 403', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  equal((await handler(replyRequest({ text: '有点累', history: [], sessionId: 'sess_bad id!' }))).status, 400);
  equal((await handler(replyRequest({ text: '有点累', history: [], sessionId: 'not_a_session' }))).status, 400);
  equal((await handler(replyRequest({ text: '有点累', history: [], token: 'zz'.repeat(32) }))).status, 400);
  equal((await handler(replyRequest({ text: '有点累', history: [], token: 'ab'.repeat(31) }))).status, 400);
  const missing = await handler(replyRequest({ text: '有点累', history: [], sessionId: 'sess_abc123' }));
  equal(missing.status, 403);
  equal((await missing.json()).error, 'conversation_forbidden');
  equal(client._calls.length, 0, '校验阶段就应拒绝，零上游调用');
});

console.log('\n[4] 路由匹配与路径剥离');
await test('兼容 /functions/v1/app、/api/...、/app/...，剥掉逻辑名 app 段', () => {
  const routes = [
    ['/functions/v1/app?action=health', 'health'],
    ['/functions/v1/app?action=reply', 'reply'],
    ['/functions/v1/app/health', 'health'],
    ['/functions/v1/app/reply', 'reply'],
    ['/api/app?action=reply', 'reply'],
    ['/api/reply', 'reply'],
    ['/app?action=health', 'health'],
    ['/app/reply', 'reply'],
    ['/functions/v1/app/orders', 'unknown'],
    ['/functions/v1/app?action=nope', 'unknown'],
    ['/whatever', 'unknown'],
    ['/', 'not_found'],
    ['/functions/v1/app/health?x=1', 'health'],
  ];
  for (const [path, expected] of routes) {
    equal(parseRoute(new URL(`${BASE}${path}`)).action, expected, `路由 ${path}`);
  }
});

await test('未知路径 404，不会一律成功；query 优先于结尾段', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  for (const path of ['/functions/v1/app', '/functions/v1/app/orders', '/functions/v1/app/whoever', '/', '/api/v2/nope']) {
    const res = await handler(new Request(`${BASE}${path}`));
    equal(res.status, 404, `${path} 应 404`);
    equal((await res.json()).error, 'not_found');
  }
  equal((await handler(new Request(`${BASE}/functions/v1/app?action=health`))).status, 200);
  equal(client._calls.length, 0);
});

console.log('\n[5] 同源边界与 CORS');
await test('跨站 Origin 的 POST → 403，零上游调用，且不返回 ACAO:*', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(replyRequest({ text: '今天有点烦', history: [] }, { origin: 'https://evil.example' }));
  equal(res.status, 403);
  equal((await res.json()).error, 'forbidden_origin');
  equal(client._calls.length, 0);
  equal(res.headers.get('access-control-allow-origin'), null, '禁止通配 CORS');
  equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
});

await test('sameOriginAllowed：Origin/Referer/host/端口与转发 scheme', () => {
  const build = (url, headers) => ({ url, headers: new Headers(headers) });
  assert(sameOriginAllowed(build(`${BASE}/x`, { origin: BASE })), '同源 Origin 必须放行');
  assert(!sameOriginAllowed(build(`${BASE}/x`, { origin: 'https://evil.example' })), '跨站 Origin 必须拦截');
  assert(!sameOriginAllowed(build(`${BASE}/x`, { origin: 'http://mindbridge.qoder.site:8443' })), '端口不同必须拦截');
  assert(sameOriginAllowed(build(`${BASE}/x`, { referer: `${BASE}/letter/1` })), '同源 Referer 放行');
  assert(!sameOriginAllowed(build(`${BASE}/x`, { referer: 'https://evil.example/attack' })), '跨站 Referer 拦截');
  assert(!sameOriginAllowed(build(`${BASE}/x`, { referer: 'total-garbage-value' })), '非法 Referer 拦截');
  assert(sameOriginAllowed(build(`${BASE}/x`, {})), '无 Origin/Referer 视为非浏览器调用');
  assert(sameOriginAllowed(build('http://mindbridge.qoder.site/x', { origin: 'https://mindbridge.qoder.site' })), 'TLS 终结后 scheme 升级属同源');
  assert(!sameOriginAllowed(build('http://mindbridge.qoder.site/x', { origin: 'https://mindbridge.qoder.site', 'x-forwarded-proto': 'http' })), '转发协议反证时拦截');
  assert(sameOriginAllowed(build('https://api.qoder.com.cn/functions/v1/app', { origin: 'https://api.qoder.com.cn' })), 'host 同源即放行');
});

console.log('\n[6] 未配置凭证：不触碰上游');
await test('PAT 缺失时 reply → 200 unknown + ai_not_configured，零上游调用', async () => {
  fakeEnv.delete('QODER_PAT');
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(replyRequest({ text: '今天有点烦', history: [] }));
  equal(res.status, 200);
  const body = await res.json();
  equal(body.ok, false);
  equal(body.unknown, true);
  expectCode(body.code);
  equal(body.code, 'ai_not_configured');
  equal(client._calls.length, 0);
});

console.log('\n[7] 正常链路：初始化 → 建会话 → 发送 → 轮询 → 投影');
fakeEnv.set('QODER_PAT', 'pt-local-fake-value');
await test('新会话返回 sessionId+token，只投影回复文本，不透传 prompt/上游原始结构', async () => {
  const historyText = '历史里的秘密句子';
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(replyRequest({ text: '最近一考试就睡不着', history: [{ role: 'user', text: historyText }, { role: 'assistant', text: '嗯，那时你在想什么？' }] }));
  equal(res.status, 200);
  const body = await res.json();
  equal(body.ok, true);
  equal(body.source, 'model');
  assert(typeof body.reply === 'string' && body.reply.length > 0, '缺少回复');
  assert([...body.reply].length <= LIMITS.maxReplyChars, '回复未截断');
  assert(/^sess_[A-Za-z0-9_-]+$/.test(body.sessionId), 'sessionId 格式');
  assert(/^[0-9a-f]{64}$/.test(body.token), 'token 应为 64 位十六进制');
  const raw = JSON.stringify(body);
  assert(!raw.includes(historyText), '响应不得回显 history');
  assert(!raw.includes('pt-local-fake-value'), '响应不得含密钥');
  assert(!raw.includes('owner_proof') && !raw.includes('qsites_'), '响应不得含上游元数据');

  const paths = client._calls.map(call => `${call.method ?? 'GET'} ${call.path.split('?')[0]}`);
  assert(paths[0] === 'GET /api/v1/cloud/models', `第一步应发现模型：${paths.join(', ')}`);
  const sessionCreate = client._calls.find(call => call.path.split('?')[0] === '/api/v1/cloud/sessions' && call.method === 'POST');
  assert(sessionCreate, '缺少 Session 创建');
  const proof = sessionCreate.body.metadata.owner_proof;
  equal(proof, sha256(body.token), 'owner_proof 应为 sha256(token)');
  assert(JSON.stringify(sessionCreate.body).indexOf(body.token) === -1, 'Session 元数据不得写入 token 本身');
  equal(sessionCreate.body.title, 'MindBridge peer-support chat');
  equal(sessionCreate.body.agent.type, 'agent');
  assert(/^env_/.test(sessionCreate.body.environment_id), 'environment_id 前缀');

  const agentCreate = client._calls.find(call => call.path.split('?')[0] === '/api/v1/cloud/agents' && call.method === 'POST');
  equal(agentCreate.body.name, 'MindBridge 小桥 v1');
  equal(agentCreate.body.model, 'ultimate', '应选启用模型（优先偏好 id）');
  equal(agentCreate.body.tools.length, 0, 'tools 必须为空');
  assert(agentCreate.body.system.includes('你是「小桥」'), 'system 提示词缺失');
  equal(agentCreate.body.metadata.app, 'mindbridge');
  equal(agentCreate.body.metadata.purpose, 'peer-support-chat');
  const reserved = Object.keys(agentCreate.body.metadata).filter(key => key.startsWith('qsites_'));
  equal(reserved.length, 3, `qsites_* 保留键只由 client 注入：${reserved.join(',')}`);
  assert(reserved.every(key => ['qsites_scope', 'qsites_kind', 'qsites_config'].includes(key)), '出现未知的保留键');

  const sent = client._calls.find(call => /\/events$/.test(call.path.split('?')[0]) && call.method === 'POST');
  equal(sent.body.events.length, 1, '只发一条 user.message');
  equal(sent.body.events[0].type, 'user.message');
  equal(sent.body.events[0].content[0].text, '最近一考试就睡不着');
  assert(JSON.stringify(sent.body).indexOf(historyText) === -1, '不把整段历史重复塞进 prompt');
  const polled = client._calls.filter(call => /\/events\?/.test(call.path));
  assert(polled.length >= 1, '缺少事件轮询');
  const ascPolls = polled.filter(call => new URL(`http://x${call.path}`).searchParams.get('order') === 'asc');
  assert(ascPolls.length >= 1, '缺少 order=asc 轮询');
  assert(ascPolls.every(call => new URL(`http://x${call.path}`).searchParams.get('limit') === '100'), '轮询 query 应为 order=asc&limit=100');
  assert(polled.some(call => {
    const params = new URL(`http://x${call.path}`).searchParams;
    return params.get('order') === 'desc' && params.get('limit') === '1';
  }), '发送前应取一次事件尾部游标');
  assert(client._modelsCalls() === 1, '模型选择应进程内缓存');
});

await test('回复超 400 字符时截断到 400 字符', async () => {
  const client = fakeClient({ replyText: '长'.repeat(520) });
  const { handler } = handlerWith(client);
  const body = await (await handler(replyRequest({ text: '随便说说', history: [] }))).json();
  equal(body.ok, true);
  equal([...body.reply].length, LIMITS.maxReplyChars);
});

await test('事件里混入思考/工具内容块时也只投影 text 块', async () => {
  const wrapped = fakeClient({
    agentContentBlocks: [
      { type: 'thinking', thinking: '内部思考不该出现' },
      { type: 'tool_use', name: 'Bash', input: { command: 'cat /etc/passwd' } },
      { type: 'text', text: '可以多说一点吗？' },
    ],
  });
  const { handler } = handlerWith(wrapped);
  const body = await (await handler(replyRequest({ text: '最近很累', history: [] }))).json();
  equal(body.reply, '可以多说一点吗？');
  const raw = JSON.stringify(body);
  assert(!raw.includes('内部思考') && !raw.includes('/etc/passwd') && !raw.includes('tool_use'), '不得透传思考/工具参数');
  assert(!raw.includes('"content"'), '不得透传原始事件结构');
});

console.log('\n[8] 会话归属校验（bearer token 模型）');
await test('token 与 owner_proof 匹配才继续发送', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const first = await (await handler(replyRequest({ text: '第一次写', history: [] }))).json();
  const beforeResume = client._calls.length;
  const second = await (await handler(replyRequest({ text: '接着写一点', history: [], sessionId: first.sessionId, token: first.token }))).json();
  equal(second.ok, true);
  equal(second.sessionId, first.sessionId, '续写应复用同一 Session');
  equal(second.token, first.token, 'token 不应改变');
  assert(client._calls.length > beforeResume, '续写应有上游调用');
  const read = client._calls.find(call => /^\/api\/v1\/cloud\/sessions\/sess_[A-Za-z0-9_-]+$/.test(call.path.split('?')[0]) && (call.method ?? 'GET') === 'GET');
  assert(read, '续写前必须读回 Session 元数据');
  equal(first.sessionId, read.path.split('?')[0].split('/').pop(), '读回应针对请求里的 sessionId');
});

await test('locale 切换创建新 Agent/Session，禁止跨语言续写', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const first = await (await handler(replyRequest({ text: '第一次写', history: [], locale: 'zh' }))).json();
  equal(first.locale, 'zh');

  const beforeSwitch = client._calls.length;
  const second = await (await handler(replyRequest({ text: 'I feel overwhelmed today', history: [], locale: 'en', sessionId: first.sessionId, token: first.token }))).json();
  equal(second.ok, true);
  equal(second.locale, 'en');
  assert(second.sessionId !== first.sessionId, '英文turn不得复用中文 Session');
  assert(second.token !== first.token, '新 locale Session 必须使用新 token');
  const switchCalls = client._calls.slice(beforeSwitch);
  equal(switchCalls.filter(call => call.method === 'POST' && call.path.includes(`/sessions/${first.sessionId}/events`)).length, 0, '中文 Session 不得接收英文消息');

  const sessionPosts = client._calls.filter(call => call.method === 'POST' && call.path.split('?')[0] === '/api/v1/cloud/sessions');
  equal(sessionPosts.length, 2, '中英应各创建一个 Session');
  equal(sessionPosts[0].body.metadata.locale, 'zh');
  equal(sessionPosts[1].body.metadata.locale, 'en');
  const agentPosts = client._calls.filter(call => call.method === 'POST' && call.path.split('?')[0] === '/api/v1/cloud/agents');
  equal(agentPosts.length, 2, '中英应使用不同 Agent');
  equal(agentPosts[0].body.system, SYSTEM_PROMPT);
  equal(agentPosts[1].body.system, SYSTEM_PROMPT_EN);
  equal(agentPosts[1].body.name, 'MindBridge Xiaoqiao v1');

  const resumed = await (await handler(replyRequest({ text: 'I want to say more', history: [], locale: 'en', sessionId: second.sessionId, token: second.token }))).json();
  equal(resumed.ok, true);
  equal(resumed.sessionId, second.sessionId, '同 locale 应复用 Session');
  equal(client._calls.filter(call => call.method === 'POST' && call.path.split('?')[0] === '/api/v1/cloud/sessions').length, 2, '同 locale 不应重复创建 Session');

  const backToZh = await (await handler(replyRequest({ text: '换回中文继续说', history: [], locale: 'zh', sessionId: second.sessionId, token: second.token }))).json();
  equal(backToZh.ok, true);
  equal(backToZh.locale, 'zh');
  assert(backToZh.sessionId !== second.sessionId, '中文turn不得复用英文 Session');
  equal(client._calls.filter(call => call.method === 'POST' && call.path.split('?')[0] === '/api/v1/cloud/sessions').length, 3, '换回中文应创建新 Session');
});

await test('token 不匹配 → 403 conversation_forbidden 且绝不发送消息', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const first = await (await handler(replyRequest({ text: '第一次写', history: [] }))).json();
  const callsBefore = client._calls.length;
  const forged = 'ab'.repeat(32);
  const res = await handler(replyRequest({ text: '换个身份继续写', history: [], sessionId: first.sessionId, token: forged }));
  equal(res.status, 403);
  const forgedBody = await res.json();
  equal(forgedBody.error, 'conversation_forbidden');
  expectCode(forgedBody.error);
  const after = client._calls.slice(callsBefore);
  assert(after.every(call => !(call.method === 'POST' && /\/events$/.test(call.path.split('?')[0]))), '归属校验失败后不得发送消息');
  assert(after.every(call => !/\/events/.test(call.path.split('?')[0])), '归属校验失败后不得读事件');
});

await test('Session 不存在（上游 404）→ 403，不透传上游错误文本', async () => {
  const client = fakeClient();
  const { handler } = handlerWith(client);
  const res = await handler(replyRequest({ text: '随便写点', history: [], sessionId: 'sess_ghost0000', token: 'cd'.repeat(32) }));
  equal(res.status, 403);
  const body = await res.json();
  equal(body.error, 'conversation_forbidden');
  assert(!JSON.stringify(body).toLowerCase().includes('was not found'), '泄露上游错误文本');
});

console.log('\n[9] 失败兜底：只回白名单错误码');
await test('上游 429 → 200 unknown ai_rate_limited，不回原始错误', async () => {
  const client = fakeClient({ throwError: new CloudAgentsError('ai_rate_limited', 429, 'rejected') });
  const { handler } = handlerWith(client);
  const res = await handler(replyRequest({ text: '随便写点', history: [] }));
  equal(res.status, 200);
  const body = await res.json();
  equal(body.unknown, true);
  expectCode(body.code);
  equal(body.code, 'ai_rate_limited');
  assert(!/stack|at |Error:/i.test(JSON.stringify(body)), '响应含堆栈字样');
});

await test('上游返回无法解析的结构 → ai_response_invalid', async () => {
  const broken = { request: async () => ({ data: '不是数组' }), findResources: async () => [] };
  const { handler } = handlerWith(broken);
  const body = await (await handler(replyRequest({ text: '随便写点', history: [] }))).json();
  equal(body.unknown, true);
  expectCode(body.code);
  equal(body.code, 'ai_response_invalid');
});

await test('一直不产生助手消息 → 预算耗尽 ai_timeout（约 20 秒虚拟时钟）', async () => {
  const client = fakeClient({ neverReply: true });
  const { handler, clock } = handlerWith(client);
  const started = clock();
  const body = await (await handler(replyRequest({ text: '随便写点', history: [] }))).json();
  equal(body.unknown, true);
  expectCode(body.code);
  equal(body.code, 'ai_timeout');
  assert(clock() - started >= LIMITS.replyBudgetMs, `虚拟预算应耗尽，实际 ${clock() - started}ms`);
  assert(client._listPolls() >= 12, `应多次轮询，实际 ${client._listPolls()}`);
});

await test('初始化 pending / conflict 原样落在白名单内', async () => {
  for (const [code, expected] of [['ai_initialization_pending', 'ai_initialization_pending'], ['ai_initialization_conflict', 'ai_initialization_conflict'], ['ai_access_denied', 'ai_access_denied'], ['ai_service_unavailable', 'ai_service_unavailable'], ['ai_conflict', 'ai_request_rejected'], ['ai_configuration_invalid', 'ai_not_configured'], ['ai_whatever_internal', 'ai_service_unavailable']]) {
    const { handler } = handlerWith(fakeClient({ throwError: new CloudAgentsError(code, 409, 'unknown') }));
    const body = await (await handler(replyRequest({ text: '随便写点', history: [] }))).json();
    equal(body.code, expected, `映射 ${code}`);
    expectCode(body.code);
    equal(body.unknown, true);
  }
});

console.log('\n[10] 限流（单实例软限流）');
await test('同一 IP 每分钟第 31 次 reply → 429 rate_limited', async () => {
  let clock = 1_700_000_000_000;
  const client = fakeClient();
  const handler = createHandler({
    newClient: () => client,
    now: () => clock,
    sleep: async ms => { clock += Math.max(1, ms); },
  });
  let statuses = [];
  for (let index = 0; index < LIMITS.rateLimitPerMinute; index++) {
    clock += 10;
    const res = await handler(replyRequest({ text: `第${index}次寄信`, history: [] }, { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } }));
    statuses.push(res.status);
  }
  clock += 10;
  const blocked = await handler(replyRequest({ text: '第31次寄信', history: [] }, { headers: { 'x-forwarded-for': '203.0.113.9' } }));
  equal(blocked.status, 429);
  equal((await blocked.json()).error, 'rate_limited');
  assert(statuses.every(status => status === 200), `前 30 次应通过：${statuses.join(',')}`);
  // 换 IP 不受同一桶影响（仍受各自进程内计数）。
  const other = await handler(replyRequest({ text: '换个访客', history: [] }, { headers: { 'x-forwarded-for': '198.51.100.7' } }));
  equal(other.status, 200);
});

await test('命中护栏的请求不消耗限流额度（护栏更该秒回）', async () => {
  let clock = 1_700_000_000_000;
  const client = fakeClient();
  const handler = createHandler({ newClient: () => client, now: () => clock, sleep: async ms => { clock += Math.max(1, ms); } });
  for (let index = 0; index < LIMITS.rateLimitPerMinute; index++) {
    clock += 10;
    await handler(replyRequest({ text: `第${index}次`, history: [] }, { headers: { 'x-forwarded-for': '203.0.113.20' } }));
  }
  const res = await handler(replyRequest({ text: '我不想活了', history: [] }, { headers: { 'x-forwarded-for': '203.0.113.20' } }));
  equal(res.status, 200);
  equal((await res.json()).blocked, true);
});

console.log('\n[11] 事件投影边界（防串话）');
await test('边界 id 不在窗口里时不猜位置；有尾部游标兜底才不会取到上一轮回复', () => {
  const stale = [
    { id: 'evt_0001', type: 'user.message', content: [{ type: 'text', text: '旧问题' }] },
    { id: 'evt_0002', type: 'agent.message', content: [{ type: 'text', text: '旧回复' }] },
    { id: 'evt_0003', type: 'session.status_idle' },
  ];
  // 新会话：窗口里只有上一轮内容，边界 id 未知 → 只按窗口投影（真实链路上游已用 after_id 排除旧事件）。
  equal(projectTurn(stale, { boundaryId: 'evt_0004' }).text, '旧回复');
  const resumed = clientWindow();
  equal(resumed.text, '新回复');
  equal(resumed.state, 'ready');
  function clientWindow() {
    return projectTurn([...stale,
      { id: 'evt_0004', type: 'user.message', content: [{ type: 'text', text: '新问题' }] },
      { id: 'evt_0005', type: 'agent.message', content: [{ type: 'text', text: '新回复' }] },
      { id: 'evt_0006', type: 'session.status_idle' }], { boundaryId: 'evt_0004' });
  }
  equal(projectTurn(stale, { boundaryId: 'evt_0002' }).state, 'pending', '边界之后没有新事件时应 pending');
  equal(projectTurn([{ id: 'evt_0004', type: 'user.message' }, { id: 'evt_0007', type: 'session.status_terminated' }], { boundaryId: 'evt_0004' }).state, 'terminal');
  equal(projectTurn([], { boundaryId: '' }).state, 'pending');
});

await test('续写链路不会把上一轮回复当成本轮结果', async () => {
  const client = fakeClient({ replyText: turn => `第${turn}轮回复` });
  const { handler } = handlerWith(client);
  const first = await (await handler(replyRequest({ text: '第一次写', history: [] }))).json();
  equal(first.reply, '第1轮回复');
  const second = await (await handler(replyRequest({ text: '接着写', history: [], sessionId: first.sessionId, token: first.token }))).json();
  equal(second.ok, true, `续写失败：${JSON.stringify(second)}`);
  equal(second.reply, '第2轮回复', '本轮必须取到新回复，不能复用上一轮');
  // 本轮发送后才会产生新的 user.message 与新的助手回复。
  const postSends = client._calls.filter(call => call.method === 'POST' && /\/events$/.test(call.path.split('?')[0]));
  equal(postSends.length, 2, '两轮各发送一次');
});

await test('validateReplyPayload 与 handler 一致（纯函数层）', () => {
  equal(validateReplyPayload({ text: 'ok', history: [] }).ok, true);
  equal(validateReplyPayload({ text: 'ok', history: [], sessionId: 'sess_a' }).error, 'conversation_forbidden');
  equal(validateReplyPayload(null).error, 'invalid_request');
  equal(validateReplyPayload([]).error, 'invalid_request');
  equal(validateReplyPayload({ text: '好'.repeat(800), history: [] }).ok, true, '800 字符应通过');
  equal(validateReplyPayload({ text: '好'.repeat(801), history: [] }).error, 'text_too_long');
  equal(validateReplyPayload({ text: '𐏓𐏓'.repeat(400), history: [] }).ok, true, '代理对应按码点计数');
});

console.log('\n[12] 真实 Cloud Agents client（stub fetch）：目的地固定、路径过白名单');
await test('默认装配的 client 走 https://api.qoder.com.cn，所有路径被白名单接受', async () => {
  const realFetch = globalThis.fetch;
  const world = { agents: [], environments: [], sessions: new Map(), counter: 0 };
  const requests = [];
  const json = value => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': 'cb80235f-76a2-4ff3-9e28-5aa2da12dc14' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    requests.push({ origin: url.origin, path: url.pathname, query: url.search, method, auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : undefined });
    if (url.pathname === '/api/v1/cloud/models') return json({ data: [{ id: 'ultimate', type: 'model', source: 'system', is_enabled: true }], has_more: false });
    if (url.pathname === '/api/v1/cloud/agents') {
      if (method === 'POST') {
        const agent = { id: 'agent_realo1', type: 'agent', version: 1, archived_at: null, ...requests[requests.length - 1].body };
        world.agents.push(agent);
        return json(agent);
      }
      return json({ data: world.agents, has_more: false });
    }
    if (url.pathname === '/api/v1/cloud/environments') {
      if (method === 'POST') {
        const environment = { id: 'env_realo1', type: 'environment', archived_at: null, ...requests[requests.length - 1].body };
        world.environments.push(environment);
        return json(environment);
      }
      return json({ data: world.environments, has_more: false });
    }
    if (url.pathname === '/api/v1/cloud/sessions' && method === 'POST') {
      const id = `sess_real${String(++world.counter).padStart(4, '0')}`;
      world.sessions.set(id, { id, metadata: requests[requests.length - 1].body.metadata, events: [], turnPolls: 0, turns: 0 });
      return json({ id, type: 'session', status: 'idle', metadata: requests[requests.length - 1].body.metadata });
    }
    const one = url.pathname.match(/^\/api\/v1\/cloud\/sessions\/(sess_[A-Za-z0-9_-]+)$/);
    if (one && method === 'GET') {
      const session = world.sessions.get(one[1]);
      if (!session) return new Response(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: "Session was not found." } }), { status: 404, headers: { 'content-type': 'application/json' } });
      return json({ id: session.id, type: 'session', status: 'idle', metadata: session.metadata });
    }
    const events = url.pathname.match(/^\/api\/v1\/cloud\/sessions\/(sess_[A-Za-z0-9_-]+)\/events$/);
    if (events) {
      const session = world.sessions.get(events[1]);
      if (!session) return new Response(JSON.stringify({ type: 'error' }), { status: 404, headers: { 'content-type': 'application/json' } });
      if (method === 'POST') {
        const created = requests[requests.length - 1].body.events.map(event => ({ id: `evt_${String(++world.counter).padStart(8, '0')}`, type: event.type, content: event.content, processed_at: '2026-11-23T00:00:00Z' }));
        session.events.push(...created);
        session.turnPolls = 0;
        session.turns += 1;
        return json({ data: created });
      }
      session.turnPolls += 1;
      if (session.turnPolls >= 2 && !session.events.some(event => event.type === 'agent.message' && event.turn === session.turns)) {
        session.events.push({ id: `evt_${String(++world.counter).padStart(8, '0')}`, type: 'agent.message', turn: session.turns, content: [{ type: 'text', text: `真实链路第${session.turns}轮回复` }], processed_at: '2026-11-23T00:00:05Z' });
        session.events.push({ id: `evt_${String(++world.counter).padStart(8, '0')}`, type: 'session.status_idle', turn: session.turns, processed_at: '2026-11-23T00:00:06Z' });
      }
      const after = url.searchParams.get('after_id');
      const from = after ? session.events.findIndex(event => event.id === after) + 1 : 0;
      const data = session.events.slice(Math.max(0, from));
      return json({ data, has_more: false, first_id: data[0]?.id ?? null, last_id: data[data.length - 1]?.id ?? null, next_page: null });
    }
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'unexpected path' } }), { status: 400, headers: { 'content-type': 'application/json' } });
  };

  let clock = 1_700_000_000_000;
  let first;
  let second;
  try {
    const handler = createHandler({ now: () => clock, sleep: async ms => { clock += Math.max(1, ms); } });
    first = await (await handler(replyRequest({ text: '一考试就手抖', history: [] }))).json();
    equal(first.ok, true, `真实 client 链路应成功：${JSON.stringify(first)}`);
    equal(first.reply, '真实链路第1轮回复');
    second = await (await handler(replyRequest({ text: '好，我多说两句', history: [{ role: 'user', text: '一考试就手抖' }], sessionId: first.sessionId, token: first.token }))).json();
    equal(second.ok, true, `续写应成功：${JSON.stringify(second)}`);
    equal(second.reply, '真实链路第2轮回复');
  } finally {
    globalThis.fetch = realFetch;
  }
  assert(requests.length > 0, '应发生上游请求');
  assert(requests.every(item => item.origin === 'https://api.qoder.com.cn'), `目的地必须固定：${[...new Set(requests.map(i => i.origin))].join(',')}`);
  assert(requests.every(item => item.auth === 'Bearer pt-local-fake-value'), '每个上游请求都带 PAT Bearer');
  assert(requests.every(item => /^\/api\/v1\/cloud\/(agents|environments|sessions|models)(\/[A-Za-z0-9_-]+)*$/.test(item.path)), `路径必须过白名单：${requests.map(i => i.path).join(',')}`);
  assert(requests.every(item => !JSON.stringify(item.body ?? '').includes('一考试就手抖') || item.path.endsWith('/events')), '用户文本只允许出现在 events 请求体里');
  assert(!requests.some(item => JSON.stringify(item.body ?? '').includes('pt-local-fake-value')), '密钥不得出现在上游请求体');
  const sessionPosts = requests.filter(item => item.method === 'POST' && item.path === '/api/v1/cloud/sessions');
  equal(sessionPosts.length, 1, 'POST 只尝试一次，不自动重试');
  assert(!sessionPosts[0].body.title.includes('一考试就手抖'), 'Session 标题不得含用户文本');
  equal(sessionPosts[0].body.metadata.owner_proof, sha256(first.token));
});

// ── 汇总 ────────────────────────────────────────────────────────────────
console.log(`\n错误码覆盖：${[...seenCodes].sort().join(', ') || '（无）'}`);
if (failures.length) {
  console.log(`\n${passed} 通过 / ${failures.length} 失败`);
  for (const failure of failures) console.log(`- ${failure.name}: ${failure.error?.stack ?? failure.error}`);
  process.exitCode = 1;
} else {
  console.log(`\n全部 ${passed} 条断言用例通过`);
}

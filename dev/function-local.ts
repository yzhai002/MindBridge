// 本地验证入口（故意放在 functions/ 之外，所以不会进入部署包）。
// 它用注入的假 client 跑真实路由：校验、护栏、路径剥离、归属校验、事件投影都走同一份代码。
//
//   deno run --allow-net=127.0.0.1:8787 dev/function-local.ts
//   curl 'http://127.0.0.1:8787/functions/v1/app?action=health'
//   curl 'http://127.0.0.1:8787/functions/v1/app?action=reply' -H 'content-type: application/json' \
//        -d '{"text":"最近一考试就睡不着","history":[]}'
//   curl 'http://127.0.0.1:8787/functions/v1/app?action=reply' -H 'content-type: application/json' \
//        -d '{"text":"我不想活了","history":[]}'          # 期望 blocked，且假 client 打印 0 次上游调用
//   curl -i 'http://127.0.0.1:8787/functions/v1/app/whatever'  # 期望 404
//
// ⚠️ 本机没有 Deno（`deno --version` 报 command not found），因此这个文件与
//    `deno check functions/index.ts` 都还没有实际执行过；未验证边界记录在 FUNCTION.md。
//    不依赖 Deno 的等价断言在 dev/check.mjs（Node 20）里已经跑通。
//
// 本地若用 Vite 代理，必须保留原始 Host（不要用 changeOrigin: true），
// 否则同源检查会因为 Host 被改写成 127.0.0.1:8787 而把 Origin 判成不同源：
//
//   server: { proxy: { '/functions/v1/app': { target: 'http://127.0.0.1:8787', changeOrigin: false } } }

import { createHandler } from '../functions/app.mjs';

type JsonObject = Record<string, unknown>;
type FakeEvent = { id: string; type: string; content?: JsonObject[]; processed_at?: string };
type FakeSession = {
  id: string;
  metadata: JsonObject;
  events: FakeEvent[];
  turnPolls: number;
  turns: number;
};
type FakeClient = {
  request: (path: string, options?: { method?: string; body?: JsonObject; idempotencyKey?: string }) => Promise<JsonObject | null>;
  findResources: (kind: string, metadata: JsonObject) => Promise<JsonObject[]>;
  openStream: () => Promise<never>;
};

const REPLY_TEXT = '考试这件事很容易先让人怀疑自己，而不是先看见题太多。你现在最累的是哪一段——是学不进去，还是学了也不够？';

/** 进程内的假上游：只做本地路由验证，不代表真实 Cloud Agents 行为。 */
function createFakeCloudAgents(): FakeClient {
  const store = { agents: [] as JsonObject[], environments: [] as JsonObject[], sessions: new Map<string, FakeSession>(), counter: 0 };
  const calls: string[] = [];
  let listPolls = 0;

  const request = async (path: string, options: { method?: string; body?: JsonObject } = {}): Promise<JsonObject | null> => {
    const method = options.method ?? 'GET';
    const clean = path.split('?')[0];
    const query = new URLSearchParams(path.includes('?') ? path.slice(path.indexOf('?') + 1) : '');
    calls.push(`${method} ${clean}`);
    console.error(`[local-fake] ${method} ${path}`);

    if (clean === '/api/v1/cloud/models') {
      return { has_more: false, data: [{ id: 'cheap', type: 'model', is_enabled: false }, { id: 'ultimate', type: 'model', is_enabled: true }] };
    }
    if (clean === '/api/v1/cloud/agents') {
      if (method === 'POST') {
        const agent = { id: 'agent_local01', type: 'agent', version: 1, archived_at: null, ...(options.body ?? {}) };
        store.agents.push(agent);
        return agent;
      }
      return { data: store.agents, has_more: false };
    }
    if (clean === '/api/v1/cloud/environments') {
      if (method === 'POST') {
        const environment = { id: 'env_local01', type: 'environment', archived_at: null, ...(options.body ?? {}) };
        store.environments.push(environment);
        return environment;
      }
      return { data: store.environments, has_more: false };
    }
    if (clean === '/api/v1/cloud/sessions' && method === 'POST') {
      const id = `sess_local${String(++store.counter).padStart(4, '0')}`;
      const body = (options.body ?? {}) as { metadata?: JsonObject };
      store.sessions.set(id, { id, metadata: (body.metadata ?? {}) as JsonObject, events: [], turnPolls: 0, turns: 0 });
      return { id, type: 'session', status: 'idle', metadata: body.metadata ?? {} };
    }
    const single = /^\/api\/v1\/cloud\/sessions\/(sess_[A-Za-z0-9_-]+)$/.exec(clean);
    if (single) {
      const session = store.sessions.get(single[1]);
      if (!session) throw Object.assign(new Error('not found'), { name: 'CloudAgentsError', code: 'ai_resource_not_found', status: 404, outcome: 'rejected' });
      return { id: session.id, type: 'session', status: 'idle', metadata: session.metadata };
    }
    const onEvents = /^\/api\/v1\/cloud\/sessions\/(sess_[A-Za-z0-9_-]+)\/events$/.exec(clean);
    if (onEvents) {
      const session = store.sessions.get(onEvents[1]);
      if (!session) throw Object.assign(new Error('not found'), { name: 'CloudAgentsError', code: 'ai_resource_not_found', status: 404, outcome: 'rejected' });
      if (method === 'POST') {
        const body = (options.body ?? {}) as { events?: { type: string; content?: JsonObject[] }[] };
        const created = (body.events ?? []).map(event => ({
          id: `evt_local${String(++store.counter).padStart(6, '0')}`, type: event.type, content: event.content ?? [], processed_at: new Date().toISOString(),
        }));
        session.events.push(...created);
        session.turnPolls = 0;
        session.turns += 1;
        return { data: created };
      }
      listPolls += 1;
      session.turnPolls += 1;
      if (session.turnPolls >= 2) {
        session.events.push(
          { id: `evt_local${String(++store.counter).padStart(6, '0')}`, type: 'agent.message', content: [{ type: 'text', text: REPLY_TEXT }], processed_at: new Date().toISOString() },
          { id: `evt_local${String(++store.counter).padStart(6, '0')}`, type: 'session.status_idle' },
        );
      }
      const after = query.get('after_id');
      const from = after ? session.events.findIndex(event => event.id === after) + 1 : 0;
      return { data: session.events.slice(Math.max(0, from)), has_more: false, next_page: null };
    }
    throw Object.assign(new Error('local fake: unexpected path'), { name: 'CloudAgentsError', code: 'ai_request_invalid', status: 400, outcome: 'not_sent' });
  };

  const findResources = async (kind: string, metadata: JsonObject): Promise<JsonObject[]> => {
    calls.push(`findResources ${kind}`);
    const pool = kind === 'agents' ? store.agents : store.environments;
    return pool.filter(item => {
      const own = (item as { metadata?: JsonObject }).metadata ?? {};
      return !(item as { archived_at?: string | null }).archived_at
        && Object.entries(metadata).every(([key, value]) => own[key] === value);
    });
  };

  return Object.freeze({ request, findResources, openStream: async () => { throw new Error('local fake: stream unused'); } });
}

const fake = createFakeCloudAgents();
const handler = createHandler({
  // 本地用假凭证，绝不读取真实 QODER_PAT。
  readPat: () => 'local-fake-pat-value',
  newClient: () => fake,
});

console.error('[local] 假上游监听 http://127.0.0.1:8787（真实部署请用 functions/index.ts）');
Deno.serve({ hostname: '127.0.0.1', port: 8787 }, handler);

import { detectRisk } from '../functions/guardrails.mjs';
import personaZh from '../src/content/persona.json';
import personaEn from '../src/content/persona.en.json';
import channelsZh from '../src/content/channels.json';
import channelsEn from '../src/content/channels.en.json';
import { generateReply, generateReplyStream, resolveProvider, type ChatTurn, type LlmEnv } from './llm';

interface WorkerEnv extends LlmEnv {
  ASSETS?: { fetch(request: Request): Promise<Response> };
}

const LIMITS = {
  maxBodyBytes: 32_768,
  maxInputChars: 800,
  maxHistoryTurns: 12,
  maxReplyChars: 400,
  maxContextChars: 400,
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function sameOriginAllowed(request: Request): boolean {
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  if (!origin && !referer) return true;
  const reqUrl = new URL(request.url);
  const check = (value: string) => {
    try {
      return new URL(value).host === reqUrl.host;
    } catch {
      return false;
    }
  };
  if (origin && !check(origin)) return false;
  if (!origin && referer && !check(referer)) return false;
  return true;
}

function parseAction(url: URL): 'health' | 'reply' | 'unknown' {
  const q = url.searchParams.get('action');
  if (q === 'health' || q === 'reply') return q;
  if (url.pathname.endsWith('/health')) return 'health';
  if (url.pathname.endsWith('/reply')) return 'reply';
  return 'unknown';
}

function clampReply(text: string): string {
  const chars = Array.from(text.trim());
  if (chars.length <= LIMITS.maxReplyChars) return text.trim();
  return `${chars.slice(0, LIMITS.maxReplyChars - 1).join('')}…`;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    // Non-API routes fall through to static SPA assets
    if (!url.pathname.startsWith('/functions/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return json({ error: 'not_found' }, 404);
    }

    const action = parseAction(url);
    const provider = resolveProvider(env);

    if (action === 'health') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
      return json({
        ok: true,
        mode: provider === 'none' ? 'unconfigured' : 'live',
        provider,
        service: 'mindbridge',
      });
    }

    if (action !== 'reply') {
      return json({ error: 'not_found' }, 404);
    }

    if (request.method !== 'POST') {
      return json({ error: 'method_not_allowed' }, 405);
    }

    if (!sameOriginAllowed(request)) {
      return json({ error: 'forbidden_origin' }, 403);
    }

    const ct = request.headers.get('content-type') ?? '';
    if (!ct.toLowerCase().includes('application/json')) {
      return json({ error: 'unsupported_media_type' }, 415);
    }

    let rawBody = '';
    try {
      rawBody = await request.text();
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }
    if (!rawBody || new TextEncoder().encode(rawBody).byteLength > LIMITS.maxBodyBytes) {
      return json({ error: rawBody ? 'payload_too_large' : 'invalid_json' }, rawBody ? 413 : 400);
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }

    const rawLocale = payload.locale;
    if (rawLocale !== undefined && rawLocale !== 'zh' && rawLocale !== 'en') {
      return json({ error: 'invalid_locale' }, 400);
    }
    const locale: 'zh' | 'en' = rawLocale === 'en' ? 'en' : 'zh';

    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!text) return json({ error: 'invalid_text' }, 400);
    if (Array.from(text).length > LIMITS.maxInputChars) {
      return json({ error: 'text_too_long' }, 413);
    }

    const rawHistory = payload.history;
    const history: { role: 'user' | 'assistant'; text: string }[] = [];
    if (rawHistory !== undefined) {
      if (!Array.isArray(rawHistory) || rawHistory.length > LIMITS.maxHistoryTurns) {
        return json({ error: 'invalid_history' }, 400);
      }
      for (const item of rawHistory) {
        if (
          !item ||
          typeof item !== 'object' ||
          ((item as { role?: unknown }).role !== 'user' && (item as { role?: unknown }).role !== 'assistant') ||
          typeof (item as { text?: unknown }).text !== 'string'
        ) {
          return json({ error: 'invalid_history' }, 400);
        }
        const entryText = (item as { text: string }).text.trim();
        if (entryText && Array.from(entryText).length <= LIMITS.maxInputChars) {
          history.push({ role: (item as { role: 'user' | 'assistant' }).role, text: entryText });
        }
      }
    }

    // Server-side safety guardrail: ZERO LLM calls on risk hit
    const risk = detectRisk(text, locale);
    if (risk.hit) {
      return json({
        ok: true,
        blocked: true,
        tier: risk.tier,
        copy: risk.copy,
        channels: locale === 'en' ? channelsEn : channelsZh,
        locale,
      });
    }

    if (provider === 'none') {
      return json({ ok: false, unknown: true, code: 'ai_not_configured', locale });
    }

    const basePrompt = locale === 'en' ? personaEn.systemPrompt : personaZh.systemPrompt;
    const rawStyle = payload.style === 'clarify' ? 'clarify' : payload.style === 'listen' ? 'listen' : null;
    const styleGuide = rawStyle === 'clarify'
      ? (locale === 'en'
        ? 'Preferred reply mode: gently help the user untangle their thoughts and offer at most one small, low-pressure concrete step they could try today.'
        : '本次回信偏好：在先共情接住的基础上，温和帮对方理清一两条思绪，并最多给出 1 个低门槛、今天就能试的小行动。')
      : rawStyle === 'listen'
        ? (locale === 'en'
          ? 'Preferred reply mode: listen warmly and reflect feelings without rushing into advice or action checklists.'
          : '本次回信偏好：以安静倾听与共情接住为主，不急着给建议或列行动清单。')
        : '';
    const rawContext = typeof payload.context === 'string' ? payload.context.trim() : '';
    const safeContext = rawContext ? Array.from(rawContext).slice(0, LIMITS.maxContextChars).join('') : '';
    const promptParts = [
      basePrompt,
      styleGuide,
      safeContext
        ? `${locale === 'en' ? 'Recent self-check context shared by the user:' : '用户刚刚分享的最近一次自评摘要：'}\n${safeContext}`
        : '',
    ].filter(Boolean);
    const systemPrompt = promptParts.join('\n\n');

    const messages: ChatTurn[] = [
      { role: 'system', content: systemPrompt },
      ...history.slice(-LIMITS.maxHistoryTurns).map(turn => ({
        role: turn.role,
        content: turn.text,
      })),
      { role: 'user', content: text },
    ];

    const sessionId =
      typeof payload.sessionId === 'string' && payload.sessionId
        ? payload.sessionId
        : `cf_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const token = typeof payload.token === 'string' && payload.token ? payload.token : '';
    const wantsStream = payload.stream === true;

    if (wantsStream) {
      try {
        const { stream } = await generateReplyStream(env, messages, {
          maxReplyChars: LIMITS.maxReplyChars,
          sessionId,
          token,
          locale,
          timeoutMs: 25_000,
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-store',
            'x-accel-buffering': 'no',
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'ai_service_unavailable';
        const code = ['ai_rate_limited', 'ai_access_denied', 'ai_response_invalid', 'ai_not_configured'].includes(msg)
          ? msg
          : 'ai_service_unavailable';
        return json({ ok: false, unknown: true, code, locale });
      }
    }

    try {
      const result = await generateReply(env, messages, 20_000);
      const reply = clampReply(result.text);
      return json({
        ok: true,
        source: 'model',
        provider: result.provider,
        reply,
        sessionId,
        token,
        locale,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ai_service_unavailable';
      const code = ['ai_rate_limited', 'ai_access_denied', 'ai_response_invalid', 'ai_not_configured'].includes(msg)
        ? msg
        : 'ai_service_unavailable';
      return json({ ok: false, unknown: true, code, locale });
    }
  },
};

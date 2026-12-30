export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface WorkersAiBinding {
  run(
    model: string,
    inputs: {
      messages: ChatTurn[];
      max_tokens?: number;
      temperature?: number;
      stream?: boolean;
    },
  ): Promise<unknown>;
}

export interface LlmEnv {
  /** Cloudflare Workers AI binding (free tier out of the box) */
  AI?: WorkersAiBinding;
  /** Optional override for Workers AI model ID */
  WORKERS_AI_MODEL?: string;
  /**
   * Optional custom OpenAI-compatible LLM API (e.g. OpenAI, DeepSeek, Gemini OpenAI endpoint, SiliconFlow, etc.).
   * When both LLM_API_BASE_URL and LLM_API_KEY are configured (via Worker Secrets/Vars),
   * the Worker automatically switches from Workers AI to your own LLM API with zero code changes.
   */
  LLM_API_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}

export type ActiveProvider = 'custom' | 'workers-ai' | 'none';

export const DEFAULT_WORKERS_AI_MODEL = '@cf/meta/llama-3.1-8b-instruct-fast';
export const FALLBACK_WORKERS_AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export const DEFAULT_CUSTOM_LLM_MODEL = 'gpt-4o-mini';

export function resolveProvider(env: LlmEnv): ActiveProvider {
  if (env.LLM_API_BASE_URL?.trim() && env.LLM_API_KEY?.trim()) return 'custom';
  if (env.AI && typeof env.AI.run === 'function') return 'workers-ai';
  return 'none';
}

function extractTextFromWorkersAi(result: unknown): string {
  if (!result) return '';
  if (typeof result === 'string') return result.trim();
  if (typeof result === 'object') {
    const obj = result as Record<string, unknown>;
    if (typeof obj.response === 'string') return obj.response.trim();
    if (Array.isArray(obj.choices)) {
      const first = obj.choices[0] as { message?: { content?: unknown }; text?: unknown } | undefined;
      if (typeof first?.message?.content === 'string') return first.message.content.trim();
      if (typeof first?.text === 'string') return first.text.trim();
    }
  }
  return '';
}

function extractDeltaFromChunkJson(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as {
      response?: unknown;
      choices?: Array<{ delta?: { content?: unknown }; text?: unknown }>;
    };
    if (typeof parsed.response === 'string') return parsed.response;
    const first = parsed.choices?.[0];
    if (typeof first?.delta?.content === 'string') return first.delta.content;
    if (typeof first?.text === 'string') return first.text;
  } catch {
    // Ignore non-JSON control lines
  }
  return '';
}

async function callCustomOpenAiCompatible(
  env: LlmEnv,
  messages: ChatTurn[],
  timeoutMs: number,
): Promise<string> {
  const base = env.LLM_API_BASE_URL!.trim().replace(/\/+$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const model = env.LLM_MODEL?.trim() || DEFAULT_CUSTOM_LLM_MODEL;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.LLM_API_KEY!.trim()}`,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: 360,
      temperature: 0.7,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 429) throw new Error('ai_rate_limited');
  if (res.status === 401 || res.status === 403) throw new Error('ai_access_denied');
  if (!res.ok) throw new Error('ai_service_unavailable');

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data?.choices?.[0]?.message?.content?.trim() ?? '';
  if (!text) throw new Error('ai_response_invalid');
  return text;
}

async function openCustomOpenAiStream(
  env: LlmEnv,
  messages: ChatTurn[],
  timeoutMs: number,
): Promise<ReadableStream<Uint8Array>> {
  const base = env.LLM_API_BASE_URL!.trim().replace(/\/+$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const model = env.LLM_MODEL?.trim() || DEFAULT_CUSTOM_LLM_MODEL;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.LLM_API_KEY!.trim()}`,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: 360,
      temperature: 0.7,
      stream: true,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 429) throw new Error('ai_rate_limited');
  if (res.status === 401 || res.status === 403) throw new Error('ai_access_denied');
  if (!res.ok || !res.body) throw new Error('ai_service_unavailable');
  return res.body;
}

async function callWorkersAi(env: LlmEnv, messages: ChatTurn[]): Promise<string> {
  if (!env.AI) throw new Error('ai_not_configured');
  const primary = env.WORKERS_AI_MODEL?.trim() || DEFAULT_WORKERS_AI_MODEL;
  const candidates = primary === FALLBACK_WORKERS_AI_MODEL ? [primary] : [primary, FALLBACK_WORKERS_AI_MODEL];

  let lastError: unknown = null;
  for (const model of candidates) {
    try {
      const output = await env.AI.run(model, {
        messages,
        max_tokens: 360,
        temperature: 0.7,
      });
      const text = extractTextFromWorkersAi(output);
      if (text) return text;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('ai_service_unavailable');
}

async function openWorkersAiStream(env: LlmEnv, messages: ChatTurn[]): Promise<ReadableStream<Uint8Array>> {
  if (!env.AI) throw new Error('ai_not_configured');
  const primary = env.WORKERS_AI_MODEL?.trim() || DEFAULT_WORKERS_AI_MODEL;
  const candidates = primary === FALLBACK_WORKERS_AI_MODEL ? [primary] : [primary, FALLBACK_WORKERS_AI_MODEL];

  let lastError: unknown = null;
  for (const model of candidates) {
    try {
      const output = await env.AI.run(model, {
        messages,
        max_tokens: 360,
        temperature: 0.7,
        stream: true,
      });
      if (output instanceof ReadableStream) {
        return output as ReadableStream<Uint8Array>;
      }
      // Some models return plain JSON even when stream is passed; wrap into a single SSE delta
      const text = extractTextFromWorkersAi(output);
      if (text) {
        const encoder = new TextEncoder();
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ response: text })}\n\n`));
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
      }
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('ai_service_unavailable');
}

export async function generateReply(
  env: LlmEnv,
  messages: ChatTurn[],
  timeoutMs = 20_000,
): Promise<{ text: string; provider: ActiveProvider }> {
  const provider = resolveProvider(env);
  if (provider === 'custom') {
    const text = await callCustomOpenAiCompatible(env, messages, timeoutMs);
    return { text, provider };
  }
  if (provider === 'workers-ai') {
    const text = await callWorkersAi(env, messages);
    return { text, provider };
  }
  throw new Error('ai_not_configured');
}

/**
 * Opens an upstream LLM SSE stream and normalizes it into MindBridge SSE frames:
 *   data: {"type":"delta","text":"..."}\n\n
 *   data: {"type":"done","reply":"...","sessionId":"...","token":"...","provider":"...","locale":"..."}\n\n
 *   data: {"type":"error","code":"..."}\n\n
 */
export async function generateReplyStream(
  env: LlmEnv,
  messages: ChatTurn[],
  meta: {
    maxReplyChars: number;
    sessionId: string;
    token: string;
    locale: 'zh' | 'en';
    timeoutMs?: number;
  },
): Promise<{ stream: ReadableStream<Uint8Array>; provider: ActiveProvider }> {
  const provider = resolveProvider(env);
  if (provider === 'none') throw new Error('ai_not_configured');

  const upstream =
    provider === 'custom'
      ? await openCustomOpenAiStream(env, messages, meta.timeoutMs ?? 25_000)
      : await openWorkersAiStream(env, messages);

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstream.getReader();
      let buffer = '';
      let accumulated = '';
      let charLen = 0;
      let truncated = false;

      const emit = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;

            const delta = extractDeltaFromChunkJson(data);
            if (!delta || truncated) continue;

            // Trim leading whitespace before first visible token
            const piece = charLen === 0 ? delta.replace(/^\s+/, '') : delta;
            if (!piece) continue;

            const pieceChars = Array.from(piece);
            if (charLen + pieceChars.length > meta.maxReplyChars) {
              const room = Math.max(0, meta.maxReplyChars - 1 - charLen);
              const clipped = `${pieceChars.slice(0, room).join('')}…`;
              accumulated += clipped;
              charLen = meta.maxReplyChars;
              truncated = true;
              emit({ type: 'delta', text: clipped });
            } else {
              accumulated += piece;
              charLen += pieceChars.length;
              emit({ type: 'delta', text: piece });
            }
          }
        }

        const finalText = accumulated.trim();
        if (!finalText) {
          emit({ type: 'error', code: 'ai_response_invalid' });
        } else {
          emit({
            type: 'done',
            ok: true,
            source: 'model',
            provider,
            reply: finalText,
            sessionId: meta.sessionId,
            token: meta.token,
            locale: meta.locale,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'ai_service_unavailable';
        const code = ['ai_rate_limited', 'ai_access_denied', 'ai_response_invalid', 'ai_not_configured'].includes(msg)
          ? msg
          : 'ai_service_unavailable';
        emit({ type: 'error', code });
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        controller.close();
      }
    },
  });

  return { stream, provider };
}

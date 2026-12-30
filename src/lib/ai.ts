import persona from '../content/persona.json';
import chat from '../content/locales/chat.json';
import { guardrailsFor, LIMITS, type RiskTier } from './guardrails';
import type { Language, TalkStyle } from './store';

const ENDPOINT = '/functions/v1/app';

export type ServiceMode = 'live' | 'unconfigured' | 'unavailable';
type ErrorKey = keyof typeof chat.zh.chat.error;

export type TurnResult =
  | { kind: 'reply'; text: string; sessionId: string; token: string; source: 'model'; replyLocale: Language }
  | { kind: 'blocked'; tier: string; copy: string; copyKey?: string }
  | { kind: 'unknown'; copy: string; code: string; copyKey?: string }
  | { kind: 'invalid'; copy: string; copyKey: string; values?: Record<string, string | number> };

let modeCache: ServiceMode | null = null;

function interpolate(text: string, values?: Record<string, string | number>) {
  if (!values) return text;
  return Object.entries(values).reduce((out, [name, value]) => out.replaceAll(`{${name}}`, String(value)), text);
}

function errorCopy(locale: Language, key: ErrorKey, values?: Record<string, string | number>) {
  return interpolate(chat[locale].chat.error[key], values);
}

function errorKeyForCode(code: string): ErrorKey {
  switch (code) {
    case 'ai_not_configured': return 'aiNotConfigured';
    case 'ai_access_denied': return 'aiAccessDenied';
    case 'ai_rate_limited': return 'rateLimited';
    case 'ai_request_rejected': return 'aiRequestRejected';
    case 'ai_response_invalid': return 'aiResponseInvalid';
    case 'ai_initialization_pending': return 'aiInitializationPending';
    case 'ai_initialization_conflict': return 'aiInitializationConflict';
    case 'ai_timeout': return 'aiTimeout';
    case 'conversation_forbidden': return 'conversationForbidden';
    default: return 'aiServiceUnavailable';
  }
}

/** Probe the same-origin service. A missing local Function falls back to clearly labeled demo replies. */
export async function probeService(): Promise<ServiceMode> {
  if (modeCache) return modeCache;
  try {
    const res = await fetch(`${ENDPOINT}?action=health`, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) {
      modeCache = 'unavailable';
      return modeCache;
    }
    const data = await res.json();
    modeCache = data?.ok === true && data.mode === 'live' ? 'live' : 'unconfigured';
  } catch {
    modeCache = 'unavailable';
  }
  return modeCache;
}

const tooLong = (text: string) => Array.from(text).length > LIMITS.maxInputChars;

export async function sendTurn(input: {
  text: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  sessionId?: string;
  token?: string;
  locale?: Language;
  context?: string;
  style?: TalkStyle;
  onDelta?: (partialText: string) => void;
}): Promise<TurnResult> {
  const locale = input.locale ?? 'zh';
  const count = Array.from(input.text).length;
  if (tooLong(input.text)) {
    const values = { count, limit: LIMITS.maxInputChars };
    return { kind: 'invalid', copy: errorCopy(locale, 'textTooLong', values), copyKey: 'chat.error.textTooLong', values };
  }
  const mode = await probeService();
  if (mode !== 'live') {
    return { kind: 'unknown', copy: '', code: mode === 'unconfigured' ? 'ai_not_configured' : 'service_unreachable' };
  }
  const wantsStream = typeof input.onDelta === 'function';
  const body = {
    text: input.text,
    history: input.history.slice(-LIMITS.maxHistoryTurns),
    locale,
    ...(wantsStream ? { stream: true } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.token ? { token: input.token } : {}),
    ...(input.context ? { context: input.context } : {}),
    ...(input.style ? { style: input.style } : {}),
  };
  try {
    const res = await fetch(`${ENDPOINT}?action=reply`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: wantsStream ? 'text/event-stream, application/json' : 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 413) {
      const values = { limit: LIMITS.maxInputChars };
      return { kind: 'invalid', copy: errorCopy(locale, 'payloadTooLong', values), copyKey: 'chat.error.payloadTooLong', values };
    }
    if (res.status === 429) return { kind: 'unknown', copy: errorCopy(locale, 'rateLimited'), copyKey: 'chat.error.rateLimited', code: 'ai_rate_limited' };
    if (res.status === 403) return { kind: 'unknown', copy: errorCopy(locale, 'conversationForbidden'), copyKey: 'chat.error.conversationForbidden', code: 'conversation_forbidden' };
    if (!res.ok) return { kind: 'unknown', copy: errorCopy(locale, 'aiServiceUnavailable'), copyKey: 'chat.error.aiServiceUnavailable', code: 'ai_service_unavailable' };

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let partial = '';
      let donePayload: Record<string, unknown> | null = null;
      let errCode = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;
          try {
            const evt = JSON.parse(raw) as Record<string, unknown>;
            if (evt.type === 'delta' && typeof evt.text === 'string') {
              partial += evt.text;
              input.onDelta?.(partial);
            } else if (evt.type === 'done') {
              donePayload = evt;
            } else if (evt.type === 'error' && typeof evt.code === 'string') {
              errCode = evt.code;
            }
          } catch {
            // ignore malformed frame
          }
        }
      }

      if (donePayload && typeof donePayload.reply === 'string' && donePayload.reply.trim()) {
        const text = donePayload.reply.slice(0, LIMITS.maxReplyChars);
        return {
          kind: 'reply',
          text,
          sessionId: String(donePayload.sessionId || ''),
          token: String(donePayload.token || ''),
          source: 'model',
          replyLocale: donePayload.locale === 'en' ? 'en' : donePayload.locale === 'zh' ? 'zh' : locale,
        };
      }
      if (partial.trim()) {
        return {
          kind: 'reply',
          text: partial.trim().slice(0, LIMITS.maxReplyChars),
          sessionId: input.sessionId ?? '',
          token: input.token ?? '',
          source: 'model',
          replyLocale: locale,
        };
      }
      const code = errCode || 'ai_response_invalid';
      const key = errorKeyForCode(code);
      return { kind: 'unknown', copy: errorCopy(locale, key), copyKey: `chat.error.${key}`, code };
    }

    const data = await res.json();
    if (data?.blocked === true) {
      const tier = String(data.tier || '') as RiskTier;
      const rule = guardrailsFor(locale).tiers.find(item => item.id === tier);
      return {
        kind: 'blocked', tier,
        copy: typeof data.copy === 'string' && data.copy ? data.copy : rule?.reply ?? guardrailsFor(locale).interceptCopy,
        ...(rule ? { copyKey: `risk.${tier}` } : {}),
      };
    }
    if (data?.ok === true && typeof data.reply === 'string' && data.reply.trim()) {
      const text = data.reply.slice(0, LIMITS.maxReplyChars);
      return { kind: 'reply', text, sessionId: String(data.sessionId || ''), token: String(data.token || ''), source: 'model', replyLocale: data.locale === 'en' ? 'en' : data.locale === 'zh' ? 'zh' : locale };
    }
    const code = typeof data?.code === 'string' ? data.code : 'ai_response_invalid';
    const key = errorKeyForCode(code);
    return { kind: 'unknown', copy: typeof data?.copy === 'string' && data.copy ? data.copy : errorCopy(locale, key), copyKey: `chat.error.${key}`, code };
  } catch {
    return { kind: 'unknown', copy: errorCopy(locale, 'aiTimeout'), copyKey: 'chat.error.aiTimeout', code: 'ai_timeout' };
  }
}

// Kept for compatibility; localized rendering uses t(`chat.service.${mode}`).
export const SERVICE_LABEL: Record<ServiceMode, string> = chat.zh.chat.service;
export const PERSONA = persona;

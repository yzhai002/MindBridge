import guardrails from '../content/guardrails.json';
import guardrailsEn from '../content/guardrails.en.json';
import channels from '../content/channels.json';
import channelsEn from '../content/channels.en.json';
import persona from '../content/persona.json';
import chat from '../content/locales/chat.json';
import type { ChatMessage, Language } from './store';

export type RiskTier = 'direct' | 'vague' | 'indirect';
export type ChannelKind = 'website' | 'facebook' | 'hotline' | 'in-person';

export interface RiskHit {
  hit: boolean;
  tier: RiskTier | null;
  name: string;
  matched: string[];
  copy: string;
  actionLabel: string;
  interceptCopy: string;
}

export interface Channel {
  id: string;
  name: string;
  kind: ChannelKind;
  phone?: string;
  url?: string;
  hours: string;
  how: string;
  cost: string;
  note: string;
  source: string;
}

interface GuardrailTier {
  id: RiskTier;
  name: string;
  patterns: string[];
  patternsZh?: string[];
  reply: string;
  actionLabel: string;
}

export interface GuardrailContent {
  principle: string;
  tiers: GuardrailTier[];
  interceptCopy: string;
  fallback: { rule: string; copy: string };
  neverSay: string[];
  note: string;
}

const GUARDRAILS: Record<Language, GuardrailContent> = { zh: guardrails as GuardrailContent, en: guardrailsEn as GuardrailContent };
const CHANNELS: Record<Language, Channel[]> = { zh: channels as Channel[], en: channelsEn as Channel[] };
const ORDER: RiskTier[] = ['direct', 'vague', 'indirect'];

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

/** Both language pattern sets are always active, independent of the selected UI locale. */
const ALL_PATTERNS: Record<RiskTier, string[]> = Object.fromEntries(ORDER.map(id => {
  const zh = GUARDRAILS.zh.tiers.find(tier => tier.id === id);
  const en = GUARDRAILS.en.tiers.find(tier => tier.id === id);
  return [id, [...new Set([...(zh?.patterns ?? []), ...(en?.patterns ?? []), ...(en?.patternsZh ?? [])])]];
})) as Record<RiskTier, string[]>;

export function guardrailsFor(locale: Language = 'zh'): GuardrailContent {
  return GUARDRAILS[locale];
}

export function channelsFor(locale: Language = 'zh'): Channel[] {
  return CHANNELS[locale];
}

/** Risk matching is bilingual; only the returned copy follows the validated/selected locale. */
export function detectRisk(text: string, locale: Language = 'zh'): RiskHit {
  const content = guardrailsFor(locale);
  const source = normalize(text);
  for (const tier of ORDER) {
    const rule = content.tiers.find(item => item.id === tier)!;
    const matched = ALL_PATTERNS[tier].filter(pattern => source.includes(normalize(pattern)));
    if (matched.length) {
      return { hit: true, tier, name: rule.name, matched, copy: rule.reply, actionLabel: rule.actionLabel, interceptCopy: content.interceptCopy };
    }
  }
  return { hit: false, tier: null, name: '', matched: [], copy: '', actionLabel: '', interceptCopy: content.interceptCopy };
}

// Chinese exports remain the default for existing protocol callers.
export const PINNED_CHANNELS = channels as Channel[];
export const INTERCEPT_COPY = guardrails.interceptCopy;
export const FALLBACK_COPY = guardrails.fallback.copy;
export const NEVER_SAY = guardrails.neverSay;
export const AI_LABEL = persona.label;
export const DEMO_NOTE = persona.demoNote;
export const LIMITS = persona.limits;

export type DemoKey = 'school' | 'sleep' | 'friends' | 'feelings' | 'family' | 'general';
const DEMO_COPY: Record<Language, Record<DemoKey, string>> = {
  zh: chat.zh.chat.demo,
  en: chat.en.chat.demo,
};

/** Local samples are system copy, not model output; their stable key supports safe re-rendering after a language switch. */
const DEMO_REPLIES: { key: DemoKey; patterns: string[] }[] = [
  { key: 'school', patterns: ['考试', '成绩', '作业', '学习', '排名', '赶进度', '功课', 'exam', 'schoolwork', 'assignment', 'study', 'grades', 'ranking', 'deadline', 'coursework'] },
  { key: 'sleep', patterns: ['睡不着', '失眠', '熬夜', '睡不醒', '熬', '困', '作息', 'insomnia', "can't sleep", 'cannot sleep', 'cant sleep', 'tired all day', 'sleep schedule'] },
  { key: 'friends', patterns: ['朋友', '同学', '孤立', '排挤', '没人', '吵架', '被讨厌', '孤单', 'friend', 'classmate', 'isolated', 'excluded', 'alone', 'argument', 'lonely'] },
  { key: 'feelings', patterns: ['烦', '生气', '火', '崩溃', '哭', '委屈', '累', '没意思', 'overwhelmed', 'angry', 'furious', 'breaking down', 'crying', 'exhausted', 'fed up'] },
  { key: 'family', patterns: ['爸妈', '父母', '家里', '家长', '骂', '期待', 'parent', 'family', 'mom', 'dad', 'mother', 'father', 'yelling', 'expectations'] },
];

export function demoReplyKey(text: string): string {
  const source = normalize(text);
  const hit = DEMO_REPLIES.find(reply => reply.patterns.some(pattern => source.includes(normalize(pattern))));
  return `chat.demo.${hit?.key ?? 'general'}`;
}

export function demoReply(text: string, locale: Language = 'zh'): string {
  const key = demoReplyKey(text).split('.').pop() as DemoKey;
  return DEMO_COPY[locale][key];
}

export function messageTierId(message: ChatMessage): RiskTier | undefined {
  return message.tierId ?? guardrailsFor('zh').tiers.find(tier => tier.id === message.tier || tier.name === message.tier)?.id;
}

export function localizedMessageText(message: ChatMessage, locale: Language, translate: (key: string) => string): string {
  const tierId = messageTierId(message);
  if (message.source === 'blocked' && tierId) {
    return guardrailsFor(locale).tiers.find(tier => tier.id === tierId)?.reply ?? message.text;
  }
  if ((message.source === 'demo' || message.source === 'unknown') && message.copyKey?.startsWith('chat.')) {
    return translate(message.copyKey);
  }
  return message.text;
}

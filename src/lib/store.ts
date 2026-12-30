import type { Answers, Report } from './scoring';

const NS = 'mindbridge';
const key = (name: string) => `${NS}.${name}`;

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: string;
  /** model = 真实模型回复；demo = 本地演示回复；blocked = 护栏拦截；unknown = 判读失败兜底 */
  source: 'model' | 'demo' | 'blocked' | 'unknown';
  tier?: string;
  locale?: Language;
  replyLocale?: Language;
  copyKey?: string;
  tierId?: 'direct' | 'vague' | 'indirect';
}

export interface Conversation {
  id: string;
  startedAt: string;
  updatedAt: string;
  sessionId?: string;
  token?: string;
  messages: ChatMessage[];
}

export interface StoredReport { id: string; date: string; report: Report; answers: Answers; read: boolean; }
export type MoodId = 'calm' | 'charged' | 'tired' | 'tense' | 'low';
export interface MoodCheckin { id: string; mood: MoodId; note: string; at: string; }
export type TalkStyle = 'listen' | 'clarify';
export type EventType = 'assess_start' | 'assess_abandon' | 'assess_submit' | 'report_open' | 'report_read' | 'help_click' | 'talk_open' | 'talk_send' | 'talk_turn' | 'talk_blocked' | 'consent_accept' | 'teachers_open' | 'board_open' | 'mood_checkin' | 'breathe_done';
export interface LogEvent { type: EventType; at: string; meta?: Record<string, string | number | boolean>; }

export type Language = 'zh' | 'en';
export type ColorMode = 'light' | 'dark';
export interface Settings { sound: boolean; volume: number; reducedMotion: boolean; paperTheme: string; language: Language; colorMode?: ColorMode; }
export const DEFAULT_SETTINGS: Settings = { sound: false, volume: 0.3, reducedMotion: false, paperTheme: 'garden', language: 'zh', colorMode: 'light' };

function read<T>(name: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key(name));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(name: string, value: unknown): boolean {
  try { localStorage.setItem(key(name), JSON.stringify(value)); return true; } catch { return false; }
}

export const storageAvailable = () => {
  try { const probe = `${NS}.probe`; localStorage.setItem(probe, '1'); localStorage.removeItem(probe); return true; } catch { return false; }
};

export const loadSettings = (): Settings => {
  const stored = read<Partial<Settings>>('settings', {});
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    language: stored.language === 'en' ? 'en' : 'zh',
    colorMode: stored.colorMode === 'dark' ? 'dark' : 'light',
  };
};
export const saveSettings = (s: Settings) => write('settings', s);

export const loadReports = () => read<StoredReport[]>('reports', []);
export function addReport(report: Report, answers: Answers) {
  const list = loadReports();
  list.unshift({ id: report.id, date: report.date, report, answers, read: false });
  write('reports', list.slice(0, 50));
  return report.id;
}
export const markReportRead = (id: string) => {
  const list = loadReports();
  const item = list.find(r => r.id === id);
  if (!item || item.read) return false;
  item.read = true;
  write('reports', list);
  return true;
};
export const latestReport = () => loadReports()[0]?.report;
export const latestReportForCategory = (categoryId: string) =>
  loadReports().find(r => r.report.categoryId === categoryId)?.report;

export const loadAssessDraft = (categoryId: string): Answers => {
  const all = read<Record<string, Answers>>('assess_drafts', {});
  return all[categoryId] ?? {};
};
export const saveAssessDraft = (categoryId: string, answers: Answers) => {
  const all = read<Record<string, Answers>>('assess_drafts', {});
  all[categoryId] = answers;
  write('assess_drafts', all);
};
export const clearAssessDraft = (categoryId: string) => {
  const all = read<Record<string, Answers>>('assess_drafts', {});
  delete all[categoryId];
  write('assess_drafts', all);
};

export const loadConversations = () => read<Conversation[]>('conversations', []);
export const activeConversation = () => loadConversations()[0];
export function saveConversation(convo: Conversation) {
  const list = loadConversations();
  const index = list.findIndex(c => c.id === convo.id);
  if (index >= 0) list[index] = convo; else list.unshift(convo);
  write('conversations', list.slice(0, 30));
}
export function newConversation(): Conversation {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), startedAt: now, updatedAt: now, messages: [] };
}
export function deleteConversation(id: string): Conversation[] {
  const next = loadConversations().filter(c => c.id !== id);
  write('conversations', next);
  return next;
}

export const loadTalkDraft = (): string => read<string>('talk_draft', '');
export const saveTalkDraft = (text: string) => write('talk_draft', text);
export const clearTalkDraft = () => write('talk_draft', '');

export const loadCheckins = (): MoodCheckin[] => read<MoodCheckin[]>('checkins', []);
export function addCheckin(mood: MoodId, note = ''): MoodCheckin {
  const entry: MoodCheckin = {
    id: crypto.randomUUID(),
    mood,
    note: note.trim().slice(0, 120),
    at: new Date().toISOString(),
  };
  const list = loadCheckins();
  list.unshift(entry);
  write('checkins', list.slice(0, 90));
  log('mood_checkin', { mood });
  return entry;
}
export function deleteCheckin(id: string): MoodCheckin[] {
  const next = loadCheckins().filter(item => item.id !== id);
  write('checkins', next);
  return next;
}

export const loadEvents = () => read<LogEvent[]>('events', []);
export function log(type: EventType, meta?: LogEvent['meta']) {
  const list = loadEvents();
  list.push({ type, at: new Date().toISOString(), meta });
  write('events', list.slice(-2000));
}

export const consentState = () => read<{ accepted: boolean; at: string }>('consent', { accepted: false, at: '' });
export const acceptConsent = () => { write('consent', { accepted: true, at: new Date().toISOString() }); log('consent_accept'); };
export const withdrawConsent = () => write('consent', { accepted: false, at: '' });

export const loadDismissedResources = (): string[] => read<string[]>('dismissed_resources', []);
export const saveDismissedResources = (ids: string[]) => write('dismissed_resources', [...new Set(ids)]);

export const loadSavedResources = (): string[] => read<string[]>('saved_resources', []);
export const saveSavedResources = (ids: string[]) => write('saved_resources', [...new Set(ids)]);

export function exportAll(language: Language = loadSettings().language) {
  return JSON.stringify({
    format: 'mindbridge-local', version: 2, exportedAt: new Date().toISOString(),
    note: language === 'en'
      ? 'These anonymous records are stored in this browser and contain no names, classes or directly identifying information. The backup is readable text; keep it safe.'
      : '这是本机浏览器里的匿名记录，不含姓名、班级或任何可直接识别身份的信息。备份文件为可读文本，请自行妥善保管。',
    reports: loadReports(),
    conversations: loadConversations(),
    checkins: loadCheckins(),
    savedResources: loadSavedResources(),
    events: loadEvents(),
    settings: loadSettings(),
    consent: consentState(),
  }, null, 2);
}

export function importAll(raw: string): {
  ok: boolean;
  counts?: { reports: number; conversations: number; checkins: number };
} {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || parsed.format !== 'mindbridge-local') {
      return { ok: false };
    }
    const reports = Array.isArray(parsed.reports) ? (parsed.reports as StoredReport[]).slice(0, 50) : null;
    const conversations = Array.isArray(parsed.conversations) ? (parsed.conversations as Conversation[]).slice(0, 30) : null;
    const checkins = Array.isArray(parsed.checkins) ? (parsed.checkins as MoodCheckin[]).slice(0, 90) : [];
    const events = Array.isArray(parsed.events) ? (parsed.events as LogEvent[]).slice(-2000) : null;
    if (!reports || !conversations) return { ok: false };

    write('reports', reports);
    write('conversations', conversations);
    write('checkins', checkins);
    if (events) write('events', events);
    if (Array.isArray(parsed.savedResources)) {
      saveSavedResources(parsed.savedResources.filter((x): x is string => typeof x === 'string'));
    }
    if (parsed.settings && typeof parsed.settings === 'object') {
      saveSettings({ ...DEFAULT_SETTINGS, ...(parsed.settings as Partial<Settings>) });
    }
    if (parsed.consent && typeof parsed.consent === 'object') {
      const c = parsed.consent as { accepted?: unknown; at?: unknown };
      if (typeof c.accepted === 'boolean' && typeof c.at === 'string') {
        write('consent', { accepted: c.accepted, at: c.at });
      }
    }
    return {
      ok: true,
      counts: { reports: reports.length, conversations: conversations.length, checkins: checkins.length },
    };
  } catch {
    return { ok: false };
  }
}

export function clearAll() {
  Object.keys(localStorage).filter(k => k.startsWith(`${NS}.`)).forEach(k => localStorage.removeItem(k));
}

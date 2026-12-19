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
export type EventType = 'assess_start' | 'assess_abandon' | 'assess_submit' | 'report_open' | 'report_read' | 'help_click' | 'talk_open' | 'talk_send' | 'talk_turn' | 'talk_blocked' | 'consent_accept' | 'teachers_open' | 'board_open';
export interface LogEvent { type: EventType; at: string; meta?: Record<string, string | number | boolean>; }

export type Language = 'zh' | 'en';
export interface Settings { sound: boolean; volume: number; reducedMotion: boolean; paperTheme: string; language: Language; }
export const DEFAULT_SETTINGS: Settings = { sound: false, volume: 0.3, reducedMotion: false, paperTheme: 'garden', language: 'zh' };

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
  return { ...DEFAULT_SETTINGS, ...stored, language: stored.language === 'en' ? 'en' : 'zh' };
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

export function exportAll(language: Language = loadSettings().language) {
  return JSON.stringify({
    format: 'mindbridge-local', version: 1, exportedAt: new Date().toISOString(),
    note: language === 'en'
      ? 'These anonymous records are stored in this browser and contain no names, classes or directly identifying information. The backup is readable text; keep it safe.'
      : '这是本机浏览器里的匿名记录，不含姓名、班级或任何可直接识别身份的信息。备份文件为可读文本，请自行妥善保管。',
    reports: loadReports(), conversations: loadConversations(), events: loadEvents(), settings: loadSettings(), consent: consentState(),
  }, null, 2);
}

export function clearAll() {
  Object.keys(localStorage).filter(k => k.startsWith(`${NS}.`)).forEach(k => localStorage.removeItem(k));
}

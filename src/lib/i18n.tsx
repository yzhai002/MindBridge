import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import zhCopy from '../content/copy.json';
import enCopy from '../content/copy.en.json';
import ui from '../content/ui.json';
import { loadSettings, saveSettings, type Language } from './store';

interface LanguageContextValue {
  locale: Language;
  setLanguage: (language: Language) => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);
const COPIES = { zh: zhCopy, en: enCopy } as const;
const CONTENT_MODULES = import.meta.glob('../content/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const CONTENT = Object.fromEntries(Object.entries(CONTENT_MODULES).map(([path, value]) => [path.match(/\/([^/]+)\.json$/)?.[1], value]));
const DOMAIN_UI = import.meta.glob('../content/locales/*.json', { eager: true, import: 'default' }) as Record<string, Record<string, unknown>>;
const UI: Record<Language, Record<string, unknown>> = {
  zh: { ...(ui.zh as Record<string, unknown>) },
  en: { ...(ui.en as Record<string, unknown>) },
};
for (const dictionaries of Object.values(DOMAIN_UI)) {
  for (const locale of ['zh', 'en'] as const) {
    const dictionary = dictionaries[locale];
    if (dictionary && typeof dictionary === 'object') Object.assign(UI[locale], dictionary);
  }
}

function syncDocument(locale: Language) {
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  document.title = locale === 'zh' ? '心桥 · MindBridge' : 'MindBridge · A bridge to be heard';
  document.querySelector('meta[name="description"]')?.setAttribute('content', locale === 'zh'
    ? '心桥 MindBridge · 面向青少年的情绪自我觉察工具：20 题四维测评、小桥的回信、透明规则的真人推荐。写完，有人接住你。'
    : 'MindBridge is an emotional self-awareness tool for young people: a four-dimension assessment, a thoughtful reply, and transparent routes to real human support.');
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Language>(() => loadSettings().language === 'en' ? 'en' : 'zh');
  useEffect(() => { syncDocument(locale); }, [locale]);
  const setLanguage = useCallback((language: Language) => {
    saveSettings({ ...loadSettings(), language });
    setLocale(language);
  }, []);
  const value = useMemo(() => ({ locale, setLanguage }), [locale, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const value = useContext(LanguageContext);
  if (!value) throw new Error('useLanguage must be used inside LanguageProvider');
  return value;
}

function lookup(dictionary: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((value, part) => value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined, dictionary);
}

export function useCopy() {
  const { locale } = useLanguage();
  return COPIES[locale] as typeof zhCopy;
}

export function useContent<T>(name: string): T {
  const { locale } = useLanguage();
  const chinese = CONTENT[name] as T;
  const english = CONTENT[`${name}.en`] as T | undefined;
  return locale === 'en' && english !== undefined ? english : chinese;
}

export function useI18n() {
  const { locale, setLanguage } = useLanguage();
  const intlLocale = locale === 'zh' ? 'zh-CN' : 'en';
  const t = useCallback((key: string, values?: Record<string, string | number>) => {
    const localized = lookup(UI[locale], key);
    const fallback = lookup(UI.zh, key);
    let text = typeof localized === 'string' ? localized : typeof fallback === 'string' ? fallback : key;
    if (values) {
      for (const [name, replacement] of Object.entries(values)) text = text.replaceAll(`{${name}}`, String(replacement));
    }
    return text;
  }, [locale]);
  const formatDate = useCallback((value: string | Date, options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' }) => new Intl.DateTimeFormat(intlLocale, options).format(typeof value === 'string' ? new Date(value) : value), [intlLocale]);
  const formatNumber = useCallback((value: number, options: Intl.NumberFormatOptions = { maximumFractionDigits: 2 }) => new Intl.NumberFormat(intlLocale, options).format(value), [intlLocale]);
  const formatList = useCallback((values: readonly string[], type: 'conjunction' | 'disjunction' = 'conjunction') => new Intl.ListFormat(intlLocale, { style: 'long', type }).format(values), [intlLocale]);
  return useMemo(() => ({ locale, intlLocale, setLanguage, t, formatDate, formatNumber, formatList }), [locale, intlLocale, setLanguage, t, formatDate, formatNumber, formatList]);
}

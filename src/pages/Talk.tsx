import { useEffect, useMemo, useRef, useState } from 'react';
import { Letter, AiBadge } from '../components/Letter';
import { ChannelCard } from '../components/Crisis';
import { ConsentGate } from '../components/Consent';
import { useContent, useI18n } from '../lib/i18n';
import { detectRisk, demoReply, demoReplyKey, localizedMessageText, LIMITS, messageTierId, type Channel, type GuardrailContent, type RiskTier } from '../lib/guardrails';
import { probeService, sendTurn, type ServiceMode } from '../lib/ai';
import { downloadLetterMarkdown, downloadLetterPng } from '../lib/letterCard';
import {
  acceptConsent,
  activeConversation,
  clearTalkDraft,
  consentState,
  deleteConversation,
  loadConversations,
  loadReports,
  loadTalkDraft,
  log,
  newConversation,
  saveConversation,
  saveTalkDraft,
  type ChatMessage,
  type Conversation,
  type Settings,
  type TalkStyle,
} from '../lib/store';
import { dimensionMax, localizeDimension, type AssessmentBank, type QuestionBank, type RuleBook } from '../lib/scoring';
import { sound } from '../sound';
import { Send, Plus, Sparkles, ShieldAlert, Feather, X, Trash2, Search, ImageDown, FileText, Check } from 'lucide-react';

const now = () => new Date().toISOString();
const charCount = (value: string) => Array.from(value).length;

type Notice = { key: string; values?: Record<string, string | number> } | null;

function hashParams() {
  const idx = location.hash.indexOf('?');
  return idx >= 0 ? new URLSearchParams(location.hash.slice(idx + 1)) : new URLSearchParams();
}

export default function Talk({ settings }: { settings: Settings }) {
  const { locale, t, formatDate, formatNumber } = useI18n();
  const guardrails = useContent<GuardrailContent>('guardrails');
  const persona = useContent<{ label: string; demoNote: string }>('persona');
  const channels = useContent<Channel[]>('channels');
  const assessments = useContent<AssessmentBank>('assessments');
  const questions = useContent<QuestionBank>('questions');
  const rules = useContent<RuleBook>('rules');

  const initialReportContext = useMemo(() => {
    const params = hashParams();
    if (params.get('from') !== 'report') return null;
    const reports = loadReports();
    const targetId = params.get('id');
    const report = (targetId ? reports.find(r => r.id === targetId)?.report : reports[0]?.report) ?? reports[0]?.report;
    if (!report) return null;
    const dims = report.dimensions
      .filter(d => d.complete)
      .map(d => localizeDimension(d, assessments, questions, rules, { label: '—', advice: '' }))
      .sort((a, b) => b.score / dimensionMax(b) - a.score / dimensionMax(a));
    if (dims.length === 0) return null;
    const cat = assessments.categories.find(c => c.id === report.categoryId);
    const catName = cat?.title ?? report.categoryTitle ?? '';
    const topStr = dims.slice(0, 2).map(d => `${d.name} ${d.score}/${dimensionMax(d)}`).join(' · ');
    return {
      summary: `${catName ? `${catName}：` : ''}${topStr}`,
      catName: catName || dims[0].name,
      topName: dims[0].name,
    };
  }, [assessments, questions, rules]);

  const initial = useMemo(() => {
    if (initialReportContext) return newConversation();
    return activeConversation() ?? newConversation();
  }, [initialReportContext]);

  const [convo, setConvo] = useState<Conversation>(initial);
  const [reportContext, setReportContext] = useState<string | null>(() => initialReportContext?.summary ?? null);
  const [style, setStyle] = useState<TalkStyle>('listen');
  const [draft, setDraft] = useState(() =>
    initialReportContext
      ? t('chat.reportContextDraft', { category: initialReportContext.catName, top: initialReportContext.topName })
      : loadTalkDraft(),
  );
  const [busy, setBusy] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [mode, setMode] = useState<ServiceMode | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [consentFor, setConsentFor] = useState<string | null>(null);
  const [list, setList] = useState<Conversation[]>(() => loadConversations());
  const [searchQuery, setSearchQuery] = useState('');
  const [exportedTag, setExportedTag] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { log('talk_open'); void probeService().then(setMode); }, []);
  useEffect(() => {
    if (convo.messages.length === 0 && !busy) return;
    endRef.current?.scrollIntoView({ behavior: settings.reducedMotion ? 'auto' : 'smooth', block: 'end' });
  }, [convo.messages, busy, streamingText, settings.reducedMotion]);

  // Auto-save compose draft locally so switching routes never loses half-written letters
  useEffect(() => {
    saveTalkDraft(draft);
  }, [draft]);

  const stamp = (iso: string) => formatDate(iso, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const serial = (index: number) => `№ ${formatNumber(index + 1, { minimumIntegerDigits: 2, useGrouping: false })}`;

  const update = (record: Conversation) => {
    const next = { ...record, updatedAt: now() };
    saveConversation(next);
    setConvo(next);
    setList(loadConversations());
  };

  const keySound = () => { if (settings.sound) sound.play('key'); };

  const type = (value: string) => {
    setDraft(value);
    const count = charCount(value);
    setNotice(count > LIMITS.maxInputChars
      ? { key: 'chat.tooLong', values: { count, limit: LIMITS.maxInputChars } }
      : null);
  };

  /** Send only after the client guardrail; a risk hit never makes a network request. */
  const dispatch = async (text: string, history: ChatMessage[]) => {
    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', text, at: now(), source: 'model' };
    const withUser = [...history, userMsg];

    const risk = detectRisk(text, locale);
    if (risk.hit) {
      const blocked: ChatMessage = {
        id: crypto.randomUUID(), role: 'assistant', text: risk.copy, at: now(), source: 'blocked',
        tier: risk.name, tierId: risk.tier!, copyKey: `risk.${risk.tier}`, locale,
      };
      update({ ...convo, messages: [...withUser, blocked] });
      log('talk_blocked', { tier: risk.tier ?? 'unknown', from: 'client' });
      setDraft('');
      clearTalkDraft();
      setNotice(null);
      return;
    }

    if (!consentState().accepted) { setConsentFor(text); return; }

    setBusy(true);
    setStreamingText('');
    setDraft('');
    clearTalkDraft();
    setNotice(null);
    update({ ...convo, messages: withUser });
    try {
      const result = await sendTurn({
        text,
        history: history.map(message => ({ role: message.role, text: message.text })),
        locale,
        style,
        onDelta: partial => setStreamingText(partial),
        ...(reportContext ? { context: reportContext } : {}),
        ...(convo.sessionId ? { sessionId: convo.sessionId, token: convo.token } : {}),
      });
      log('talk_send');

      if (result.kind === 'reply') {
        const msg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', text: result.text, at: now(), source: 'model', replyLocale: result.replyLocale };
        update({ ...convo, messages: [...withUser, msg], sessionId: result.sessionId, token: result.token });
        log('talk_turn', { source: 'model' });
      } else if (result.kind === 'blocked') {
        const tierId = guardrails.tiers.some(tier => tier.id === result.tier) ? result.tier as RiskTier : undefined;
        const msg: ChatMessage = {
          id: crypto.randomUUID(), role: 'assistant', text: result.copy, at: now(), source: 'blocked',
          tier: result.tier, ...(tierId ? { tierId, copyKey: `risk.${tierId}` } : {}), locale,
        };
        update({ ...convo, messages: [...withUser, msg] });
        log('talk_blocked', { tier: result.tier, from: 'server' });
      } else if (result.kind === 'invalid') {
        setNotice({ key: result.copyKey, values: result.values });
        setDraft(text);
      } else if (!result.copy) {
        const msg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', text: demoReply(text, locale), at: now(), source: 'demo', copyKey: demoReplyKey(text), locale };
        update({ ...convo, messages: [...withUser, msg] });
        log('talk_turn', { source: 'demo' });
      } else {
        const msg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', text: result.copy || guardrails.fallback.copy, at: now(), source: 'unknown', copyKey: result.copyKey, locale };
        update({ ...convo, messages: [...withUser, msg] });
        log('talk_turn', { source: 'unknown' });
      }
    } finally {
      setBusy(false);
      setStreamingText('');
    }
  };

  const send = () => {
    const text = draft.trim();
    if (!text || busy || notice) return;
    void dispatch(text, convo.messages);
  };

  const startNew = () => {
    const fresh = newConversation();
    setConvo(fresh);
    setDraft('');
    clearTalkDraft();
    setNotice(null);
    setConsentFor(null);
    setReportContext(null);
    setList(loadConversations());
  };

  const openConvo = (item: Conversation) => {
    setConvo(item);
    setNotice(null);
    setConsentFor(null);
  };

  const removeConvo = (id: string) => {
    if (!window.confirm(t('chat.confirmDelete'))) return;
    const remaining = deleteConversation(id);
    setList(remaining);
    if (convo.id === id) {
      setConvo(remaining[0] ?? newConversation());
    }
  };

  const pairs = useMemo(() => {
    const out: { user?: ChatMessage; reply?: ChatMessage; key: string }[] = [];
    convo.messages.forEach(message => {
      if (message.role === 'user') out.push({ user: message, key: message.id });
      else if (out.length) out[out.length - 1].reply = message;
      else out.push({ reply: message, key: message.id });
    });
    return out;
  }, [convo.messages]);

  const starters = [0, 1, 2, 3].map(i => t(`chat.starters.${i}`)).filter(s => !s.startsWith('chat.starters.'));

  const pickStarter = (text: string) => {
    type(text);
    editorRef.current?.focus();
  };

  const tierIdFor = (message: ChatMessage): RiskTier | undefined => messageTierId(message);
  const replyText = (message: ChatMessage) => localizedMessageText(message, locale, t);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(item =>
      item.messages.some(msg => {
        const content = msg.role === 'user' ? msg.text : localizedMessageText(msg, locale, t);
        return content.toLowerCase().includes(q);
      }),
    );
  }, [list, searchQuery, locale, t]);

  const exportCurrent = (format: 'png' | 'md') => {
    if (convo.messages.length === 0) return;
    const opts = {
      brand: locale === 'en' ? 'MindBridge · Letter' : '心桥 · MindBridge',
      locale,
      dark: settings.colorMode === 'dark',
      dateLabel: stamp(convo.updatedAt),
      userLabel: t('chat.outgoingLabel'),
      replyLabel: t('chat.replyLabel'),
      disclaimer: t('chat.exportDisclaimer'),
      resolveText: (msg: ChatMessage) => (msg.role === 'user' ? msg.text : replyText(msg)),
    };
    if (format === 'png') downloadLetterPng(convo, opts);
    else downloadLetterMarkdown(convo, opts);
    setExportedTag(format);
    setTimeout(() => setExportedTag(null), 2200);
  };

  return (
    <div className="mb-page talk">
      <header className="mb-page-head">
        <span className="mb-eyebrow">{t('chat.eyebrow')}</span>
        <h1>{t('chat.title')}</h1>
        <p>{t('chat.hint')}</p>
        <p className={`mb-service ${mode ?? 'pending'}`}><Sparkles size={13} />{mode === null ? t('chat.checkingService') : t(`chat.service.${mode}`)}</p>
      </header>

      <div className="mb-talk-layout">
        <aside className="mb-talk-side">
          <button className="mb-secondary" onClick={startNew}><Plus size={15} />{t('chat.newChat')}</button>
          <h2>{t('chat.history')}</h2>
          {list.length > 0 && (
            <div className="mb-history-search">
              <Search size={13} aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={t('chat.searchPlaceholder')}
                aria-label={t('chat.searchPlaceholder')}
              />
              {searchQuery && (
                <button type="button" className="mb-history-search-clear" onClick={() => setSearchQuery('')} aria-label="Clear">
                  <X size={12} />
                </button>
              )}
            </div>
          )}
          <ul>
            {filteredList.map(item => (
              <li key={item.id} className="mb-history-item">
                <button className={`mb-history-open${item.id === convo.id ? ' active' : ''}`} onClick={() => openConvo(item)}>
                  <b>{item.messages.find(message => message.role === 'user')?.text.slice(0, 16) || t('chat.emptyHistory')}</b>
                  <span>{stamp(item.updatedAt)} · {item.messages.length === 1
                    ? t('chat.messageCountOne', { count: formatNumber(item.messages.length) })
                    : t('chat.messageCount', { count: formatNumber(item.messages.length) })}</span>
                </button>
                <button
                  type="button"
                  className="mb-history-del"
                  aria-label={t('chat.deleteChat')}
                  title={t('chat.deleteChat')}
                  onClick={() => removeConvo(item.id)}
                >
                  <Trash2 size={13} />
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="mb-none">{t('chat.noHistory')}</li>}
            {list.length > 0 && filteredList.length === 0 && (
              <li className="mb-none">{t('chat.searchEmpty', { q: searchQuery.trim() })}</li>
            )}
          </ul>
        </aside>

        <div className="mb-talk-main">
          {convo.messages.length > 0 && (
            <div className="mb-thread-toolbar">
              <span className="mb-micro">
                {stamp(convo.updatedAt)} · {convo.messages.length === 1
                  ? t('chat.messageCountOne', { count: formatNumber(convo.messages.length) })
                  : t('chat.messageCount', { count: formatNumber(convo.messages.length) })}
              </span>
              <div className="mb-thread-toolbar-actions">
                <button type="button" className="mb-secondary sm" onClick={() => exportCurrent('png')}>
                  {exportedTag === 'png' ? <Check size={13} /> : <ImageDown size={13} />}
                  {exportedTag === 'png' ? t('chat.exportedNotice') : t('chat.exportPng')}
                </button>
                <button type="button" className="mb-secondary sm" onClick={() => exportCurrent('md')}>
                  {exportedTag === 'md' ? <Check size={13} /> : <FileText size={13} />}
                  {exportedTag === 'md' ? t('chat.exportedNotice') : t('chat.exportMd')}
                </button>
              </div>
            </div>
          )}
          {pairs.length === 0 && !busy && (
            <div className="mb-thread-empty">
              <Feather size={22} />
              <p>{t('chat.emptyHint')}</p>
              {starters.length > 0 && (
                <div className="mb-starters">
                  <span className="mb-starters-title">{t('chat.startersTitle')}</span>
                  <div className="mb-starter-chips">
                    {starters.map(starter => (
                      <button key={starter} type="button" className="mb-starter-chip" onClick={() => pickStarter(starter)}>
                        {starter}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="mb-thread">
            {pairs.map((pair, index) => (
              <article className="mb-pair" key={pair.key}>
                {pair.user && (
                  <Letter theme={settings.paperTheme} greeting={t('chat.greetingOutgoing')} label={t('chat.outgoingLabel')} serial={serial(index)} className="mb-letter-out" footer={{ left: t('chat.sent'), right: stamp(pair.user.at) }}>
                    <p className="mb-letter-text">{pair.user.text}</p>
                  </Letter>
                )}
                {pair.reply && (
                  <Letter theme={settings.paperTheme} greeting={t('chat.greetingReply')} label={t('chat.replyLabel')} serial={serial(index)} className="mb-letter-reply"
                    footer={{ left: t(`chat.source.${pair.reply.source}`), right: stamp(pair.reply.at) }}>
                    <p className="mb-letter-text" {...(pair.reply.source === 'model' && pair.reply.replyLocale ? { lang: pair.reply.replyLocale === 'zh' ? 'zh-CN' : 'en' } : {})}>{replyText(pair.reply)}</p>
                    <div className="mb-letter-badge">
                      <AiBadge source={pair.reply.source} />
                      {(tierIdFor(pair.reply) || pair.reply.tier) && <span className="mb-badge tier">{tierIdFor(pair.reply) ? t(`chat.tier.${tierIdFor(pair.reply)}`) : pair.reply.tier}</span>}
                    </div>
                    {pair.reply.source === 'blocked' && (
                      <div className="mb-inline-channels">
                        <p className="mb-inline-title"><ShieldAlert size={14} />{guardrails.interceptCopy}</p>
                        {channels.map(channel => <ChannelCard key={channel.id} channel={channel} />)}
                      </div>
                    )}
                    {pair.reply.source === 'model' && <p className="mb-micro">{persona.label}</p>}
                    {pair.reply.source === 'model' && pair.reply.replyLocale && pair.reply.replyLocale !== locale && (
                      <p className="mb-micro">{t('chat.replyLanguage', { language: t(`chat.language.${pair.reply.replyLocale}`) })}</p>
                    )}
                    {pair.reply.source === 'demo' && <p className="mb-micro">{persona.demoNote}</p>}
                  </Letter>
                )}
              </article>
            ))}
            {busy && streamingText && (
              <article className="mb-pair">
                <Letter
                  theme={settings.paperTheme}
                  greeting={t('chat.greetingReply')}
                  label={t('chat.replyLabel')}
                  serial={serial(Math.max(0, pairs.length - 1))}
                  className="mb-letter-reply mb-letter-streaming"
                  footer={{ left: t('chat.streaming'), right: '' }}
                >
                  <p className="mb-letter-text">
                    {streamingText}
                    <span className="mb-stream-caret" aria-hidden="true" />
                  </p>
                </Letter>
              </article>
            )}
            {busy && !streamingText && <div className="mb-busy" role="status"><span className="mb-busy-dot" />{t('chat.waiting')}</div>}
            <div ref={endRef} />
          </div>

          <div className="mb-compose">
            {reportContext && (
              <div className="mb-context-pill">
                <Sparkles size={13} />
                <span>{t('chat.reportContextBadge', { summary: reportContext })}</span>
                <button type="button" aria-label={t('chat.reportContextClear')} onClick={() => setReportContext(null)}>
                  <X size={13} />
                </button>
              </div>
            )}

            <div className="mb-talk-style-bar">
              <span className="mb-micro">{t('chat.styleLabel')}</span>
              <div className="mb-mode-toggle" role="group" aria-label={t('chat.styleLabel')}>
                <button type="button" className={style === 'listen' ? 'active' : ''} aria-pressed={style === 'listen'} onClick={() => setStyle('listen')}>
                  {t('chat.style.listen')}
                </button>
                <button type="button" className={style === 'clarify' ? 'active' : ''} aria-pressed={style === 'clarify'} onClick={() => setStyle('clarify')}>
                  {t('chat.style.clarify')}
                </button>
              </div>
            </div>

            <Letter
              theme={settings.paperTheme}
              greeting={t('chat.greetingDraft')}
              label={t('chat.draftLabel')}
              serial={draft.trim() ? t('chat.draftSaved') : t('chat.localDraft')}
              className="mb-letter-draft"
              ornament={false}
              footer={{ left: t('chat.charCount', { count: formatNumber(charCount(draft)), limit: formatNumber(LIMITS.maxInputChars) }), right: mode === 'live' ? t('chat.liveCompose') : t('chat.demoCompose') }}
            >
              <textarea
                ref={editorRef}
                className="mb-editor"
                value={draft}
                placeholder={t('chat.placeholder')}
                aria-label={t('chat.editorLabel')}
                onChange={event => type(event.target.value)}
                onKeyDown={event => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    send();
                    return;
                  }
                  keySound();
                }}
                onCompositionEnd={keySound}
              />
            </Letter>
            {notice && <p className="mb-notice" role="alert">{t(notice.key, notice.values)}</p>}
            <div className="mb-compose-foot">
              <span className="status-line"><span className="status-dot" />{t('chat.privacy')}</span>
              <div className="mb-compose-right">
                <span className="mb-shortcut">{t('chat.sendShortcut')}</span>
                <button className="mb-primary" onClick={send} disabled={busy || !draft.trim() || !!notice}><Send size={15} />{t('chat.send')}</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConsentGate open={consentFor !== null} purpose={t('chat.consent')}
        onAccept={() => { const text = consentFor ?? ''; acceptConsent(); setConsentFor(null); void dispatch(text, convo.messages); }}
        onCancel={() => setConsentFor(null)} />
    </div>
  );
}

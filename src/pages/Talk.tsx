import { useEffect, useMemo, useRef, useState } from 'react';
import { Letter, AiBadge } from '../components/Letter';
import { ChannelCard } from '../components/Crisis';
import { ConsentGate } from '../components/Consent';
import { useContent, useI18n } from '../lib/i18n';
import { detectRisk, demoReply, demoReplyKey, localizedMessageText, LIMITS, messageTierId, type Channel, type GuardrailContent, type RiskTier } from '../lib/guardrails';
import { probeService, sendTurn, type ServiceMode } from '../lib/ai';
import { acceptConsent, activeConversation, consentState, log, newConversation, saveConversation, loadConversations, type ChatMessage, type Conversation, type Settings } from '../lib/store';
import { sound } from '../sound';
import { Send, Plus, Sparkles, ShieldAlert, Feather } from 'lucide-react';

const now = () => new Date().toISOString();
const charCount = (value: string) => Array.from(value).length;

type Notice = { key: string; values?: Record<string, string | number> } | null;

export default function Talk({ settings }: { settings: Settings }) {
  const { locale, t, formatDate, formatNumber } = useI18n();
  const guardrails = useContent<GuardrailContent>('guardrails');
  const persona = useContent<{ label: string; demoNote: string }>('persona');
  const channels = useContent<Channel[]>('channels');
  const initial = useMemo(() => activeConversation() ?? newConversation(), []);
  const [convo, setConvo] = useState<Conversation>(initial);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ServiceMode | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [consentFor, setConsentFor] = useState<string | null>(null);
  const [list, setList] = useState<Conversation[]>(() => loadConversations());
  const endRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { log('talk_open'); void probeService().then(setMode); }, []);
  useEffect(() => {
    if (convo.messages.length === 0 && !busy) return;
    endRef.current?.scrollIntoView({ behavior: settings.reducedMotion ? 'auto' : 'smooth', block: 'end' });
  }, [convo.messages, busy, settings.reducedMotion]);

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
      setNotice(null);
      return;
    }

    if (!consentState().accepted) { setConsentFor(text); return; }

    setBusy(true);
    setDraft('');
    setNotice(null);
    update({ ...convo, messages: withUser });
    try {
      const result = await sendTurn({
        text,
        history: history.map(message => ({ role: message.role, text: message.text })),
        locale,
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
    }
  };

  const send = () => {
    const text = draft.trim();
    if (!text || busy || notice) return;
    void dispatch(text, convo.messages);
  };

  const startNew = () => { const fresh = newConversation(); setConvo(fresh); setDraft(''); setNotice(null); setConsentFor(null); setList(loadConversations()); };
  const openConvo = (item: Conversation) => { setConvo(item); setDraft(''); setNotice(null); setConsentFor(null); };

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
          <ul>
            {list.map(item => (
              <li key={item.id}>
                <button className={item.id === convo.id ? 'active' : ''} onClick={() => openConvo(item)}>
                  <b>{item.messages.find(message => message.role === 'user')?.text.slice(0, 18) || t('chat.emptyHistory')}</b>
                  <span>{stamp(item.updatedAt)} · {item.messages.length === 1
                    ? t('chat.messageCountOne', { count: formatNumber(item.messages.length) })
                    : t('chat.messageCount', { count: formatNumber(item.messages.length) })}</span>
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="mb-none">{t('chat.noHistory')}</li>}
          </ul>
        </aside>

        <div className="mb-talk-main">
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
            {busy && <div className="mb-busy" role="status"><span className="mb-busy-dot" />{t('chat.waiting')}</div>}
            <div ref={endRef} />
          </div>

          <div className="mb-compose">
            <Letter
              theme={settings.paperTheme}
              greeting={t('chat.greetingDraft')}
              label={t('chat.draftLabel')}
              serial={t('chat.localDraft')}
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

import { useCopy, useI18n } from '../lib/i18n';
import { Letter } from '../components/Letter';
import { localizedMessageText } from '../lib/guardrails';
import { latestReport, loadConversations } from '../lib/store';
import { ArrowRight, Database } from 'lucide-react';

export default function Home() {
  const copy = useCopy();
  const { locale, t, formatDate, formatNumber } = useI18n();
  const last = latestReport();
  const chats = loadConversations();
  const lastChat = chats[0];
  const lastMessage = lastChat?.messages[lastChat.messages.length - 1];
  const memoryDate = last?.date ?? lastChat?.updatedAt ?? '';
  const triggeredCount = last?.dimensions.filter(d => d.triggered).length ?? 0;
  const letterLines = t('home.letterNote').split('\n');
  const fmtDate = (iso: string) => iso ? formatDate(iso, { month: 'long', day: 'numeric' }) : '';

  return (
    <div className="mb-page home">
      <section className="mb-hero">
        <div className="mb-hero-text">
          <span className="mb-eyebrow">{copy.home.eyebrow}</span>
          <h1>{copy.home.title}</h1>
          <p>{copy.home.body}</p>
          <div className="mb-hero-actions">
            <a className="mb-primary" href="#/assess">{t('home.start')}<ArrowRight size={16} /></a>
            <a className="mb-secondary" href="#/talk">{t('home.talk')}</a>
          </div>
        </div>
        <Letter className="mb-hero-letter" greeting={<>{copy.brand.name}<span>,</span></>} label={t('home.letterLabel')} serial={t('home.serial')} footer={{ left: copy.brand.english, right: copy.brand.edition }}>
          <p className="mb-letter-line">{copy.brand.tagline}</p>
          <p className="mb-letter-note">{letterLines.map((line, i) => <span key={i}>{line}{i < letterLines.length - 1 && <br />}</span>)}</p>
        </Letter>
      </section>

      <section className="mb-steps" aria-label={t('home.stepsLabel')}>
        {copy.home.steps.map(step => (
          <a key={step.id} className="mb-step" href={step.route}>
            <span className="mb-step-no">{step.no}</span>
            <h2>{step.title}</h2>
            <p>{step.desc}</p>
            <span className="mb-step-go">{t('home.go')}<ArrowRight size={14} /></span>
          </a>
        ))}
      </section>

      {(last || lastChat) && (
        <section className="mb-memory" aria-label={t('home.memory.label')}>
          <h2>{t('home.memory.heading', { date: fmtDate(memoryDate) })}</h2>
          <div>
            {last && (
              <a className="mb-memory-card" href="#/report">
                <span className="mb-k">{t('home.memory.report')}</span>
                <span className="mb-v">{triggeredCount ? t('home.memory.dimensionsTriggered', { count: formatNumber(triggeredCount) }) : t('home.memory.belowThreshold')}</span>
                <span className="mb-m">{fmtDate(last.date)} · {t('home.memory.localOnly')}</span>
              </a>
            )}
            {lastChat && lastChat.messages.length > 0 && (
              <a className="mb-memory-card" href="#/talk">
                <span className="mb-k">{t('home.memory.chat')}</span>
                <span className="mb-v">{lastMessage ? localizedMessageText(lastMessage, locale, t).slice(0, 26) : ''}…</span>
                <span className="mb-m">{t('home.memory.messageCount', { count: formatNumber(lastChat.messages.length) })} · {t('home.memory.localOnly')}</span>
              </a>
            )}
          </div>
        </section>
      )}

      <section className="mb-principles" aria-label={t('home.principlesLabel')}>
        {copy.home.principles.map(p => (
          <div key={p.title}><h3>{p.title}</h3><p>{p.desc}</p></div>
        ))}
      </section>

      <p className="mb-demo-note"><Database size={14} />{copy.about.demo}</p>
    </div>
  );
}

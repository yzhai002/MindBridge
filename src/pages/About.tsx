import { useState } from 'react';
import { useCopy, useContent, useI18n } from '../lib/i18n';
import { consentState, acceptConsent, withdrawConsent, exportAll } from '../lib/store';
import { Letter } from '../components/Letter';
import { Check, X, Download, ShieldCheck } from 'lucide-react';

interface QuestionsContent { meta: { method: string; status: string }; }
interface RulesContent { referral: { rule: string; trigger: number }; }
interface GuardrailsContent {
  principle: string;
  tiers: { id: string; name: string; patterns: string[]; reply: string }[];
  interceptCopy: string;
  fallback: { rule: string; copy: string };
  neverSay: string[];
}
interface PersonaContent { card: { name: string; role: string; personality: string; voice: string; boundaries: string[] }; }
interface ChannelContent { id: string; name: string; kind: string; hours: string; how: string; cost: string; note: string; source: string; }
interface TeacherContent { matching: { rule: string }; }

export default function About() {
  const copy = useCopy();
  const questions = useContent<QuestionsContent>('questions');
  const rules = useContent<RulesContent>('rules');
  const guardrails = useContent<GuardrailsContent>('guardrails');
  const persona = useContent<PersonaContent>('persona');
  const channels = useContent<ChannelContent[]>('channels');
  const teacherData = useContent<TeacherContent>('teachers');
  const { locale, t, formatDate, formatList, formatNumber } = useI18n();
  const [consent, setConsent] = useState(consentState());

  const download = () => {
    const blob = new Blob([exportAll(locale)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mindbridge-local-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mb-page about">
      <header className="mb-page-head">
        <span className="mb-eyebrow">{t('about.eyebrow')}</span>
        <h1>{copy.about.title}</h1>
      </header>

      <Letter greeting={t('about.letterGreeting')} label={t('about.letterLabel')} serial={t('about.letterSerial')} className="mb-about-letter" footer={{ left: copy.brand.english, right: copy.brand.edition }}>
        <p className="mb-letter-text">{copy.about.nature}</p>
      </Letter>

      <section className="mb-card">
        <h2>{copy.about.data.title}</h2>
        <p>{copy.about.data.body}</p>
        <p className="mb-alert">{copy.about.data.ai}</p>
        <div className="mb-actions">
          <button className="mb-secondary" onClick={download}><Download size={15} />{t('about.export')}</button>
          <p className="mb-micro">{t('about.exportNote')}</p>
        </div>
      </section>

      <section className="mb-card">
        <h2>{t('about.ai.title')}</h2>
        <p>{copy.about.aiLabel}</p>
        <p className="mb-micro">{t('about.ai.persona', { name: persona.card.name, personality: persona.card.personality, voice: persona.card.voice })}</p>
        <ul className="mb-list">{persona.card.boundaries.map(boundary => <li key={boundary}>{boundary}</li>)}</ul>
      </section>

      <section className="mb-card">
        <h2>{t('about.guardrails.title')}</h2>
        <p>{guardrails.principle}</p>
        <div className="mb-tiers">
          {guardrails.tiers.map(tier => (
            <div key={tier.id}>
              <h3>{tier.name}</h3>
              <p className="mb-words">{formatList(tier.patterns, 'disjunction')}</p>
              <p>{tier.reply}</p>
            </div>
          ))}
        </div>
        <p className="mb-alert">{guardrails.interceptCopy}</p>
        <p className="mb-micro">{t('about.guardrails.fallback', { rule: guardrails.fallback.rule, copy: guardrails.fallback.copy })}</p>
        <details className="mb-rules"><summary>{t('about.guardrails.neverTitle')}</summary><ul className="mb-list">{guardrails.neverSay.map(item => <li key={item}>{item}</li>)}</ul></details>
      </section>

      <section className="mb-card">
        <h2>{t('about.channels.title')}</h2>
        <p>{t('about.channels.intro')}</p>
        <ul className="mb-list">
          {channels.map(channel => (
            <li key={channel.id}>
              <b>{channel.name}</b> · {t(`about.channels.kind.${channel.kind}`)} · {channel.hours}
              <p>{channel.how}</p>
              <p>{channel.cost} · {channel.note}</p>
              <p className="mb-micro">{channel.source}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mb-card">
        <h2>{t('about.provenance.title')}</h2>
        <p>{t('about.provenance.body')}</p>
        <ul className="mb-list">
          <li><b>{t('about.provenance.questions')}</b>{t('about.provenance.separator')}{questions.meta.method}<span className="mb-file">content/questions.json</span></li>
          <li><b>{t('about.provenance.threshold')}</b>{t('about.provenance.separator')}{rules.referral.rule} {t('about.provenance.thresholdValue', { value: formatNumber(rules.referral.trigger) })}<span className="mb-file">content/rules.json</span></li>
          <li><b>{t('about.provenance.persona')}</b>{t('about.provenance.separator')}{t('about.provenance.personaRule')}<span className="mb-file">content/persona.json</span></li>
          <li><b>{t('about.provenance.guardrails')}</b>{t('about.provenance.separator')}{t('about.provenance.guardrailsRule')}<span className="mb-file">content/guardrails.json</span></li>
          <li><b>{t('about.provenance.matching')}</b>{t('about.provenance.separator')}{teacherData.matching.rule}<span className="mb-file">content/teachers.json</span></li>
        </ul>
        <p className="mb-demo-note">{questions.meta.status}</p>
      </section>

      <section className="mb-card">
        <h2><ShieldCheck size={16} />{copy.about.redlines.title}</h2>
        <table className="mb-table">
          <thead><tr><th>{t('about.redlines.rule')}</th><th>{t('about.redlines.check')}</th><th>{t('about.redlines.owner')}</th></tr></thead>
          <tbody>{copy.about.redlines.items.map(item => <tr key={item.rule}><th>{item.rule}</th><td>{item.check}</td><td>{item.owner}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="mb-card consent">
        <h2>{t('consent.title')}</h2>
        <ul className="mb-checks">{[0, 1, 2, 3, 4, 5].map(index => <li key={index}>{t(`consent.items.${index}`)}</li>)}</ul>
        {consent.accepted ? (
          <div className="mb-actions">
            <p className="mb-ok"><Check size={15} />{t('about.consent.accepted', { date: formatDate(consent.at, { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}</p>
            <button className="mb-secondary" onClick={() => { withdrawConsent(); setConsent(consentState()); }}><X size={15} />{t('about.consent.withdraw')}</button>
          </div>
        ) : (
          <div className="mb-actions">
            <p className="mb-micro">{consent.at === '' ? t('about.consent.notAccepted') : t('about.consent.withdrawn')}</p>
            <button className="mb-primary" onClick={() => { acceptConsent(); setConsent(consentState()); }}><Check size={15} />{t('about.consent.accept')}</button>
          </div>
        )}
      </section>

      <p className="mb-demo-note">{copy.about.demo}</p>
    </div>
  );
}

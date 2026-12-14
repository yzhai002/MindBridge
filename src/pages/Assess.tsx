import { useMemo, useRef, useState } from 'react';
import { missingCount, score, type Answers, type QuestionBank, type RuleBook } from '../lib/scoring';
import { useContent, useCopy, useI18n } from '../lib/i18n';
import { addReport, consentState, acceptConsent, log } from '../lib/store';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ArrowRight, Check, Info, ShieldCheck, X } from 'lucide-react';

export default function Assess() {
  const copy = useCopy();
  const questions = useContent<QuestionBank>('questions');
  const rules = useContent<RuleBook>('rules');
  const { t, formatNumber } = useI18n();
  const [answers, setAnswers] = useState<Answers>({});
  const [noticeMissing, setNoticeMissing] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const started = useRef(false);
  const incomplete = {
    label: t('assess.incompleteLabel'),
    advice: t('assess.incompleteAdvice'),
  };

  const total = useMemo(() => questions.dimensions.reduce((n, d) => n + d.items.length, 0), [questions]);
  const done = total - missingCount(answers, questions);

  const set = (id: string, value: number) => {
    if (!started.current) { started.current = true; log('assess_start'); }
    setAnswers(prev => ({ ...prev, [id]: value }));
    setNoticeMissing(null);
  };

  const finish = (save: boolean) => {
    if (!save) return;
    const report = score(answers, questions, rules, incomplete);
    addReport(report, answers);
    log('assess_submit', { missing: missingCount(answers, questions), triggered: report.triggered.length });
    log('report_open');
    location.hash = '#/report';
  };

  const closeConsent = () => {
    setConsent(false);
    setConsentChecked(false);
  };

  const requestFinish = () => {
    if (!consentState().accepted) { setConsentChecked(false); setConsent(true); return; }
    finish(true);
  };

  const submit = () => {
    const missing = missingCount(answers, questions);
    if (missing > 0) {
      setNoticeMissing(missing);
      return;
    }
    requestFinish();
  };

  return (
    <div className="mb-page assess">
      <header className="mb-page-head">
        <span className="mb-eyebrow">{t('assess.eyebrow')}</span>
        <h1>{questions.meta.title}</h1>
        <p>{copy.assess.intro}</p>
        <p className="mb-method"><Info size={14} /><span>{t('assess.method', { method: questions.meta.method, trigger: formatNumber(rules.referral.trigger) })}</span></p>
      </header>

      <div className="mb-progress" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={total} aria-label={t('assess.progressLabel')}>
        <div style={{ width: `${(done / total) * 100}%` }} /><span>{t('assess.progress', { done: formatNumber(done), total: formatNumber(total) })}</span>
      </div>

      <form className="mb-quiz" onSubmit={e => { e.preventDefault(); submit(); }}>
        {questions.dimensions.map((d, di) => (
          <fieldset key={d.id}>
            <legend><i>{formatNumber(di + 1)}</i>{d.name}<small>{d.question}</small></legend>
            {d.items.map(item => (
              <div className="mb-item" key={item.id}>
                <p>{item.text}</p>
                <div role="radiogroup" aria-label={item.text}>
                  {questions.meta.scale.labels.map((label, i) => {
                    const value = questions.meta.scale.min + i;
                    const active = answers[item.id] === value;
                    return (
                      <button type="button" key={value} role="radio" aria-checked={active} className={`mb-dot${active ? ' on' : ''}`} title={label} onClick={() => set(item.id, value)}>
                        <span>{formatNumber(value)}</span>
                        <em>{label}</em>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </fieldset>
        ))}

        <div className="mb-quiz-foot">
          {noticeMissing !== null && <div className="mb-notice" role="status">{t(noticeMissing === 1 ? 'assess.unfinishedOne' : 'assess.unfinishedMany', { n: formatNumber(noticeMissing) })}<button type="button" onClick={requestFinish}>{copy.assess.skipIncomplete}</button></div>}
          <p className="mb-privacy">{copy.assess.privacy}</p>
          <button className="mb-primary" type="submit">{copy.assess.submit}<ArrowRight size={16} /></button>
        </div>
      </form>

      <details className="mb-rules">
        <summary>{t('assess.rulesSummary')}</summary>
        <p>{rules.scoring}</p>
        <p>{rules.referral.rationale}</p>
        <p>{rules.retest}</p>
        <p className="mb-demo-note">{questions.meta.status}</p>
      </details>

      <Dialog open={consent} onOpenChange={open => { if (!open) closeConsent(); }}>
        <DialogContent className="mb-dialog" showCloseButton={false}>
          <DialogClose asChild>
            <button type="button" className="absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:outline-hidden" aria-label={t('assess.consentClose')}><X size={16} /></button>
          </DialogClose>
          <DialogTitle><ShieldCheck size={20} />{copy.about.consent.title}</DialogTitle>
          <DialogDescription>{t('assess.consentPurpose')}</DialogDescription>
          <ul className="mb-consent">
            {copy.about.consent.items.map((item, i) => <li key={i}>{item}</li>)}
          </ul>
          <label className="mb-consent-check">
            <input type="checkbox" checked={consentChecked} onChange={e => setConsentChecked(e.target.checked)} />
            <span>{t('assess.consentRead')}</span>
          </label>
          <div className="mb-dialog-actions">
            <button className="mb-secondary" onClick={closeConsent}>{t('assess.consentCancel')}</button>
            <button className="mb-primary" disabled={!consentChecked} onClick={() => { acceptConsent(); closeConsent(); finish(true); }}><Check size={15} />{t('assess.consentAccept')}</button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

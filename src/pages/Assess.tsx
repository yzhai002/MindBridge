import { useEffect, useMemo, useRef, useState } from 'react';
import {
  categoryMissingCount,
  dimensionTrigger,
  getCategory,
  scoreCategory,
  type Answers,
  type AssessmentBank,
  type RuleBook,
} from '../lib/scoring';
import { useContent, useCopy, useI18n } from '../lib/i18n';
import {
  acceptConsent,
  addReport,
  clearAssessDraft,
  consentState,
  latestReportForCategory,
  loadAssessDraft,
  log,
  saveAssessDraft,
} from '../lib/store';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Heart,
  Info,
  Moon,
  RotateCcw,
  ShieldCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';

const CAT_ICONS: Record<string, typeof Heart> = {
  'emotion-stress': Heart,
  'sleep-rhythm': Moon,
  relationships: Users,
  'focus-growth': Zap,
};

function categoryFromHash(): string | undefined {
  const idx = location.hash.indexOf('?');
  if (idx < 0) return undefined;
  return new URLSearchParams(location.hash.slice(idx + 1)).get('cat') ?? undefined;
}

export default function Assess() {
  const copy = useCopy();
  const bank = useContent<AssessmentBank>('assessments');
  const rules = useContent<RuleBook>('rules');
  const { t, formatNumber } = useI18n();

  const [categoryId, setCategoryId] = useState<string>(() => getCategory(categoryFromHash(), bank).id);
  const category = useMemo(() => getCategory(categoryId, bank), [categoryId, bank]);

  const [answers, setAnswers] = useState<Answers>(() => loadAssessDraft(category.id));
  const [step, setStep] = useState(0);
  const [viewAll, setViewAll] = useState(false);
  const [noticeMissing, setNoticeMissing] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const started = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const syncCat = () => {
      const target = categoryFromHash();
      if (target && bank.categories.some(c => c.id === target)) {
        setCategoryId(target);
      }
    };
    window.addEventListener('hashchange', syncCat);
    return () => window.removeEventListener('hashchange', syncCat);
  }, [bank.categories]);

  useEffect(() => {
    setAnswers(loadAssessDraft(category.id));
    setStep(0);
    setNoticeMissing(null);
  }, [category.id]);

  const incomplete = {
    label: t('assess.incompleteLabel'),
    advice: t('assess.incompleteAdvice'),
  };

  const total = useMemo(() => category.dimensions.reduce((n, d) => n + d.items.length, 0), [category]);
  const perDim = category.dimensions[0]?.items.length ?? 10;
  const dimMax = perDim * bank.meta.scale.max;
  const trigger = dimensionTrigger(perDim, bank.meta.scale.max);
  const done = total - categoryMissingCount(answers, category, bank.meta.scale);

  const selectCategory = (id: string) => {
    setCategoryId(id);
    if (location.hash !== `#/assess?cat=${id}`) {
      history.replaceState(null, '', `#/assess?cat=${id}`);
    }
  };

  const set = (id: string, value: number) => {
    if (!started.current) { started.current = true; log('assess_start', { category: category.id }); }
    setAnswers(prev => {
      const next = { ...prev, [id]: value };
      saveAssessDraft(category.id, next);
      return next;
    });
    setNoticeMissing(null);
  };

  const resetCurrentDraft = () => {
    clearAssessDraft(category.id);
    setAnswers({});
    setStep(0);
    setNoticeMissing(null);
  };

  const goStep = (next: number) => {
    setStep(Math.max(0, Math.min(category.dimensions.length - 1, next)));
    if (formRef.current) {
      const top = formRef.current.getBoundingClientRect().top + window.scrollY - 235;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  };

  const finish = (save: boolean) => {
    if (!save) return;
    const report = scoreCategory(category, answers, bank, rules, incomplete);
    addReport(report, answers);
    clearAssessDraft(category.id);
    log('assess_submit', {
      category: category.id,
      missing: categoryMissingCount(answers, category, bank.meta.scale),
      triggered: report.triggered.length,
    });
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
    const missing = categoryMissingCount(answers, category, bank.meta.scale);
    if (missing > 0) {
      setNoticeMissing(missing);
      return;
    }
    requestFinish();
  };

  const visibleDimensions = viewAll
    ? category.dimensions.map((d, di) => ({ d, di }))
    : [{ d: category.dimensions[step] ?? category.dimensions[0], di: step }];

  const isLastStep = step === category.dimensions.length - 1;

  return (
    <div className="mb-page assess">
      <header className="mb-page-head">
        <span className="mb-eyebrow">{t('assess.eyebrow')}</span>
        <h1>{t('assess.title')}</h1>
        <p>{copy.assess.intro}</p>
      </header>

      <section className="mb-cat-grid" aria-label={t('assess.categoryLabel')}>
        {bank.categories.map(cat => {
          const Icon = CAT_ICONS[cat.id] ?? Heart;
          const active = cat.id === category.id;
          const catTotal = cat.dimensions.reduce((n, d) => n + d.items.length, 0);
          const draftMap = active ? answers : loadAssessDraft(cat.id);
          const draftDone = catTotal - categoryMissingCount(draftMap, cat, bank.meta.scale);
          const completedBefore = Boolean(latestReportForCategory(cat.id));

          return (
            <button
              key={cat.id}
              type="button"
              aria-pressed={active}
              className={`mb-cat-card accent-${cat.accent}${active ? ' active' : ''}`}
              onClick={() => selectCategory(cat.id)}
            >
              <div className="mb-cat-top">
                <span className="mb-cat-icon"><Icon size={17} /></span>
                <span className="mb-cat-pill">{t('assess.categoryQuestions', { n: formatNumber(catTotal) })}</span>
              </div>
              <h3>{cat.title}</h3>
              <p>{cat.tagline}</p>
              <div className="mb-cat-foot">
                <span>{t('assess.categoryDims', { n: formatNumber(cat.dimensions.length) })} · {cat.duration}</span>
                {draftDone > 0 ? (
                  <em className="draft">{t('assess.categoryDraft', { done: formatNumber(draftDone), total: formatNumber(catTotal) })}</em>
                ) : completedBefore ? (
                  <em className="done"><Check size={11} />{t('assess.categoryDone')}</em>
                ) : null}
              </div>
            </button>
          );
        })}
      </section>

      <div className="mb-assess-bar">
        <div className="mb-assess-bar-top">
          <div className="mb-assess-bar-info">
            <span className="mb-assess-cat-name">{category.title}</span>
            <span className="mb-assess-count">{t('assess.progress', { done: formatNumber(done), total: formatNumber(total) })}</span>
          </div>
          <div className="mb-assess-bar-right">
            {done > 0 && (
              <button type="button" className="mb-clear-draft" onClick={resetCurrentDraft}>
                <RotateCcw size={12} />{t('assess.clearDraft')}
              </button>
            )}
            <div className="mb-mode-toggle" role="group" aria-label={t('assess.progressLabel')}>
              <button type="button" className={!viewAll ? 'active' : ''} onClick={() => setViewAll(false)}>
                {t('assess.modeStep')}
              </button>
              <button type="button" className={viewAll ? 'active' : ''} onClick={() => setViewAll(true)}>
                {t('assess.modeAll')}
              </button>
            </div>
          </div>
        </div>

        <div className="mb-progress-track" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={total} aria-label={t('assess.progressLabel')}>
          <div style={{ width: `${(done / total) * 100}%` }} />
        </div>

        {!viewAll && (
          <div className="mb-step-tabs cols-5" role="tablist">
            {category.dimensions.map((d, di) => {
              const dimDone = d.items.filter(item => answers[item.id] !== undefined).length;
              const dimComplete = dimDone === d.items.length;
              return (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={step === di}
                  className={`mb-step-tab${step === di ? ' active' : ''}${dimComplete ? ' done' : ''}`}
                  onClick={() => goStep(di)}
                >
                  <span>{formatNumber(di + 1)}. {d.short}</span>
                  <small>{dimComplete ? <Check size={13} /> : `${formatNumber(dimDone)}/${formatNumber(d.items.length)}`}</small>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <p className="mb-method">
        <Info size={14} />
        <span>
          {t('assess.method', {
            total: formatNumber(total),
            dims: formatNumber(category.dimensions.length),
            perDim: formatNumber(perDim),
            max: formatNumber(dimMax),
            trigger: formatNumber(trigger),
          })}
        </span>
      </p>

      <form ref={formRef} className="mb-quiz" onSubmit={e => { e.preventDefault(); submit(); }}>
        {visibleDimensions.map(({ d, di }) => (
          <fieldset key={d.id}>
            <div className="mb-fieldset-head">
              <h2>
                <span className="mb-fieldset-num">{formatNumber(di + 1)}</span>
                {d.name}
              </h2>
              <p>{d.question}</p>
            </div>
            {d.items.map((item, idx) => (
              <div className="mb-item" key={item.id}>
                <p><span className="mb-q-num">{formatNumber(di * perDim + idx + 1)}.</span> {item.text}</p>
                <div role="radiogroup" aria-label={item.text}>
                  {bank.meta.scale.labels.map((label, i) => {
                    const value = bank.meta.scale.min + i;
                    const active = answers[item.id] === value;
                    return (
                      <button
                        type="button"
                        key={value}
                        role="radio"
                        aria-checked={active}
                        className={`mb-dot${active ? ' on' : ''}`}
                        title={label}
                        onClick={() => set(item.id, value)}
                      >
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
          {noticeMissing !== null && (
            <div className="mb-notice" role="status">
              {t(noticeMissing === 1 ? 'assess.unfinishedOne' : 'assess.unfinishedMany', { n: formatNumber(noticeMissing) })}
              <button type="button" onClick={requestFinish}>{copy.assess.skipIncomplete}</button>
            </div>
          )}

          {!viewAll ? (
            <div className="mb-step-nav">
              <button
                type="button"
                className="mb-secondary"
                disabled={step === 0}
                onClick={() => goStep(step - 1)}
              >
                <ArrowLeft size={15} />{t('assess.stepPrev')}
              </button>
              {isLastStep ? (
                <button className="mb-primary lg" type="submit">
                  {copy.assess.submit}<ArrowRight size={16} />
                </button>
              ) : (
                <button type="button" className="mb-primary" onClick={() => goStep(step + 1)}>
                  {t('assess.stepNext')}<ArrowRight size={15} />
                </button>
              )}
            </div>
          ) : (
            <div className="mb-actions">
              <button className="mb-primary lg" type="submit">
                {copy.assess.submit}<ArrowRight size={16} />
              </button>
            </div>
          )}

          <p className="mb-privacy">{copy.assess.privacy} · {t('assess.autoSaved')}</p>
        </div>
      </form>

      <details className="mb-rules">
        <summary>{t('assess.rulesSummary')}</summary>
        <p>{bank.meta.method}</p>
        <p>{rules.retest}</p>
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

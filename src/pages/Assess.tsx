import { useEffect, useMemo, useRef, useState } from 'react';
import {
  categoryMissingCount,
  dimensionTrigger,
  getCategory,
  scoreCategory,
  type Answers,
  type AssessmentBank,
  type AssessmentCategory,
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
  Crosshair,
  Heart,
  Info,
  Keyboard,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sparkles,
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
  const rawCategory = useMemo(() => getCategory(categoryId, bank), [categoryId, bank]);

  const [quickMode, setQuickMode] = useState(false);

  // Build active category slice: Deep = all 10 items/dim (50 Qs), Quick = first 3 core items/dim (15 Qs)
  const category = useMemo<AssessmentCategory>(() => {
    if (!quickMode) return rawCategory;
    return {
      ...rawCategory,
      dimensions: rawCategory.dimensions.map(d => ({
        ...d,
        items: d.items.slice(0, 3),
      })),
    };
  }, [rawCategory, quickMode]);

  const [answers, setAnswers] = useState<Answers>(() => loadAssessDraft(rawCategory.id));
  const [step, setStep] = useState(0);
  const [viewAll, setViewAll] = useState(false);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [noticeMissing, setNoticeMissing] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [pulseItemId, setPulseItemId] = useState<string | null>(null);
  const started = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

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
    setAnswers(loadAssessDraft(rawCategory.id));
    setStep(0);
    setActiveItemId(null);
    setNoticeMissing(null);
  }, [rawCategory.id]);

  const incomplete = {
    label: t('assess.incompleteLabel'),
    advice: t('assess.incompleteAdvice'),
  };

  const total = useMemo(() => category.dimensions.reduce((n, d) => n + d.items.length, 0), [category]);
  const perDim = category.dimensions[0]?.items.length ?? 10;
  const dimMax = perDim * bank.meta.scale.max;
  const trigger = dimensionTrigger(perDim, bank.meta.scale.max);
  const done = total - categoryMissingCount(answers, category, bank.meta.scale);

  const visibleDimensions = useMemo(
    () =>
      viewAll
        ? category.dimensions.map((d, di) => ({ d, di }))
        : [{ d: category.dimensions[step] ?? category.dimensions[0], di: step }],
    [category.dimensions, step, viewAll],
  );

  const visibleItemIds = useMemo(
    () => visibleDimensions.flatMap(({ d }) => d.items.map(i => i.id)),
    [visibleDimensions],
  );

  const effectiveActiveId =
    activeItemId && visibleItemIds.includes(activeItemId)
      ? activeItemId
      : visibleItemIds.find(id => answers[id] === undefined) ?? visibleItemIds[0] ?? null;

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
      saveAssessDraft(rawCategory.id, next);
      return next;
    });
    setNoticeMissing(null);

    // Gently advance active highlight to the next item & keep it visible
    const idx = visibleItemIds.indexOf(id);
    if (idx >= 0 && idx + 1 < visibleItemIds.length) {
      const nextId = visibleItemIds[idx + 1];
      setActiveItemId(nextId);
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-q-id="${nextId}"]`);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        if (rect.bottom > window.innerHeight - 96 || rect.top < 140) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    }
  };

  const scrollToItem = (itemId: string) => {
    setActiveItemId(itemId);
    setPulseItemId(itemId);
    setTimeout(() => setPulseItemId(prev => (prev === itemId ? null : prev)), 1100);
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-q-id="${itemId}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const jumpToNextUnanswered = () => {
    for (let di = 0; di < category.dimensions.length; di++) {
      const missingItem = category.dimensions[di].items.find(item => answers[item.id] === undefined);
      if (missingItem) {
        if (!viewAll && step !== di) setStep(di);
        scrollToItem(missingItem.id);
        return;
      }
    }
  };

  // Keyboard navigation: 1–5 answer, ↑/↓ (or j/k) move question, ←/→ switch dimension in step mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (consent) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const num = Number(e.key);
      if (num >= bank.meta.scale.min && num <= bank.meta.scale.max && effectiveActiveId) {
        e.preventDefault();
        set(effectiveActiveId, num);
        return;
      }

      if ((e.key === 'ArrowDown' || e.key === 'j') && visibleItemIds.length > 0) {
        e.preventDefault();
        const curIdx = effectiveActiveId ? visibleItemIds.indexOf(effectiveActiveId) : -1;
        const nextId = visibleItemIds[Math.min(visibleItemIds.length - 1, curIdx + 1)];
        if (nextId) scrollToItem(nextId);
        return;
      }
      if ((e.key === 'ArrowUp' || e.key === 'k') && visibleItemIds.length > 0) {
        e.preventDefault();
        const curIdx = effectiveActiveId ? visibleItemIds.indexOf(effectiveActiveId) : 0;
        const prevId = visibleItemIds[Math.max(0, curIdx - 1)];
        if (prevId) scrollToItem(prevId);
        return;
      }
      if (!viewAll && e.key === 'ArrowRight' && step < category.dimensions.length - 1) {
        e.preventDefault();
        goStep(step + 1);
        return;
      }
      if (!viewAll && e.key === 'ArrowLeft' && step > 0) {
        e.preventDefault();
        goStep(step - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const onFormTouchStart = (e: React.TouchEvent<HTMLFormElement>) => {
    if (viewAll || e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const onFormTouchEnd = (e: React.TouchEvent<HTMLFormElement>) => {
    if (viewAll || !touchStartRef.current || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
    const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
    touchStartRef.current = null;
    if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0 && step < category.dimensions.length - 1) goStep(step + 1);
    else if (dx > 0 && step > 0) goStep(step - 1);
  };

  const resetCurrentDraft = () => {
    clearAssessDraft(rawCategory.id);
    setAnswers({});
    setStep(0);
    setActiveItemId(null);
    setNoticeMissing(null);
  };

  const goStep = (next: number) => {
    setStep(Math.max(0, Math.min(category.dimensions.length - 1, next)));
    setActiveItemId(null);
    if (formRef.current) {
      const top = formRef.current.getBoundingClientRect().top + window.scrollY - 235;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  };

  const finish = (save: boolean) => {
    if (!save) return;
    const report = scoreCategory(category, answers, bank, rules, incomplete);
    addReport(report, answers);
    clearAssessDraft(rawCategory.id);
    log('assess_submit', {
      category: category.id,
      quick: quickMode,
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

  const isLastStep = step === category.dimensions.length - 1;
  const currentDim = category.dimensions[step] ?? category.dimensions[0];
  const currentDimComplete = !viewAll && currentDim.items.every(item => answers[item.id] !== undefined);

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
          const active = cat.id === rawCategory.id;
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
            {done > 0 && done < total && (
              <button type="button" className="mb-jump-unanswered" onClick={jumpToNextUnanswered}>
                <Crosshair size={12} />{t('assess.jumpUnanswered')}
              </button>
            )}
            {done > 0 && (
              <button type="button" className="mb-clear-draft" onClick={resetCurrentDraft}>
                <RotateCcw size={12} />{t('assess.clearDraft')}
              </button>
            )}
            <div className="mb-mode-toggle" role="group" aria-label={t('assess.depthDeep')}>
              <button type="button" className={quickMode ? 'active' : ''} onClick={() => setQuickMode(true)}>
                {t('assess.depthQuick')}
              </button>
              <button type="button" className={!quickMode ? 'active' : ''} onClick={() => setQuickMode(false)}>
                {t('assess.depthDeep')}
              </button>
            </div>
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

      <div className="mb-method-row">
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
        <span className="mb-kbd-hint"><Keyboard size={13} />{t('assess.kbdHint')}</span>
        {!viewAll && <span className="mb-swipe-hint">{t('assess.swipeHint')}</span>}
      </div>

      <form
        ref={formRef}
        className="mb-quiz"
        onTouchStart={onFormTouchStart}
        onTouchEnd={onFormTouchEnd}
        onSubmit={e => { e.preventDefault(); submit(); }}
      >
        {visibleDimensions.map(({ d, di }) => (
          <fieldset key={d.id}>
            <div className="mb-fieldset-head">
              <h2>
                <span className="mb-fieldset-num">{formatNumber(di + 1)}</span>
                {d.name}
              </h2>
              <p>{d.question}</p>
            </div>
            {d.items.map((item, idx) => {
              const isFocused = effectiveActiveId === item.id;
              const isPulsed = pulseItemId === item.id;
              return (
                <div
                  className={`mb-item${isFocused ? ' focused' : ''}${isPulsed ? ' pulsed' : ''}`}
                  key={item.id}
                  data-q-id={item.id}
                  onClick={() => setActiveItemId(item.id)}
                >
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
                          onClick={e => { e.stopPropagation(); set(item.id, value); }}
                        >
                          <span>{formatNumber(value)}</span>
                          <em>{label}</em>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </fieldset>
        ))}

        {currentDimComplete && (
          <div className="mb-dim-done-pill" role="status">
            <Sparkles size={14} />
            <span>{t('assess.dimCompleteBanner')}</span>
          </div>
        )}

        <div className="mb-quiz-foot">
          {noticeMissing !== null && (
            <div className="mb-notice" role="status">
              <span>{t(noticeMissing === 1 ? 'assess.unfinishedOne' : 'assess.unfinishedMany', { n: formatNumber(noticeMissing) })}</span>
              <div className="mb-notice-actions">
                <button type="button" onClick={jumpToNextUnanswered}>{t('assess.jumpUnanswered')}</button>
                <button type="button" onClick={requestFinish}>{copy.assess.skipIncomplete}</button>
              </div>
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

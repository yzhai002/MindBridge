import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip } from 'recharts';
import { localizeDimension, maxScore, type QuestionBank, type RuleBook } from '../lib/scoring';
import { useContent, useCopy, useI18n } from '../lib/i18n';
import { latestReport, markReportRead, log } from '../lib/store';
import { Letter } from '../components/Letter';
import { ChannelCard } from '../components/Crisis';
import { PINNED_CHANNELS } from '../lib/guardrails';
import { AlertTriangle, ArrowRight, Check, ChevronDown } from 'lucide-react';

interface LocalizedRadarDatum { short: string; score: number | null; complete: boolean; }

function LocalizedDimensionRadar({ data, min }: { data: LocalizedRadarDatum[]; min: number }) {
  const { t, formatNumber } = useI18n();
  const rows = data.map(d => ({ ...d, score: d.score ?? min, isComplete: d.complete }));
  const format = (value: number, _name: string, item: { payload?: { isComplete?: boolean; short?: string } }): [string, string] => [
    item?.payload?.isComplete ? `${formatNumber(value)} / ${formatNumber(maxScore)}` : t('report.radarIncomplete'),
    item?.payload?.short ?? t('report.radarName'),
  ];
  return (
    <div className="mb-radar" style={{ height: 300 }}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={rows} outerRadius="72%">
          <PolarGrid stroke="var(--site-border)" />
          <PolarAngleAxis dataKey="short" tick={{ fill: 'var(--site-fg)', fontSize: 13, fontFamily: 'var(--site-font)' }} />
          <PolarRadiusAxis domain={[min, maxScore]} tickCount={5} angle={90} tick={{ fill: 'var(--site-muted)', fontSize: 10 }} axisLine={false} />
          <Radar name={t('report.radarName')} dataKey="score" stroke="var(--site-accent)" fill="var(--site-accent)" fillOpacity={0.22} strokeWidth={1.5} isAnimationActive={false} />
          <Tooltip
            formatter={format as unknown as ComponentProps<typeof Tooltip>['formatter']}
            contentStyle={{ background: 'var(--site-bg)', border: '1px solid var(--site-border)', borderRadius: 'var(--site-radius)', fontFamily: 'var(--site-font)', fontSize: 13 }} />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function Report() {
  const copy = useCopy();
  const questions = useContent<QuestionBank>('questions');
  const rules = useContent<RuleBook>('rules');
  const { t, formatDate, formatNumber, formatList } = useI18n();
  const report = useMemo(() => latestReport(), []);
  const [open, setOpen] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!report) return;
    const node = endRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        if (markReportRead(report.id)) log('report_read', { triggered: report.triggered.length });
        observer.disconnect();
      }
    }, { threshold: 0.4 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [report]);

  if (!report) {
    const total = questions.dimensions.reduce((n, d) => n + d.items.length, 0);
    return (
      <div className="mb-page">
        <div className="mb-empty">
          <h1>{t('report.emptyTitle')}</h1>
          <p>{t('report.emptyBody', { n: formatNumber(total) })}</p>
          <a className="mb-primary" href="#/assess">{t('report.emptyAction')}<ArrowRight size={16} /></a>
        </div>
      </div>
    );
  }

  const incomplete = {
    label: t('assess.incompleteLabel'),
    advice: t('assess.incompleteAdvice'),
  };
  const dimensions = report.dimensions.map(d => localizeDimension(d, questions, rules, incomplete));
  const dimensionById = new Map(dimensions.map(d => [d.id, d]));
  const introById = new Map(questions.dimensions.map(d => [d.id, d]));
  const triggered = dimensions.filter(d => d.triggered);
  const highest = [...dimensions].filter(d => d.complete).sort((a, b) => b.score - a.score)[0];
  const summary = triggered.length
    ? t(triggered.length === 1 ? 'report.summaryTriggeredOne' : 'report.summaryTriggeredMany', {
      n: formatNumber(triggered.length),
      dimensions: formatList(triggered.map(d => d.name)),
      trigger: formatNumber(rules.referral.trigger),
    })
    : highest
      ? t('report.summaryBelow', { dimension: highest.name, score: formatNumber(highest.score) })
      : t('report.summaryIncomplete');
  const incompleteNames = formatList(report.incomplete.map(id => dimensionById.get(id)?.name ?? t('report.unknownDimension')));
  const itemCount = questions.dimensions[0]?.items.length ?? 0;
  const radarMin = questions.meta.scale.min * itemCount;

  return (
    <div className="mb-page report">
      <header className="mb-page-head">
        <span className="mb-eyebrow">{t('report.eyebrow')}</span>
        <h1>{copy.report.title}</h1>
        <p>{t('report.dateLine', { date: formatDate(report.date, { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) })}</p>
      </header>

      <Letter greeting={t('report.letterGreeting')} label={t('report.letterLabel')} serial={t('report.letterSerial')} className="mb-report-letter" footer={{ left: t('report.letterFooterLeft'), right: t('report.letterFooterRight') }}>
        <p className="mb-letter-line">{summary}</p>
        <p className="mb-letter-note">{rules.referral.disclaimer}</p>
      </Letter>

      <section className="mb-card">
        <h2>{t('report.dimensionsTitle')}</h2>
        <p className="mb-hint">{copy.report.radarHint}</p>
        <LocalizedDimensionRadar min={radarMin} data={dimensions.map(d => ({ short: d.short, score: d.complete ? d.score : null, complete: d.complete }))} />
        <p className="mb-scale">{t('report.scale', { items: formatNumber(itemCount), max: formatNumber(maxScore) })}</p>
      </section>

      {report.incomplete.length > 0 && (
        <div className="mb-warn" role="status"><AlertTriangle size={16} />{t(report.incomplete.length === 1 ? 'report.incompleteWarningOne' : 'report.incompleteWarningMany', { title: copy.report.incompleteTitle, n: formatNumber(report.incomplete.length), dimensions: incompleteNames })}</div>
      )}

      <section className="mb-dimensions">
        {dimensions.map(d => {
          const definition = introById.get(d.id);
          const scoreText = d.complete ? formatNumber(d.score) : '—';
          const levelValue = d.complete ? t('report.scorePoint', { score: formatNumber(d.score) }) : t('report.incompleteScore');
          return (
            <article key={d.id} className={`mb-dim tone-${d.tone}`}>
              <button className="mb-dim-head" aria-expanded={open.includes(d.id)} aria-label={t('report.dimensionToggle', { name: d.name, score: d.complete ? t('report.scorePoint', { score: formatNumber(d.score) }) : t('report.incompleteScore'), level: d.levelLabel })} onClick={() => { setOpen(o => o.includes(d.id) ? o.filter(x => x !== d.id) : [...o, d.id]); }}>
                <span className="mb-dim-name">{d.name}</span>
                <span className="mb-dim-score">{scoreText}<i>/{formatNumber(maxScore)}</i></span>
                <span className="mb-dim-level">{d.levelLabel}</span>
                <ChevronDown size={16} className={open.includes(d.id) ? 'open' : ''} />
              </button>
              <div className="mb-dim-bar" aria-hidden="true"><i style={{ width: `${d.complete ? (d.score / maxScore) * 100 : 0}%` }} /><b style={{ left: `${(rules.referral.trigger / maxScore) * 100}%` }} /></div>
              {open.includes(d.id) && (
                <div className="mb-dim-body">
                  <p><span>{copy.report.dimensionIntro}</span>{definition?.question}</p>
                  <p><span>{copy.report.levelLabel}</span>{t('report.levelDetail', { level: d.levelLabel, value: levelValue, advice: d.levelAdvice })}</p>
                  <p><span>{copy.report.selfHelp}</span>{d.complete ? d.levelAdvice : t('report.selfHelpIncomplete')}</p>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {triggered.length > 0 && (
        <section className="mb-referral">
          <h2><AlertTriangle size={17} />{t(triggered.length === 1 ? 'report.referralTitleOne' : 'report.referralTitleMany', { n: formatNumber(triggered.length) })}</h2>
          <p>{rules.referral.copy}</p>
          <div className="mb-channels">{PINNED_CHANNELS.map(c => <ChannelCard key={c.id} channel={c} />)}</div>
        </section>
      )}

      <div ref={endRef} className="mb-report-actions">
        <p className="mb-demo-note">{rules.referral.disclaimer} {rules.retest}</p>
        <div>
          {copy.report.actions.map(a => <a key={a.route} className={a.route === '#/teachers' ? 'mb-primary' : 'mb-secondary'} href={a.route}>{a.label}<ArrowRight size={15} /></a>)}
        </div>
        <p className="mb-saved"><Check size={14} />{copy.report.saved}</p>
      </div>
    </div>
  );
}

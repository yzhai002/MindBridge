import { useState } from 'react';
import { useCopy, useContent, useI18n } from '../lib/i18n';
import { computeMetrics, type Metric } from '../lib/metrics';
import { clearAll, exportAll, storageAvailable } from '../lib/store';
import { Download, Trash2, Database } from 'lucide-react';

export default function Board() {
  const copy = useCopy();
  const questions = useContent<{ dimensions: { id: string; name: string }[] }>('questions');
  const rules = useContent<{ referral: { trigger: number } }>('rules');
  const { locale, t, formatDate, formatNumber } = useI18n();
  const [seed, setSeed] = useState(0);
  const [notice, setNotice] = useState<'exported' | 'cleared' | ''>('');
  const m = computeMetrics();

  const refresh = () => { setSeed(s => s + 1); setNotice(''); };
  const download = () => {
    const blob = new Blob([exportAll(locale)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mindbridge-local-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice('exported');
  };
  const wipe = () => {
    if (!window.confirm(t('board.confirmClear'))) return;
    clearAll();
    setNotice('cleared');
    refresh();
  };

  const funnelMax = Math.max(1, ...m.funnel.map(f => f.n));
  const timelineMax = Math.max(1, ...m.timeline.map(item => item.count));
  const metricValue = (metric: Metric) => {
    if (metric.value === null) return '—';
    if (metric.id === 'completion' || metric.id === 'readRate') return `${formatNumber(metric.value, { maximumFractionDigits: 0 })}%`;
    if (metric.id === 'turns') return formatNumber(metric.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return formatNumber(metric.value, { maximumFractionDigits: 0 });
  };
  const metricDetail = (metric: Metric) => {
    if (metric.id === 'helpClick') return t('board.metrics.helpClick.detail', { value: formatNumber(metric.secondary ? metric.primary / metric.secondary : 0) });
    return t(`board.metrics.${metric.id}.detail`, { primary: formatNumber(metric.primary), secondary: formatNumber(metric.secondary) });
  };

  return (
    <div className="mb-page board" key={seed}>
      <header className="mb-page-head">
        <span className="mb-eyebrow">{t('board.eyebrow')}</span>
        <h1>{copy.board.title}</h1>
        <p>{copy.board.intro}</p>
      </header>

      {!storageAvailable && <p className="mb-alert">{t('board.storageUnavailable')}</p>}

      {!m.hasData ? (
        <div className="mb-empty"><Database size={22} /><p>{copy.board.empty}</p><a className="mb-primary" href="#/assess">{t('board.assess')}</a></div>
      ) : (
        <>
          <section className="mb-kpis">
            {m.metrics.map(metric => (
              <article className="mb-kpi" key={metric.id}>
                <span className="mb-kpi-value">{metricValue(metric)}</span>
                <h3>{t(`board.metrics.${metric.id}.name`)}</h3>
                <p className="mb-formula">{t(`board.metrics.${metric.id}.formula`)}</p>
                <p className="mb-micro">{metricDetail(metric)}{!metric.available && ` · ${t('board.insufficient')}`}</p>
                <p className="mb-read">{t(`board.metrics.${metric.id}.read`)}</p>
              </article>
            ))}
          </section>

          <section className="mb-card">
            <h2>{t('board.funnel.title')}</h2>
            <p className="mb-micro">{t('board.funnel.description')}</p>
            <ul className="mb-funnel">
              {m.funnel.map(item => (
                <li key={item.id}>
                  <span className="mb-funnel-label">{t(`board.funnel.${item.id}`)}</span>
                  <span className="mb-funnel-bar"><i style={{ width: `${Math.max(2, (item.n / funnelMax) * 100)}%` }} /></span>
                  <span className="mb-funnel-n">{formatNumber(item.n)}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="mb-grid2">
            <div className="mb-card">
              <h2>{t('board.dimensions.title')}</h2>
              <p className="mb-micro">{t('board.dimensions.description', { threshold: formatNumber(rules.referral.trigger), count: formatNumber(m.totals.reports) })}</p>
              <ul className="mb-dims">
                {m.dimensionAverages.map(dimension => {
                  const name = questions.dimensions.find(item => item.id === dimension.id)?.name ?? dimension.id;
                  return (
                    <li key={dimension.id}>
                      <span className="mb-dims-label">{name}</span>
                      <span className="mb-dims-track">
                        <i style={{ width: dimension.average === null ? '0%' : `${((dimension.average - 5) / 20) * 100}%` }} />
                        <b className="mb-trigger" />
                      </span>
                      <span className="mb-dims-n">{dimension.average === null ? '—' : formatNumber(dimension.average, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}<em>{t('board.dimensions.samples', { count: formatNumber(dimension.samples) })}</em></span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="mb-card">
              <h2>{t('board.timeline.title', { days: formatNumber(m.timeline.length) })}</h2>
              {m.timeline.length ? (
                <ul className="mb-timeline">
                  {m.timeline.map(item => (
                    <li key={item.date} title={t('board.timeline.itemTitle', { date: formatDate(`${item.date}T00:00:00`), count: formatNumber(item.count) })}>
                      <i style={{ height: `${Math.max(6, (item.count / timelineMax) * 100)}%` }} />
                      <span>{formatDate(`${item.date}T00:00:00`, { month: '2-digit', day: '2-digit' })}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="mb-micro">{t('board.timeline.empty')}</p>}
              <dl className="mb-totals">
                <div><dt>{t('board.totals.reports')}</dt><dd>{formatNumber(m.totals.reports)}</dd></div>
                <div><dt>{t('board.totals.conversations')}</dt><dd>{formatNumber(m.totals.conversations)}</dd></div>
                <div><dt>{t('board.totals.blocked')}</dt><dd>{formatNumber(m.totals.blocked)}</dd></div>
                <div><dt>{t('board.totals.events')}</dt><dd>{formatNumber(m.totals.events)}</dd></div>
              </dl>
            </div>
          </section>
        </>
      )}

      <section className="mb-card actions">
        <h2>{t('board.management.title')}</h2>
        <p className="mb-micro">{t('board.management.description')}</p>
        <div className="mb-actions">
          <button className="mb-secondary" onClick={download}><Download size={15} />{t('board.management.export')}</button>
          <button className="mb-danger" onClick={wipe}><Trash2 size={15} />{copy.board.reset}</button>
          <button className="mb-ghost" onClick={refresh}>{t('board.management.refresh')}</button>
        </div>
        {notice && <p className="mb-ok">{t(`board.notice.${notice}`)}</p>}
      </section>

      <p className="mb-demo-note">{copy.about.demo}</p>
    </div>
  );
}

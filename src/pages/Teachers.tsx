import { useEffect, useMemo, useState } from 'react';
import { useContent, useI18n } from '../lib/i18n';
import {
  latestReport,
  loadDismissedResources,
  log,
  saveDismissedResources,
} from '../lib/store';
import {
  recommendResources,
  type ResourceDirectory,
  type ResourceEntry,
  type ResourcePlatform,
} from '../lib/recommender';
import { maxScore } from '../lib/scoring';
import {
  ArrowRight,
  Compass,
  ExternalLink,
  Globe,
  LayoutGrid,
  RefreshCw,
  RotateCcw,
  Sparkles,
  UserPlus,
} from 'lucide-react';

const BATCH_SIZE = 4;

function FacebookIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.18 8.44 9.94v-7.03H7.9v-2.91h2.54V9.85c0-2.52 1.5-3.91 3.79-3.91 1.1 0 2.25.2 2.25.2v2.48h-1.27c-1.25 0-1.64.78-1.64 1.58v1.86h2.79l-.45 2.91h-2.34V22c4.78-.76 8.44-4.92 8.44-9.94Z" />
    </svg>
  );
}

function ResourceCover({ entry, matchLabel }: { entry: ResourceEntry; matchLabel: string | null }) {
  const isFb = entry.platform === 'facebook';
  return (
    <div className={`mb-rcard-cover cover-${entry.cover}`}>
      <div className="mb-rcard-cover-shapes" aria-hidden="true">
        <span className="mb-rcard-orb orb-a" />
        <span className="mb-rcard-orb orb-b" />
      </div>

      <div className="mb-rcard-cover-top">
        <span className={`mb-platform-pill ${isFb ? 'fb' : 'web'}`}>
          {isFb ? <FacebookIcon size={12} /> : <Globe size={12} />}
          {isFb ? 'Facebook' : 'Web'}
        </span>
        {matchLabel && (
          <span className="mb-match-pill">
            <Sparkles size={11} />
            {matchLabel}
          </span>
        )}
      </div>

      <div className="mb-rcard-avatar" aria-hidden="true">
        <span>{entry.monogram}</span>
      </div>
    </div>
  );
}

export default function Teachers() {
  const directory = useContent<ResourceDirectory>('teachers');
  const { t, formatList, formatNumber } = useI18n();
  const report = useMemo(() => latestReport(), []);

  const [platform, setPlatform] = useState<'all' | ResourcePlatform>('all');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>(() => loadDismissedResources());
  const [batchIndex, setBatchIndex] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [spinTick, setSpinTick] = useState(0);

  useEffect(() => {
    log('teachers_open', { hasReport: Boolean(report) });
  }, [report]);

  // Reset to top batch whenever filter intent changes
  useEffect(() => {
    setBatchIndex(0);
  }, [platform, selectedTags]);

  const toggleTag = (id: string) => {
    setSelectedTags(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id].slice(0, 3)));
  };

  const dismissCard = (id: string) => {
    setDismissed(prev => {
      const next = [...new Set([...prev, id])];
      saveDismissedResources(next);
      return next;
    });
  };

  const restoreCards = () => {
    saveDismissedResources([]);
    setDismissed([]);
    setBatchIndex(0);
  };

  const rec = useMemo(
    () =>
      recommendResources(directory.entries, {
        report,
        selectedTags,
        dismissedIds: dismissed,
        platform,
      }),
    [directory.entries, report, selectedTags, dismissed, platform],
  );

  const totalBatches = Math.max(1, Math.ceil(rec.items.length / BATCH_SIZE));
  const safeBatch = batchIndex % totalBatches;

  const visibleItems = useMemo(() => {
    if (showAll || rec.items.length <= BATCH_SIZE) return rec.items;
    const start = safeBatch * BATCH_SIZE;
    const slice = rec.items.slice(start, start + BATCH_SIZE);
    // Keep the row nicely filled with 4 cards by wrapping around if the final batch has fewer than 4
    if (slice.length < BATCH_SIZE && rec.items.length > BATCH_SIZE) {
      return [...slice, ...rec.items.slice(0, BATCH_SIZE - slice.length)];
    }
    return slice;
  }, [rec.items, safeBatch, showAll]);

  const handleNextBatch = () => {
    setShowAll(false);
    setBatchIndex(prev => (prev + 1) % totalBatches);
    setSpinTick(n => n + 1);
  };

  const tagNames = useMemo(
    () => Object.fromEntries(directory.tags.map(tag => [tag.id, tag.name])),
    [directory.tags],
  );

  const counts = useMemo(() => {
    const active = directory.entries.filter(e => !dismissed.includes(e.id));
    return {
      all: active.length,
      facebook: active.filter(e => e.platform === 'facebook').length,
      website: active.filter(e => e.platform === 'website').length,
    };
  }, [directory.entries, dismissed]);

  const topDimSummary = formatList(
    rec.topSignals.map(s => `${t(`teachers.dimNames.${s.id}`)} (${formatNumber(s.score)}/${formatNumber(maxScore)})`),
  );

  return (
    <div className="mb-page teachers">
      <header className="mb-page-head">
        <span className="mb-eyebrow">
          <Sparkles size={12} />
          {t('teachers.eyebrow')}
        </span>
        <h1>{t('teachers.title')}</h1>
        <p>{t('teachers.intro')}</p>
      </header>

      {rec.hasProfile ? (
        <section className="mb-adaptive-banner active" aria-label={t('teachers.adaptiveTitle')}>
          <div className="mb-adaptive-copy">
            <span className="mb-adaptive-badge">
              <Sparkles size={13} />
              {t('teachers.adaptiveTitle')}
            </span>
            <p>{t('teachers.adaptiveSummary', { dims: topDimSummary })}</p>
          </div>
          <div className="mb-adaptive-actions">
            <a className="mb-secondary" href="#/report">{t('teachers.adaptiveReport')}</a>
            <a className="mb-ghost" href="#/assess">{t('teachers.adaptiveRetake')}</a>
          </div>
        </section>
      ) : (
        <section className="mb-adaptive-banner" aria-label={t('teachers.coldTitle')}>
          <div className="mb-adaptive-copy">
            <span className="mb-adaptive-badge muted">
              <Compass size={13} />
              {t('teachers.coldTitle')}
            </span>
            <p>{t('teachers.coldDesc')}</p>
          </div>
          <div className="mb-adaptive-actions">
            <a className="mb-primary" href="#/assess">
              {t('teachers.coldCta')}
              <ArrowRight size={15} />
            </a>
          </div>
        </section>
      )}

      <section className="mb-discover-controls" aria-label={t('teachers.filterLabel')}>
        <div className="mb-discover-top">
          <div className="mb-platform-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={platform === 'all'}
              className={platform === 'all' ? 'active' : ''}
              onClick={() => setPlatform('all')}
            >
              {t('teachers.platformAll')} <em>{formatNumber(counts.all)}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={platform === 'facebook'}
              className={platform === 'facebook' ? 'active' : ''}
              onClick={() => setPlatform('facebook')}
            >
              <FacebookIcon size={13} />
              {t('teachers.platformFacebook')} <em>{formatNumber(counts.facebook)}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={platform === 'website'}
              className={platform === 'website' ? 'active' : ''}
              onClick={() => setPlatform('website')}
            >
              <Globe size={13} />
              {t('teachers.platformWebsite')} <em>{formatNumber(counts.website)}</em>
            </button>
          </div>

          {rec.items.length > BATCH_SIZE && (
            <div className="mb-batch-actions">
              <span className="mb-batch-status">
                {showAll
                  ? t('teachers.batchAllLabel', { count: formatNumber(rec.items.length) })
                  : t('teachers.batchLabel', {
                    current: formatNumber(safeBatch + 1),
                    total: formatNumber(totalBatches),
                  })}
              </span>
              <button
                type="button"
                className="mb-refresh-btn"
                onClick={handleNextBatch}
              >
                <RefreshCw key={spinTick} size={14} className={spinTick > 0 ? 'mb-spin-once' : ''} />
                {t('teachers.shuffle')}
              </button>
              <button
                type="button"
                className="mb-ghost mb-toggle-all"
                onClick={() => setShowAll(v => !v)}
              >
                <LayoutGrid size={13} />
                {showAll
                  ? t('teachers.showBatch')
                  : t('teachers.showAll', { count: formatNumber(rec.items.length) })}
              </button>
            </div>
          )}
        </div>

        <div className="mb-chips" role="group" aria-label={t('teachers.filterLabel')}>
          {directory.tags.map(tag => (
            <button
              key={tag.id}
              type="button"
              className={`mb-chip${selectedTags.includes(tag.id) ? ' on' : ''}`}
              aria-pressed={selectedTags.includes(tag.id)}
              onClick={() => toggleTag(tag.id)}
            >
              {tag.name}
            </button>
          ))}
          {selectedTags.length > 0 && (
            <button type="button" className="mb-chip-clear" onClick={() => setSelectedTags([])}>
              {t('teachers.clearFilter')}
            </button>
          )}
        </div>
      </section>

      {rec.items.length === 0 ? (
        <div className="mb-empty">
          <p>{t('teachers.emptyHidden')}</p>
          {rec.dismissedCount > 0 && (
            <button type="button" className="mb-secondary" onClick={restoreCards}>
              <RotateCcw size={14} />
              {t('teachers.restoreAll', { count: formatNumber(rec.dismissedCount) })}
            </button>
          )}
        </div>
      ) : (
        <section
          key={`${platform}-${selectedTags.join(',')}-${showAll ? 'all' : safeBatch}`}
          className="mb-social-grid mb-batch-fade"
          aria-label={t('teachers.resultsLabel')}
        >
          {visibleItems.map(({ entry, matchPercent, tagHits, topDims, mode }) => {
            const isFb = entry.platform === 'facebook';
            const matchLabel = matchPercent !== null ? t('teachers.matchBadge', { pct: formatNumber(matchPercent) }) : null;

            let reasonText: string | null = null;
            if (mode === 'both' && tagHits.length > 0) {
              reasonText = t('teachers.reasonBoth', {
                tags: formatList(tagHits.map(id => tagNames[id] ?? id)),
              });
            } else if (mode === 'tags' && tagHits.length > 0) {
              reasonText = t('teachers.reasonTags', {
                tags: formatList(tagHits.map(id => tagNames[id] ?? id)),
              });
            } else if (mode === 'report' && topDims.length > 0) {
              reasonText = t('teachers.reasonReport', {
                dims: formatList(topDims.map(dim => t(`teachers.dimNames.${dim}`))),
              });
            }

            return (
              <article key={entry.id} className="mb-rcard">
                <ResourceCover entry={entry} matchLabel={matchLabel} />

                <div className="mb-rcard-body">
                  <div className="mb-rcard-title">
                    <h3>{entry.name}</h3>
                    <span className="mb-rcard-handle">{entry.handle}</span>
                  </div>

                  <p className="mb-rcard-sub">{entry.badge}</p>
                  <p className="mb-rcard-bio">{entry.bio}</p>

                  <div className="mb-rcard-tags">
                    {entry.tags.map(tagId => (
                      <span key={tagId} className={tagHits.includes(tagId) ? 'hit' : ''}>
                        {tagNames[tagId] ?? tagId}
                      </span>
                    ))}
                  </div>

                  {reasonText && (
                    <p className="mb-rcard-reason">
                      <Sparkles size={12} />
                      <span>{reasonText}</span>
                    </p>
                  )}

                  <div className="mb-rcard-actions">
                    <a
                      className={`mb-rcard-btn-primary${isFb ? ' fb' : ''}`}
                      href={entry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => log('help_click', { channel: entry.id, place: entry.platform })}
                    >
                      {isFb ? <UserPlus size={15} /> : <ExternalLink size={15} />}
                      {isFb ? t('teachers.actionFacebook') : t('teachers.actionWebsite')}
                    </a>
                    <button
                      type="button"
                      className="mb-rcard-btn-dismiss"
                      onClick={() => dismissCard(entry.id)}
                    >
                      {t('teachers.dismiss')}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {rec.dismissedCount > 0 && rec.items.length > 0 && (
        <div className="mb-restore-row">
          <button type="button" className="mb-ghost" onClick={restoreCards}>
            <RotateCcw size={14} />
            {t('teachers.restoreAll', { count: formatNumber(rec.dismissedCount) })}
          </button>
        </div>
      )}

      <details className="mb-rules">
        <summary>{t('teachers.rulesSummary')}</summary>
        <p>{directory.matching.rule}</p>
        <p>{directory.matching.explain}</p>
        <p>{directory.matching.minEvidence}</p>
        <p className="mb-source">{directory.notice}</p>
      </details>

      <div className="mb-page-foot">
        <a className="mb-secondary" href="#/assess">{t('teachers.assessFirst')}</a>
        <a className="mb-primary" href="#/talk">
          {t('teachers.talkFirst')}
          <ArrowRight size={15} />
        </a>
      </div>
    </div>
  );
}

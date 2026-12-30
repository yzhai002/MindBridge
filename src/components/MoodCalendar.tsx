import { useMemo, useState } from 'react';
import { useI18n } from '../lib/i18n';
import type { LogEvent, MoodCheckin, MoodId, StoredReport } from '../lib/store';
import { CalendarDays, Check, Copy, Sparkles } from 'lucide-react';

interface DayBucket {
  key: string; // YYYY-MM-DD (local)
  date: Date;
  checkins: MoodCheckin[];
  reports: StoredReport[];
  dominantMood: MoodId | null;
}

function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function MoodCalendar({
  checkins,
  reports,
  events,
}: {
  checkins: MoodCheckin[];
  reports: StoredReport[];
  events: LogEvent[];
}) {
  const { locale, t, formatDate, formatNumber } = useI18n();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [copied, setCopied] = useState(false);

  // Build 28-day window ending today
  const days = useMemo<DayBucket[]>(() => {
    const today = new Date();
    today.setHours(12, 0, 0, 0);

    const checkinByDay = new Map<string, MoodCheckin[]>();
    for (const c of checkins) {
      const k = localDayKey(new Date(c.at));
      const list = checkinByDay.get(k) ?? [];
      list.push(c);
      checkinByDay.set(k, list);
    }

    const reportByDay = new Map<string, StoredReport[]>();
    for (const r of reports) {
      const k = localDayKey(new Date(r.date));
      const list = reportByDay.get(k) ?? [];
      list.push(r);
      reportByDay.set(k, list);
    }

    const out: DayBucket[] = [];
    for (let i = 27; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = localDayKey(d);
      const dayCheckins = checkinByDay.get(key) ?? [];
      const dayReports = reportByDay.get(key) ?? [];
      out.push({
        key,
        date: d,
        checkins: dayCheckins,
        reports: dayReports,
        dominantMood: dayCheckins[0]?.mood ?? null,
      });
    }
    return out;
  }, [checkins, reports]);

  const activeDaysCount = useMemo(
    () => days.filter(d => d.checkins.length > 0 || d.reports.length > 0).length,
    [days],
  );

  const selectedDay = useMemo(
    () => days.find(d => d.key === selectedKey) ?? null,
    [days, selectedKey],
  );

  // Weekly reflection stats (last 7 days)
  const weekly = useMemo(() => {
    const cutoff = Date.now() - 7 * 86_400_000;
    const recentCheckins = checkins.filter(c => new Date(c.at).getTime() >= cutoff);
    const recentReports = reports.filter(r => new Date(r.date).getTime() >= cutoff);
    const recentLetters = events.filter(e => e.type === 'talk_send' && new Date(e.at).getTime() >= cutoff).length;
    const recentBreathes = events.filter(e => e.type === 'breathe_done' && new Date(e.at).getTime() >= cutoff).length;

    const counts: Partial<Record<MoodId, number>> = {};
    for (const c of recentCheckins) {
      counts[c.mood] = (counts[c.mood] ?? 0) + 1;
    }
    const sortedMoods = (Object.entries(counts) as [MoodId, number][]).sort((a, b) => b[1] - a[1]);
    const topMood: MoodId | null = sortedMoods[0]?.[0] ?? null;

    const heavyCount = (counts.tense ?? 0) + (counts.low ?? 0) + (counts.tired ?? 0);
    const steadyCount = (counts.calm ?? 0) + (counts.charged ?? 0);

    let reflectionKey = 'board.calendar.reflectionQuiet';
    if (recentCheckins.length + recentReports.length + recentLetters + recentBreathes > 0) {
      if (heavyCount > steadyCount) reflectionKey = 'board.calendar.reflectionGentle';
      else if (steadyCount > 0) reflectionKey = 'board.calendar.reflectionSteady';
      else reflectionKey = 'board.calendar.reflectionActive';
    }

    return {
      checkins: recentCheckins.length,
      reports: recentReports.length,
      letters: recentLetters,
      breathes: recentBreathes,
      topMood,
      reflectionKey,
    };
  }, [checkins, reports, events]);

  const copyWeeklySummary = async () => {
    const topLabel = weekly.topMood ? t(`home.checkin.moods.${weekly.topMood}`) : t('board.calendar.noneMood');
    const lines = locale === 'en'
      ? [
          `MindBridge · 7-Day Reflection (${new Date().toISOString().slice(0, 10)})`,
          `• Mood check-ins: ${weekly.checkins} (most often: ${topLabel})`,
          `• Self-checks: ${weekly.reports} · Letters sent: ${weekly.letters} · Breathing pauses: ${weekly.breathes}`,
          `• Note: ${t(weekly.reflectionKey)}`,
        ]
      : [
          `心桥 MindBridge · 本周情绪小结（${new Date().toISOString().slice(0, 10)}）`,
          `· 心情打卡：${weekly.checkins} 次（最常出现：${topLabel}）`,
          `· 专题自评：${weekly.reports} 份 · 给小桥写信：${weekly.letters} 封 · 呼吸放松：${weekly.breathes} 次`,
          `· 小结：${t(weekly.reflectionKey)}`,
        ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored silently if clipboard blocked
    }
  };

  const moodLegend: MoodId[] = ['calm', 'charged', 'tired', 'tense', 'low'];

  return (
    <section className="mb-card mb-calendar-card">
      <div className="mb-board-card-head">
        <div>
          <h2 className="mb-calendar-title">
            <CalendarDays size={17} />
            {t('board.calendar.title')}
          </h2>
          <p className="mb-micro">
            {t('board.calendar.subtitle', { active: formatNumber(activeDaysCount), total: formatNumber(28) })}
          </p>
        </div>
        <button
          type="button"
          className={showSummary ? 'mb-secondary' : 'mb-breathe-trigger'}
          onClick={() => setShowSummary(v => !v)}
        >
          <Sparkles size={14} />
          {showSummary ? t('board.calendar.hideSummary') : t('board.calendar.genSummary')}
        </button>
      </div>

      <div className="mb-heatmap-grid" role="grid" aria-label={t('board.calendar.title')}>
        {days.map(day => {
          const isToday = day.key === days[days.length - 1]?.key;
          const isSelected = selectedKey === day.key;
          const count = day.checkins.length + day.reports.length;
          const title = `${formatDate(day.date.toISOString(), { month: 'short', day: 'numeric' })}${
            day.dominantMood ? ` · ${t(`home.checkin.moods.${day.dominantMood}`)}` : ''
          }${day.reports.length ? ` · ${t('board.calendar.reportBadge', { n: formatNumber(day.reports.length) })}` : ''}`;

          return (
            <button
              key={day.key}
              type="button"
              title={title}
              aria-label={title}
              aria-pressed={isSelected}
              className={`mb-heat-cell${day.dominantMood ? ` mood-${day.dominantMood}` : ''}${
                !day.dominantMood && day.reports.length > 0 ? ' has-report-only' : ''
              }${count >= 2 ? ' intensity-high' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' selected' : ''}`}
              onClick={() => setSelectedKey(prev => (prev === day.key ? null : day.key))}
            >
              <span className="mb-heat-day">{day.date.getDate()}</span>
              {day.reports.length > 0 && <i className="mb-heat-report-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div className="mb-heat-legend">
        {moodLegend.map(id => (
          <span key={id} className="mb-heat-legend-item">
            <i className={`mb-mood-dot mood-${id}`} aria-hidden="true" />
            {t(`home.checkin.moods.${id}`)}
          </span>
        ))}
        <span className="mb-heat-legend-item">
          <i className="mb-heat-legend-ring" aria-hidden="true" />
          {t('board.calendar.reportLegend')}
        </span>
      </div>

      {selectedDay && (
        <div className="mb-heat-detail">
          <div className="mb-heat-detail-head">
            <b>{formatDate(selectedDay.date.toISOString(), { month: 'long', day: 'numeric', weekday: 'short' })}</b>
            {selectedDay.checkins.length === 0 && selectedDay.reports.length === 0 && (
              <span className="mb-micro">{t('board.calendar.dayEmpty')}</span>
            )}
          </div>
          {selectedDay.checkins.length > 0 && (
            <ul className="mb-heat-detail-list">
              {selectedDay.checkins.map(c => (
                <li key={c.id}>
                  <i className={`mb-mood-dot mood-${c.mood}`} aria-hidden="true" />
                  <b>{t(`home.checkin.moods.${c.mood}`)}</b>
                  <span>{formatDate(c.at, { hour: '2-digit', minute: '2-digit' })}</span>
                  {c.note && <em>{c.note}</em>}
                </li>
              ))}
            </ul>
          )}
          {selectedDay.reports.length > 0 && (
            <p className="mb-micro">
              {t('board.calendar.dayReports', { count: formatNumber(selectedDay.reports.length) })}
            </p>
          )}
        </div>
      )}

      {showSummary && (
        <div className="mb-weekly-box" role="region" aria-label={t('board.calendar.weeklyTitle')}>
          <div className="mb-weekly-head">
            <div>
              <h3>{t('board.calendar.weeklyTitle')}</h3>
              <p className="mb-micro">{t('board.calendar.weeklySub')}</p>
            </div>
            <button type="button" className="mb-secondary sm" onClick={() => void copyWeeklySummary()}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? t('board.calendar.copied') : t('board.calendar.copy')}
            </button>
          </div>
          <div className="mb-weekly-stats">
            <div>
              <b>{formatNumber(weekly.checkins)}</b>
              <span>{t('board.calendar.statCheckins')}</span>
            </div>
            <div>
              <b>{weekly.topMood ? t(`home.checkin.moods.${weekly.topMood}`) : '—'}</b>
              <span>{t('board.calendar.statTopMood')}</span>
            </div>
            <div>
              <b>{formatNumber(weekly.reports)}</b>
              <span>{t('board.calendar.statReports')}</span>
            </div>
            <div>
              <b>{formatNumber(weekly.letters + weekly.breathes)}</b>
              <span>{t('board.calendar.statCare')}</span>
            </div>
          </div>
          <p className="mb-weekly-note">{t(weekly.reflectionKey)}</p>
        </div>
      )}
    </section>
  );
}

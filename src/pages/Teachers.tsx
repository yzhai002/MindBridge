import { useMemo, useState } from 'react';
import { useCopy, useContent, useI18n } from '../lib/i18n';
import { PINNED_CHANNELS } from '../lib/guardrails';
import { ChannelCard } from '../components/Crisis';
import { latestReport } from '../lib/store';
import { MapPin, PhoneCall, Users, ShieldCheck, ShieldQuestion, ArrowRight, Sparkle } from 'lucide-react';

interface TeacherTag { id: string; name: string; dimensions: string[]; }
interface TeacherEntry {
  id: string;
  name: string;
  org: string;
  qualification: string;
  verification: { status: 'pending' | 'verified'; date: string | null; source: string | null };
  tags: string[];
  formats: string[];
  booking: string;
  anonymous: boolean;
  note: string;
  cost: string;
}
interface TeacherData {
  notice: string;
  tags: TeacherTag[];
  matching: { rule: string; explain: string; minEvidence: string };
  entries: TeacherEntry[];
}

/** Stable codes only: tag hits ×10 + anonymous booking +5 + in-person service +3. Crisis channels stay pinned. */
function rank(entry: TeacherEntry, selected: string[]) {
  const hits = entry.tags.filter(t => selected.includes(t));
  const inPerson = entry.formats.some(format => format === 'in-person' || format === 'group');
  return { hits, score: hits.length * 10 + (entry.anonymous ? 5 : 0) + (inPerson ? 3 : 0) };
}

export default function Teachers() {
  const copy = useCopy();
  const teacherData = useContent<TeacherData>('teachers');
  const { t, formatDate, formatList, formatNumber } = useI18n();
  const [selected, setSelected] = useState<string[]>(() => {
    const report = latestReport();
    if (!report) return [];
    const fromTriggered = report.dimensions.filter(d => d.triggered).flatMap(d => teacherData.tags.filter(t => t.dimensions.includes(d.id)).map(t => t.id));
    return [...new Set(fromTriggered)].slice(0, 2);
  });

  const toggle = (id: string) => setSelected(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id].slice(0, 3));

  const results = useMemo(() => {
    const list = teacherData.entries.map(e => ({ entry: e, ...rank(e, selected) }));
    if (selected.length === 0) return { mode: 'all' as const, list: list.sort((a, b) => b.score - a.score) };
    const matched = list.filter(x => x.hits.length > 0).sort((a, b) => b.score - a.score || b.hits.length - a.hits.length);
    return matched.length ? { mode: 'matched' as const, list: matched } : { mode: 'nomatch' as const, list: list.sort((a, b) => b.score - a.score) };
  }, [selected, teacherData]);

  const tagNames = Object.fromEntries(teacherData.tags.map(tag => [tag.id, tag.name]));

  return (
    <div className="mb-page teachers">
      <header className="mb-page-head">
        <span className="mb-eyebrow">{t('teachers.eyebrow')}</span>
        <h1>{copy.teachers.title}</h1>
        <p>{copy.teachers.intro}</p>
      </header>

      <section className="mb-pinned" aria-label={t('teachers.pinnedLabel')}>
        <div className="mb-pinned-head">
          <h2><PhoneCall size={16} />{copy.teachers.pinnedTitle}</h2>
          <p>{copy.teachers.pinnedNote}</p>
        </div>
        <div className="mb-channels">{PINNED_CHANNELS.map(c => <ChannelCard key={c.id} channel={c} />)}</div>
      </section>

      <section className="mb-filter">
        <h2>{t('teachers.filterTitle')}</h2>
        <div className="mb-chips" role="group" aria-label={t('teachers.filterLabel')}>
          {teacherData.tags.filter(tag => tag.id !== 'crisis').map(tag => (
            <button key={tag.id} className={`mb-chip${selected.includes(tag.id) ? ' on' : ''}`} aria-pressed={selected.includes(tag.id)} onClick={() => toggle(tag.id)}>{tag.name}</button>
          ))}
        </div>
        <p className="mb-hint">{t('teachers.filterHint')}</p>
        <details className="mb-rules">
          <summary>{t('teachers.rulesSummary')}</summary>
          <p>{teacherData.matching.rule}</p>
          <p>{teacherData.matching.explain}</p>
          <p>{teacherData.matching.minEvidence}</p>
        </details>
      </section>

      {results.mode === 'nomatch' && <p className="mb-warn" role="status">{copy.teachers.noMatch}</p>}

      <section className="mb-teacher-list" aria-label={t('teachers.resultsLabel')}>
        {results.list.map(({ entry, hits, score }) => {
          const pending = entry.verification.status === 'pending';
          const verifiedDate = entry.verification.date ? formatDate(entry.verification.date, { year: 'numeric', month: 'long', day: 'numeric' }) : t('teachers.source.dateUnavailable');
          const verificationText = pending
            ? t('teachers.source.pending')
            : entry.verification.source
              ? t('teachers.source.verifiedWithSource', { date: verifiedDate, source: entry.verification.source })
              : t('teachers.source.verified', { date: verifiedDate });
          return (
            <article key={entry.id} className="mb-teacher">
              <div className="mb-teacher-head">
                <h3>{entry.name}</h3>
                <span className={`mb-verified ${pending ? 'pending' : ''}`}>
                  {pending ? <ShieldQuestion size={13} /> : <ShieldCheck size={13} />}{pending ? copy.teachers.verifiedPending : copy.teachers.verifiedOk}
                </span>
              </div>
              <p className="mb-teacher-org">{entry.org} · {entry.qualification}</p>
              <div className="mb-teacher-tags">{entry.tags.map(tag => <span key={tag} className={hits.includes(tag) ? 'hit' : ''}>{tagNames[tag]}</span>)}</div>
              {selected.length > 0 && hits.length > 0 && (
                <p className="mb-why"><Sparkle size={13} />{t('teachers.matchReason', { tags: formatList(hits.map(hit => `${t('teachers.quote.open')}${tagNames[hit]}${t('teachers.quote.close')}`)), score: formatNumber(score) })}</p>
              )}
              <dl className="mb-teacher-meta">
                <div><dt>{t('teachers.format')}</dt><dd>{formatList(entry.formats.map(format => t(`teachers.formats.${format}`)))}</dd></div>
                <div><dt>{t('teachers.booking')}</dt><dd>{entry.booking}</dd></div>
                <div><dt>{t('teachers.cost')}</dt><dd>{entry.cost}</dd></div>
                <div><dt>{t('teachers.anonymous')}</dt><dd>{entry.anonymous ? t('teachers.anonymousYes') : t('teachers.anonymousNo')}</dd></div>
              </dl>
              <p className="mb-teacher-note">{entry.note}</p>
              <p className="mb-source">{t('teachers.source.label')}{verificationText}</p>
            </article>
          );
        })}
      </section>

      <p className="mb-demo-note"><Users size={14} />{teacherData.notice}</p>
      <div className="mb-page-foot">
        <a className="mb-secondary" href="#/assess">{t('teachers.assessFirst')}</a>
        <a className="mb-primary" href="#/talk">{t('teachers.talkFirst')}<ArrowRight size={15} /></a>
      </div>
      <p className="mb-micro"><MapPin size={12} /> {t('teachers.listingRule')}</p>
    </div>
  );
}

import { useState } from 'react';
import { useContent, useCopy, useI18n } from '../lib/i18n';
import { localizedMessageText } from '../lib/guardrails';
import {
  addCheckin,
  latestReport,
  latestReportForCategory,
  loadAssessDraft,
  loadCheckins,
  loadConversations,
  type MoodCheckin,
  type MoodId,
} from '../lib/store';
import { categoryMissingCount, type AssessmentBank } from '../lib/scoring';
import { BreatheModal } from '../components/BreatheModal';
import {
  ArrowRight,
  Check,
  Compass,
  Heart,
  HeartHandshake,
  Lock,
  Mail,
  Moon,
  Sparkles,
  Users,
  Wind,
  Zap,
} from 'lucide-react';

const CAT_ICONS: Record<string, typeof Heart> = {
  'emotion-stress': Heart,
  'sleep-rhythm': Moon,
  relationships: Users,
  'focus-growth': Zap,
};

const MOODS: MoodId[] = ['calm', 'charged', 'tired', 'tense', 'low'];
const TRUST_ICONS = [Lock, Compass, HeartHandshake];

export default function Home() {
  const copy = useCopy();
  const bank = useContent<AssessmentBank>('assessments');
  const { locale, t, formatDate, formatNumber } = useI18n();
  const last = latestReport();
  const chats = loadConversations();
  const lastChat = chats[0];
  const lastMessage = lastChat?.messages[lastChat.messages.length - 1];
  const fmtDate = (iso: string) => (iso ? formatDate(iso, { month: 'short', day: 'numeric' }) : '');

  const [checkins, setCheckins] = useState<MoodCheckin[]>(() => loadCheckins());
  const [pickedMood, setPickedMood] = useState<MoodId | null>(null);
  const [moodNote, setMoodNote] = useState('');
  const [justSaved, setJustSaved] = useState(false);
  const [breatheOpen, setBreatheOpen] = useState(false);

  const secondarySteps = copy.home.steps.filter(step => step.id !== 'assess');

  const saveMood = () => {
    if (!pickedMood) return;
    addCheckin(pickedMood, moodNote);
    setCheckins(loadCheckins());
    setPickedMood(null);
    setMoodNote('');
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 2600);
  };

  return (
    <div className="mb-page home">
      <section className="mb-home-hero">
        <div className="mb-hero-text">
          <span className="mb-eyebrow">
            <Sparkles size={12} />
            {copy.home.eyebrow}
          </span>
          <h1>{copy.home.title}</h1>
          <p>{copy.home.body}</p>
          <div className="mb-hero-actions">
            <a className="mb-primary lg" href="#/assess">
              {t('home.start')}
              <ArrowRight size={17} />
            </a>
            {last ? (
              <a className="mb-secondary" href="#/report">
                {t('home.viewReport')}
              </a>
            ) : (
              <a className="mb-secondary" href="#/talk">
                {t('home.talk')}
              </a>
            )}
          </div>
          <div className="mb-hero-meta">
            <span><Compass size={13} />{t('home.startSub')}</span>
            <span><Lock size={13} />{t('home.memory.localOnly')}</span>
          </div>
        </div>

        <article className="mb-spotlight" aria-label={t('home.cardTitle')}>
          <div className="mb-spotlight-top">
            <span className="mb-spotlight-badge">
              <Compass size={13} />
              {t('home.primaryBadge')}
            </span>
            {last && (
              <span className="mb-spotlight-date">
                {t('home.cardLastUpdate', { date: fmtDate(last.date) })}
              </span>
            )}
          </div>

          <div className="mb-spotlight-head">
            <h2>{t('home.cardTitle')}</h2>
            <p>{t('home.cardSubtitle')}</p>
          </div>

          <div className="mb-spotlight-dims">
            {bank.categories.map(cat => {
              const Icon = CAT_ICONS[cat.id] ?? Heart;
              const catTotal = cat.dimensions.reduce((n, d) => n + d.items.length, 0);
              const draft = loadAssessDraft(cat.id);
              const draftDone = catTotal - categoryMissingCount(draft, cat, bank.meta.scale);
              const doneBefore = Boolean(latestReportForCategory(cat.id));

              return (
                <a className={`mb-spot-cat accent-${cat.accent}`} key={cat.id} href={`#/assess?cat=${cat.id}`}>
                  <div className="mb-spot-dim-head">
                    <span><Icon size={14} />{cat.title}</span>
                    <span className="mb-spot-cat-count">{t('home.cardItemCount')}</span>
                  </div>
                  <p className="mb-spot-cat-desc">{cat.tagline}</p>
                  <div className="mb-spot-cat-foot">
                    {draftDone > 0 ? (
                      <em className="draft">{t('home.cardDraftBadge', { done: formatNumber(draftDone) })}</em>
                    ) : doneBefore ? (
                      <em className="done"><Check size={11} />{t('home.cardDoneBadge')}</em>
                    ) : (
                      <span>{cat.duration}</span>
                    )}
                    <ArrowRight size={13} />
                  </div>
                </a>
              );
            })}
          </div>

          <div className="mb-spotlight-foot">
            <span className="mb-spotlight-hint">{t('home.cardScoreHint')}</span>
            {last ? (
              <div className="mb-actions">
                <a className="mb-ghost" href="#/assess">{t('home.cardRetake')}</a>
                <a className="mb-primary" href="#/report">
                  {t('home.viewReport')}
                  <ArrowRight size={15} />
                </a>
              </div>
            ) : (
              <a className="mb-primary" href="#/assess">
                {t('home.cardCta')}
                <ArrowRight size={15} />
              </a>
            )}
          </div>
        </article>
      </section>

      <section className="mb-checkin-bar" aria-label={t('home.checkin.title')}>
        <div className="mb-checkin-head">
          <div>
            <span className="mb-checkin-badge">{t('home.checkin.badge')}</span>
            <h2>{t('home.checkin.title')}</h2>
            <p>{t('home.checkin.subtitle')}</p>
          </div>
          <button type="button" className="mb-breathe-trigger" onClick={() => setBreatheOpen(true)}>
            <Wind size={15} />
            <span>{t('home.breathe.trigger')}</span>
          </button>
        </div>

        <div className="mb-mood-row" role="group" aria-label={t('home.checkin.title')}>
          {MOODS.map(mood => (
            <button
              key={mood}
              type="button"
              className={`mb-mood-pill mood-${mood}${pickedMood === mood ? ' active' : ''}`}
              aria-pressed={pickedMood === mood}
              onClick={() => {
                setPickedMood(prev => (prev === mood ? null : mood));
                setJustSaved(false);
              }}
            >
              <i className={`mb-mood-dot mood-${mood}`} aria-hidden="true" />
              <span>{t(`home.checkin.moods.${mood}`)}</span>
            </button>
          ))}
        </div>

        {pickedMood && (
          <form
            className="mb-checkin-note"
            onSubmit={e => {
              e.preventDefault();
              saveMood();
            }}
          >
            <input
              type="text"
              maxLength={120}
              value={moodNote}
              placeholder={t('home.checkin.placeholder')}
              onChange={e => setMoodNote(e.target.value)}
            />
            <button type="submit" className="mb-primary">
              <Check size={14} />
              {t('home.checkin.save')}
            </button>
          </form>
        )}

        {(justSaved || checkins.length > 0) && (
          <div className="mb-checkin-foot">
            {justSaved ? (
              <span className="mb-ok"><Check size={14} />{t('home.checkin.saved')}</span>
            ) : (
              <div className="mb-mood-trail">
                <span>{t('home.checkin.recent', { count: formatNumber(Math.min(7, checkins.length)) })}</span>
                <div>
                  {checkins.slice(0, 7).reverse().map(item => (
                    <i
                      key={item.id}
                      className={`mb-mood-dot mood-${item.mood}`}
                      title={`${fmtDate(item.at)} · ${t(`home.checkin.moods.${item.mood}`)}${item.note ? `：${item.note}` : ''}`}
                    />
                  ))}
                </div>
              </div>
            )}
            {checkins.length > 0 && (
              <a className="mb-bento-link" href="#/board">
                {t('home.checkin.viewBoard')}
                <ArrowRight size={13} />
              </a>
            )}
          </div>
        )}
      </section>

      {lastChat && lastChat.messages.length > 0 && (
        <a className="mb-resume-strip" href="#/talk">
          <div className="mb-resume-info">
            <span className="mb-bento-icon"><Mail size={18} /></span>
            <div>
              <b>{t('home.memory.chat')} · {lastMessage ? localizedMessageText(lastMessage, locale, t).slice(0, 32) : ''}…</b>
              <span>{t('home.memory.messageCount', { count: formatNumber(lastChat.messages.length) })} · {fmtDate(lastChat.updatedAt)} · {t('home.memory.localOnly')}</span>
            </div>
          </div>
          <span className="mb-bento-link">{t('home.go')}<ArrowRight size={14} /></span>
        </a>
      )}

      <section className="mb-home-more" aria-label={t('home.stepsLabel')}>
        <h2 className="mb-section-label">{t('home.moreHeading')}</h2>
        <div className="mb-bento-two">
          {secondarySteps.map(step => {
            const Icon = step.id === 'talk' ? Mail : Users;
            return (
              <a key={step.id} className="mb-bento-card" href={step.route}>
                <span className="mb-bento-icon"><Icon size={19} /></span>
                <h3>{step.title}</h3>
                <p>{step.desc}</p>
                <span className="mb-bento-link">
                  {t('home.go')}
                  <ArrowRight size={14} />
                </span>
              </a>
            );
          })}
        </div>
      </section>

      <section className="mb-trust-strip" aria-label={t('home.principlesLabel')}>
        {copy.home.principles.map((p, i) => {
          const Icon = TRUST_ICONS[i] ?? Lock;
          return (
            <div className="mb-trust-item" key={p.title}>
              <span className="mb-trust-icon"><Icon size={15} /></span>
              <div>
                <h3>{p.title}</h3>
                <p>{p.desc}</p>
              </div>
            </div>
          );
        })}
      </section>

      <BreatheModal open={breatheOpen} onOpenChange={setBreatheOpen} />
    </div>
  );
}

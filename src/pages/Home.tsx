import { useContent, useCopy, useI18n } from '../lib/i18n';
import { localizedMessageText } from '../lib/guardrails';
import {
  latestReport,
  latestReportForCategory,
  loadAssessDraft,
  loadConversations,
} from '../lib/store';
import { categoryMissingCount, type AssessmentBank } from '../lib/scoring';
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
  Zap,
} from 'lucide-react';

const CAT_ICONS: Record<string, typeof Heart> = {
  'emotion-stress': Heart,
  'sleep-rhythm': Moon,
  relationships: Users,
  'focus-growth': Zap,
};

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

  const secondarySteps = copy.home.steps.filter(step => step.id !== 'assess');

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
    </div>
  );
}

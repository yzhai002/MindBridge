import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Globe, HeartHandshake, ArrowRight } from 'lucide-react';
import { useContent, useI18n } from '../lib/i18n';
import type { Channel } from '../lib/guardrails';
import { log } from '../lib/store';

function FacebookMini({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06c0 5.02 3.66 9.18 8.44 9.94v-7.03H7.9v-2.91h2.54V9.85c0-2.52 1.5-3.91 3.79-3.91 1.1 0 2.25.2 2.25.2v2.48h-1.27c-1.25 0-1.64.78-1.64 1.58v1.86h2.79l-.45 2.91h-2.34V22c4.78-.76 8.44-4.92 8.44-9.94Z" />
    </svg>
  );
}

export function CrisisTrigger() {
  const { t } = useI18n();
  const channels = useContent<Channel[]>('channels');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); btnRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="mb-anchor" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className={`mb-help-btn${open ? ' active' : ''}`}
        aria-label={t('crisis.ariaLabel')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="mindbridge-crisis-popover"
        onClick={() => setOpen(v => !v)}
      >
        <HeartHandshake size={15} />
        <span>{t('crisis.button')}</span>
      </button>
      {open && (
        <div className="mb-popover mb-crisis-popover" id="mindbridge-crisis-popover" role="dialog" aria-label={t('crisis.ariaLabel')}>
          <div className="mb-crisis-pop-head">
            <h3><HeartHandshake size={16} />{t('crisis.title')}</h3>
            <p>{t('crisis.lead')}</p>
          </div>
          <div className="mb-crisis-pop-list">
            {channels.map(channel => {
              const isFb = channel.kind === 'facebook';
              const external = Boolean(channel.url);
              return (
                <a
                  key={channel.id}
                  className="mb-crisis-pop-item"
                  href={channel.url ?? '#/teachers'}
                  {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  onClick={() => {
                    log('help_click', { channel: channel.id, place: 'bar' });
                    setOpen(false);
                  }}
                >
                  <div>
                    <b>{channel.name}</b>
                    <span>{channel.hours} · {channel.cost}</span>
                  </div>
                  <span className={`mb-crisis-pop-call${isFb ? ' fb' : ''}`}>
                    {isFb ? <FacebookMini size={12} /> : <Globe size={12} />}
                    {isFb ? t('crisis.visitPage') : t('crisis.openSite')}
                  </span>
                </a>
              );
            })}
          </div>
          <a className="mb-crisis-pop-more" href="#/teachers" onClick={() => setOpen(false)}>
            {t('crisis.more')}<ArrowRight size={14} />
          </a>
        </div>
      )}
    </div>
  );
}

/** Kept for compatibility with any caller expecting CrisisBar */
export function CrisisBar() {
  return <CrisisTrigger />;
}

export function ChannelCard({ channel }: { channel: Channel }) {
  const { t } = useI18n();
  const channels = useContent<Channel[]>('channels');
  const localized = channels.find(item => item.id === channel.id) ?? channel;
  const isFb = localized.kind === 'facebook';
  return (
    <div className="mb-channel">
      <div className="mb-channel-head">
        <h3>{localized.name}</h3>
        <span className="mb-tag">{t(`crisis.kind.${localized.kind}`)}</span>
      </div>
      <dl>
        <div><dt>{t('crisis.how')}</dt><dd>{localized.how}</dd></div>
        <div><dt>{t('crisis.hours')}</dt><dd>{localized.hours}</dd></div>
        <div><dt>{t('crisis.cost')}</dt><dd>{localized.cost}</dd></div>
      </dl>
      <p>{localized.note}</p>
      <p className="mb-source">{t('crisis.source', { source: localized.source })}</p>
      {localized.url && (
        <a
          className="mb-primary"
          href={localized.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => log('help_click', { channel: localized.id, place: 'card' })}
        >
          <ExternalLink size={15} />
          {isFb ? t('crisis.visitPage') : t('crisis.openSite')}
        </a>
      )}
    </div>
  );
}

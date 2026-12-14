import { PhoneCall, MapPin, Heart } from 'lucide-react';
import { useContent, useI18n } from '../lib/i18n';
import type { Channel } from '../lib/guardrails';
import { log } from '../lib/store';

export function CrisisBar({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const channels = useContent<Channel[]>('channels');
  return (
    <aside className={`mb-crisis ${compact ? 'compact' : ''}`} aria-label={t('crisis.ariaLabel')}>
      <div className="mb-crisis-lead">
        <Heart size={15} fill="currentColor" strokeWidth={0} />
        <span>{t('crisis.lead')}</span>
      </div>
      <div className="mb-crisis-list">
        {channels.map(channel => (
          <a key={channel.id} className="mb-crisis-item" href={channel.kind === 'hotline' && channel.phone ? `tel:${channel.phone}` : '#/teachers'}
            onClick={() => log('help_click', { channel: channel.id, place: compact ? 'bar' : 'page' })}>
            {channel.kind === 'hotline' ? <PhoneCall size={14} /> : <MapPin size={14} />}
            <b>{channel.name}</b>
            <em>{channel.hours}</em>
          </a>
        ))}
      </div>
    </aside>
  );
}

export function ChannelCard({ channel }: { channel: Channel }) {
  const { t } = useI18n();
  const channels = useContent<Channel[]>('channels');
  const localized = channels.find(item => item.id === channel.id) ?? channel;
  const hotline = localized.kind === 'hotline';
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
      {hotline && localized.phone && (
        <a className="mb-primary" href={`tel:${localized.phone}`} onClick={() => log('help_click', { channel: localized.id, place: 'card' })}>
          <PhoneCall size={15} />{t('crisis.callNow')}
        </a>
      )}
    </div>
  );
}

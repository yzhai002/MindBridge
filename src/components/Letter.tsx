import { type CSSProperties, type ReactNode } from 'react';
import { themeFor, type ThemeId } from '../config';
import { useI18n } from '../lib/i18n';

const paperUrl = `${import.meta.env.BASE_URL}assets/paper.png`;

export function Letter({ theme = 'garden', label, serial, greeting, ornament = true, footer, children, className = '', style }: {
  theme?: string; label?: string; serial?: string; greeting?: ReactNode; ornament?: boolean;
  footer?: { left?: ReactNode; right?: ReactNode }; children: ReactNode; className?: string; style?: CSSProperties;
}) {
  const { t } = useI18n();
  const paper = themeFor(theme as ThemeId);
  const resolvedGreeting = greeting === undefined ? t('chat.defaultGreeting') : greeting;
  return (
    <div className={`mb-letter theme-${paper.id} ${className}`} style={{ ['--paper-color' as string]: paper.paper, ['--paper-ink' as string]: paper.ink, ['--paper-accent' as string]: paper.accent, ['--paper-tint' as string]: paper.tint, backgroundImage: `url(${paperUrl})`, ...style }}>
      <div className="mb-letter-frame" aria-hidden="true" />
      <div className="mb-letter-top"><span>{label ?? paper.label}</span>{serial && <span>{serial}</span>}</div>
      {resolvedGreeting && <div className="mb-letter-greeting">{resolvedGreeting}</div>}
      {ornament && <div className="mb-letter-ornament" aria-hidden="true"><span />✦<span /></div>}
      <div className="mb-letter-body">{children}</div>
      {footer && <div className="mb-letter-foot"><span>{footer.left}</span><span>{footer.right}</span></div>}
    </div>
  );
}

export function AiBadge({ source }: { source: 'model' | 'demo' | 'blocked' | 'unknown' }) {
  const { t } = useI18n();
  return <span className={`mb-badge ${source === 'model' ? 'ai' : source === 'demo' ? 'demo' : source === 'blocked' ? 'guard' : 'unknown'}`}>{t(`chat.source.${source}`)}</span>;
}

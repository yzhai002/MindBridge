import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Feather, Settings2, Check, Home as HomeIcon, Compass, Mail, Users, BarChart3, Moon, Sun, Smartphone } from 'lucide-react';
import { THEMES, themeFor } from './config';
import { CrisisTrigger } from './components/Crisis';
import { loadSettings, saveSettings, type ColorMode, type Language, type Settings } from './lib/store';
import { useCopy, useI18n } from './lib/i18n';
import { sound } from './sound';
import Home from './pages/Home';

const Assess = lazy(() => import('./pages/Assess'));
const Report = lazy(() => import('./pages/Report'));
const Talk = lazy(() => import('./pages/Talk'));
const Teachers = lazy(() => import('./pages/Teachers'));
const About = lazy(() => import('./pages/About'));
const Board = lazy(() => import('./pages/Board'));

const ROUTES = ['home', 'assess', 'report', 'talk', 'teachers', 'about', 'board'] as const;
export type Route = (typeof ROUTES)[number];

const PRIMARY_NAV: { route: Route; labelKey: string; hash: string; icon: typeof HomeIcon }[] = [
  { route: 'home', labelKey: 'nav.home', hash: '#/', icon: HomeIcon },
  { route: 'assess', labelKey: 'nav.assess', hash: '#/assess', icon: Compass },
  { route: 'talk', labelKey: 'nav.talk', hash: '#/talk', icon: Mail },
  { route: 'teachers', labelKey: 'nav.teachers', hash: '#/teachers', icon: Users },
];

const SECONDARY_NAV: { route: Route; labelKey: string; hash: string }[] = [
  { route: 'board', labelKey: 'nav.board', hash: '#/board' },
  { route: 'about', labelKey: 'nav.about', hash: '#/about' },
];

const MOBILE_NAV: { route: Route; labelKey: string; hash: string; icon: typeof HomeIcon }[] = [
  ...PRIMARY_NAV,
  { route: 'board', labelKey: 'nav.board', hash: '#/board', icon: BarChart3 },
];

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const routeFromHash = (): Route => {
  const raw = location.hash.replace(/^#\/?/, '').split('?')[0];
  if (!raw) return 'home';
  return (ROUTES as readonly string[]).includes(raw) ? (raw as Route) : 'home';
};

export default function App() {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [menu, setMenu] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const gearRef = useRef<HTMLButtonElement>(null);
  const { locale, setLanguage, t } = useI18n();
  const copy = useCopy();

  const isDark = settings.colorMode === 'dark';

  useEffect(() => {
    const onHash = () => {
      setRoute(routeFromHash());
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    sound.settings = settings;
    if (!settings.sound) sound.mute();
    saveSettings({ ...settings, language: locale });
  }, [settings, locale]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark ? '#111716' : '#f6f8f7');
  }, [isDark]);

  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => document.documentElement.classList.toggle('system-reduced', media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const triggerInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    if (res.outcome === 'accepted') setInstallPrompt(null);
  };

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!toolsRef.current?.contains(event.target as Node)) setMenu(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMenu(false); gearRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menu]);

  const reduced = settings.reducedMotion || document.documentElement.classList.contains('system-reduced');
  const theme = themeFor(settings.paperTheme as never);
  const changeLanguage = (language: Language) => {
    setLanguage(language);
    setSettings(current => ({ ...current, language }));
  };
  const toggleColorMode = () => {
    const next: ColorMode = isDark ? 'light' : 'dark';
    setSettings(current => ({ ...current, colorMode: next }));
  };

  const isActive = (target: Route) => route === target || (route === 'report' && target === 'assess');

  const page = {
    home: <Home />,
    assess: <Assess />,
    report: <Report paperTheme={settings.paperTheme} isDark={isDark} />,
    talk: <Talk settings={settings} />,
    teachers: <Teachers />,
    about: <About paperTheme={settings.paperTheme} />,
    board: <Board />,
  }[route];

  return (
    <div
      className={`mb-app${reduced ? ' reduce-motion' : ''}${isDark ? ' is-dark' : ''}`}
      lang={locale}
      style={{ '--paper-accent': theme.accent, '--paper-color': theme.paper } as CSSProperties}
    >
      <div className="mb-backdrop" aria-hidden="true" />
      <header className="mb-header">
        <div className="mb-header-inner">
          <a className="mb-brand" href="#/" aria-label={t('brand.home')}>
            <span className="mb-brand-mark"><Feather size={16} strokeWidth={1.8} /></span>
            <span className="mb-brand-text"><b>{copy.brand.name}</b>{locale === 'zh' && <em>MindBridge</em>}</span>
          </a>

          <nav className="mb-nav" aria-label={t('nav.label')}>
            {PRIMARY_NAV.map(item => (
              <a key={item.route} href={item.hash} className={isActive(item.route) ? 'active' : ''}>
                {t(item.labelKey)}
              </a>
            ))}
            <span className="mb-nav-divider" aria-hidden="true" />
            {SECONDARY_NAV.map(item => (
              <a key={item.route} href={item.hash} className={`mb-nav-sub${isActive(item.route) ? ' active' : ''}`}>
                {t(item.labelKey)}
              </a>
            ))}
          </nav>

          <div className="mb-tools">
            <CrisisTrigger />
            <button
              type="button"
              className="mb-icon"
              aria-label={t('settings.toggleTheme')}
              title={t('settings.toggleTheme')}
              onClick={toggleColorMode}
            >
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              className="mb-lang-pill"
              aria-label={t('settings.language')}
              onClick={() => changeLanguage(locale === 'zh' ? 'en' : 'zh')}
            >
              {locale === 'zh' ? 'EN' : '中文'}
            </button>
            <div className="mb-anchor" ref={toolsRef}>
              <button
                ref={gearRef}
                type="button"
                className={`mb-icon${menu ? ' active' : ''}`}
                aria-label={t('settings.open')}
                aria-haspopup="dialog"
                aria-expanded={menu}
                aria-controls="mindbridge-settings"
                onClick={() => setMenu(value => !value)}
              >
                <Settings2 size={16} />
              </button>
              {menu && (
                <div className="mb-popover" id="mindbridge-settings" role="dialog" aria-label={t('settings.title')}>
                  <div className="mb-language-row">
                    <span>{t('settings.language')}</span>
                    <div className="mb-language-switch" role="group" aria-label={t('settings.language')}>
                      <button type="button" className={locale === 'zh' ? 'active' : ''} aria-pressed={locale === 'zh'} onClick={() => changeLanguage('zh')}>中文</button>
                      <button type="button" className={locale === 'en' ? 'active' : ''} aria-pressed={locale === 'en'} onClick={() => changeLanguage('en')}>English</button>
                    </div>
                  </div>
                  <h3>{t('settings.display')}</h3>
                  <label><span>{t('settings.darkMode')}</span><input type="checkbox" checked={isDark} onChange={toggleColorMode} /></label>
                  <label><span>{t('settings.sound')}</span><input type="checkbox" checked={settings.sound} onChange={e => { const next = { ...settings, sound: e.target.checked }; sound.settings = next; setSettings(next); void sound.unlock(); }} /></label>
                  <label className="mb-range"><span>{t('settings.volume')}</span><input aria-label={t('settings.volume')} type="range" min={0} max={1} step={0.05} value={settings.volume} onChange={e => setSettings({ ...settings, volume: Number(e.target.value) })} /></label>
                  <label><span>{t('settings.reducedMotion')}</span><input type="checkbox" checked={settings.reducedMotion} onChange={e => setSettings({ ...settings, reducedMotion: e.target.checked })} /></label>
                  <div className="mb-theme-row">
                    <span>{t('settings.paper')}</span>
                    <div>{THEMES.map(item => <button key={item.id} type="button" className={`mb-swatch swatch-${item.id}${settings.paperTheme === item.id ? ' active' : ''}`} aria-label={`${t('settings.usePaper')} ${t(`themes.${item.id}`)}`} title={t(`themes.${item.id}`)} aria-pressed={settings.paperTheme === item.id} onClick={() => setSettings({ ...settings, paperTheme: item.id })} />)}</div>
                  </div>
                  {installPrompt && (
                    <button type="button" className="mb-secondary mb-install-btn" onClick={() => void triggerInstall()}>
                      <Smartphone size={14} />{t('settings.installApp')}
                    </button>
                  )}
                  <p>{t('settings.note')}</p>
                  <button type="button" className="mb-close" onClick={() => { setMenu(false); gearRef.current?.focus(); }}><Check size={14} />{t('settings.done')}</button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="mb-main" key={route}>
        <Suspense fallback={<div className="mb-page"><div className="mb-loading-skeleton" /></div>}>
          {page}
        </Suspense>
      </main>

      <footer className="mb-footer">
        <div className="mb-footer-inner">
          <span>{copy.footer.note}</span>
          <div className="mb-footer-links">
            {copy.footer.links.map(link => <a key={link.route} href={link.route}>{link.label}</a>)}
          </div>
        </div>
      </footer>

      <nav className="mb-mobile-nav" aria-label={t('nav.label')}>
        {MOBILE_NAV.map(item => {
          const Icon = item.icon;
          return (
            <a key={item.route} href={item.hash} className={isActive(item.route) ? 'active' : ''}>
              <Icon size={18} strokeWidth={isActive(item.route) ? 2.2 : 1.7} />
              <span>{t(item.labelKey)}</span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}

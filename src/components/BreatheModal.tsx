import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '../lib/i18n';
import { log } from '../lib/store';
import { Pause, Play, RotateCcw, Wind, X } from 'lucide-react';

type Phase = 'ready' | 'inhale' | 'hold' | 'exhale' | 'done';

const TOTAL_CYCLES = 4;
const SCHEDULE: { phase: Exclude<Phase, 'ready' | 'done'>; seconds: number }[] = [
  { phase: 'inhale', seconds: 4 },
  { phase: 'hold', seconds: 4 },
  { phase: 'exhale', seconds: 6 },
];

export function BreatheModal({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, formatNumber } = useI18n();
  const [running, setRunning] = useState(false);
  const [cycle, setCycle] = useState(1);
  const [stepIdx, setStepIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(SCHEDULE[0].seconds);
  const [phase, setPhase] = useState<Phase>('ready');
  const loggedRef = useRef(false);

  const reset = (autoStart = false) => {
    loggedRef.current = false;
    setCycle(1);
    setStepIdx(0);
    setSecondsLeft(SCHEDULE[0].seconds);
    setPhase(autoStart ? 'inhale' : 'ready');
    setRunning(autoStart);
  };

  useEffect(() => {
    if (!open) {
      setRunning(false);
      reset(false);
    }
  }, [open]);

  useEffect(() => {
    if (!running || phase === 'done' || phase === 'ready') return;
    const timer = window.setInterval(() => {
      setSecondsLeft(prev => {
        if (prev > 1) return prev - 1;
        const nextStep = stepIdx + 1;
        if (nextStep < SCHEDULE.length) {
          setStepIdx(nextStep);
          setPhase(SCHEDULE[nextStep].phase);
          return SCHEDULE[nextStep].seconds;
        }
        if (cycle < TOTAL_CYCLES) {
          setCycle(c => c + 1);
          setStepIdx(0);
          setPhase(SCHEDULE[0].phase);
          return SCHEDULE[0].seconds;
        }
        setRunning(false);
        setPhase('done');
        if (!loggedRef.current) {
          loggedRef.current = true;
          log('breathe_done', { cycles: TOTAL_CYCLES });
        }
        return 0;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, phase, stepIdx, cycle]);

  const phaseText =
    phase === 'ready'
      ? t('home.breathe.ready')
      : phase === 'done'
        ? t('home.breathe.doneTitle')
        : t(`home.breathe.${phase}`);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="mb-dialog mb-breathe-dialog" showCloseButton={false}>
        <DialogClose asChild>
          <button
            type="button"
            className="absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:outline-hidden"
            aria-label={t('home.breathe.close')}
          >
            <X size={16} />
          </button>
        </DialogClose>
        <DialogTitle>
          <Wind size={19} />
          {t('home.breathe.title')}
        </DialogTitle>
        <DialogDescription>{t('home.breathe.subtitle')}</DialogDescription>

        <div className="mb-breathe-stage">
          <div className={`mb-breathe-orb phase-${phase}${running ? ' active' : ''}`} aria-live="polite">
            <span className="mb-breathe-phase">{phaseText}</span>
            {phase !== 'ready' && phase !== 'done' && (
              <b className="mb-breathe-sec">{formatNumber(secondsLeft)}s</b>
            )}
          </div>

          <div className="mb-breathe-cycles" aria-label={t('home.breathe.cycle', { current: formatNumber(cycle), total: formatNumber(TOTAL_CYCLES) })}>
            {Array.from({ length: TOTAL_CYCLES }, (_, i) => (
              <span
                key={i}
                className={
                  phase === 'done' || i + 1 < cycle
                    ? 'done'
                    : i + 1 === cycle && phase !== 'ready'
                      ? 'current'
                      : ''
                }
              />
            ))}
          </div>

          {phase === 'done' ? (
            <p className="mb-breathe-done-note">{t('home.breathe.doneBody')}</p>
          ) : (
            <p className="mb-micro">{t('home.breathe.cycle', { current: formatNumber(cycle), total: formatNumber(TOTAL_CYCLES) })}</p>
          )}
        </div>

        <div className="mb-dialog-actions mb-breathe-actions">
          {phase === 'ready' && (
            <button type="button" className="mb-primary" onClick={() => reset(true)}>
              <Play size={14} />
              {t('home.breathe.start')}
            </button>
          )}
          {phase !== 'ready' && phase !== 'done' && (
            <>
              <button type="button" className="mb-secondary" onClick={() => reset(false)}>
                <RotateCcw size={14} />
                {t('home.breathe.restart')}
              </button>
              <button type="button" className="mb-primary" onClick={() => setRunning(r => !r)}>
                {running ? <Pause size={14} /> : <Play size={14} />}
                {running ? t('home.breathe.pause') : t('home.breathe.resume')}
              </button>
            </>
          )}
          {phase === 'done' && (
            <>
              <button type="button" className="mb-secondary" onClick={() => reset(true)}>
                <RotateCcw size={14} />
                {t('home.breathe.restart')}
              </button>
              <button type="button" className="mb-primary" onClick={() => onOpenChange(false)}>
                {t('home.breathe.close')}
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

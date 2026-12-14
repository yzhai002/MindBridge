import { useState } from 'react';
import { ShieldCheck, Check } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '../lib/i18n';

/** Informed consent is recorded only on this device. The caller supplies localized purpose text. */
export function ConsentGate({ open, purpose, onAccept, onCancel }: { open: boolean; purpose: string; onAccept: () => void; onCancel: () => void }) {
  const [checked, setChecked] = useState(false);
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onCancel(); }}>
      <DialogContent className="mb-dialog">
        <DialogTitle><ShieldCheck size={20} />{t('consent.title')}</DialogTitle>
        <DialogDescription>{purpose}</DialogDescription>
        <ul className="mb-consent">
          {[0, 1, 2, 3, 4, 5].map(index => <li key={index}>{t(`consent.items.${index}`)}</li>)}
        </ul>
        <label className="mb-consent-check">
          <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
          <span>{t('consent.check')}</span>
        </label>
        <div className="mb-dialog-actions">
          <button className="mb-secondary" onClick={onCancel}>{t('consent.cancel')}</button>
          <button className="mb-primary" disabled={!checked} onClick={() => { setChecked(false); onAccept(); }}><Check size={15} />{t('consent.accept')}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

import type { Effort, Health } from '../../shared/types';
import { supabase } from '../lib/supabase';
import type { Settings } from '../lib/ui';
import { Modal } from './common';

interface Props {
  open: boolean;
  settings: Settings;
  health: Health | null;
  email: string;
  onChange: (settings: Settings) => void;
  onClose: () => void;
}

export function SettingsDialog({ open, settings, health, email, onChange, onClose }: Props) {
  const field = 'mt-1 h-9 w-full rounded-lg border border-line bg-paper px-3 text-sm';
  return (
    <Modal open={open} title="Profile & settings" onClose={onClose}>
      <div className="space-y-4 text-[13px]">
        <label className="block font-medium">
          Display name
          <input value={settings.name} maxLength={40} onChange={(e) => onChange({ ...settings, name: e.target.value })}
            placeholder="Your name" className={field} />
        </label>
        <label className="block font-medium">
          Answer depth
          <select value={settings.effort} onChange={(e) => onChange({ ...settings, effort: e.target.value as Effort })} className={field}>
            <option value="low">Fast — brief reasoning</option>
            <option value="medium">Balanced</option>
            <option value="high">Thorough — slower, deeper reasoning</option>
          </select>
        </label>
        <label className="flex items-center justify-between gap-3 font-medium">
          Reduce motion
          <input type="checkbox" checked={settings.reduceMotion} onChange={(e) => onChange({ ...settings, reduceMotion: e.target.checked })}
            className="size-4 accent-accent" />
        </label>
        <dl className="rounded-xl bg-wash p-3 text-xs">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Model</dt>
            <dd className="font-medium">{health?.model ?? '—'}</dd>
          </div>
          <div className="mt-1 flex justify-between gap-3">
            <dt className="text-muted">Connection</dt>
            <dd className="font-medium">{!health ? 'Checking…' : health.ready ? 'Connected' : 'Not connected'}</dd>
          </div>
        </dl>
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-xs text-muted">Signed in as {email}</span>
          <button type="button" onClick={() => void supabase?.auth.signOut()} className="press shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm font-medium">
            Sign out
          </button>
        </div>
        <p className="text-xs leading-5 text-muted">
          Your files, conversations, search index and the AI model stay on this computer. Only your sign-in is handled online, by Supabase.
        </p>
      </div>
    </Modal>
  );
}

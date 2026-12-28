'use client';

import { useRouter } from 'next/navigation';
import DateInput from './DateInput';
import { useLogImport } from '@/features/import/useLogImport';

/** Paste a Discord log; its events land in the pending banner for review. */
export default function ImportLogPanel() {
  const router = useRouter();
  const log = useLogImport(() => router.refresh());

  return (
    <section className="px-2 space-y-2.5" aria-labelledby="import-log-heading">
      <h2 id="import-log-heading" className="text-sm font-semibold">
        Import a log
      </h2>
      <textarea
        value={log.text}
        onChange={(e) => log.setText(e.target.value)}
        rows={3}
        placeholder="Paste a Discord log"
        aria-labelledby="import-log-heading"
        className="block w-full resize-none rounded-lg bg-card border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
      />
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="import-log-date" className="text-[13px] text-muted-foreground">
          Date (optional)
        </label>
        <DateInput
          id="import-log-date"
          value={log.date}
          onChange={log.setDate}
          aria-label="Date (optional)"
          className="h-8.5 w-27 px-2 rounded-lg bg-card border border-border text-center text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </div>
      {log.error && <p className="text-xs text-destructive">{log.error}</p>}
      <button
        type="button"
        onClick={log.send}
        disabled={!log.canSend}
        className="w-full h-9 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:brightness-110 disabled:opacity-50 transition cursor-pointer disabled:cursor-default"
      >
        Send to review
      </button>
    </section>
  );
}

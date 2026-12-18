'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { stageLogAction } from '@/features/import/server/actions';
import { getBrowserTimeZone } from '@/lib/timezone';

/** Paste a Discord log; its events land in the pending banner for review. */
export default function ImportLogPanel() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, startTransition] = useTransition();

  const send = () =>
    startTransition(async () => {
      setError('');
      const res = await stageLogAction(text, null, getBrowserTimeZone());
      if (res?.error) {
        setError(res.error);
        return;
      }
      setText('');
      router.refresh();
    });

  return (
    <section className="px-2 space-y-2.5" aria-labelledby="import-log-heading">
      <h2 id="import-log-heading" className="text-sm font-semibold">
        Import a log
      </h2>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="Paste a Discord log"
        aria-labelledby="import-log-heading"
        className="block w-full resize-none rounded-lg bg-card border border-border px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
      <button
        type="button"
        onClick={send}
        disabled={busy || !text.trim()}
        className="w-full h-9 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:brightness-110 disabled:opacity-50 transition cursor-pointer disabled:cursor-default"
      >
        Send to review
      </button>
    </section>
  );
}

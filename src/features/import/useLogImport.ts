import { useState, useTransition } from 'react';
import { getBrowserTimeZone } from '@/lib/timezone';
import { stageLogAction } from './server/actions';

/** A pasted Discord log on its way to review. A failed import keeps what was entered. */
export function useLogImport(onStaged: (day: string | undefined) => void) {
  const [text, setText] = useState('');
  /** Overrides the log's own date; '' to use that. */
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const [busy, startTransition] = useTransition();

  const send = () => {
    // Outside the transition, or the last error would stay up until this import finishes.
    setError('');
    startTransition(async () => {
      try {
        const res = await stageLogAction(text, date || null, getBrowserTimeZone());
        if (!res.success) return setError(res.error ?? 'Could not import that log.');
        setText('');
        setDate('');
        onStaged(res.dateUsed);
      } catch {
        setError('Could not import that log.');
      }
    });
  };

  return { text, setText, date, setDate, error, busy, canSend: !busy && text.trim() !== '', send };
}

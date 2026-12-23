'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import DateInput from '@/app/components/DateInput';
import TagSelect from '@/app/components/TagSelect';
import { stageLogAction } from '@/features/import/server/actions';
import { getBrowserTimeZone } from '@/lib/timezone';
import { BUTTON, ErrorText, FIELD, Field, FieldRow, Group, QUIET_BUTTON, ResultBanner, Section, SELECT } from '../controls';
import type { SettingsTag } from '../types';

function IcsImport({ tags }: { tags: SettingsTag[] }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [tag, setTag] = useState('');
  const [fileName, setFileName] = useState('');
  // Set after mount: during SSR this would be the server's zone.
  const [browserTz, setBrowserTz] = useState('');
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBrowserTz(getBrowserTimeZone());
  }, []);

  // The import is a plain form POST that redirects back with its outcome in
  // the URL. Lift it into state and strip it, so a refresh doesn't repeat it.
  const success = searchParams.get('success');
  const outcome = success ?? searchParams.get('error');
  const [result, setResult] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [prevOutcome, setPrevOutcome] = useState<string | null>(null);
  if (outcome !== prevOutcome) {
    setPrevOutcome(outcome);
    if (outcome) setResult({ kind: success ? 'success' : 'error', text: outcome });
  }
  useEffect(() => {
    if (outcome) router.replace('/settings', { scroll: false });
  }, [outcome, router]);

  // The redirect lands at the top of the page, well above this.
  const bannerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bannerRef.current?.scrollIntoView({ block: 'center' });
  }, [result]);

  return (
    <Group title=".ics import">
      {result && (
        <ResultBanner
          ref={bannerRef}
          kind={result.kind}
          text={result.text}
          onDismiss={() => setResult(null)}
          dismissLabel="Dismiss import message"
        />
      )}
      <form action="/api/import-ics" method="POST" encType="multipart/form-data">
        <input type="hidden" name="browser_tz" value={browserTz} />
        <FieldRow>
          <Field label="File" htmlFor="ics-file">
            {/* The real input sits invisibly on top, so it still validates and takes drops. */}
            <div className={`${FIELD} relative flex items-center focus-within:ring-1 focus-within:ring-ring`}>
              <span className={`truncate ${fileName ? '' : 'text-muted-foreground'}`}>
                {fileName || 'Choose an .ics file'}
              </span>
              <input
                id="ics-file"
                type="file"
                name="ics_file"
                accept=".ics"
                required
                onChange={(e) => setFileName(e.target.files?.[0]?.name ?? '')}
                className="absolute inset-0 w-full opacity-0 cursor-pointer"
              />
            </div>
          </Field>
          <Field label="Tag">
            <TagSelect tags={tags} value={tag} onChange={setTag} name="import_tag" className={SELECT} />
          </Field>
          <button type="submit" className={BUTTON}>
            Import
          </button>
        </FieldRow>
      </form>
    </Group>
  );
}

function IcsExport({ tags }: { tags: SettingsTag[] }) {
  // Null means every tag, so newly added ones are included.
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const selected = picked ?? new Set(tags.map((t) => t.id));

  const toggle = (id: number) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setPicked(next.size === tags.length ? null : next);
  };

  const handleExport = () => {
    const params = new URLSearchParams();
    if (picked) params.set('tags', [...picked].join(','));
    if (from) params.set('start_date', from);
    if (to) params.set('end_date', to);
    window.location.href = `/api/export-ics?${params}`;
  };

  return (
    <Group
      title=".ics export"
      action={
        <div className="flex">
          <button type="button" onClick={() => setPicked(null)} className={QUIET_BUTTON}>
            All
          </button>
          <button type="button" onClick={() => setPicked(new Set())} className={QUIET_BUTTON}>
            None
          </button>
        </div>
      }
    >
      <div className="flex flex-wrap gap-2">
        {tags.map((t) => {
          const on = selected.has(t.id);
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(t.id)}
              className={`h-8 px-3 flex items-center gap-2 rounded-full border border-border bg-card text-[13px] transition cursor-pointer ${
                on ? 'hover:bg-secondary' : 'opacity-40 line-through'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.color }} />
              {t.name}
            </button>
          );
        })}
      </div>
      <FieldRow>
        <Field label="From (optional)" htmlFor="export-from">
          <DateInput id="export-from" value={from} onChange={setFrom} className={FIELD} />
        </Field>
        <Field label="To (optional)" htmlFor="export-to">
          <DateInput id="export-to" value={to} onChange={setTo} className={FIELD} />
        </Field>
        <button type="button" onClick={handleExport} disabled={selected.size === 0} className={BUTTON}>
          {selected.size === 1 ? 'Export .ics' : 'Export .zip'}
        </button>
      </FieldRow>
    </Group>
  );
}

function LogImport() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const [isSending, setIsSending] = useState(false);

  const handleSend = async () => {
    setError('');
    setIsSending(true);
    try {
      const res = await stageLogAction(text, date || null, getBrowserTimeZone());
      if (res?.success && res.dateUsed) return router.push(`/calendar/${res.dateUsed}`);
      setError(res?.error ?? 'Could not import that log.');
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not import that log.');
    }
    setIsSending(false);
  };

  return (
    <Group title="Discord log">
      <textarea
        aria-label="Discord log"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Paste a Discord log"
        rows={5}
        className={`${FIELD} h-auto py-2.5 leading-normal resize-y`}
      />
      <div className="flex items-end justify-between gap-3">
        <div className="flex w-50">
          <Field label="Date (optional)" htmlFor="log-date">
            <DateInput id="log-date" value={date} onChange={setDate} className={FIELD} />
          </Field>
        </div>
        <button type="button" onClick={handleSend} disabled={isSending || !text.trim()} className={BUTTON}>
          {isSending ? 'Sending…' : 'Send to review'}
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </Group>
  );
}

export default function ImportExportSection({ tags }: { tags: SettingsTag[] }) {
  return (
    <Section id="import-export" title="Import and export">
      <IcsImport tags={tags} />
      <IcsExport tags={tags} />
      <LogImport />
    </Section>
  );
}

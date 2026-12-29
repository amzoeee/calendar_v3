'use client';

import { button } from '@/app/components/buttonStyles';
import { useState } from 'react';
import Link from 'next/link';
import { changePasswordAction, logoutAction } from '@/features/auth/server/actions';
import type { BuildInfo } from '@/lib/version';
import { ErrorText, FIELD, Field, FieldRow, Group, Section, SettingRow } from '../controls';

// In UTC so the server and client render the same string.
function formatBuildTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  })} UTC`;
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaved(false);
    if (!current || !next) return setError('Fill in your current and new password.');
    if (next !== confirm) return setError('New passwords do not match.');

    setIsSaving(true);
    const res = await changePasswordAction(current, next);
    setIsSaving(false);
    if (res.error) return setError(res.error);
    setCurrent('');
    setNext('');
    setConfirm('');
    setSaved(true);
  };

  const inputs = [
    { id: 'current-password', label: 'Current', value: current, set: setCurrent, autoComplete: 'current-password' },
    { id: 'new-password', label: 'New', value: next, set: setNext, autoComplete: 'new-password' },
    { id: 'confirm-password', label: 'Confirm new', value: confirm, set: setConfirm, autoComplete: 'new-password' },
  ];

  return (
    <Group title="Password">
      <form onSubmit={handleSubmit}>
        <FieldRow>
          {inputs.map(({ id, label, value, set, autoComplete }) => (
            <Field key={id} label={label} htmlFor={id} half>
              <input
                id={id}
                type="password"
                value={value}
                onChange={(e) => set(e.target.value)}
                autoComplete={autoComplete}
                className={FIELD}
              />
            </Field>
          ))}
          <button type="submit" disabled={isSaving} className={button('secondary')}>
            {isSaving ? 'Saving…' : 'Change password'}
          </button>
        </FieldRow>
      </form>
      <ErrorText>{error}</ErrorText>
      {saved && (
        <p role="status" className="text-[13px] text-success">
          Password changed.
        </p>
      )}
      <p className="text-[13px] text-muted-foreground">Forgot it? Message zweezwee on Discord.</p>
    </Group>
  );
}

export default function AccountSection({ username, isAdmin, buildInfo }: { username: string; isAdmin: boolean; buildInfo: BuildInfo }) {
  return (
    <Section id="account" title="Account">
      <PasswordForm />
      <SettingRow label={`Signed in as ${username}`}>
        <form action={logoutAction}>
          <button type="submit" className={button('secondary')}>
            Sign out
          </button>
        </form>
      </SettingRow>
      {/* The sidebar has this on desktop. */}
      {isAdmin && (
        <div className="md:hidden">
          <SettingRow label="Admin">
            <Link href="/admin" className={button('secondary')}>
              Open
            </Link>
          </SettingRow>
        </div>
      )}
      <p className="mt-7 text-[13px] text-muted-foreground">
        Version{' '}
        {buildInfo.commitUrl && buildInfo.shortCommit ? (
          <a
            href={buildInfo.commitUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-foreground"
          >
            {buildInfo.shortCommit}
          </a>
        ) : (
          'unknown'
        )}
        {buildInfo.builtAt && `, built ${formatBuildTime(buildInfo.builtAt)}`}
      </p>
    </Section>
  );
}

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut, Sparkles, Trash2 } from 'lucide-react';
import Select from '@/app/components/Select';
import { useConfirm } from '@/app/components/ConfirmDialog';
import { CLAUDE_MODELS, type ClaudeConnectorView, type ClaudeModel, type ClaudeSettingsView } from '@/features/claude/models';
import {
  cancelClaudeSignInAction,
  finishClaudeSignInAction,
  loadClaudeConnectorsAction,
  removeClaudeTokenAction,
  saveClaudeTokenAction,
  setClaudeConnectorAction,
  setClaudeEnabledAction,
  setClaudeModelAction,
  signOutOfClaudeAction,
  startClaudeSignInAction,
} from '@/features/claude/server/actions';

const MODEL_OPTIONS = CLAUDE_MODELS.map((m) => ({ value: m.id as ClaudeModel, label: m.label }));

const fieldLabel = 'block text-xs font-semibold text-muted-foreground uppercase';
const row = 'flex flex-col lg:flex-row lg:items-center justify-between gap-2 rounded bg-secondary border border-border px-3 py-2';
const primaryButton =
  'px-4 py-2 bg-primary hover:bg-muted disabled:opacity-50 text-primary-foreground rounded text-xs font-bold transition cursor-pointer';
const input = 'mt-1 block w-full rounded bg-secondary border px-3 py-1.5 text-xs font-mono text-foreground';

function Switch({ on, label, disabled, onChange, children }: { on: boolean; label: string; disabled?: boolean; onChange: () => void; children?: React.ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="flex items-center gap-2 text-xs text-foreground disabled:opacity-50 cursor-pointer"
    >
      <span className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-muted-foreground/40'}`}>
        <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-background transition-[left] ${on ? 'left-3.5' : 'left-0.5'}`} />
      </span>
      {children}
    </button>
  );
}

const STATUS_TEXT: Partial<Record<NonNullable<ClaudeConnectorView['status']>, string>> = {
  'needs-auth': 'needs reconnecting on claude.ai',
  failed: 'didn’t connect',
  pending: 'still connecting',
};

/** The person's claude.ai connectors, each with its switch. Listed afresh when shown. */
function Connectors({ initial }: { initial: ClaudeConnectorView[] }) {
  const [connectors, setConnectors] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  // Takes a few seconds: Claude Code connects to each connector to list it.
  const showList = useCallback((res: Awaited<ReturnType<typeof loadClaudeConnectorsAction>>) => {
    setLoading(false);
    setError(res.error ?? '');
    if (res.connectors) setConnectors(res.connectors);
  }, []);

  useEffect(() => {
    let live = true;
    loadClaudeConnectorsAction().then((res) => live && showList(res));
    return () => {
      live = false;
    };
  }, [showList]);

  const refresh = async () => {
    setLoading(true);
    setError('');
    showList(await loadClaudeConnectorsAction());
  };

  const toggle = async (c: ClaudeConnectorView) => {
    setBusy(c.id);
    setError('');
    const res = await setClaudeConnectorAction(c.id, !c.on);
    setBusy(null);
    if (res.error) setError(res.error);
    else setConnectors((list) => list.map((x) => (x.id === c.id ? { ...x, on: !c.on } : x)));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className={fieldLabel}>Connectors</span>
        <button onClick={refresh} disabled={loading} className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-50 cursor-pointer">
          {loading ? 'Checking…' : 'Refresh'}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        Claude only gets the tools that read, never ones that send or change anything. In your home channel it says what it
        did, not what it read.
      </p>
      {connectors.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {loading ? (
            'Looking for your connectors…'
          ) : (
            <>
              None found. Add them at{' '}
              <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer" className="text-primary hover:underline">
                claude.ai
              </a>
              , then refresh.
            </>
          )}
        </p>
      ) : (
        <ul className="rounded border border-border divide-y divide-border">
          {connectors.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 bg-secondary">
              <span className="min-w-0 text-xs">
                <span className="font-semibold text-foreground">{c.label}</span>
                <span className="ml-2 text-muted-foreground">
                  {c.readTools} read {c.readTools === 1 ? 'tool' : 'tools'}
                  {c.status && STATUS_TEXT[c.status] ? `, ${STATUS_TEXT[c.status]}` : ''}
                </span>
              </span>
              <Switch on={c.on} label={`Use ${c.label}`} disabled={busy !== null || (!c.on && c.readTools === 0)} onChange={() => toggle(c)} />
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

export default function Claude({ available, settings }: { available: boolean; settings: ClaudeSettingsView }) {
  const router = useRouter();
  const { confirm } = useConfirm();
  const [token, setToken] = useState('');
  const [signInUrl, setSignInUrl] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = settings.tokenSet || settings.signedIn;

  const run = async (action: () => Promise<{ error?: string } | void>) => {
    setError('');
    setBusy(true);
    const res = await action();
    setBusy(false);
    if (res?.error) {
      setError(res.error);
      return false;
    }
    router.refresh();
    return true;
  };

  const handleSave = async () => {
    if (await run(() => saveClaudeTokenAction(token))) setToken('');
  };

  const handleRemove = async () => {
    const ok = await confirm({
      title: 'Remove your Claude token?',
      message: settings.signedIn
        ? 'You stay signed in with Claude, which is what Claude uses.'
        : '/tda goes back to the fixed rules and /claude stops answering until you paste a new one.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (ok) await run(removeClaudeTokenAction);
  };

  const handleStartSignIn = async () => {
    setError('');
    setBusy(true);
    const res = await startClaudeSignInAction();
    setBusy(false);
    if (res.error) setError(res.error);
    else if (res.url) setSignInUrl(res.url);
  };

  const handleFinishSignIn = async () => {
    setError('');
    setBusy(true);
    const res = await finishClaudeSignInAction(code);
    setBusy(false);
    if (res.error) {
      setError(res.error);
      if (res.over) {
        setSignInUrl(null);
        setCode('');
      }
      return;
    }
    setSignInUrl(null);
    setCode('');
    router.refresh();
  };

  const handleCancelSignIn = async () => {
    setSignInUrl(null);
    setCode('');
    setError('');
    await cancelClaudeSignInAction();
  };

  const handleSignOut = async () => {
    const ok = await confirm({
      title: 'Sign out of Claude?',
      message: settings.tokenSet
        ? 'Claude goes back to your setup token, without connectors.'
        : '/tda goes back to the fixed rules and /claude stops answering until you sign in again or paste a token.',
      confirmLabel: 'Sign out',
      destructive: true,
    });
    if (ok) await run(signOutOfClaudeAction);
  };

  return (
    <section id="claude" className="bg-card rounded-xl border border-border p-4 lg:p-6 space-y-6 scroll-mt-4">
      <div className="flex items-center gap-3">
        <Sparkles className="h-5 w-5 text-primary" />
        <h2 className="text-xl font-bold tracking-tight">Claude in Discord</h2>
      </div>
      <p className="text-xs text-muted-foreground">
        Answers <code className="bg-secondary px-1 rounded text-primary">/claude</code> and reads{' '}
        <code className="bg-secondary px-1 rounded text-primary">/tda</code> lines on your own Claude plan.
        {!ready && ' Sign in with Claude, or paste a token from claude setup-token. Only signing in lets Claude read your claude.ai connectors.'}
      </p>

      {ready && (
        <div className={row}>
          <Switch on={settings.enabled} label="Use Claude in Discord" disabled={busy} onChange={() => run(() => setClaudeEnabledAction(!settings.enabled))}>
            <span className="font-semibold">{settings.enabled ? 'On' : 'Off'}</span>
          </Switch>
        </div>
      )}

      {settings.signedIn ? (
        <div className={row}>
          <span className="text-xs text-foreground">
            Signed in with Claude
            {settings.loginEmail && <span className="ml-2 text-muted-foreground">{settings.loginEmail}</span>}
          </span>
          <button
            onClick={handleSignOut}
            disabled={busy}
            className="flex items-center gap-1 text-xs text-red-400 hover:text-red-300 disabled:opacity-50 transition cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      ) : signInUrl ? (
        <div className="space-y-3">
          <p className="text-xs text-foreground">
            1.{' '}
            <a href={signInUrl} target="_blank" rel="noreferrer" className="text-primary font-semibold hover:underline">
              Sign in on claude.ai
            </a>{' '}
            in a new tab. 2. Paste the code it shows you here.
          </p>
          <div className="flex flex-col lg:flex-row lg:items-end gap-3">
            <div className="w-full lg:w-80">
              <label htmlFor="claude-code" className={fieldLabel}>
                Code
              </label>
              <input
                id="claude-code"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && code.trim()) handleFinishSignIn();
                }}
                aria-invalid={Boolean(error)}
                className={`${input} ${error ? 'border-red-400' : 'border-border'}`}
              />
            </div>
            <div className="flex items-center gap-3">
              <button onClick={handleFinishSignIn} disabled={busy || !code.trim()} className={primaryButton}>
                {busy ? 'Signing in...' : 'Finish'}
              </button>
              <button onClick={handleCancelSignIn} disabled={busy} className="text-xs text-muted-foreground hover:text-foreground cursor-pointer">
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button onClick={handleStartSignIn} disabled={busy} className={primaryButton}>
          {busy ? 'Starting...' : 'Sign in with Claude'}
        </button>
      )}

      {!available ? (
        !settings.signedIn && (
          <p className="text-xs text-muted-foreground">
            This server has no <code className="bg-secondary px-1 rounded">ENCRYPTION_KEY</code>, so it can&apos;t store a
            token.
          </p>
        )
      ) : settings.tokenSet ? (
        <div className={row}>
          <span className="text-xs text-muted-foreground">
            Setup token set{settings.signedIn && ', not used while you’re signed in'}
          </span>
          <button
            onClick={handleRemove}
            disabled={busy}
            className="flex items-center gap-1 text-xs text-red-400 hover:text-red-300 disabled:opacity-50 transition cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Remove
          </button>
        </div>
      ) : (
        !settings.signedIn &&
        !signInUrl && (
          <div className="flex flex-col lg:flex-row lg:items-end gap-3">
            <div className="w-full lg:w-80">
              <label htmlFor="claude-token" className={fieldLabel}>
                Setup token
              </label>
              <input
                id="claude-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && token.trim()) handleSave();
                }}
                placeholder="sk-ant-oat01-…"
                className={`${input} border-border`}
              />
            </div>
            <button onClick={handleSave} disabled={busy || !token.trim()} className={primaryButton}>
              {busy ? 'Saving...' : 'Save Token'}
            </button>
          </div>
        )
      )}

      {ready && (
        <div className="flex flex-col lg:flex-row gap-3">
          <div>
            <span className={fieldLabel}>
              Model for <span className="normal-case">/tda</span>
            </span>
            <Select
              value={settings.tdaModel}
              options={MODEL_OPTIONS}
              onChange={(model) => run(() => setClaudeModelAction('tda', model))}
              aria-label="Model for reading /tda"
              disabled={busy}
              className="mt-1 text-xs"
            />
          </div>
          <div>
            <span className={fieldLabel}>
              Model for <span className="normal-case">/claude</span>
            </span>
            <Select
              value={settings.chatModel}
              options={MODEL_OPTIONS}
              onChange={(model) => run(() => setClaudeModelAction('chat', model))}
              aria-label="Model for /claude"
              disabled={busy}
              className="mt-1 text-xs"
            />
          </div>
        </div>
      )}

      {settings.signedIn && <Connectors initial={settings.connectors} />}

      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}

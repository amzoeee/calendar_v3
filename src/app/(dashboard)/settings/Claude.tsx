'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, Trash2 } from 'lucide-react';
import Select from '@/app/components/Select';
import { useConfirm } from '@/app/components/ConfirmDialog';
import { CLAUDE_MODELS, type ClaudeModel, type ClaudeSettingsView } from '@/features/claude/models';
import {
  removeClaudeTokenAction,
  saveClaudeTokenAction,
  setClaudeEnabledAction,
  setClaudeModelAction,
} from '@/features/claude/server/actions';

const MODEL_OPTIONS = CLAUDE_MODELS.map((m) => ({ value: m.id as ClaudeModel, label: m.label }));

const fieldLabel = 'block text-xs font-semibold text-muted-foreground uppercase';

export default function Claude({ available, settings }: { available: boolean; settings: ClaudeSettingsView }) {
  const router = useRouter();
  const { confirm } = useConfirm();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
      message: '/tda goes back to the fixed rules and /claude stops answering until you paste a new one.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (ok) await run(removeClaudeTokenAction);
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
        {available && !settings.tokenSet && (
          <>
            {' '}Run <code className="bg-secondary px-1 rounded text-primary">claude setup-token</code> in a terminal
            and paste the token it prints.
          </>
        )}
      </p>

      {!available ? (
        <p className="text-xs text-muted-foreground">
          This server has no <code className="bg-secondary px-1 rounded">ENCRYPTION_KEY</code>, so it can&apos;t store a
          token.
        </p>
      ) : settings.tokenSet ? (
        <>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 rounded bg-secondary border border-border px-3 py-2">
            <button
              type="button"
              role="switch"
              aria-checked={settings.enabled}
              aria-label="Use Claude in Discord"
              disabled={busy}
              onClick={() => run(() => setClaudeEnabledAction(!settings.enabled))}
              className="flex items-center gap-2 text-xs text-foreground disabled:opacity-50 cursor-pointer"
            >
              <span
                className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${
                  settings.enabled ? 'bg-primary' : 'bg-muted-foreground/40'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-3 w-3 rounded-full bg-background transition-[left] ${
                    settings.enabled ? 'left-3.5' : 'left-0.5'
                  }`}
                />
              </span>
              <span className="font-semibold">{settings.enabled ? 'On' : 'Off'}</span>
            </button>
            <div className="flex items-center gap-3 text-xs">
              <span className="text-muted-foreground">Token set</span>
              <button
                onClick={handleRemove}
                disabled={busy}
                className="flex items-center gap-1 text-red-400 hover:text-red-300 disabled:opacity-50 transition cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            </div>
          </div>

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
        </>
      ) : (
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
              aria-invalid={Boolean(error)}
              className={`mt-1 block w-full rounded bg-secondary border px-3 py-1.5 text-xs font-mono text-foreground ${
                error ? 'border-red-400' : 'border-border'
              }`}
            />
          </div>
          <button
            onClick={handleSave}
            disabled={busy || !token.trim()}
            className="px-4 py-2 bg-primary hover:bg-muted disabled:opacity-50 text-primary-foreground rounded text-xs font-bold transition cursor-pointer"
          >
            {busy ? 'Saving...' : 'Save Token'}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}

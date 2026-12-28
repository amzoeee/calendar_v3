'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Copy } from 'lucide-react';
import Select from '@/app/components/Select';
import { useConfirm } from '@/app/components/ConfirmDialog';
import { getBrowserTimeZone, timeZoneOptions } from '@/lib/timezone';
import type { McpTokenView } from '@/lib/mcp-tokens';
import {
  createMcpTokenAction,
  revokeMcpTokenAction,
  setMcpTokenTimeZoneAction,
} from '@/features/mcp/server/actions';
import { BUTTON, ConnectionRow, ErrorText, FIELD, Field, FieldRow, Group, QUIET_BUTTON, SELECT } from '../controls';

function formatLastUsed(iso: string | null): string {
  if (!iso) return 'Never used';
  return `Last used ${new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}`;
}

const subscribeNever = () => () => {};
const subscribeNever = () => () => { };

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="shrink-0 h-8.5 w-8.5 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer transition"
      aria-label={label}
    >
      {copied ? <Check className="h-4 w-4 text-green-300" /> : <Copy className="h-4 w-4" />}
    </button>
  );
}

function CodeRow({ text, label }: { text: string; label: string }) {
  return (
    <div className="flex items-center gap-1">
      <code className="flex-1 min-w-0 break-all rounded-lg bg-card border border-border px-3 py-2 text-xs font-mono">{text}</code>
      <CopyButton text={text} label={label} />
    </div>
  );
}

export default function McpTokens({ tokens }: { tokens: McpTokenView[] }) {
  const router = useRouter();
  const { confirm } = useConfirm();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  // Empty during the server render, which knows neither.
  const origin = useSyncExternalStore(subscribeNever, () => window.location.origin, () => '');
  const browserTz = useSyncExternalStore(subscribeNever, getBrowserTimeZone, () => '');

  const zoneOptions = useMemo(() => timeZoneOptions(tokens.map((t) => t.timeZone)), [tokens]);

  const endpoint = `${origin}/api/mcp`;
  const addCommand = newToken
    ? `claude mcp add --transport http trackurtime ${endpoint} --header "Authorization: Bearer ${newToken}"`
    : '';

  const handleCreate = async () => {
    setError('');
    setIsCreating(true);
    const res = await createMcpTokenAction(name, browserTz || getBrowserTimeZone());
    setIsCreating(false);
    if ('error' in res) {
      setError(res.error ?? '');
      return;
    }
    setNewToken(res.token);
    setName('');
    router.refresh();
  };

  const handleRevoke = async (token: McpTokenView) => {
    const ok = await confirm({
      title: `Revoke “${token.name}”?`,
      message: 'Anything using this token loses access to your calendar right away.',
      confirmLabel: 'Revoke',
    });
    if (!ok) return;
    await revokeMcpTokenAction(token.id);
    router.refresh();
  };

  const handleZoneChange = async (id: number, zone: string) => {
    await setMcpTokenTimeZoneAction(id, zone);
    router.refresh();
  };

  return (
    <Group
      title="MCP server tokens"
      action={
        <div className="flex items-center gap-1 text-[13px] text-muted-foreground">
          <span className="break-all">{endpoint}</span>
          <CopyButton text={endpoint} label="Copy server address" />
        </div>
      }
    >
      {tokens.length > 0 && (
        <ul className="space-y-2">
          {tokens.map((t) => (
            <ConnectionRow key={t.id} name={t.name} detail={formatLastUsed(t.lastUsedAt)}>
              <div className="w-47">
                <Select
                  value={t.timeZone}
                  options={zoneOptions}
                  onChange={(zone) => handleZoneChange(t.id, zone)}
                  aria-label={`Timezone for ${t.name}`}
                  className={SELECT}
                />
              </div>
              <button type="button" onClick={() => handleRevoke(t)} className={QUIET_BUTTON}>
                Revoke
              </button>
            </ConnectionRow>
          ))}
        </ul>
      )}

      {newToken && (
        <div className="space-y-3 rounded-[10px] border border-primary/40 bg-primary/5 p-3.5">
          <p className="text-sm">Copy this token now. It won’t be shown again.</p>
          <CodeRow text={newToken} label="Copy token" />
          <p className="text-[13px] text-muted-foreground">To add it to Claude Code:</p>
          <CodeRow text={addCommand} label="Copy command" />
          <button type="button" onClick={() => setNewToken(null)} className={QUIET_BUTTON}>
            Done
          </button>
        </div>
      )}

      <FieldRow>
        <Field label="Token name" htmlFor="token-name">
          <input
            id="token-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreate();
            }}
            placeholder="Claude Code on laptop"
            maxLength={60}
            className={FIELD}
          />
        </Field>
        <button type="button" onClick={handleCreate} disabled={isCreating} className={BUTTON}>
          {isCreating ? 'Creating…' : 'Create token'}
        </button>
      </FieldRow>
      <ErrorText>{error}</ErrorText>
    </Group>
  );
}

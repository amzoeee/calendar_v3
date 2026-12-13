// Why a Claude run failed, in one short line for the Discord reply. Pure: the
// runner collects what the run said and this decides what it means. The
// line that matters most to tell apart is the plan's usage limit, which only
// waiting (or more usage) fixes, from everything a retry or a new token fixes.

import { USAGE_LIMIT_ERROR_PREFIXES, type SDKAssistantMessageError } from '@anthropic-ai/claude-agent-sdk/core';

export type ClaudeFailureKind = 'usage_limit' | 'auth' | 'timeout' | 'invalid' | 'error';

export interface ClaudeFailure {
  kind: ClaudeFailureKind;
  /** Lowercase and without a period, to sit inside a bot reply. */
  reason: string;
  /** What the run said, for the logs. */
  detail?: string;
}

/** What a run reported about how it went. */
export interface RunSignals {
  /** The `error` on an assistant message, with that message's text. */
  assistantError?: { error: SDKAssistantMessageError; text: string };
  /** The last rate_limit_event, when it said the request was turned away. */
  rateLimit?: { status: string; resetsAt?: number };
  result?: { isError: boolean; subtype: string; apiErrorStatus?: number | null; text?: string; errors?: string[] };
  /** Thrown by the SDK, e.g. the process failing to start. */
  thrown?: unknown;
  timedOut?: boolean;
}

const isUsageLimitText = (text: string | undefined) =>
  !!text && USAGE_LIMIT_ERROR_PREFIXES.some((prefix) => text.trim().startsWith(prefix));

/** "3:45pm" today, "Mon 3:45pm" within the week, else "Dec 21 3:45pm", in `timeZone`. */
export function resetLabel(resetsAt: number, timeZone: string, now = Date.now()): string {
  // The SDK documents a number without a unit; seconds is what the API sends.
  const at = new Date(resetsAt < 1e12 ? resetsAt * 1000 : resetsAt);
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })
    .format(at)
    .replace(' ', '')
    .toLowerCase();
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(d);
  if (day(at) === day(new Date(now))) return time;
  const opts: Intl.DateTimeFormatOptions =
    at.getTime() - now < 6 * 86_400_000 ? { timeZone, weekday: 'short' } : { timeZone, month: 'short', day: 'numeric' };
  return `${new Intl.DateTimeFormat('en-US', opts).format(at)} ${time}`;
}

function errorText(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

const AUTH_REASONS = {
  token: "Claude didn't accept your token, make a new one with `claude setup-token` and paste it in Settings",
  login: "Claude didn't accept your sign-in, sign in with Claude again in Settings",
};

/**
 * The failure a run ended in, or null when it succeeded. `auth` is how the
 * person's Claude signs in, for what a refused one should do about it.
 */
export function classifyFailure(signals: RunSignals, timeZone: string, auth: 'token' | 'login' = 'token'): ClaudeFailure | null {
  const { assistantError, rateLimit, result, thrown, timedOut } = signals;
  // A clean result wins over anything said on the way: a busy API retried,
  // or a limit warning that extra usage covered.
  if (!timedOut && result?.subtype === 'success' && !result.isError) return null;

  const texts = [assistantError?.text, result?.text, ...(result?.errors ?? []), thrown ? errorText(thrown) : undefined];
  const detail = [...new Set(texts.filter(Boolean))].join(' | ') || undefined;

  if (rateLimit?.status === 'rejected' || texts.some(isUsageLimitText)) {
    const resets = rateLimit?.resetsAt ? `, resets ${resetLabel(rateLimit.resetsAt, timeZone)}` : '';
    return { kind: 'usage_limit', reason: `your Claude plan's usage limit is reached${resets}`, detail };
  }

  if (timedOut) return { kind: 'timeout', reason: 'Claude took too long to answer', detail };

  const status = result?.apiErrorStatus ?? null;
  switch (assistantError?.error) {
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
      return { kind: 'auth', reason: AUTH_REASONS[auth], detail };
    case 'account_on_hold':
      return { kind: 'auth', reason: 'your Claude account is on hold', detail };
    case 'rate_limit':
    case 'overloaded':
      return { kind: 'error', reason: 'Claude is busy right now, try again in a minute', detail };
    case 'model_not_found':
      return { kind: 'error', reason: "your Claude plan can't use the model picked in Settings", detail };
  }
  if (status === 401 || status === 403) return { kind: 'auth', reason: AUTH_REASONS[auth], detail };
  // What Claude Code says when it finds no sign-in or token at all.
  if (texts.some((t) => t && /not logged in/i.test(t))) return { kind: 'auth', reason: AUTH_REASONS[auth], detail };

  if (assistantError || thrown || result?.isError || (result && result.subtype !== 'success')) {
    const code = assistantError?.error ?? (status ? `HTTP ${status}` : result && result.subtype !== 'success' ? result.subtype : 'unknown');
    return { kind: 'error', reason: `Claude ran into an error (${code})`, detail };
  }
  return null;
}

// Each person's Claude settings: their setup-token (sealed), the on/off
// switch and the two models. Server only.

import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { claudeSettings } from '@/db/schema';
import { openSecret, sealSecret } from '@/lib/secret-box';
import {
  DEFAULT_CHAT_MODEL,
  DEFAULT_TDA_MODEL,
  isClaudeModel,
  type ClaudeModel,
  type ClaudeSettingsView,
} from '../models';

/** What a Claude run needs: present only when Claude is on for the person. */
export interface ClaudeAccess {
  token: string;
  tdaModel: ClaudeModel;
  chatModel: ClaudeModel;
}

async function row(userId: number) {
  const [found] = await db.select().from(claudeSettings).where(eq(claudeSettings.userId, userId)).limit(1);
  return found ?? null;
}

// A model id saved by an older version, or edited by hand, falls back to the default.
const modelOr = (value: string, fallback: ClaudeModel): ClaudeModel => (isClaudeModel(value) ? value : fallback);

export async function getClaudeSettings(userId: number): Promise<ClaudeSettingsView> {
  const found = await row(userId);
  return {
    tokenSet: Boolean(found?.token),
    enabled: found ? found.enabled === 1 : true,
    tdaModel: modelOr(found?.tdaModel ?? DEFAULT_TDA_MODEL, DEFAULT_TDA_MODEL),
    chatModel: modelOr(found?.chatModel ?? DEFAULT_CHAT_MODEL, DEFAULT_CHAT_MODEL),
  };
}

/**
 * The person's token and models when Claude is on for them, else null. A
 * token that no longer opens (ENCRYPTION_KEY changed) counts as no token.
 */
export async function getClaudeAccess(userId: number): Promise<ClaudeAccess | null> {
  const found = await row(userId);
  if (!found?.token || found.enabled !== 1) return null;
  let token: string;
  try {
    token = openSecret(found.token);
  } catch (error) {
    console.error(`[claude] stored token for user ${userId} won't open:`, error);
    return null;
  }
  return {
    token,
    tdaModel: modelOr(found.tdaModel, DEFAULT_TDA_MODEL),
    chatModel: modelOr(found.chatModel, DEFAULT_CHAT_MODEL),
  };
}

/** Why a pasted token was turned down, or null when it looks usable. */
export function checkSetupToken(token: string): string | null {
  if (!token) return 'Paste the token first.';
  if (/\s/.test(token)) return 'That has spaces or line breaks in it. Copy just the token.';
  // API keys bill a Console account instead of the plan, which isn't what this is for.
  if (token.startsWith('sk-ant-api')) return 'That’s an API key. Paste the token claude setup-token prints instead.';
  if (token.length < 20 || token.length > 1000) return 'That doesn’t look like a token from claude setup-token.';
  return null;
}

export async function saveClaudeToken(userId: number, token: string): Promise<void> {
  const sealed = sealSecret(token);
  await db
    .insert(claudeSettings)
    .values({ userId, token: sealed })
    .onConflictDoUpdate({ target: claudeSettings.userId, set: { token: sealed } });
}

export async function removeClaudeToken(userId: number): Promise<void> {
  await db.update(claudeSettings).set({ token: null }).where(eq(claudeSettings.userId, userId));
}

export async function updateClaudeSettings(
  userId: number,
  patch: { enabled?: boolean; tdaModel?: ClaudeModel; chatModel?: ClaudeModel },
): Promise<void> {
  const set = {
    ...(patch.enabled !== undefined ? { enabled: patch.enabled ? 1 : 0 } : {}),
    ...(patch.tdaModel ? { tdaModel: patch.tdaModel } : {}),
    ...(patch.chatModel ? { chatModel: patch.chatModel } : {}),
  };
  if (Object.keys(set).length === 0) return;
  await db
    .insert(claudeSettings)
    .values({ userId, ...set })
    .onConflictDoUpdate({ target: claudeSettings.userId, set });
}

/** Everyone with Claude on, for warming their processes at startup. */
export async function listClaudeUsers(): Promise<number[]> {
  const rows = await db.select({ userId: claudeSettings.userId, token: claudeSettings.token, enabled: claudeSettings.enabled }).from(claudeSettings);
  return rows.filter((r) => r.token && r.enabled === 1).map((r) => r.userId);
}

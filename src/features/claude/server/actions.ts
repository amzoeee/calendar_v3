'use server';

import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/auth';
import { hasEncryptionKey } from '@/lib/secret-box';
import { track } from '@/lib/usage';
import { isClaudeModel } from '../models';
import { forgetWarm } from './runner';
import { checkSetupToken, removeClaudeToken, saveClaudeToken, updateClaudeSettings } from './settings';
import { warmClaude } from './warm';

// Every change closes the person's waiting Claude processes, which were
// started with the old token or model, and starts new ones if Claude is on.
async function changed(userId: number) {
  forgetWarm(userId);
  await warmClaude(userId).catch((error) => console.error('[claude] warm-up after a settings change failed:', error));
  revalidatePath('/settings');
}

export async function saveClaudeTokenAction(token: string): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (!hasEncryptionKey()) return { error: 'The server has no ENCRYPTION_KEY set, so it can\'t store the token safely.' };
  const trimmed = token.trim();
  const problem = checkSetupToken(trimmed);
  if (problem) return { error: problem };
  track(session.userId, 'claude.token_save');
  await saveClaudeToken(session.userId, trimmed);
  await changed(session.userId);
  return {};
}

export async function removeClaudeTokenAction(): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'claude.token_remove');
  await removeClaudeToken(session.userId);
  await changed(session.userId);
}

export async function setClaudeEnabledAction(enabled: boolean): Promise<void> {
  const session = await requireAuth();
  track(session.userId, 'claude.toggle', { on: enabled });
  await updateClaudeSettings(session.userId, { enabled });
  await changed(session.userId);
}

export async function setClaudeModelAction(job: 'tda' | 'chat', model: string): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (!isClaudeModel(model) || (job !== 'tda' && job !== 'chat')) return { error: 'Unknown model.' };
  track(session.userId, 'claude.model', { job, model });
  await updateClaudeSettings(session.userId, job === 'tda' ? { tdaModel: model } : { chatModel: model });
  await changed(session.userId);
  return {};
}

'use server';

import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/auth';
import { hasEncryptionKey } from '@/lib/secret-box';
import { track } from '@/lib/usage';
import { isClaudeModel, type ClaudeConnectorView } from '../models';
import { connectorViews, mergeListing } from './connectors';
import { listConnectors } from './list-connectors';
import { cancelSignIn, finishSignIn, signInStatus, signOutOfClaude, startSignIn } from './login';
import { forgetWarm } from './runner';
import {
  checkSetupToken,
  clearSignIn,
  getClaudeSettings,
  getSavedConnectors,
  removeClaudeToken,
  saveClaudeToken,
  saveConnectors,
  saveSignIn,
  setConnectorOn,
  updateClaudeSettings,
} from './settings';
import { warmClaude } from './warm';

// Every change closes the person's waiting Claude processes, which were
// started with the old token, sign-in, model or connectors, and starts new
// ones if Claude is on.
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

// ---------------------------------------------------------------- sign in with Claude

/** Starts signing in with Claude: the claude.ai link to open. */
export async function startClaudeSignInAction(): Promise<{ url?: string; error?: string }> {
  const session = await requireAuth();
  track(session.userId, 'claude.sign_in', { step: 'start' });
  const started = await startSignIn(session.userId);
  return started.ok ? { url: started.url } : { error: started.error };
}

/** Finishes it with the code claude.ai showed. */
export async function finishClaudeSignInAction(code: string): Promise<{ error?: string; over?: boolean }> {
  const session = await requireAuth();
  if (typeof code !== 'string') return { error: 'Paste the code claude.ai showed you.' };
  const done = await finishSignIn(session.userId, code);
  track(session.userId, 'claude.sign_in', { step: done.ok ? 'done' : 'failed' });
  if (!done.ok) return { error: done.error, over: done.over };
  await saveSignIn(session.userId, done.email);
  await changed(session.userId);
  return {};
}

export async function cancelClaudeSignInAction(): Promise<void> {
  const session = await requireAuth();
  cancelSignIn(session.userId);
}

export async function signOutOfClaudeAction(): Promise<{ error?: string }> {
  const session = await requireAuth();
  track(session.userId, 'claude.sign_out');
  // Stop using it first: even if Claude Code can't remove it, nothing runs on it again.
  await clearSignIn(session.userId);
  await changed(session.userId);
  try {
    await signOutOfClaude(session.userId);
  } catch (error) {
    console.error(`[claude] claude auth logout failed for user ${session.userId}:`, error instanceof Error ? error.message : error);
    return { error: 'Signed out here, but Claude Code couldn’t remove the sign-in from its folder.' };
  }
  return {};
}

// ---------------------------------------------------------------- connectors

/** Lists the person's claude.ai connectors afresh, keeping which ones are on. */
export async function loadClaudeConnectorsAction(): Promise<{ connectors?: ClaudeConnectorView[]; error?: string }> {
  const session = await requireAuth();
  if (!(await getClaudeSettings(session.userId)).signedIn) return { error: 'Sign in with Claude first.' };
  let listing;
  try {
    listing = await listConnectors(session.userId);
  } catch (error) {
    console.error(`[claude] listing connectors for user ${session.userId} failed:`, error instanceof Error ? error.message : error);
    return { error: 'Couldn’t list your connectors. Try again.' };
  }
  const before = await getSavedConnectors(session.userId);
  if (listing.connectors.length === 0) {
    // Nothing listed: the sign-in may have ended, or claude.ai didn't answer.
    // Either way the saved choices stay.
    if (!(await signInStatus(session.userId)).loggedIn) {
      return { connectors: connectorViews(before), error: 'Your sign-in with Claude has ended. Sign out, then sign in again.' };
    }
    if (before.length) return { connectors: connectorViews(before), error: 'Claude Code listed no connectors just now. Try Refresh in a moment.' };
    return { connectors: [] };
  }
  const merged = mergeListing(before, listing.connectors);
  if (JSON.stringify(merged) !== JSON.stringify(before)) {
    await saveConnectors(session.userId, merged);
    // A connector's tools or address changed: a waiting process has the old ones.
    if (merged.some((c) => c.on) || before.some((c) => c.on)) await changed(session.userId);
  }
  return { connectors: connectorViews(merged, listing.connectors) };
}

export async function setClaudeConnectorAction(id: string, on: boolean): Promise<{ error?: string }> {
  const session = await requireAuth();
  if (typeof id !== 'string' || typeof on !== 'boolean') return { error: 'Unknown connector.' };
  if (!(await setConnectorOn(session.userId, id, on))) return { error: 'Unknown connector.' };
  track(session.userId, 'claude.connector', { on });
  await changed(session.userId);
  return {};
}

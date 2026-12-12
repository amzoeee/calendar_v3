import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedBotRequest, resolveLinkedUser } from '@/lib/discord-link';
import { SERVER_TIMEZONE } from '@/lib/timezone';

export interface LinkedRequest {
  body: Record<string, unknown>;
  discordUserId: string;
  userId: number;
  /** The link's zone, which every date from Discord is read in. */
  timeZone: string;
}

/**
 * The checks every /api/discord/todos route starts with: the bot's secret, a
 * JSON body naming a Discord user, and that user's link. Returns the
 * response to send instead when one fails.
 */
export async function readLinkedRequest(request: NextRequest): Promise<LinkedRequest | NextResponse> {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  const discordUserId = typeof body.discordUserId === 'string' ? body.discordUserId : '';
  if (!discordUserId) {
    return NextResponse.json({ error: 'discordUserId is required' }, { status: 400 });
  }

  const link = await resolveLinkedUser(discordUserId);
  if (!link) return NextResponse.json({ error: 'not_linked' }, { status: 403 });

  return { body, discordUserId, userId: link.userId, timeZone: link.timeZone || SERVER_TIMEZONE };
}

/** A positive whole number from the body, or null. */
export function positiveInt(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 1 ? (value as number) : null;
}

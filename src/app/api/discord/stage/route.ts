import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { isAuthorizedBotRequest, resolveLinkedUser } from '@/lib/discord-link';
import { parseLogText, stageLogForUser } from '@/lib/discord-log';
import { recordStage } from '@/lib/discord-markers';
import { dayStrOfInstant, dbStringToUtcMillis, DEFAULT_TIMEZONE } from '@/lib/timezone';

// Called by the bot's /fetch with the log text it scraped out of a channel.
// Everything lands as pending, exactly like a pasted log — nothing reaches the
// calendar proper until the user approves it in the web UI. With dryRun
// (/debug-fetch) the log is only parsed and nothing is written.
export async function POST(request: NextRequest) {
  if (!isAuthorizedBotRequest(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    discordUserId?: unknown;
    channelId?: unknown;
    text?: unknown;
    dateOverride?: unknown;
    fallbackAt?: unknown;
    military?: unknown;
    markerFound?: unknown;
    dryRun?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  const discordUserId = typeof body.discordUserId === 'string' ? body.discordUserId : '';
  const channelId = typeof body.channelId === 'string' ? body.channelId : '';
  const text = typeof body.text === 'string' ? body.text : '';
  const dateOverride = typeof body.dateOverride === 'string' && body.dateOverride ? body.dateOverride : null;
  // An instant, not a date: which calendar day the marker (or, without one,
  // the oldest scraped message) falls on depends on the zone, which only the link knows.
  const fallbackAt = typeof body.fallbackAt === 'string' ? Date.parse(body.fallbackAt) : NaN;
  const military = body.military !== false;

  if (!discordUserId) {
    return NextResponse.json({ error: 'discordUserId is required' }, { status: 400 });
  }
  if (!text.trim()) {
    return NextResponse.json({ error: 'text is required' }, { status: 400 });
  }

  const link = await resolveLinkedUser(discordUserId);
  if (!link) {
    return NextResponse.json({ error: 'not_linked' }, { status: 403 });
  }

  // Discord exposes no timezone, so the link carries the one from the browser
  // that established it. Links made before that was recorded read as the
  // server's zone, which is what the whole app did until now.
  const timeZone = link.timeZone || DEFAULT_TIMEZONE;
  const fallbackDate = Number.isNaN(fallbackAt) ? null : dayStrOfInstant(fallbackAt, timeZone);

  const markerAt = Number.isNaN(fallbackAt) ? null : fallbackAt;
  const markerFound = body.markerFound === true;

  if (body.dryRun === true) {
    try {
      const parsed = await parseLogText(text, link.userId, dateOverride, timeZone, fallbackDate, military, markerAt, markerFound);
      return NextResponse.json({
        username: link.username,
        timeZone,
        postMarker: false,
        count: parsed.events.length,
        dateUsed: parsed.dateUsed,
        warnings: parsed.warnings,
        events: parsed.events.map(toInstants),
      });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Log parsing failed' }, { status: 422 });
    }
  }

  const result = await stageLogForUser(link.userId, text, dateOverride, timeZone, fallbackDate, military, markerAt, markerFound);
  if (result.error) {
    return NextResponse.json({ error: result.code || result.error }, { status: result.code ? 409 : 422 });
  }

  // Only once the user approves does this channel get its marker, and only
  // for someone who asked for one.
  const wantsMarker = link.postMarker === 1;
  if (channelId && wantsMarker) await recordStage(link.userId, channelId);

  revalidatePath('/calendar', 'layout');
  return NextResponse.json({
    username: link.username,
    timeZone,
    postMarker: wantsMarker,
    count: result.count,
    dateUsed: result.dateUsed,
    warnings: result.warnings,
    events: (result.events ?? []).map(toInstants),
  });
}

// Instants, so the bot can show them in the link's zone.
function toInstants(e: { start: string; end: string; title: string; tag: string; line: string }) {
  return {
    start: new Date(dbStringToUtcMillis(e.start)).toISOString(),
    end: new Date(dbStringToUtcMillis(e.end)).toISOString(),
    title: e.title,
    tag: e.tag,
    line: e.line,
  };
}

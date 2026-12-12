import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { authorizationUrl } from '@/features/google-calendar/google';
import { googleCalendarConfig } from '@/features/google-calendar/server/connection';
import { OAUTH_STATE_COOKIE, OAUTH_STATE_COOKIE_OPTIONS } from '@/features/google-calendar/server/oauth-state';

export const dynamic = 'force-dynamic';

// Settings' "Connect Google Calendar" link. Sends the browser to Google's
// consent screen, which comes back to ../callback.
export async function GET() {
  // Relative Locations, for the reason given in api/import-ics/route.ts.
  if (!(await getSession())) return new NextResponse(null, { status: 303, headers: { Location: '/login' } });
  const config = googleCalendarConfig();
  if (!config) return new NextResponse('Google Calendar is not set up on this server.', { status: 404 });

  const state = crypto.randomBytes(32).toString('base64url');
  const response = new NextResponse(null, { status: 303, headers: { Location: authorizationUrl(config, state) } });
  response.cookies.set(OAUTH_STATE_COOKIE, state, OAUTH_STATE_COOKIE_OPTIONS);
  return response;
}

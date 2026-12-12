import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { describeError, recordError } from '@/lib/error-log';
import { track } from '@/lib/usage';
import { CALENDAR_SCOPE, CalendarApi, exchangeCode, revokeToken } from '@/features/google-calendar/google';
import { googleCalendarConfig, saveGoogleCalendarConnection } from '@/features/google-calendar/server/connection';
import { OAUTH_STATE_COOKIE, OAUTH_STATE_COOKIE_OPTIONS } from '@/features/google-calendar/server/oauth-state';

export const dynamic = 'force-dynamic';

const sameValue = (a: string, b: string) =>
  a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Google's redirect after the consent screen. Always lands back on Settings,
// with `google_error` set when connecting didn't work.
export async function GET(request: NextRequest) {
  const back = (error?: string) => {
    // Relative Location, for the reason given in api/import-ics/route.ts.
    const query = error ? `?${new URLSearchParams({ google_error: error })}` : '';
    const response = new NextResponse(null, { status: 303, headers: { Location: `/settings${query}#google-calendar` } });
    response.cookies.set(OAUTH_STATE_COOKIE, '', { ...OAUTH_STATE_COOKIE_OPTIONS, maxAge: 0 });
    return response;
  };

  const session = await getSession();
  if (!session) return new NextResponse(null, { status: 303, headers: { Location: '/login' } });
  const config = googleCalendarConfig();
  if (!config) return new NextResponse('Google Calendar is not set up on this server.', { status: 404 });

  const params = request.nextUrl.searchParams;
  const expected = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  const state = params.get('state');
  if (!expected || !state || !sameValue(expected, state)) {
    return back('That sign-in had expired or wasn’t started here. Try connecting again.');
  }
  const googleError = params.get('error');
  if (googleError) {
    return back(googleError === 'access_denied' ? 'Access was declined on Google’s sign-in screen.' : `Google said: ${googleError}`);
  }
  const code = params.get('code');
  if (!code) return back('Google sent no sign-in code. Try connecting again.');

  try {
    const tokens = await exchangeCode(config, code);
    // Google's consent screen lets people untick individual permissions.
    if (!tokens.grantedScopes.includes(CALENDAR_SCOPE)) {
      await revokeToken(tokens.refreshToken ?? tokens.accessToken).catch(() => {});
      return back('Calendar access was unticked on Google’s sign-in screen. Connect again and leave it ticked.');
    }
    if (!tokens.refreshToken) return back('Google didn’t grant offline access. Try connecting again.');

    const accountName = await new CalendarApi(tokens.accessToken, 'primary').calendarName().catch(() => null);
    await saveGoogleCalendarConnection(session.userId, tokens.refreshToken, accountName);
    track(session.userId, 'google.connect');
    return back();
  } catch (error) {
    const { message, stack } = describeError(error);
    recordError({ source: 'app', location: 'GET /api/google-calendar/callback', message, stack, userId: session.userId });
    return back(`Couldn’t finish connecting: ${message}`);
  }
}

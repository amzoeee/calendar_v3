// The OAuth `state` round trip: a random value in a short-lived cookie that
// the callback must see echoed back, so a callback the user didn't start
// (someone else's code in a crafted link) is refused.
export const OAUTH_STATE_COOKIE = 'google_oauth_state';
export const OAUTH_STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  // Lax, not strict: the callback arrives as a top-level redirect from Google.
  sameSite: 'lax' as const,
  path: '/api/google-calendar',
  maxAge: 10 * 60,
};

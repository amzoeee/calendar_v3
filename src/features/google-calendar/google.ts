// Google OAuth and Calendar REST calls, over plain fetch. The official
// packages (google-auth-library + @googleapis/calendar) pull in 45 packages
// and 15 MB for the handful of requests below.
//
// Docs: https://developers.google.com/identity/protocols/oauth2/web-server
//       https://developers.google.com/workspace/calendar/api/v3/reference/events

// The narrowest scope that can create, list, change and delete events on the
// user's own calendars (the primary one included), repeating ones too. It can't see calendars shared
// with them, change calendar settings or sharing.
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const TIMEOUT_MS = 15_000;

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** Google refused the refresh token: the user revoked access, or it expired. */
export class GoogleGrantError extends Error {}

export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function authorizationUrl(config: GoogleOAuthConfig, state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: CALENDAR_SCOPE,
    // A refresh token, so the MCP tools work while nobody is signed in.
    access_type: 'offline',
    // Google only returns a refresh token on first consent unless asked
    // again; reconnecting after a disconnect needs a new one.
    prompt: 'consent',
    state,
  });
  return `${AUTH_URL}?${params}`;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
  token_type: string;
}

async function postForm(url: string, form: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Google's OAuth errors are `{ error, error_description }`. */
async function oauthError(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
  const code = body.error ?? `http_${res.status}`;
  return { code, message: body.error_description ? `${code}: ${body.error_description}` : code };
}

export interface ExchangedTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string | null;
  grantedScopes: string[];
}

/** Trades the `code` from the OAuth redirect for tokens. */
export async function exchangeCode(config: GoogleOAuthConfig, code: string): Promise<ExchangedTokens> {
  const res = await postForm(TOKEN_URL, {
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: 'authorization_code',
  });
  if (!res.ok) throw new GoogleApiError(res.status, `Google rejected the sign-in (${(await oauthError(res)).message}).`);
  const body = (await res.json()) as TokenResponse;
  return {
    accessToken: body.access_token,
    expiresIn: body.expires_in,
    refreshToken: body.refresh_token ?? null,
    grantedScopes: body.scope.split(' '),
  };
}

export async function refreshAccessToken(
  config: GoogleOAuthConfig,
  refreshToken: string,
): Promise<{ accessToken: string; expiresIn: number }> {
  const res = await postForm(TOKEN_URL, {
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: 'refresh_token',
  });
  if (!res.ok) {
    const { code, message } = await oauthError(res);
    if (code === 'invalid_grant') throw new GoogleGrantError(message);
    throw new GoogleApiError(res.status, `Google token refresh failed (${message}).`);
  }
  const body = (await res.json()) as TokenResponse;
  return { accessToken: body.access_token, expiresIn: body.expires_in };
}

/**
 * Revokes the grant behind a refresh (or access) token. Returns false when
 * Google says the token is already invalid, which leaves the same end state.
 */
export async function revokeToken(token: string): Promise<boolean> {
  const res = await postForm(REVOKE_URL, { token });
  if (res.ok) return true;
  if (res.status === 400) return false;
  throw new GoogleApiError(res.status, `Google token revoke failed (${(await oauthError(res)).message}).`);
}

// ---- Calendar API -----------------------------------------------------------

/** Either `dateTime` (timed) or `date` (all-day, end exclusive). */
export interface GoogleEventTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

export interface GoogleEvent {
  id: string;
  status?: string;
  htmlLink?: string;
  summary?: string;
  description?: string;
  location?: string;
  start: GoogleEventTime;
  end: GoogleEventTime;
  /** On one occurrence of a repeating event: the series' id. */
  recurringEventId?: string;
  /** On one occurrence: when it was due to start before any change. */
  originalStartTime?: GoogleEventTime;
  /** On a repeating event: RRULE and EXDATE lines. */
  recurrence?: string[];
  /** "default", "workingLocation", "outOfOffice", "focusTime", ... */
  eventType?: string;
  /** `self` marks the calendar owner's own entry, with their RSVP. */
  attendees?: { email?: string; self?: boolean; responseStatus?: string }[];
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
}

export interface GoogleEventList {
  summary?: string;
  timeZone?: string;
  items: GoogleEvent[];
  nextPageToken?: string;
}

export interface NewGoogleEvent {
  summary: string;
  description?: string;
  location?: string;
  start: GoogleEventTime;
  end: GoogleEventTime;
  recurrence?: string[];
}

export class CalendarApi {
  constructor(
    private readonly accessToken: string,
    private readonly calendarId: string,
  ) {}

  private async call<T>(method: string, path: string, init: { query?: Record<string, string>; body?: unknown } = {}): Promise<T> {
    const url = `${CALENDAR_API}/calendars/${encodeURIComponent(this.calendarId)}${path}${init.query ? `?${new URLSearchParams(init.query)}` : ''}`;
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${this.accessToken}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 204) return undefined as T;
    // Calendar API errors are `{ error: { code, message, errors, status } }`.
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const message = (body as { error?: { message?: string } } | null)?.error?.message ?? res.statusText;
      throw new GoogleApiError(res.status, `Google Calendar: ${message}`);
    }
    return body as T;
  }

  /** Events overlapping [timeMin, timeMax), recurring ones expanded, soonest first. */
  listEvents(params: { timeMin: string; timeMax: string; maxResults: number; pageToken?: string }): Promise<GoogleEventList> {
    return this.call('GET', '/events', {
      query: {
        timeMin: params.timeMin,
        timeMax: params.timeMax,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: String(params.maxResults),
        ...(params.pageToken ? { pageToken: params.pageToken } : {}),
      },
    });
  }

  /**
   * The calendar's name, which for a primary calendar is the account's email.
   * Read off an events list: calendars.get needs a broader scope than ours.
   */
  async calendarName(): Promise<string | null> {
    const list = await this.call<GoogleEventList>('GET', '/events', { query: { maxResults: '1' } });
    return list.summary ?? null;
  }

  getEvent(id: string): Promise<GoogleEvent> {
    return this.call('GET', `/events/${encodeURIComponent(id)}`);
  }

  insertEvent(event: NewGoogleEvent): Promise<GoogleEvent> {
    return this.call('POST', '/events', { body: event });
  }

  /**
   * Changes only the fields given. An occurrence's id changes just that
   * occurrence; the series' id changes every one.
   */
  patchEvent(id: string, patch: Partial<NewGoogleEvent>): Promise<GoogleEvent> {
    return this.call('PATCH', `/events/${encodeURIComponent(id)}`, { body: patch });
  }

  deleteEvent(id: string): Promise<void> {
    return this.call('DELETE', `/events/${encodeURIComponent(id)}`);
  }
}

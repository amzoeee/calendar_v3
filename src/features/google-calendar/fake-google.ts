// A stand-in for Google's OAuth and Calendar endpoints, for tests. It answers
// with the same status codes and JSON shapes the real ones document, including
// the errors: invalid_grant for a revoked or expired refresh token, 401 for a
// dead access token, 404 and 410 for missing and deleted events.
//
// Repeating events are stored once and listed as their occurrences, each with
// an id of the series' id and its UTC start, as Google does. The rules it can
// expand are the common ones: DAILY and WEEKLY (with BYDAY), INTERVAL, COUNT,
// UNTIL and EXDATE, in the event's own timezone. A change or delete through
// an occurrence's id applies to that occurrence only.
//
// `fetch` is a drop-in for the global one. No imports, and only syntax Node can
// strip, so a local script can also serve it over HTTP with
// `node fake-google.ts`-style type stripping for a manual end-to-end run.

interface FakeEvent {
  id: string;
  status: 'confirmed' | 'cancelled';
  summary?: string;
  description?: string;
  location?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  created: string;
  updated: string;
  // Only set through addEvent: what invitations and Meet give an event.
  attendees?: { email?: string; self?: boolean; responseStatus?: string }[];
  hangoutLink?: string;
  recurrence?: string[];
  // Changed or deleted occurrences of a repeating event, by their UTC start stamp.
  overrides?: Record<string, Partial<Pick<FakeEvent, 'status' | 'summary' | 'description' | 'location' | 'start' | 'end'>>>;
}

type Time = FakeEvent['start'];

const PATCHABLE = ['summary', 'description', 'location', 'start', 'end'] as const;

/** "20260310T150000Z" for an instant. */
const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Wall-clock parts of an instant in `timeZone`. */
function localParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

/** The instant a wall-clock time in `timeZone` refers to. */
function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = (ms: number) => {
    const p = localParts(ms, timeZone);
    return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - ms;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** UTC starts of a timed repeating event's occurrences, up to `limit`. */
function occurrenceStarts(event: FakeEvent, limit = 1000): number[] {
  const rule = new Map<string, string>();
  const skipLocal = new Set<string>();
  const skipUtc = new Set<string>();
  for (const line of event.recurrence ?? []) {
    if (line.startsWith('RRULE:')) {
      for (const part of line.slice(6).split(';')) {
        const [k, v] = part.split('=');
        rule.set(k, v);
      }
    } else if (line.startsWith('EXDATE')) {
      const [head, list] = line.split(':');
      for (const stamp of list.split(',')) (head.includes('TZID=') ? skipLocal : skipUtc).add(stamp);
    }
  }
  const freq = rule.get('FREQ');
  if (freq !== 'DAILY' && freq !== 'WEEKLY') throw new Error(`fake-google can't expand FREQ=${freq}`);
  const timeZone = event.start.timeZone ?? 'UTC';
  const first = Date.parse(event.start.dateTime!);
  const t = localParts(first, timeZone);
  const interval = Number(rule.get('INTERVAL') ?? 1);
  const count = rule.has('COUNT') ? Number(rule.get('COUNT')) : Infinity;
  const until = rule.get('UNTIL');
  const untilMs = !until
    ? Infinity
    : until.endsWith('Z')
      ? Date.parse(until.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z'))
      : zonedToUtc(Number(until.slice(0, 4)), Number(until.slice(4, 6)), Number(until.slice(6, 8)), 23, 59, 59, timeZone);
  const startDay = Date.UTC(t.y, t.mo - 1, t.d);
  const days = freq === 'WEEKLY' ? (rule.get('BYDAY')?.split(',') ?? [WEEKDAYS[new Date(startDay).getUTCDay()]]) : null;
  // Weeks start on Monday, as RFC 5545's default WKST.
  const weekStart = startDay - ((new Date(startDay).getUTCDay() + 6) % 7) * 86_400_000;

  const starts: number[] = [];
  let seen = 0;
  for (let i = 0; seen < count && starts.length < limit && i < 20_000; i++) {
    const day = startDay + i * 86_400_000;
    if (freq === 'DAILY' && i % interval !== 0) continue;
    if (days) {
      const week = Math.floor((day - weekStart) / (7 * 86_400_000));
      if (week % interval !== 0 || !days.includes(WEEKDAYS[new Date(day).getUTCDay()])) continue;
    }
    const date = new Date(day);
    const at = zonedToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), t.h, t.mi, t.s, timeZone);
    if (at > untilMs) break;
    seen++;
    const local = utcStamp(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), t.h, t.mi, t.s)).slice(0, 15);
    if (!skipLocal.has(local) && !skipUtc.has(utcStamp(at))) starts.push(at);
  }
  return starts;
}

interface Grant {
  refreshToken: string;
  scopes: string[];
  revoked: boolean;
}

export interface FakeGoogleOptions {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** What the primary calendar's events list reports as its name. */
  accountEmail?: string;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

const apiError = (code: number, message: string, reason: string, extra: Record<string, unknown> = {}) =>
  json(code, { error: { code, message, errors: [{ domain: 'global', reason, message }], ...extra } });

const random = (n: number) => {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
};

const instant = (t: { dateTime?: string; date?: string }) => Date.parse(t.dateTime ?? `${t.date}T00:00:00Z`);

/** The fields a PATCH can change. */
function pick(body: Partial<FakeEvent>): Partial<FakeEvent> {
  const out: Partial<FakeEvent> = {};
  for (const key of PATCHABLE) if (body[key] !== undefined) Object.assign(out, { [key]: body[key] });
  return out;
}

export class FakeGoogle {
  readonly options: FakeGoogleOptions;
  readonly events = new Map<string, FakeEvent>();
  /** Every request seen, as "METHOD host/path". */
  readonly requests: string[] = [];
  private codes = new Map<string, { scopes: string[]; redirectUri: string }>();
  private grants: Grant[] = [];
  private accessTokens = new Map<string, Grant>();

  constructor(options: FakeGoogleOptions) {
    this.options = options;
  }

  /** What Google's consent screen hands back after the user clicks Allow. */
  issueCode(scopes: string[]): string {
    const code = `4/0Ab${random(40)}`;
    this.codes.set(code, { scopes, redirectUri: this.options.redirectUri });
    return code;
  }

  /** Like the user removing the app at myaccount.google.com/permissions, or a Testing-mode token passing 7 days. */
  revokeAllGrants(): void {
    for (const g of this.grants) g.revoked = true;
  }

  /**
   * An event as if someone invited the user or added a Meet link, which the
   * plain insert below doesn't take. Returns its id.
   */
  addEvent(fields: Pick<FakeEvent, 'start' | 'end'> & Partial<Omit<FakeEvent, 'id' | 'created' | 'updated'>>): string {
    const now = new Date().toISOString();
    const event: FakeEvent = { status: 'confirmed', ...fields, id: random(26), created: now, updated: now };
    this.events.set(event.id, event);
    return event.id;
  }

  liveGrantCount(): number {
    return this.grants.filter((g) => !g.revoked).length;
  }

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    this.requests.push(`${request.method} ${url.host}${url.pathname}`);

    if (url.host === 'accounts.google.com' && url.pathname === '/o/oauth2/v2/auth') return this.consent(url);
    if (url.host === 'oauth2.googleapis.com' && url.pathname === '/token') return this.token(await request.formData());
    if (url.host === 'oauth2.googleapis.com' && url.pathname === '/revoke') return this.revoke(await request.formData());
    if (url.host === 'www.googleapis.com' && url.pathname.startsWith('/calendar/v3/')) return this.calendar(request, url);
    return new Response('Not Found', { status: 404 });
  };

  /**
   * The consent screen, auto-answered: `fake_decision=deny` declines, and
   * `fake_scopes=` (space-separated) grants only some scopes, like unticking a
   * checkbox. Redirects back the way Google does.
   */
  private consent(url: URL): Response {
    const p = url.searchParams;
    if (p.get('client_id') !== this.options.clientId || p.get('redirect_uri') !== this.options.redirectUri) {
      return new Response('Error 400: redirect_uri_mismatch', { status: 400 });
    }
    const back = new URL(this.options.redirectUri);
    if (p.get('state')) back.searchParams.set('state', p.get('state')!);
    if (p.get('fake_decision') === 'deny') {
      back.searchParams.set('error', 'access_denied');
    } else {
      const scopes = (p.get('fake_scopes') ?? p.get('scope') ?? '').split(' ').filter(Boolean);
      back.searchParams.set('code', this.issueCode(scopes));
      back.searchParams.set('scope', scopes.join(' '));
    }
    return new Response(null, { status: 302, headers: { location: back.toString() } });
  }

  private token(form: FormData): Response {
    if (form.get('client_id') !== this.options.clientId || form.get('client_secret') !== this.options.clientSecret) {
      return json(401, { error: 'invalid_client', error_description: 'Unauthorized' });
    }

    if (form.get('grant_type') === 'authorization_code') {
      const issued = this.codes.get(String(form.get('code')));
      if (!issued) return json(400, { error: 'invalid_grant', error_description: 'Bad Request' });
      this.codes.delete(String(form.get('code')));
      if (form.get('redirect_uri') !== issued.redirectUri) {
        return json(400, { error: 'redirect_uri_mismatch', error_description: 'Bad Request' });
      }
      const grant: Grant = { refreshToken: `1//0g${random(60)}`, scopes: issued.scopes, revoked: false };
      this.grants.push(grant);
      return json(200, {
        access_token: this.newAccessToken(grant),
        expires_in: 3599,
        refresh_token: grant.refreshToken,
        scope: grant.scopes.join(' '),
        token_type: 'Bearer',
      });
    }

    if (form.get('grant_type') === 'refresh_token') {
      const grant = this.grants.find((g) => g.refreshToken === form.get('refresh_token'));
      if (!grant || grant.revoked) {
        return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
      }
      return json(200, {
        access_token: this.newAccessToken(grant),
        expires_in: 3599,
        scope: grant.scopes.join(' '),
        token_type: 'Bearer',
      });
    }

    return json(400, { error: 'unsupported_grant_type', error_description: 'Invalid grant_type: ' + form.get('grant_type') });
  }

  private newAccessToken(grant: Grant): string {
    const token = `ya29.a0${random(80)}`;
    this.accessTokens.set(token, grant);
    return token;
  }

  private revoke(form: FormData): Response {
    const token = String(form.get('token'));
    const grant = this.grants.find((g) => g.refreshToken === token) ?? this.accessTokens.get(token);
    if (!grant || grant.revoked) return json(400, { error: 'invalid_token', error_description: 'Token expired or revoked' });
    grant.revoked = true;
    return json(200, {});
  }

  private async calendar(request: Request, url: URL): Promise<Response> {
    const grant = this.accessTokens.get(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
    if (!grant || grant.revoked) {
      return apiError(
        401,
        'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential. See https://developers.google.com/identity/sign-in/web/devconsole-project.',
        'authError',
        { status: 'UNAUTHENTICATED' },
      );
    }
    if (!grant.scopes.some((s) => s.startsWith('https://www.googleapis.com/auth/calendar'))) {
      return apiError(403, 'Request had insufficient authentication scopes.', 'insufficientPermissions', { status: 'PERMISSION_DENIED' });
    }

    const m = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(url.pathname);
    if (!m || decodeURIComponent(m[1]) !== 'primary') return apiError(404, 'Not Found', 'notFound');
    const id = m[2] ? decodeURIComponent(m[2]) : null;

    if (!id && request.method === 'GET') return this.list(url.searchParams);
    if (!id && request.method === 'POST') return this.insert(await request.json());
    const occurrence = id ? this.occurrence(id) : null;
    if (occurrence) return this.changeOccurrence(request, occurrence.series, occurrence.stamp);
    const event = id ? this.events.get(id) : undefined;
    if (!event) return apiError(404, 'Not Found', 'notFound');
    if (request.method === 'GET') return json(200, this.resource(event));
    if (request.method === 'PATCH') {
      if (event.status === 'cancelled') return apiError(410, 'Resource has been deleted', 'deleted');
      const body = (await request.json()) as Partial<FakeEvent>;
      const next = { ...event, ...pick(body), ...(body.recurrence ? { recurrence: body.recurrence } : {}) };
      if (instant(next.end) <= instant(next.start)) return apiError(400, 'The specified time range is empty.', 'timeRangeEmpty');
      Object.assign(event, next, { updated: new Date().toISOString() });
      return json(200, this.resource(event));
    }
    if (request.method === 'DELETE') {
      if (event.status === 'cancelled') return apiError(410, 'Resource has been deleted', 'deleted');
      event.status = 'cancelled';
      return new Response(null, { status: 204 });
    }
    return apiError(405, 'Method Not Allowed', 'httpMethodNotAllowed');
  }

  /** The series and start stamp behind an occurrence's id ("<series id>_<UTC start>"), if it is one. */
  private occurrence(id: string): { series: FakeEvent; stamp: string } | null {
    const m = /^(.+)_(\d{8}T\d{6}Z)$/.exec(id);
    const series = m ? this.events.get(m[1]) : undefined;
    if (!m || !series?.recurrence || series.status === 'cancelled') return null;
    return occurrenceStarts(series).some((at) => utcStamp(at) === m[2]) ? { series, stamp: m[2] } : null;
  }

  private async changeOccurrence(request: Request, series: FakeEvent, stamp: string): Promise<Response> {
    series.overrides ??= {};
    const current = series.overrides[stamp] ?? {};
    if (current.status === 'cancelled') {
      return request.method === 'GET' ? json(200, this.instance(series, stamp)) : apiError(410, 'Resource has been deleted', 'deleted');
    }
    if (request.method === 'GET') return json(200, this.instance(series, stamp));
    if (request.method === 'DELETE') {
      series.overrides[stamp] = { ...current, status: 'cancelled' };
      return new Response(null, { status: 204 });
    }
    if (request.method === 'PATCH') {
      const next = { ...current, ...pick((await request.json()) as Partial<FakeEvent>) };
      const shown = { ...this.instance(series, stamp), ...next };
      if (instant(shown.end) <= instant(shown.start)) return apiError(400, 'The specified time range is empty.', 'timeRangeEmpty');
      series.overrides[stamp] = next;
      return json(200, this.instance(series, stamp));
    }
    return apiError(405, 'Method Not Allowed', 'httpMethodNotAllowed');
  }

  /** One occurrence of a repeating event, with any change made to it. */
  private instance(series: FakeEvent, stamp: string) {
    const at = Date.parse(stamp.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z'));
    const length = instant(series.end) - instant(series.start);
    const zone = series.start.timeZone;
    const time = (ms: number): Time => ({ dateTime: new Date(ms).toISOString().replace('.000Z', 'Z'), ...(zone ? { timeZone: zone } : {}) });
    // An occurrence carries the series' fields but not its repeat.
    const fields: Record<string, unknown> = { ...this.resource(series) };
    delete fields.recurrence;
    const change = series.overrides?.[stamp] ?? {};
    return {
      ...(fields as ReturnType<FakeGoogle['resource']>),
      id: `${series.id}_${stamp}`,
      recurringEventId: series.id,
      originalStartTime: time(at),
      start: time(at),
      end: time(at + length),
      ...change,
      status: change.status ?? 'confirmed',
    };
  }

  private list(params: URLSearchParams): Response {
    const timeMin = params.get('timeMin') ? Date.parse(params.get('timeMin')!) : -Infinity;
    const timeMax = params.get('timeMax') ? Date.parse(params.get('timeMax')!) : Infinity;
    const maxResults = Number(params.get('maxResults') ?? 250);
    const offset = Number(params.get('pageToken') ?? 0);
    const single = params.get('singleEvents') === 'true';
    const shown = [...this.events.values()]
      .filter((e) => e.status === 'confirmed')
      .flatMap((e): { start: Time; end: Time; status: string }[] =>
        single && e.recurrence
          ? occurrenceStarts(e).map((at) => this.instance(e, utcStamp(at))).filter((i) => i.status === 'confirmed')
          : [this.resource(e)],
      );
    const all = shown
      .filter((e) => instant(e.end) > timeMin && instant(e.start) < timeMax)
      .sort((a, b) => instant(a.start) - instant(b.start));
    const page = all.slice(offset, offset + maxResults);
    return json(200, {
      kind: 'calendar#events',
      etag: '"p33c9vbrg8iuoo0o"',
      summary: this.options.accountEmail ?? 'someone@gmail.com',
      description: '',
      updated: new Date().toISOString(),
      timeZone: 'America/Los_Angeles',
      accessRole: 'owner',
      defaultReminders: [{ method: 'popup', minutes: 30 }],
      ...(offset + maxResults < all.length ? { nextPageToken: String(offset + maxResults) } : { nextSyncToken: 'CPDAlvWDx70CEPDAlvWDx70CGAU=' }),
      items: page,
    });
  }

  private insert(body: Partial<FakeEvent>): Response {
    if (!body.start) return apiError(400, 'Missing start time.', 'required');
    if (!body.end) return apiError(400, 'Missing end time.', 'required');
    if (instant(body.end) <= instant(body.start)) return apiError(400, 'The specified time range is empty.', 'timeRangeEmpty');
    const now = new Date().toISOString();
    const event: FakeEvent = {
      id: random(26),
      status: 'confirmed',
      summary: body.summary,
      description: body.description,
      location: body.location,
      start: body.start,
      end: body.end,
      created: now,
      updated: now,
      ...(body.recurrence ? { recurrence: body.recurrence } : {}),
    };
    if (event.recurrence) {
      try {
        occurrenceStarts(event, 1);
      } catch {
        return apiError(400, 'Invalid recurrence rule.', 'invalid');
      }
    }
    this.events.set(event.id, event);
    return json(200, this.resource(event));
  }

  private resource(e: FakeEvent) {
    const email = this.options.accountEmail ?? 'someone@gmail.com';
    return {
      kind: 'calendar#event',
      etag: '"3181161784712000"',
      id: e.id,
      status: e.status,
      htmlLink: `https://www.google.com/calendar/event?eid=${Buffer.from(`${e.id} ${email}`).toString('base64url')}`,
      created: e.created,
      updated: e.updated,
      ...(e.summary !== undefined ? { summary: e.summary } : {}),
      ...(e.description !== undefined ? { description: e.description } : {}),
      ...(e.location !== undefined ? { location: e.location } : {}),
      ...(e.attendees !== undefined ? { attendees: e.attendees } : {}),
      ...(e.hangoutLink !== undefined ? { hangoutLink: e.hangoutLink } : {}),
      ...(e.recurrence !== undefined ? { recurrence: e.recurrence } : {}),
      creator: { email, self: true },
      organizer: { email, self: true },
      start: e.start,
      end: e.end,
      iCalUID: `${e.id}@google.com`,
      sequence: 0,
      reminders: { useDefault: true },
      eventType: 'default',
    };
  }
}

import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { z } from 'zod';
import type { Meeting, Provider } from './meetings';

const endpoints = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope:
      'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    list: 'https://www.googleapis.com/calendar/v3/users/me/calendarList',
    calendars: 'https://www.googleapis.com/calendar/v3/calendars/',
  },
  outlook: {
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'offline_access https://graph.microsoft.com/Calendars.ReadBasic',
    list: 'https://graph.microsoft.com/v1.0/me/calendars',
  },
};
export type Client = { provider: Provider; clientId: string; secret?: string; shared?: boolean };
export type Grant = Client & { refresh: string };
const scope = (client: Client) =>
  client.provider === 'outlook' && client.shared
    ? 'offline_access https://graph.microsoft.com/Calendars.Read.Shared'
    : endpoints[client.provider].scope;
const random = () => randomBytes(32).toString('base64url');
const fail = () => Error('Calendar request failed. Check your connection and account permissions.');
const headers = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
};
const tokens = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional() });
async function exchange(client: Client, fields: Record<string, string>) {
  const body = new URLSearchParams({ ...fields, client_id: client.clientId });
  if (client.provider === 'outlook') body.set('scope', scope(client));
  if (client.provider === 'google' && client.secret) body.set('client_secret', client.secret);
  const res = await fetch(endpoints[client.provider].token, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw fail();
  const result = tokens.parse(await res.json());
  return { access: result.access_token, refresh: result.refresh_token ?? fields.refresh_token };
}
export function renew(grant: Grant) {
  return exchange(grant, { grant_type: 'refresh_token', refresh_token: grant.refresh });
}

// One ephemeral loopback port per browser login. Only the matching state can finish it.
export async function authorize(client: Client, open: (url: string) => Promise<void>, signal: AbortSignal) {
  const config = endpoints[client.provider];
  const state = random(),
    verifier = random();
  const listener = createServer();
  const host = client.provider === 'google' ? '127.0.0.1' : 'localhost';
  listener.listen(0, '127.0.0.1');
  try {
    await once(listener, 'listening');
    const addr = listener.address();
    if (!addr || typeof addr === 'string') throw fail();
    const redirect = 'http://' + host + ':' + addr.port + '/';
    const url = new URL(config.authorize);
    url.search = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: redirect,
      response_type: 'code',
      state,
      scope: scope(client),
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      ...(client.provider === 'google'
        ? { access_type: 'offline', prompt: 'select_account consent' }
        : { prompt: 'select_account' }),
    }).toString();
    const code = await new Promise<string>((resolve, reject) => {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(180000)]);
      timeout.throwIfAborted();
      timeout.addEventListener('abort', () => reject(fail()), { once: true });
      listener.on('request', (req, res) => {
        const incoming = URL.parse(req.url ?? '/', redirect);
        if (!incoming) {
          res.writeHead(400).end();
          return;
        }
        const ok =
          req.method === 'GET' &&
          req.headers.host === new URL(redirect).host &&
          incoming.origin === new URL(redirect).origin &&
          incoming.pathname === '/' &&
          incoming.searchParams.get('state') === state;
        const value = incoming.searchParams.get('code');
        res.writeHead(ok ? 200 : 400, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          Connection: 'close',
        });
        res.end(ok ? 'Return to Clockstitch to finish connecting.' : 'Invalid sign-in response.');
        if (ok) {
          if (value) resolve(value);
          else reject(fail());
        }
      });
      void open(url.href).catch(reject);
    });
    const result = await exchange(client, {
      grant_type: 'authorization_code',
      redirect_uri: redirect,
      code,
      code_verifier: verifier,
    });
    if (!result.refresh) throw fail();
    return result;
  } finally {
    listener.close();
    listener.closeAllConnections();
  }
}

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
export function occurrence(uid: string, original?: number) {
  return digest(JSON.stringify([uid, original ?? null]));
}
export function meeting(
  uid: string,
  title: string | undefined,
  start: number,
  end: number,
  original?: number,
  series = uid,
): Meeting {
  if (!uid || !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end <= start)
    throw fail();
  return {
    key: occurrence(uid, original),
    series: digest(series),
    start,
    end,
    title: title?.replace(/\s+/g, ' ').trim().slice(0, 500) || 'Untitled meeting',
  };
}
const googleTime = z.object({ dateTime: z.string().optional() });
const googlePage = z.object({
  nextPageToken: z.string().optional(),
  items: z.array(
    z.object({
      status: z.string().optional(),
      iCalUID: z.string().optional(),
      summary: z.string().optional(),
      start: googleTime.optional(),
      end: googleTime.optional(),
      originalStartTime: googleTime.optional(),
      attendees: z
        .array(z.object({ self: z.boolean().optional(), responseStatus: z.string().optional() }))
        .optional(),
    }),
  ),
});
const graphDate = z.object({ dateTime: z.string() });
const outlookPage = z.object({
  '@odata.nextLink': z.string().optional(),
  value: z.array(
    z.object({
      iCalUId: z.string(),
      seriesMasterId: z.string().nullish(),
      subject: z.string().nullish(),
      isAllDay: z.boolean(),
      isCancelled: z.boolean(),
      responseStatus: z.object({ response: z.string() }),
      start: graphDate,
      end: graphDate,
    }),
  ),
});
const utc = (time: string) => Date.parse(/(Z|[+-]\d\d:\d\d)$/i.test(time) ? time : time + 'Z');
// Provider IDs are always a single encoded path segment. Only list responses supply them.
const remoteId = z
  .string()
  .min(1)
  .max(2048)
  .refine((id) => id !== '.' && id !== '..');
const googleList = z.object({
  nextPageToken: z.string().optional(),
  items: z.array(
    z.object({
      id: remoteId,
      summary: z.string(),
      summaryOverride: z.string().optional(),
      primary: z.boolean().optional(),
    }),
  ),
});
const outlookList = z.object({
  '@odata.nextLink': z.string().optional(),
  value: z.array(
    z.object({
      id: remoteId,
      name: z.string(),
      isDefaultCalendar: z.boolean().optional(),
      owner: z.object({ address: z.string().nullish() }).nullish(),
    }),
  ),
});
export class AccessLost extends Error {}
// A 403 can also mean quota exhaustion or a conditional-access challenge.
// Keep cached meetings unless the provider explicitly reports loss of access.
const googleDenied = z.object({
  error: z.object({
    errors: z
      .array(z.object({ reason: z.enum(['forbidden', 'insufficientPermissions', 'notFound']) }))
      .min(1),
  }),
});
const graphDenied = z.object({
  error: z.object({
    code: z.enum([
      'ErrorAccessDenied',
      'AccessDenied',
      'accessDenied',
      'ErrorItemNotFound',
      'itemNotFound',
      'Request_ResourceNotFound',
    ]),
  }),
});
async function readPage(url: URL, next: URL, access: string) {
  // Never forward bearer credentials to another pagination path, host or redirect.
  if (next.origin !== url.origin || next.pathname !== url.pathname || next.username || next.password)
    throw fail();
  const response = await fetch(next, {
    headers: { ...headers, Authorization: 'Bearer ' + access },
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404) throw new AccessLost();
  if (response.status === 403) {
    const denied = url.hostname === 'graph.microsoft.com' ? graphDenied : googleDenied;
    if (denied.safeParse(await response.json().catch(() => null)).success) throw new AccessLost();
  }
  if (!response.ok) throw fail();
  return response.json();
}
export type RemoteCalendar = { id: string; name: string; primary: boolean };
const display = (value: string) =>
  value
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
export async function listCalendars(provider: Provider, access: string) {
  const url = new URL(endpoints[provider].list);
  url.search = new URLSearchParams(
    provider === 'google'
      ? {
          minAccessRole: 'reader',
          maxResults: '250',
          fields: 'nextPageToken,items(id,summary,summaryOverride,primary)',
        }
      : { $select: 'id,name,isDefaultCalendar,owner', $top: '100' },
  ).toString();
  const items: RemoteCalendar[] = [];
  let label = '';
  let next = url;
  for (let page = 0; ; page++) {
    if (page >= 40) throw fail();
    const data = await readPage(url, next, access);
    if (provider === 'google') {
      const result = googleList.parse(data);
      for (const e of result.items) {
        if (e.primary) label = display(e.id);
        items.push({
          id: e.id,
          name: display(e.summaryOverride || e.summary) || 'Calendar',
          primary: !!e.primary,
        });
      }
      if (!result.nextPageToken) break;
      next.searchParams.set('pageToken', result.nextPageToken);
    } else {
      const result = outlookList.parse(data);
      for (const e of result.value) {
        if (e.isDefaultCalendar) label = display(e.owner?.address || e.name);
        items.push({ id: e.id, name: display(e.name) || 'Calendar', primary: !!e.isDefaultCalendar });
      }
      if (!result['@odata.nextLink']) break;
      next = new URL(result['@odata.nextLink']);
    }
  }
  const primary = items.filter((e) => e.primary);
  if (
    !label ||
    primary.length !== 1 ||
    items.length > 10000 ||
    new Set(items.map((e) => e.id)).size !== items.length
  )
    throw fail();
  return { label, identity: digest(primary[0].id), items };
}
export async function fetchCalendar(
  provider: Provider,
  access: string,
  from: number,
  until: number,
  id?: string,
) {
  const segment = id === undefined ? undefined : encodeURIComponent(remoteId.parse(id));
  const url = new URL(
    provider === 'google'
      ? endpoints.google.calendars + (segment ?? 'primary') + '/events'
      : segment
        ? endpoints.outlook.list + '/' + segment + '/calendarView'
        : 'https://graph.microsoft.com/v1.0/me/calendarView',
  );
  const start = new Date(from).toISOString(),
    end = new Date(until).toISOString();
  url.search = new URLSearchParams(
    provider === 'google'
      ? {
          timeMin: start,
          timeMax: end,
          singleEvents: 'true',
          eventTypes: 'default',
          maxResults: '500',
          fields:
            'nextPageToken,items(iCalUID,summary,status,start,end,originalStartTime,attendees(self,responseStatus))',
        }
      : {
          startDateTime: start,
          endDateTime: end,
          $top: '500',
          $select: 'iCalUId,seriesMasterId,subject,start,end,isAllDay,isCancelled,responseStatus',
        },
  ).toString();
  let next = url;
  const batch: Meeting[] = [];
  for (let page = 0; page < 40; page++) {
    const data = await readPage(url, next, access);
    if (provider === 'google') {
      const { items, nextPageToken } = googlePage.parse(data);
      for (const e of items) {
        if (
          e.status === 'cancelled' ||
          !e.start?.dateTime ||
          !e.end?.dateTime ||
          e.attendees?.some((a) => a.self && a.responseStatus === 'declined')
        )
          continue;
        const startTime = Date.parse(e.start.dateTime);
        const endTime = Date.parse(e.end.dateTime);
        if (startTime === endTime) continue;
        batch.push(
          meeting(
            e.iCalUID!,
            e.summary,
            startTime,
            endTime,
            e.originalStartTime?.dateTime ? Date.parse(e.originalStartTime.dateTime) : undefined,
          ),
        );
      }
      if (!nextPageToken) return batch;
      next.searchParams.set('pageToken', nextPageToken);
    } else {
      const result = outlookPage.parse(data);
      for (const e of result.value) {
        if (e.isAllDay || e.isCancelled || e.responseStatus.response === 'declined') continue;
        const startTime = utc(e.start.dateTime);
        const endTime = utc(e.end.dateTime);
        if (startTime === endTime) continue;
        batch.push(
          meeting(
            e.iCalUId,
            e.subject ?? undefined,
            startTime,
            endTime,
            undefined,
            e.seriesMasterId ?? e.iCalUId,
          ),
        );
      }
      if (!result['@odata.nextLink']) return batch;
      next = new URL(result['@odata.nextLink']);
    }
  }
  throw fail();
}

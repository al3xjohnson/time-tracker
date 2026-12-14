import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { z } from 'zod';
import type { Meeting, Provider } from './meetings';

const endpoints = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/calendar.events.readonly',
    events: 'https://www.googleapis.com/calendar/v3/calendars/primary/events',
  },
  outlook: {
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'offline_access https://graph.microsoft.com/Calendars.ReadBasic',
    events: 'https://graph.microsoft.com/v1.0/me/calendarView',
  },
};
export type Client = { provider: Provider; clientId: string; secret?: string };
export type Grant = Client & { refresh: string };
const random = () => randomBytes(32).toString('base64url');
const fail = () => Error('Calendar request failed. Check your connection and account permissions.');
const headers = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
};
const tokens = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional() });
async function exchange(client: Client, fields: Record<string, string>) {
  const body = new URLSearchParams({ ...fields, client_id: client.clientId });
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
      scope: config.scope,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      ...(client.provider === 'google'
        ? { access_type: 'offline', prompt: 'consent' }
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
export async function fetchCalendar(provider: Provider, access: string, from: number, until: number) {
  const endpoint = endpoints[provider].events;
  const url = new URL(endpoint);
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
    // Never forward bearer credentials to a pagination host or redirect.
    if (next.origin !== url.origin || next.pathname !== url.pathname) throw fail();
    const response = await fetch(next, {
      headers: { ...headers, Authorization: 'Bearer ' + access },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw fail();
    const data = await response.json();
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
        batch.push(
          meeting(
            e.iCalUID!,
            e.summary,
            Date.parse(e.start.dateTime),
            Date.parse(e.end.dateTime),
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
        batch.push(
          meeting(
            e.iCalUId,
            e.subject ?? undefined,
            utc(e.start.dateTime),
            utc(e.end.dateTime),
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

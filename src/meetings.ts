import { z } from 'zod';
import { billing, meetingKey } from './model';

export const providers = ['google', 'outlook'] as const;
export type Provider = (typeof providers)[number];
export type Source = Provider | 'ics';
export const sourceNames = { google: 'Google Calendar', outlook: 'Outlook', ics: 'Calendar file' };
export type Meeting = { key: string; series: string; title: string; start: number; end: number };
export type ImportBatch = { events: Meeting[]; remove: string[]; replaceSeries: string[] };
export type Suggestion = Meeting & { source: Source; projectId?: number; later?: number };
export type CalendarSettings = { after: boolean; daily: boolean; time: string };
export type CalendarStatus = {
  settings: CalendarSettings;
  accounts: Partial<Record<Provider, { synced: number; error?: string }>>;
  pending: Suggestion[];
  upcoming: number;
  files: number;
  prompt?: 'after' | 'daily';
};
const provider = z.enum(providers);
const occurrence = { key: meetingKey, start: z.int().nonnegative(), end: z.int().positive() };
export const calendarTask = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('status') }),
  z.strictObject({
    op: z.literal('settings'),
    after: z.boolean(),
    daily: z.boolean(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  }),
  z.strictObject({
    op: z.literal('connect'),
    provider,
    clientId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9._-]{5,256}$/),
    secret: z.string().trim().max(256).optional(),
  }),
  z.strictObject({ op: z.literal('disconnect'), provider }),
  z.strictObject({ op: z.literal('sync'), provider }),
  z.strictObject({ op: z.literal('import'), email: z.string().trim().max(320).optional() }),
  z.strictObject({ op: z.literal('clearFiles') }),
  z.strictObject({ op: z.literal('check'), from: z.int().nonnegative(), to: z.int().positive() }),
  z.strictObject({ op: z.literal('skip'), ...occurrence }),
  z.strictObject({ op: z.literal('later'), ...occurrence }),
  z.strictObject({
    op: z.literal('log'),
    ...occurrence,
    revision: z.int().nonnegative(),
    projectId: z.int().positive(),
    note: z.string().max(500),
    from: z.int().nonnegative(),
    to: z.int().positive(),
    billing,
    confirmOverlap: z.boolean(),
  }),
]);
export type CalendarTask = z.infer<typeof calendarTask>;
export type CalendarReply = {
  overlaps?: number[];
  status?: CalendarStatus;
  error?: string;
  message?: string;
};

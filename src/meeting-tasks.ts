import * as z from 'zod';
import { providers } from './meetings';
import { meetingKey } from './validation';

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
  // Built-in sign-in accepts no client overrides. Custom registration is
  // a separate, explicit action under Advanced.
  z.strictObject({ op: z.literal('signIn'), provider, shared: z.boolean().optional() }),
  z.strictObject({
    op: z.literal('connect'),
    provider,
    shared: z.boolean().optional(),
    clientId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9._-]{5,256}$/),
    secret: z.string().trim().max(256).optional(),
  }),
  z.strictObject({ op: z.literal('addAccount'), accountId: z.uuid(), shared: z.boolean().optional() }),
  z.strictObject({ op: z.literal('reconnect'), accountId: z.uuid(), shared: z.boolean().optional() }),
  z.strictObject({ op: z.literal('disconnect'), accountId: z.uuid() }),
  z.strictObject({ op: z.literal('sync'), accountId: z.uuid() }),
  z.strictObject({
    op: z.literal('select'),
    accountId: z.uuid(),
    calendars: z
      .array(
        z.strictObject({
          id: z.uuid(),
          enabled: z.boolean(),
          projectId: z.int().positive().optional(),
        }),
      )
      .max(10000),
  }),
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
    // False records zero billable minutes. True follows the project's billing terms.
    billable: z.boolean(),
    confirmOverlap: z.boolean(),
  }),
]);
export type CalendarTask = z.infer<typeof calendarTask>;

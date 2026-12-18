export type { CalendarTask } from './meeting-tasks';

export const providers = ['google', 'outlook'] as const;
export type Provider = (typeof providers)[number];
export type Source = Provider | 'ics';
export const sourceNames = { google: 'Google Calendar', outlook: 'Outlook', ics: 'Calendar file' };
export type Meeting = { key: string; series: string; title: string; start: number; end: number };
export type ImportBatch = { events: Meeting[]; remove: string[]; replaceSeries: string[] };
export type Suggestion = Meeting & {
  source: Source;
  calendars?: string[];
  conflictingDefaults?: boolean;
  projectId?: number;
  later?: number;
};
export type CalendarSettings = { after: boolean; daily: boolean; time: string };
export type LinkedCalendar = {
  id: string;
  name: string;
  primary: boolean;
  enabled: boolean;
  projectId?: number;
  synced: number;
  error?: string;
};
export type CalendarAccount = {
  id: string;
  provider: Provider;
  label: string;
  legacy: boolean;
  shared: boolean;
  calendars: LinkedCalendar[];
  error?: string;
};
export type CalendarStatus = {
  configured: Provider[];
  settings: CalendarSettings;
  accounts: CalendarAccount[];
  pending: Suggestion[];
  upcoming: number;
  files: number;
  prompt?: { kind: 'after'; key: string } | { kind: 'daily' };
};
export type CalendarReply = {
  accountId?: string;
  overlaps?: number[];
  status?: CalendarStatus;
  error?: string;
  message?: string;
};

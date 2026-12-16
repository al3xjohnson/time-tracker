import { z } from 'zod';
import type { BillingQuery, BillingReport } from './billing-report';
import type { AlertDelivery, BudgetUpdate } from './budget';
import { billingActions, billingChangeSchema, overrideSchema, type BillingData } from './billing-model';

export type Project = {
  id: number;
  name: string;
  color: number;
  icon: number;
  pinned: boolean;
  archived: boolean;
};
export type Entry = {
  id: number;
  projectId: number;
  start: number;
  end: number | null;
  note: string;
  billableMinutes?: number;
};
export type Settings = {
  seconds: boolean;
  sundayStart: boolean;
  shortcuts: boolean;
};
export type Data = {
  projects: Project[];
  entries: Entry[];
  settings: Settings;
  since?: number;
  billing?: BillingData;
};
export type ClientAccess = 'read' | 'ask' | 'routine';
export const assistants = {
  grok: 'Grok Bot',
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  other: 'Other assistant',
} as const;
export type Assistant = keyof typeof assistants;
export type Client = {
  id: number;
  name: string;
  assistant?: Assistant;
  access: ClientAccess;
  connected?: boolean;
};
const resumeOverlap = z.enum(['recorded', 'running']);
export type Activity = {
  overlap?: z.infer<typeof resumeOverlap>;
  id: number;
  at: number;
  source: string;
  op: 'start' | 'stop' | 'create' | 'add' | 'edit' | 'delete';
  project: string;
  start: number | null;
  end: number | null;
  automatic: boolean;
  undone: boolean;
  canUndo: boolean;
};
export type Source = 'Local MCP' | 'Desktop helper';
export type Proposal = {
  id: string;
  source: string;
  expires: number;
} & (
  | { op: 'start' | 'stop'; projectId: number }
  | { op: 'create'; name: string }
  | { op: 'add'; projectId: number; start: number; end: number; overlap: boolean }
  | {
      op: 'edit' | 'delete';
      projectId: number;
      entryId: number;
      start: number;
      end: number;
      previousEnd: number;
    }
  | { op: 'import' }
  | { op: 'export' }
);
export type State = Data & {
  revision: number;
  pending: Proposal | null;
  clients?: Client[];
  activity?: Activity[];
};
export type StateUpdate = State | (Pick<State, 'revision' | 'pending' | 'activity'> & { changed: Entry[] });
// The main process and both windows apply the same committed timer rows.
export function mergeTimers(entries: Entry[], changed: Entry[]) {
  if (!changed.length) return entries;
  const ids = new Set(changed.map((e) => e.id));
  return [...changed, ...entries.filter((e) => !ids.has(e.id))].sort(
    (a, b) => b.start - a.start || b.id - a.id,
  );
}
export function receiveUpdate(state: State, update: StateUpdate): State | undefined {
  if (update.revision <= state.revision) return state;
  if (!('changed' in update)) return update;
  if (update.revision !== state.revision + 1) return undefined;
  const { revision, pending, changed } = update;
  return {
    ...state,
    revision,
    pending,
    ...(update.activity ? { activity: update.activity } : {}),
    entries: mergeTimers(state.entries, changed),
  };
}
export type Theme = 'system' | 'light' | 'dark';
export type Setup = {
  existingProfile?: boolean;
  login?: boolean;
  installed?: boolean;
  moveToApplications?: boolean;
  theme: Theme;
  path: string;
};
export type BackupKind = 'auto' | 'manual' | 'safety' | 'import' | 'upgrade';
export type BackupItem = { file: string; created: number; kind: BackupKind; size: number };
export type CopyStatus = { folder: string; cleanup: boolean; copiedAt?: number; warning: string };
export type BackupStatus = { items: BackupItem[]; warning: string; destination?: CopyStatus };
export type RestorePreview = {
  token: string;
  created: number;
  projects: number;
  sessions: number;
  running: string[];
  revision: number;
};
export type BackupTask =
  | { kind: 'list' | 'create' | 'folder' | 'browse' | 'chooseDestination' | 'stopCopies' }
  | { kind: 'preview' | 'delete'; file: string }
  | { kind: 'restore'; token: string; resume: boolean };
export type BackupReply = {
  transfer?: TransferCounts;
  status?: BackupStatus;
  preview?: RestorePreview;
  error?: string;
  restored?: boolean;
};
export type TransferCounts = { projects: number; sessions: number; skipped: number };
export type TransferResult = { counts?: TransferCounts; error?: string; canceled?: boolean };
export type UpdateStatus = {
  current: string;
  latest?: string;
  manualDownload?: boolean;
  restartFailed?: boolean;
  error?: string;
  progress?: number;
  stage: 'idle' | 'checking' | 'current' | 'ready' | 'downloading' | 'installing' | 'restarting' | 'error';
};
export type Bridge = {
  billingReport: (query: BillingQuery, revision: number) => Promise<BillingReport>;
  billingCsv: (query: BillingQuery & { trackingOnly: boolean }, revision: number) => Promise<TransferResult>;
  budgets: () => Promise<BudgetUpdate | undefined>;
  testBudgetAlert: () => Promise<AlertDelivery>;
  onBudgets: (listener: (update: BudgetUpdate) => void) => () => void;
  updates: (op: 'status' | 'check' | 'install' | 'releases') => Promise<UpdateStatus>;
  onUpdate: (listener: (status: UpdateStatus) => void) => () => void;
  transfer: (op: 'import' | 'export') => Promise<TransferResult>;
  get: () => Promise<State>;
  history: (day: number, revision: number) => Promise<Entry[]>;
  editBounds: (
    projectId: number,
    entryId: number,
    start: number,
    end: number,
    revision: number,
  ) => Promise<{ earliest: number; latest: number }>;
  setup: () => Promise<Setup>;
  openDataFolder: () => Promise<boolean>;
  setLogin: (enabled: boolean) => Promise<boolean>;
  moveToApplications: () => Promise<boolean>;
  setTheme: (theme: Theme) => Promise<void>;
  checkHelper: (client: number) => Promise<void>;
  backup: (task: BackupTask) => Promise<BackupReply>;
  onBackup: (listener: (status: BackupStatus) => void) => () => void;
  dispatch: (revision: number, action: Action) => Promise<{ error?: string }>;
  subscribe: (listener: (update: StateUpdate) => void) => () => void;
  show: (view: string) => void;
  onShow: (listener: (view: string) => void) => () => void;
  copy: (key: 'mcp' | 'helper' | 'prompt' | 'skill', client: number) => Promise<void>;
  hide: () => void;
  quit: () => void;
};
const id = z.number().int().positive();
const mode = z.enum(['parallel', 'switch']).optional();
const instant = z.number().int().nonnegative().max(8640000000000000);
export const projectFields = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((n) => !/\p{Cc}/u.test(n)),
  color: z.number().int().min(0).max(6),
  icon: z.number().int().min(0).max(7),
  pinned: z.boolean(),
};
const clientAccess = z.enum(['read', 'ask', 'routine']);
export const schema = z.discriminatedUnion('kind', [
  ...billingActions,
  z.strictObject({
    kind: z.literal('connect'),
    access: clientAccess.optional(),
    name: projectFields.name,
    assistant: z.enum(Object.keys(assistants) as Assistant[]).optional(),
  }),
  z.strictObject({ kind: z.literal('permission'), id, access: clientAccess }),
  z.strictObject({ kind: z.literal('disconnect'), id }),
  z.strictObject({ kind: z.literal('disconnectAll') }),
  z.strictObject({ kind: z.literal('undoAutomatic'), id, overlap: resumeOverlap.optional() }),
  z.strictObject({
    kind: z.literal('create'),
    ...projectFields,
    start: z.boolean(),
    mode,
    billing: billingChangeSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal('update'),
    id,
    ...projectFields,
    billing: billingChangeSchema.optional(),
  }),
  z.strictObject({ kind: z.literal('archive'), id, archived: z.boolean() }),
  z.strictObject({ kind: z.literal('start'), id, mode }),
  z.strictObject({ kind: z.literal('stop'), id }),
  z.strictObject({ kind: z.literal('stopAll') }),
  z.strictObject({
    kind: z.literal('save'),
    id: id.optional(),
    projectId: id,
    start: instant,
    end: z.union([instant, z.literal('now')]).nullable(),
    note: z.string().trim().max(500),
    billableMinutes: overrideSchema.nullable().optional(),
  }),
  z.strictObject({ kind: z.literal('delete'), id }),
  z.strictObject({
    kind: z.literal('settings'),
    key: z.enum(['seconds', 'sundayStart', 'shortcuts']),
    value: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('answer'),
    request: z.string(),
    decision: z.enum(['deny', 'allow', 'parallel', 'switch']),
  }),
]);
export type Action = z.infer<typeof schema>;
export type StartAction = Extract<Action, { kind: 'create' | 'start' }>;
export type Choice = 'parallel' | 'switch';
export const timeFields = {
  date: z.iso.date(),
  minutes: z.number().int().positive().max(1500),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
};
export const toolSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('projects') }),
  z.strictObject({ op: z.literal('status') }),
  z.strictObject({ op: z.literal('check') }),
  z.strictObject({ op: z.literal('ping') }),
  z.strictObject({ op: z.literal('report'), period: z.enum(['today', 'week']) }),
  z.strictObject({ op: z.literal('start'), id }),
  z.strictObject({ op: z.literal('stop'), id }),
  z.strictObject({ op: z.literal('add'), id, ...timeFields }),
  z.strictObject({ op: z.literal('edit'), entryId: id, minutes: timeFields.minutes }),
  z.strictObject({ op: z.literal('delete'), entryId: id }),
  z.strictObject({ op: z.literal('create'), name: projectFields.name }),
  z.strictObject({ op: z.literal('import') }),
  z.strictObject({ op: z.literal('export') }),
]);
export type Tool = z.infer<typeof toolSchema>;
// Match SQLite ASCII NOCASE folding for project name uniqueness.
export function projectKey(name: string) {
  return name.replace(/[A-Z]/g, (c) => c.toLowerCase());
}
export function ordered(projects: Project[]) {
  return projects
    .filter((p) => !p.archived)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.id - b.id);
}
export function dayStart(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
export function addDays(t: number, n: number) {
  const d = new Date(t);
  const midnight = t === dayStart(t);
  d.setDate(d.getDate() + n);
  return midnight ? dayStart(d.getTime()) : d.getTime();
}
export function weekStart(t: number, sundayStart = false) {
  const weekday = new Date(t).getDay();
  return dayStart(addDays(t, -(sundayStart ? weekday : (weekday + 6) % 7)));
}
export function summary(entries: Entry[], from: number, to: number, now: number) {
  const totals = new Map<number, number>();
  const counts = new Map<number, number>();
  let elapsed = 0,
    total = 0,
    edge = from;
  for (const e of entries
    .filter((e) => e.start < to && (e.end ?? now) > from)
    .sort((a, b) => a.start - b.start)) {
    const left = Math.max(from, e.start),
      right = Math.min(to, e.end ?? now);
    if (right <= left) continue;
    const span = right - left;
    total += span;
    elapsed += Math.max(0, right - Math.max(edge, left));
    edge = Math.max(edge, right);
    totals.set(e.projectId, (totals.get(e.projectId) ?? 0) + span);
    counts.set(e.projectId, (counts.get(e.projectId) ?? 0) + 1);
  }
  return { total, elapsed, totals, counts };
}

// Wall time, individual timers and cumulative totals can roll over at different moments.
// Each project has at most one running entry. Concurrent project hours advance faster.
export function nextMinuteDelay(entries: Entry[], from: number, now: number) {
  const untilMinute = (value: number, rate = 1) => Math.ceil((60000 - (value % 60000)) / rate);
  const data = summary(entries, from, now, now);
  let delay = untilMinute(now);
  let count = 0;
  for (const e of entries) {
    if (e.end !== null) continue;
    const start = Math.max(e.start, from);
    if (start >= now) {
      // Let a new timer contribute to the summary as soon as it has positive duration.
      delay = Math.min(delay, start - now + 1);
      continue;
    }
    count++;
    // This open entry has positive duration in the same window used by summary().
    delay = Math.min(delay, untilMinute(now - start), untilMinute(data.totals.get(e.projectId)!));
  }
  if (count) delay = Math.min(delay, untilMinute(data.elapsed), untilMinute(data.total, count));
  if (count > 1) delay = Math.min(delay, untilMinute(data.total - data.elapsed, count - 1));
  return delay;
}

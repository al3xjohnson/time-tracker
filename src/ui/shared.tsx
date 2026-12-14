import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import {
  Layers,
  Trophy,
  Blocks,
  Server,
  Inbox,
  Folder,
  CodeXml,
  BriefcaseBusiness,
  Play,
  Square,
  Plus,
  ChevronLeft,
  ChevronRight,
  Timer,
  History,
  ChartNoAxesColumn,
  Settings2,
  Cable,
  CalendarRange,
} from 'lucide-react';
import {
  type Entry,
  type Project,
  type Bridge,
  type State,
  type UpdateStatus,
  type Action,
  type Setup,
  dayStart,
  weekStart,
  addDays,
  summary,
} from '../model';
declare global {
  interface Window {
    tandem: Bridge;
  }
}
export const api = window.tandem;
export const compact = location.hash === '#tray';
export const pages = {
  timers: ['Timers', Timer],
  day: ['Day view', CalendarRange],
  history: ['History', History],
  reports: ['Reports', ChartNoAxesColumn],
  projects: ['Projects', Folder],
  bot: ['Grok Bot & MCP', Cable],
  settings: ['Settings', Settings2],
} as const;
export type Page = keyof typeof pages;
export type Editor =
  | { kind: 'project'; project?: Project }
  | { kind: 'session'; entry?: Entry; projectId?: number; date: number }
  | { kind: 'stopAll' }
  | { kind: 'delete'; id: number };
export type UI = {
  update?: UpdateStatus;
  weekly: boolean;
  setWeekly: (value: boolean) => void;
  state: State;
  now: number;
  setup: Setup;
  page: Page;
  date: number;
  setDate: (n: number) => void;
  go: (p: Page) => void;
  open: (m: Editor) => void;
  toggle: (p: Project) => void;
  act: (a: Action) => void;
};
export const colors = [
  ['Iris', '#5852d9', '#afa9ff'],
  ['Tangerine', '#d65e1c', '#ff9e68'],
  ['Lagoon', '#008575', '#5cdbc3'],
  ['Sky', '#2673c2', '#82beff'],
  ['Berry', '#b43e79', '#f5a5cd'],
  ['Moss', '#56841b', '#afdd72'],
  ['Slate', '#606c82', '#b2bfd3'],
];
export const symbols = [Layers, Trophy, Blocks, Server, Inbox, Folder, CodeXml, BriefcaseBusiness];
export const symbolNames = ['Layers', 'Trophy', 'Blocks', 'Server', 'Inbox', 'Folder', 'Code', 'Briefcase'];
export const style = (color: number) =>
  ({ '--light': colors[color][1], '--dark': colors[color][2] }) as CSSProperties;
export const pad = (n: number) => String(n).padStart(2, '0');
export function duration(ms: number, seconds = true) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, ...(seconds ? [t % 60] : [])].map(pad).join(':');
}
export const span = (ms: number) =>
  ms > 0 && ms < 60000 ? '< 1m' : Math.floor(ms / 3600000) + 'h ' + pad(Math.floor(ms / 60000) % 60) + 'm';
const clockFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
export const clock = (ms: number) => clockFormat.format(ms);
export const dateLabel = (t: number, short = false) =>
  new Date(t).toLocaleDateString(undefined, {
    weekday: short ? 'short' : 'long',
    month: short ? 'short' : 'long',
    day: 'numeric',
    year: new Date().getFullYear() === new Date(t).getFullYear() ? undefined : 'numeric',
  });
export const local = (ms: number) => {
  const d = new Date(ms);
  return (
    d.getFullYear() +
    '-' +
    pad(d.getMonth() + 1) +
    '-' +
    pad(d.getDate()) +
    'T' +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes()) +
    ':' +
    pad(d.getSeconds())
  );
};
const indexes = new WeakMap<
  Entry[],
  { running: Entry[]; active: Map<number, Entry>; stopped: Map<number, Entry> }
>();
function index({ entries }: State) {
  let cached = indexes.get(entries);
  if (!cached) {
    const active = new Map<number, Entry>(),
      stopped = new Map<number, Entry>();
    for (const e of entries) {
      if (e.end === null) active.set(e.projectId, e);
      else if (!stopped.has(e.projectId)) stopped.set(e.projectId, e);
    }
    cached = { running: [...active.values()], active, stopped };
    indexes.set(entries, cached);
  }
  return cached;
}
export const live = (state: State, p: Project) => index(state).active.get(p.id);
export const running = (state: State) => index(state).running;
export const lastStop = (state: State, id: number) => index(state).stopped.get(id)?.end;
export function Brand() {
  return (
    <div className="brand">
      <span className="mark" />
      <b>Tandem</b>
    </div>
  );
}
export function Tile({ p }: { p: Project }) {
  const I = symbols[p.icon];
  return (
    <span className="tile">
      <I />
    </span>
  );
}
export function Name({
  p,
  sub,
  onClick,
  simple = false,
}: {
  p: Project;
  sub?: ReactNode;
  onClick: () => void;
  simple?: boolean;
}) {
  return (
    <button title={'Edit ' + p.name} className="name" onClick={onClick}>
      {simple ? <span className="dot" /> : <Tile p={p} />}
      <span className="stack">
        <span className="cut">{p.name}</span>
        {sub && <small className="cut">{sub}</small>}
      </span>
    </button>
  );
}
export function Heading({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="heading">
      <div className="stack">
        <h1>{title}</h1>
        {sub && <span className="sub">{sub}</span>}
      </div>
      <div className="right">{children}</div>
    </div>
  );
}
export function NewProject({ ui }: { ui: UI }) {
  return (
    <button className="outline" onClick={() => ui.open({ kind: 'project' })}>
      <Plus />
      New project
    </button>
  );
}
export function AddTime({ ui, link = false }: { ui: UI; link?: boolean }) {
  if (!ui.state.projects.some((p) => !p.archived)) return null;
  return (
    <button
      className={link ? 'loc tlink' : 'primary'}
      onClick={() => ui.open({ kind: 'session', date: ui.date })}
    >
      <Plus />
      Add time
    </button>
  );
}
export function Picker({ ui, weekly = false }: { ui: UI; weekly?: boolean }) {
  const today = dayStart(ui.now);
  const first = weekly ? weekStart(ui.date) : ui.date;
  const current = first === (weekly ? weekStart(today) : today);
  const days = weekly ? 7 : 1;
  const period = weekly ? 'week' : 'day';
  return (
    <div className="row picker">
      <button
        className="iconbutton"
        title={'Previous ' + period}
        onClick={() => ui.setDate(addDays(ui.date, -days))}
      >
        <ChevronLeft />
      </button>
      <label className="datelabel">
        {weekly
          ? dateLabel(first, true) + ' – ' + dateLabel(addDays(first, 6), true)
          : dateLabel(ui.date, true)}
        <input
          aria-label={weekly ? 'Choose a day in the week' : 'Choose day'}
          type="date"
          value={local(ui.date).slice(0, 10)}
          max={local(today).slice(0, 10)}
          onChange={(e) => {
            const t = Date.parse(e.target.value + 'T00:00');
            if (Number.isFinite(t) && t <= today) ui.setDate(t);
          }}
        />
      </label>
      <button
        className="iconbutton"
        disabled={current}
        title={'Next ' + period}
        onClick={() => ui.setDate(Math.min(today, addDays(ui.date, days)))}
      >
        <ChevronRight />
      </button>
      {!current && (
        <button className="ghost" onClick={() => ui.setDate(today)}>
          {weekly ? 'This week' : 'Today'}
        </button>
      )}
    </div>
  );
}
export function TimerButton({ ui, p }: { ui: UI; p: Project }) {
  const active = live(ui.state, p);
  return (
    <button
      aria-label={(active ? 'Stop ' : 'Start ') + p.name}
      className={'action ' + (active ? 'stop' : 'start')}
      onClick={() => ui.toggle(p)}
    >
      {active ? (
        <>
          <Square />
          Stop
        </>
      ) : (
        <>
          <Play />
          Start
        </>
      )}
    </button>
  );
}
export function Running({ ui }: { ui: UI }) {
  const n = running(ui.state).length;
  return (
    <div className="row">
      <span className={'runinfo ' + (!n ? 'idle' : '')}>
        {n ? (
          <>
            <span className="dot" />
            {n} running
          </>
        ) : (
          'No timers running'
        )}
      </span>
      {n > 0 && (
        <>
          <span className="tinyline" />
          <button className="allstop" onClick={() => ui.open({ kind: 'stopAll' })}>
            <Square />
            Stop all
          </button>
        </>
      )}
    </div>
  );
}
export function Stats({ data, exact = false }: { data: ReturnType<typeof summary>; exact?: boolean }) {
  const format = exact ? duration : span;
  return (
    <div className="row">
      <div className="stat">
        <strong>{format(data.elapsed)}</strong>
        <small>Elapsed</small>
      </div>
      <div className="stat">
        <strong>{format(data.total)}</strong>
        <small>Project total</small>
      </div>
    </div>
  );
}
export function Strip({ ui, data }: { ui: UI; data: ReturnType<typeof summary> }) {
  return (
    <div className="strip split">
      {ui.state.projects.map((p) => {
        const amount = data.totals.get(p.id);
        return amount ? (
          <div
            key={p.id}
            title={p.name + ' · ' + duration(amount)}
            className="project slice"
            style={{ ...style(p.color), flex: amount }}
          />
        ) : null;
      })}
    </div>
  );
}
export function useClock(live: boolean) {
  const [, setTime] = useState(0);
  useEffect(() => {
    const tick = () => setTime(Date.now());
    let timer: ReturnType<typeof setTimeout>;
    function visibility() {
      clearTimeout(timer);
      if (!document.hidden) {
        tick();
        timer = setTimeout(visibility, live ? 1000 : 60000 - (Date.now() % 60000));
      }
    }
    visibility();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', tick);
    };
  }, [live]);
  return Date.now();
}

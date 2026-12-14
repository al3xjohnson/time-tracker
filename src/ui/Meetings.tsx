import { useEffect, useState } from 'react';
import { ListClock, ChevronRight, Bell, CalendarCheck, FileUp, X } from 'lucide-react';
import { providers, sourceNames, type Provider, type CalendarTask, type Suggestion } from '../meetings';
import { ordered, dayStart } from '../model';
import { api, Heading, NewProject, AddTime, dateLabel, clock, span, local, type UI } from './shared';
import { readLocal } from '../time-format';
import { Dialog } from './Dialogs';

export function MeetingTabs({ ui }: { ui: UI }) {
  const count = ui.calendar?.pending.length ?? 0;
  return (
    <nav className="meeting-tabs" aria-label="Time entry views">
      {(
        [
          ['history', 'List'],
          ['day', 'Timeline'],
          ['meetings', 'Meeting review'],
        ] as const
      ).map(([page, label]) => (
        <button key={page} aria-current={page === ui.page ? 'page' : undefined} onClick={() => ui.go(page)}>
          {label}
          {page === 'meetings' && count > 0 && <b>{count}</b>}
        </button>
      ))}
    </nav>
  );
}
export function MeetingLink({ ui }: { ui: UI }) {
  const count = ui.calendar?.pending.length ?? 0;
  if (!count || ui.prompt) return null;
  return (
    <div className="meeting-link meeting-callout">
      <span className="meeting-icon">
        <ListClock />
      </span>
      <div className="stack expand">
        <strong>
          {count} {count === 1 ? 'meeting' : 'meetings'} ready for time entry
        </strong>
        <p>
          {ui.page === 'timers'
            ? 'Choose a project and billing status for each meeting you attended.'
            : 'These meetings are separate from logged hours until you confirm them.'}
        </p>
      </div>
      <button className="primary" onClick={() => ui.go('meetings')}>
        Review meetings <ChevronRight />
      </button>
    </div>
  );
}
export function MeetingPrompt({
  ui,
  prompt,
  dismiss,
}: {
  ui: UI;
  prompt: 'after' | 'daily';
  dismiss: () => void;
}) {
  const { pending } = ui.calendar!;
  const e = pending[0];
  return (
    <div className="meeting-link" role="status">
      <Bell />
      <div className="stack expand">
        <strong>{prompt === 'after' ? 'Bill for this meeting?' : 'End-of-day review'}</strong>
        <small className="cut">
          {prompt === 'after' ? e.title + ' · ' + span(e.end - e.start) : pending.length + ' awaiting review'}
        </small>
      </div>
      <button className="primary" onClick={() => ui.go('meetings')}>
        Review
      </button>
      <button className="iconbutton" aria-label="Dismiss reminder" onClick={dismiss}>
        <X />
      </button>
    </div>
  );
}

export function CalendarSettings({ ui }: { ui: UI }) {
  const c = ui.calendar;
  const [modal, setModal] = useState<Provider | 'reminders' | 'ics' | 'clearFiles'>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  async function run(task: CalendarTask) {
    setBusy(true);
    setFeedback('');
    setError('');
    try {
      const result = await api.calendar(task);
      if (result.error) {
        if (task.op === 'connect' && result.status?.accounts[task.provider]) setModal(undefined);
        setError(result.error);
        return;
      }
      setFeedback(result.message ?? '');
      setModal(undefined);
    } catch {
      setError('Could not update calendars. Try again.');
    } finally {
      setBusy(false);
    }
  }
  if (!c) return <p role="alert">Calendar storage unavailable. Reopen Clockstitch to try again.</p>;
  const close = () => {
    setModal(undefined);
    setError('');
  };
  const { settings } = c;
  return (
    <section className="calendar-settings" aria-label="Calendars">
      <div className="spread">
        <h2>Calendars</h2>
        <button className="tlink" onClick={() => ui.go('meetings')}>
          Review meetings ({c.pending.length}) <ChevronRight />
        </button>
      </div>
      <p>Read-only calendars sync every 5 minutes. Meetings need your approval before time is logged.</p>
      {providers.map((provider) => {
        const account = c.accounts[provider];
        return (
          <div className="setting" key={provider}>
            <div className="stack">
              <strong>{sourceNames[provider]}</strong>
              <p>
                {account
                  ? account.error || 'Default calendar · Updated ' + new Date(account.synced).toLocaleString()
                  : 'Connect your default calendar'}
              </p>
            </div>
            <div className="calendar-actions">
              {account ? (
                <>
                  <button disabled={busy} className="outline" onClick={() => run({ op: 'sync', provider })}>
                    Sync now
                  </button>
                  <button
                    disabled={busy}
                    className="ghost"
                    onClick={() => run({ op: 'disconnect', provider })}
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  disabled={busy}
                  className="outline"
                  aria-label={'Connect ' + sourceNames[provider]}
                  onClick={() => setModal(provider)}
                >
                  Connect
                </button>
              )}
            </div>
          </div>
        );
      })}
      <div className="setting">
        <div className="stack">
          <strong>Calendar files</strong>
          <p>Import .ics invitations without an account.</p>
        </div>
        <div className="calendar-actions">
          <button disabled={busy} className="outline" onClick={() => setModal('ics')}>
            <FileUp /> Import .ics
          </button>
          {!!c.files && (
            <button disabled={busy} className="ghost" onClick={() => setModal('clearFiles')}>
              Clear imports
            </button>
          )}
        </div>
      </div>
      <div className="setting">
        <div className="stack">
          <strong>Meeting reminders</strong>
          <p>
            {[settings.after ? 'After each meeting' : '', settings.daily ? 'Daily at ' + settings.time : '']
              .filter(Boolean)
              .join(' · ') || 'Manual review only'}
          </p>
        </div>
        <button disabled={busy} className="outline" onClick={() => setModal('reminders')}>
          <Bell />
          Reminders
        </button>
      </div>
      <p role="status">{busy ? 'Working…' : feedback}</p>
      {!modal && error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {modal && (
        <Dialog
          title={
            modal === 'reminders'
              ? 'Meeting reminders'
              : modal === 'ics'
                ? 'Import calendar file'
                : modal === 'clearFiles'
                  ? 'Clear imported meetings?'
                  : 'Connect ' + sourceNames[modal]
          }
          close={close}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              const data = new FormData(event.currentTarget);
              if (modal === 'reminders')
                void run({
                  op: 'settings',
                  after: data.has('after'),
                  daily: data.has('daily'),
                  time: String(data.get('time')),
                });
              else if (modal === 'ics') void run({ op: 'import', email: String(data.get('email')) });
              else if (modal === 'clearFiles') void run({ op: 'clearFiles' });
              else
                void run({
                  op: 'connect',
                  provider: modal,
                  clientId: String(data.get('clientId')),
                  secret: String(data.get('secret') ?? ''),
                });
            }}
          >
            {modal === 'reminders' ? (
              <>
                <label className="check">
                  <input data-initial type="checkbox" name="after" defaultChecked={settings.after} />
                  Ask after each meeting
                </label>
                <label className="check">
                  <input type="checkbox" name="daily" defaultChecked={settings.daily} />
                  End-of-day review
                </label>
                <label>
                  Review time (local)
                  <input type="time" required name="time" defaultValue={settings.time} />
                </label>
                <p>
                  Reminders run while Clockstitch is open, including in the tray. Missed meetings stay in Time
                  entries.
                </p>
              </>
            ) : modal === 'ics' ? (
              <>
                <p>
                  Choose a local .ics file up to 8 MB. Recurring meetings include the past 30 days and next
                  year. Reimport the file to refresh them.
                </p>
                <label>
                  Your calendar email (optional)
                  <input data-initial type="email" name="email" maxLength={320} />
                </label>
                <p>Used only to exclude invitations you declined when several attendees are listed.</p>
              </>
            ) : modal === 'clearFiles' ? (
              <p>This removes imported invitations from review. Logged time stays in your history.</p>
            ) : (
              <>
                <p>
                  {modal === 'google'
                    ? 'Use a Google Desktop app with the Calendar API enabled.'
                    : 'Use a Microsoft public desktop app with http://localhost as its redirect URI.'}{' '}
                  Approve read-only access in your browser.
                </p>
                <label>
                  Application client ID
                  <input
                    data-initial
                    required
                    minLength={5}
                    maxLength={256}
                    name="clientId"
                    autoComplete="off"
                  />
                </label>
                {modal === 'google' && (
                  <label>
                    Desktop client secret (if issued)
                    <input type="password" maxLength={256} name="secret" autoComplete="off" />
                  </label>
                )}
                <p>
                  Reads meetings from the past 30 days and next 30 days. Disconnect to remove the local
                  connection and cached invitations.
                </p>
              </>
            )}
            {busy && (
              <p role="status">
                Waiting for {modal === 'ics' ? 'file selection' : 'approval in your browser'}…
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="right">
              <button type="button" className="ghost" onClick={close}>
                {busy ? 'Close' : 'Cancel'}
              </button>
              <button className="primary" type="submit" disabled={busy}>
                {modal === 'reminders'
                  ? 'Save reminders'
                  : modal === 'ics'
                    ? 'Choose file'
                    : modal === 'clearFiles'
                      ? 'Clear imports'
                      : 'Continue in browser'}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
const when = (e: Suggestion) =>
  dateLabel(e.start, true) +
  ' · ' +
  clock(e.start) +
  ' – ' +
  (dayStart(e.start) !== dayStart(e.end) ? dateLabel(e.end, true) + ' ' : '') +
  clock(e.end);
export function MeetingReview({ ui }: { ui: UI }) {
  const [selection, select] = useState('');
  const [message, setMessage] = useState('');
  const c = ui.calendar;
  const now = Date.now();
  const events = [...(c?.pending ?? [])].sort(
    (a, b) => Number((a.later ?? 0) > now) - Number((b.later ?? 0) > now),
  );
  const current = events.find((e) => e.key === selection) ?? events[0];
  // A background sync must not replace the draft currently being edited.
  const currentKey = current?.key;
  useEffect(() => {
    if (currentKey && currentKey !== selection) select(currentKey);
  }, [currentKey, selection]);
  return (
    <>
      <Heading title="Time entries" sub={events.length + ' to review · ' + (c?.upcoming ?? 0) + ' upcoming'}>
        <NewProject ui={ui} />
        <AddTime ui={ui} />
      </Heading>
      <MeetingTabs ui={ui} />
      <div role="status" className="meeting-result">
        {message}
      </div>
      {c && Object.values(c.accounts).some((a) => a?.error) && (
        <p role="alert">Sync failed. Check Integrations before logging cached meetings.</p>
      )}
      {current ? (
        <div className="meeting-grid">
          <div className="meeting-list" role="group" aria-label="Meetings to review">
            {events.map((e) => (
              <button
                key={e.key}
                aria-pressed={current.key === e.key}
                onClick={() => {
                  select(e.key);
                  setMessage('');
                }}
              >
                <strong className="cut">{e.title}</strong>
                <small>{when(e)}</small>
                <small>
                  {(e.later ?? 0) > now ? 'Deferred until ' + clock(e.later!) : sourceNames[e.source]} ·{' '}
                  {span(e.end - e.start)}
                </small>
              </button>
            ))}
          </div>
          <MeetingForm
            key={[current.key, current.start, current.end, current.title].join('/')}
            ui={ui}
            e={current}
            done={(text) => {
              setMessage(text);
              select('');
            }}
          />
        </div>
      ) : (
        <div className="meeting-done">
          <CalendarCheck />
          <h2>All caught up</h2>
          <p>Meetings appear here after they end.</p>
          <button className="primary" onClick={() => ui.go('history')}>
            View logged time
          </button>
          <button className="outline" onClick={() => ui.go('bot')}>
            Manage calendars
          </button>
        </div>
      )}
    </>
  );
}
function MeetingForm({ ui, e, done }: { ui: UI; e: Suggestion; done: (message: string) => void }) {
  const projects = ordered(ui.state.projects);
  const [project, setProject] = useState(
    projects.find((p) => p.id === e.projectId)?.id ?? (projects.length === 1 ? projects[0].id : 0),
  );
  const [start, setStart] = useState(local(e.start));
  const [minutes, setMinutes] = useState(String(Math.max(1, Math.round((e.end - e.start) / 60000))));
  const [note, setNote] = useState(e.title);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [overlap, setOverlap] = useState<{ range: string; ids: number[] }>();
  const [confirmed, confirm] = useState('');
  const from = readLocal(start, e.start),
    to = from + Number(minutes) * 60000;
  const valid =
    Number.isSafeInteger(from) &&
    from >= 0 &&
    Number.isSafeInteger(to) &&
    to > from &&
    to <= Date.now() &&
    Number.isInteger(Number(minutes));
  const range = [from, to, ui.state.revision].join('/');
  useEffect(() => {
    if (!valid) return;
    let active = true;
    void api.calendar({ op: 'check', from, to }).then((result) => {
      if (active && result.overlaps) setOverlap({ range, ids: result.overlaps });
      else if (active) setError('Could not check existing time.');
    });
    return () => {
      active = false;
    };
  }, [from, to, valid, range]);
  const ids = overlap?.range === range ? overlap.ids : [];
  const conflict = ids.includes(project);
  const canLog =
    valid &&
    !!projects.find((p) => p.id === project) &&
    overlap?.range === range &&
    !conflict &&
    (!ids.length || confirmed === range);
  async function review(choice: 'skip' | 'later' | 'billable' | 'non-billable') {
    if (busy) return;
    setBusy(true);
    setError('');
    const base = { key: e.key, start: e.start, end: e.end };
    try {
      const result = await api.calendar(
        choice === 'skip' || choice === 'later'
          ? { ...base, op: choice }
          : {
              ...base,
              op: 'log',
              from,
              to,
              revision: ui.state.revision,
              projectId: project,
              note,
              billing: choice,
              confirmOverlap: confirmed === range,
            },
      );
      if (result.error) setError(result.error);
      else
        done(
          choice === 'skip'
            ? 'Meeting skipped.'
            : choice === 'later'
              ? 'Reminder set for 15 minutes from now.'
              : span(to - from) + ' logged as ' + choice + '.',
        );
    } catch {
      setError('Could not save this meeting. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="meeting-form" aria-label="Meeting details">
      <div className="stack">
        <small>{sourceNames[e.source]}</small>
        <h2>{e.title}</h2>
        <p>{when(e)}</p>
      </div>
      {projects.length ? (
        <>
          <label>
            Project
            <select
              value={project}
              onChange={(ev) => {
                setProject(Number(ev.target.value));
                confirm('');
              }}
            >
              <option value={0} disabled>
                Choose project
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="meeting-duration">
            <label>
              Start
              <input
                type="datetime-local"
                step={1}
                value={start}
                onChange={(ev) => setStart(ev.target.value)}
              />
            </label>
            <label>
              Minutes
              <input type="number" min={1} value={minutes} onChange={(ev) => setMinutes(ev.target.value)} />
            </label>
          </div>
          <label>
            Time entry note
            <input value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={500} />
          </label>
          {!valid ? (
            <p role="alert">Choose a valid start and a whole number of minutes ending in the past.</p>
          ) : (
            !!ids.length && (
              <div className="meeting-overlap">
                <strong>Already tracking time</strong>
                <p>
                  {ui.state.projects
                    .filter((p) => ids.includes(p.id))
                    .map((p) => p.name)
                    .join(', ')}
                </p>
                {conflict ? (
                  <p>Skip this meeting or adjust its time to avoid counting it twice.</p>
                ) : (
                  <label className="accept-overlap">
                    <input
                      type="checkbox"
                      checked={confirmed === range}
                      onChange={(ev) => confirm(ev.target.checked ? range : '')}
                    />
                    Count overlapping project time
                  </label>
                )}
              </div>
            )
          )}
        </>
      ) : (
        <div>
          <p>Create a project before logging a meeting.</p>
          <button className="outline" onClick={() => ui.open({ kind: 'project' })}>
            New project
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="stack">
        {!!projects.length && (
          <div className="calendar-actions">
            <button className="primary" disabled={busy || !canLog} onClick={() => review('billable')}>
              Bill time
            </button>
            <button className="outline" disabled={busy || !canLog} onClick={() => review('non-billable')}>
              Log as non-billable
            </button>
          </div>
        )}
        <div className="calendar-actions">
          <button className="ghost" disabled={busy} onClick={() => review('later')}>
            Remind in 15 min
          </button>
          <button className="ghost" disabled={busy} onClick={() => review('skip')}>
            Skip meeting
          </button>
        </div>
      </div>
    </section>
  );
}

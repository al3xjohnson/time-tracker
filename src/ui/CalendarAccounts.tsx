import { useState } from 'react';
import { CalendarDays, ChevronDown, ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { providers, sourceNames, type Provider, type CalendarTask, type CalendarAccount } from '../meetings';
import { ordered } from '../model';
import { api, type UI } from './shared';
import { Dialog } from './Dialogs';

type Panel =
  | { kind: 'add'; provider: Provider }
  | { kind: 'manage'; account: CalendarAccount; fresh?: boolean }
  | { kind: 'disconnect' | 'reconnect'; account: CalendarAccount };
type Actions = {
  show: (panel?: Panel) => void;
  run: (task: CalendarTask) => Promise<void>;
  busy: boolean;
  error: string;
};

function SignIn({
  accounts,
  provider,
  configured,
  existing,
  show,
  run,
  busy,
  error,
}: Actions & {
  provider: Provider;
  accounts: CalendarAccount[];
  configured?: boolean;
  existing?: CalendarAccount;
}) {
  const [advanced, setAdvanced] = useState(false);
  const [registration, setRegistration] = useState(accounts[0]?.id ?? '');
  const issuer = provider === 'google' ? 'Google' : 'Microsoft';
  const standard = !existing && !advanced;
  const unavailable = standard && !configured;
  const title = existing ? 'Reconnect ' + sourceNames[provider] : 'Connect ' + sourceNames[provider];
  return (
    <Dialog title={title} close={() => show()}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || unavailable) return;
          const data = new FormData(event.currentTarget);
          const shared = data.has('shared');
          if (existing) void run({ op: 'reconnect', accountId: existing.id, shared });
          else if (standard) void run({ op: 'signIn', provider, shared });
          else if (registration) void run({ op: 'addAccount', accountId: registration, shared });
          else
            void run({
              op: 'connect',
              provider,
              shared,
              clientId: String(data.get('clientId')),
              secret: data.has('secret') ? String(data.get('secret')) : undefined,
            });
        }}
      >
        {existing && (
          <p>
            {existing.legacy
              ? 'Signing in replaces this older link and clears its cached meetings. Select your calendars again after sign-in. Logged time stays in your history.'
              : 'Sign in again as ' + existing.label + ' to keep your calendar selections.'}
          </p>
        )}
        {unavailable ? (
          <p>
            This build doesn’t include a Clockstitch registration for {issuer}. Use Advanced with your own app
            registration, or import an .ics file instead.
          </p>
        ) : (
          <p>
            Choose your {issuer} account in your browser and allow read-only calendar access. You decide which
            calendars to sync.
          </p>
        )}
        {provider === 'outlook' && !unavailable && (
          <label className="check">
            <input type="checkbox" name="shared" defaultChecked={existing?.shared} />
            Request read access to shared calendars
          </label>
        )}
        {!existing && (
          <button
            type="button"
            className="tlink calendar-advanced"
            disabled={busy}
            data-initial={unavailable || undefined}
            aria-expanded={advanced}
            onClick={() => setAdvanced(!advanced)}
          >
            {advanced ? <ChevronDown /> : <ChevronRight />} Advanced
          </button>
        )}
        {advanced && !!accounts.length && (
          <label>
            Application registration
            <select value={registration} onChange={(e) => setRegistration(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  Use the same app as {a.label}
                </option>
              ))}
              <option value="">Use another application</option>
            </select>
          </label>
        )}
        {advanced && !registration && (
          <>
            <p>
              {provider === 'google'
                ? 'Use a Google Desktop app with the Calendar API enabled.'
                : 'Use a Microsoft public desktop app with http://localhost as its redirect URI.'}
            </p>
            <label>
              Application client ID
              <input required minLength={5} maxLength={256} name="clientId" autoComplete="off" />
            </label>
            {provider === 'google' && (
              <label>
                Desktop client secret (if issued)
                <input type="password" maxLength={256} name="secret" autoComplete="off" />
              </label>
            )}
          </>
        )}
        {busy && <p role="status">Waiting for approval in your browser…</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="right">
          <button className="ghost" type="button" onClick={() => show()}>
            {busy ? 'Close' : 'Cancel'}
          </button>
          {!unavailable && (
            <button className="primary" data-initial disabled={busy}>
              {advanced ? 'Continue in browser' : 'Sign in with ' + issuer}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
function Manage({
  account,
  fresh,
  ui,
  show,
  run,
  busy,
  error,
}: Actions & { account: CalendarAccount; fresh?: boolean; ui: UI }) {
  const projects = ordered(ui.state.projects);
  const [choices, setChoices] = useState(() =>
    account.calendars.map((c) => ({
      id: c.id,
      enabled: fresh ? c.primary : c.enabled,
      projectId: projects.find((p) => p.id === c.projectId)?.id,
    })),
  );
  const [filter, setFilter] = useState('');
  const count = choices.filter((c) => c.enabled).length;
  const query = filter.trim().toLowerCase();
  const matches = (c: CalendarAccount['calendars'][number]) => c.name.toLowerCase().includes(query);
  function update(id: string, patch: Partial<(typeof choices)[number]>) {
    setChoices((old) => old.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  return (
    <Dialog title={fresh ? 'Choose calendars' : 'Manage calendars'} close={() => show()}>
      <form
        className="calendar-picker"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void run({ op: 'select', accountId: account.id, calendars: choices });
        }}
      >
        <div className="stack">
          <strong>
            {sourceNames[account.provider]} · {account.label}
          </strong>
          <p>Sync meetings from the past and next 30 days. You can change the project during review.</p>
          {account.legacy && <p>Reconnect to choose more calendars from this account.</p>}
          {account.provider === 'outlook' && !account.shared && !account.legacy && (
            <p>Reconnect to request access to shared calendars.</p>
          )}
        </div>
        {account.calendars.length > 6 && (
          <input
            type="search"
            data-initial
            aria-label="Find a calendar"
            placeholder="Find a calendar"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        <div>
          <div className="calendar-columns calendar-labels">
            <span aria-live="polite">
              {count} of {choices.length} selected
            </span>
            <span>Default project (optional)</span>
          </div>
          <div className="calendar-options">
            {account.calendars.map((calendar, i) => {
              if (!matches(calendar)) return null;
              const choice = choices[i];
              return (
                <div className="calendar-columns" key={calendar.id}>
                  <div className="stack">
                    <label className="check">
                      <input
                        type="checkbox"
                        data-initial={i === 0 || undefined}
                        checked={choice.enabled}
                        onChange={(e) => update(calendar.id, { enabled: e.target.checked })}
                      />
                      <span>{calendar.name}</span>
                    </label>
                    {calendar.error && <small className="error">{calendar.error}</small>}
                  </div>
                  <select
                    disabled={!choice.enabled}
                    aria-label={'Default project for ' + calendar.name + ' (optional)'}
                    value={choice.projectId ?? ''}
                    onChange={(event) =>
                      update(calendar.id, { projectId: Number(event.target.value) || undefined })
                    }
                  >
                    <option value="">No default project</option>
                    {projects.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
            {!account.calendars.some(matches) && <p>No matching calendars</p>}
          </div>
        </div>
        <p>
          {count
            ? 'Unchecking a calendar removes its meetings from review.'
            : 'No calendars selected. Sync will stay paused for this account.'}{' '}
          Logged time stays in your history.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="spread">
          <div className="calendar-actions">
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={() => show({ kind: 'reconnect', account })}
            >
              Reconnect
            </button>
            <button
              type="button"
              className="ghost disconnect"
              disabled={busy}
              onClick={() => show({ kind: 'disconnect', account })}
            >
              Disconnect
            </button>
          </div>
          <div className="right">
            <button type="button" className="ghost" onClick={() => show()}>
              Cancel
            </button>
            <button className="primary" type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save calendars'}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

export function CalendarConnections({ ui }: { ui: UI }) {
  const [panel, setPanel] = useState<Panel>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const accounts = ui.calendar!.accounts;
  function show(value?: Panel) {
    setPanel(value);
    setError('');
    setMessage('');
  }
  async function run(task: CalendarTask) {
    if (busy) return;
    setBusy('accountId' in task ? task.accountId : 'connect');
    setError('');
    setMessage('');
    try {
      const result = await api.calendar(task);
      if (result.error) {
        setError(result.error);
        return;
      }
      const account = result.status?.accounts.find((a) => a.id === result.accountId);
      if (account)
        show({
          kind: 'manage',
          account,
          fresh: task.op !== 'reconnect' || (panel?.kind === 'reconnect' && panel.account.legacy),
        });
      else {
        show();
        setMessage(result.message ?? '');
      }
    } catch {
      setError('Could not update calendars. Try again.');
    } finally {
      setBusy('');
    }
  }
  const actions = { show, run, busy: !!busy, error };
  return (
    <>
      {providers.map((provider) => {
        const linked = accounts.filter((a) => a.provider === provider);
        const name = sourceNames[provider];
        return (
          <section className="calendar-provider" key={provider} aria-label={name}>
            <div className="spread">
              <h3>
                <CalendarDays />
                {name}
              </h3>
              <button
                disabled={!!busy}
                className={linked.length ? 'tlink' : 'outline'}
                aria-label={linked.length ? 'Add account for ' + name : 'Connect ' + name}
                onClick={() => show({ kind: 'add', provider })}
              >
                <Plus />
                {linked.length ? 'Add account' : 'Connect'}
              </button>
            </div>
            {linked.map((account) => {
              const selected = account.calendars.filter((c) => c.enabled);
              const synced = Math.min(...selected.map((c) => c.synced));
              return (
                <div className="setting account-row" role="group" aria-label={account.label} key={account.id}>
                  <div className="stack">
                    <strong>{account.label}</strong>
                    <p>
                      {selected.length
                        ? (account.calendars.length === 1
                            ? '1 calendar'
                            : selected.length + ' of ' + account.calendars.length + ' calendars') +
                          ' · ' +
                          (synced
                            ? 'Updated ' +
                              new Date(synced).toLocaleString(undefined, {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })
                            : 'Awaiting first sync')
                        : 'Sync paused · Choose calendars to get started'}
                    </p>
                    {account.legacy && <p>Reconnect to choose more calendars.</p>}
                    {account.error && <p className="error">{account.error}</p>}
                  </div>
                  <div className="calendar-actions">
                    <button
                      disabled={!!busy}
                      className="ghost"
                      title="Refresh the calendar list and sync selected calendars"
                      onClick={() => run({ op: 'sync', accountId: account.id })}
                    >
                      <RefreshCw />
                      {busy === account.id && !panel ? 'Syncing…' : 'Sync now'}
                    </button>
                    <button
                      disabled={!!busy}
                      className="outline"
                      onClick={() => show({ kind: 'manage', account })}
                    >
                      Manage calendars
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
      {!panel && (
        <>
          <p role="status">{message}</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      {panel?.kind === 'add' && (
        <SignIn
          {...actions}
          provider={panel.provider}
          configured={ui.calendar!.configured.includes(panel.provider)}
          accounts={accounts.filter((a) => a.provider === panel.provider)}
        />
      )}
      {panel?.kind === 'reconnect' && (
        <SignIn {...actions} provider={panel.account.provider} accounts={[]} existing={panel.account} />
      )}
      {panel?.kind === 'manage' && (
        <Manage {...actions} ui={ui} account={panel.account} fresh={panel.fresh} />
      )}
      {panel?.kind === 'disconnect' && (
        <Dialog warning title="Disconnect account?" close={() => show()}>
          <p>
            Remove {panel.account.label} from Clockstitch? This deletes its saved sign-in and cached meetings
            on this device. Other accounts and logged time stay in place.
          </p>
          <div className="right">
            <button data-initial className="ghost" onClick={() => show()}>
              Cancel
            </button>
            <button
              disabled={!!busy}
              className="primary"
              onClick={() => run({ op: 'disconnect', accountId: panel.account.id })}
            >
              Disconnect account
            </button>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

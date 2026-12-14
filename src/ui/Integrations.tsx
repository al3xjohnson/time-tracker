import { useEffect, useState, type ReactNode } from 'react';
import {
  Check,
  ChevronLeft,
  Copy,
  Plus,
  PlugZap,
  Undo2,
  Link2Off,
  Clock3,
  FolderPlus,
  Play,
  Square,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  assistants,
  projectKey,
  type Assistant,
  type Activity,
  type Client,
  type ClientAccess,
} from '../model';
import { Heading, api, span, type UI } from './shared';
import { Dialog } from './Dialogs';

function CopyButton({
  k,
  client,
  children,
  primary = k === 'prompt' && !!client,
}: {
  primary?: boolean;
  k: 'helper' | 'prompt' | 'mcp' | 'skill';
  client?: number;
  children: ReactNode;
}) {
  const [result, setResult] = useState('');
  return (
    <button
      className={primary ? 'primary' : 'outline'}
      autoFocus={primary && k === 'prompt'}
      aria-live="polite"
      onClick={async () => {
        try {
          await api.copy(k, client);
          setResult('Copied');
        } catch {
          setResult('Copy failed. Try again.');
        }
        setTimeout(() => setResult(''), 2200);
      }}
    >
      {result === 'Copied' ? <Check /> : <Copy />}
      {result || children}
    </button>
  );
}
function GrokSetup({ client, project }: { client: Client; project?: string }) {
  return (
    <div className="assistant-help">
      <h2>{client.connected ? 'Try it in Grok Bot' : 'Finish setup in Grok Bot'}</h2>
      {client.connected ? (
        <>
          <p>
            {client.access === 'read' ? (
              'Ask “How much time did I log this week?” This connection can only read data.'
            ) : project ? (
              <>
                Try asking “Add 30 minutes to {project} for yesterday.” Check the result in{' '}
                <strong>Recent activity</strong>.
              </>
            ) : (
              'Start with “Create a project called Studio.” Then ask “Add 30 minutes to Studio for yesterday.”'
            )}
          </p>
          <p>Grok Bot may still ask to run a command even when Clockstitch allows routine changes.</p>
          <p>
            To reuse the steps, paste this second message into the same chat. It asks Grok Bot to save a
            private skill without your connection details. Your other bots can use that skill too.
          </p>
          <div className="row">
            <CopyButton k="skill" client={client.id} primary>
              Copy skill instructions
            </CopyButton>
          </div>
          <details>
            <summary>Need the setup message again?</summary>
            <p>Paste it in a private chat with the same bot. It uses this computer’s local profile.</p>
            <div className="row">
              <CopyButton k="prompt" client={client.id} primary={false}>
                Copy Grok Bot setup
              </CopyButton>
            </div>
          </details>
        </>
      ) : (
        <>
          <p>
            Open Grok Bot on this computer. Paste the message into a private chat with the bot you want to
            use. Your connection code stays on this computer.
          </p>
          <div className="row">
            <CopyButton k="prompt" client={client.id}>
              Copy Grok Bot setup
            </CopyButton>
          </div>
          <p>
            Review the command and choose <strong>Allow once</strong> to check the connection. Keep
            Clockstitch open. You’ll see “Connected this session” above when it works.
          </p>
        </>
      )}
      <details>
        <summary>Local commands and permissions</summary>
        <p>
          In Grok Bot, go to Settings → Computer → Your computer. Choose <strong>Ask every time</strong> for
          local execution. “Always allow” applies to all your bots.
        </p>
        <p>
          Grok Bot’s command connector runs in the cloud. Use the setup message here to run the included
          helper on this computer. Clockstitch’s permission controls only what the helper can change.
        </p>
      </details>
    </div>
  );
}

function Instructions({ client, project }: { client: Client; project?: string }) {
  const assistant = client.assistant ?? 'other';
  if (assistant === 'grok') return <GrokSetup client={client} project={project} />;
  const cli = assistant !== 'other';
  return (
    <div className="assistant-help">
      <h2>
        {cli
          ? 'Connect with ' + assistants[assistant]
          : client.connected
            ? 'Connection instructions'
            : 'Finish setup in your assistant'}
      </h2>
      {cli ? (
        <p>
          With {assistants[assistant]} installed, run this command in PowerShell on Windows or Terminal on
          Mac. It adds a local MCP server for your user account. Keep the command and your shell history
          private.
        </p>
      ) : (
        <p>
          Copy the instructions and paste them into a private chat with {client.name}. The helper uses this
          connection’s local profile. Share it only with this assistant.
        </p>
      )}
      <div className="row">
        <CopyButton k="prompt" client={client.id}>
          {cli ? 'Copy install command' : 'Copy setup instructions'}
        </CopyButton>
      </div>
      <p>
        {client.connected
          ? 'This assistant has reached Clockstitch. Try asking “How much time did I log this week?”'
          : cli
            ? 'Restart your assistant and ask “Which Clockstitch timers are running?” Look for “Connected this session” above.'
            : 'Your assistant will check which timers are running. Look for “Connected” above to confirm it worked.'}
      </p>
      <details>
        <summary>Can’t connect?</summary>
        <p>
          Keep Clockstitch open and let your assistant run the command on this computer. An assistant that
          runs only in the cloud can’t reach it. If your app offers local MCP servers, use the configuration
          below.
        </p>
      </details>
      <details>
        <summary>Advanced setup with MCP</summary>
        <p>
          Add this configuration to your app’s local MCP servers, keeping any other servers. Restart the app
          and ask “Which timers are running?”
        </p>
        <div className="row">
          <CopyButton k="mcp" client={client.id}>
            Copy MCP config
          </CopyButton>
          <CopyButton k="helper" client={client.id}>
            Copy test command
          </CopyButton>
          <CopyButton k="skill" client={client.id}>
            Copy skill text
          </CopyButton>
        </div>
      </details>
    </div>
  );
}

const verbs = {
  start: 'Started timer',
  stop: 'Stopped timer',
  create: 'Created project',
  add: 'Added time',
  edit: 'Edited time',
  delete: 'Deleted time',
};
const icons = { start: Play, stop: Square, create: FolderPlus, add: Clock3, edit: Pencil, delete: Trash2 };
const stamp = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
function Changes({ ui, activity }: { ui: UI; activity: Activity[] }) {
  const [selection, setSelection] = useState<{ id: number; revision: number }>();
  const timer =
    selection?.revision === ui.state.revision
      ? activity.find((row) => row.id === selection.id && row.canUndo)
      : undefined;
  return (
    <div>
      <p>
        Recent project and time changes. You can undo automatic changes while the affected records are
        unchanged.
      </p>
      {activity.length === 0 && <div className="blank">No assistant changes yet.</div>}
      {activity.map((item) => {
        const Icon = icons[item.op];
        const label =
          item.op === 'add' && item.end !== null && item.start !== null
            ? 'Added ' + span(item.end - item.start)
            : verbs[item.op];
        return (
          <div key={item.id} className="assistant-row">
            <span className="assistant-mark">
              <Icon />
            </span>
            <div className="stack expand">
              <strong>
                {label} · {item.project}
              </strong>
              <small>
                {item.source} · {item.automatic ? 'Automatic' : 'Approved'} · {stamp(item.at)}
              </small>
              {item.op === 'add' && item.start !== null && <small>Time entry for {stamp(item.start)}</small>}
            </div>
            {item.undone ? (
              <small>Undone</small>
            ) : (
              item.canUndo && (
                <button
                  className="outline"
                  aria-label={'Undo ' + label + ' for ' + item.project}
                  onClick={() =>
                    item.op === 'start' || item.op === 'stop'
                      ? setSelection({ id: item.id, revision: ui.state.revision })
                      : ui.act({ kind: 'undoAutomatic', id: item.id })
                  }
                >
                  <Undo2 />
                  Undo
                </button>
              )
            )}
          </div>
        );
      })}
      {timer && (
        <Dialog
          title={
            timer.op === 'start'
              ? 'Discard running time?'
              : timer.overlap
                ? 'Resume with overlap?'
                : 'Resume timer?'
          }
          close={() => setSelection(undefined)}
        >
          <p className="dialogcopy">
            {timer.op === 'start' ? (
              <>
                Undoing this start will remove all time since <b>{timer.project}</b> started at{' '}
                {stamp(timer.at)}.
              </>
            ) : (
              <>
                Resuming <b>{timer.project}</b> will count all time since {stamp(timer.end ?? timer.at)}.
                {timer.overlap === 'running' &&
                  ' Other timers will keep running. Each project will count the shared time.'}
                {timer.overlap === 'recorded' &&
                  ' Another project already has time in this period. Both projects will count the shared time.'}
              </>
            )}
          </p>
          <div className="right">
            <button className="ghost" data-initial onClick={() => setSelection(undefined)}>
              Cancel
            </button>
            <button
              className="primary"
              onClick={async () => {
                await ui.act({ kind: 'undoAutomatic', id: timer.id, overlap: timer.overlap });
                setSelection(undefined);
              }}
            >
              {timer.op === 'start'
                ? 'Discard time'
                : timer.overlap === 'running'
                  ? 'Run together'
                  : timer.overlap === 'recorded'
                    ? 'Count overlap and resume'
                    : 'Resume timer'}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

export function Bot({ ui }: { ui: UI }) {
  const { settings, clients = [], activity = [] } = ui.state;
  const [history, setHistory] = useState(false);
  const [result, setResult] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [assistant, setAssistant] = useState<Assistant | ''>('');
  function selectAssistant(next: Assistant) {
    const suggestion = (key: Assistant) => {
      if (key === 'other') return '';
      const used = new Set(clients.map((c) => projectKey(c.name)));
      const base = assistants[key];
      let candidate: string = base;
      for (let n = 2; used.has(projectKey(candidate)); n++) candidate = base + ' ' + n;
      return candidate;
    };
    if (!name.trim() || name === suggestion(assistant || 'other')) setName(suggestion(next));
    setAssistant(next);
  }
  const [opened, setOpened] = useState<string>();
  const [confirm, setConfirm] = useState<
    { kind: 'routine' | 'disconnect'; client: Client } | { kind: 'off' }
  >();
  const active = clients.find((c) => c.name === opened);
  useEffect(() => {
    if (!settings.connector) {
      setOpened(undefined);
      setAdding(false);
      setName('');
      setAssistant('');
      setResult('');
    }
  }, [settings.connector]);
  async function test() {
    setResult('Testing…');
    try {
      const n = await api.checkHelper();
      setResult('Local helper responded with ' + n + ' running ' + (n === 1 ? 'timer.' : 'timers.'));
    } catch {
      setResult('Could not reach the helper. Check local access and reopen Clockstitch.');
    }
  }
  const close = () => setConfirm(undefined);
  return (
    <>
      <button className="tlink back-settings" onClick={() => ui.go('settings')}>
        <ChevronLeft />
        Back to settings
      </button>
      <Heading title="Integrations" sub="Connect assistants to Clockstitch on this computer." />
      <section className="assistants" aria-label="Assistant connections">
        <div className="connector">
          <span className="tile">
            <PlugZap />
          </span>
          <div className="stack expand">
            <strong>Local access</strong>
            <p>
              {settings.connector
                ? 'Local apps can read project names, running timers and totals. Notes stay private.'
                : 'Off. Turn this on to let local apps read project names, running timers and totals.'}
            </p>
          </div>
          <input
            type="checkbox"
            role="switch"
            className="toggle"
            aria-label="Local access"
            checked={settings.connector}
            onChange={(e) => {
              if (!e.target.checked && clients.length) setConfirm({ kind: 'off' });
              else void ui.act({ kind: 'settings', key: 'connector', value: e.target.checked });
            }}
          />
        </div>
        {(settings.connector || activity.length > 0) && (
          <div className="spread assistant-tools">
            <div className="seg">
              {['Assistants', 'Recent activity'].map((label, i) => (
                <button
                  key={label}
                  aria-pressed={history === !!i}
                  className={history === !!i ? 'picked' : ''}
                  onClick={() => setHistory(!!i)}
                >
                  {label}
                </button>
              ))}
            </div>
            {settings.connector && clients.length > 0 && !history && !adding && (
              <button
                className="outline"
                onClick={() => {
                  setAdding(true);
                  setOpened(undefined);
                }}
              >
                <Plus />
                Add assistant
              </button>
            )}
          </div>
        )}
        {history ? (
          <Changes ui={ui} activity={activity} />
        ) : settings.connector ? (
          <>
            {(adding || clients.length === 0) && (
              <form
                className="assistant-new"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const chosen = name.trim();
                  if (
                    chosen &&
                    (await ui.act({ kind: 'connect', name: chosen, assistant: assistant || 'other' }))
                  ) {
                    setOpened(chosen);
                    setName('');
                    setAssistant('');
                    setAdding(false);
                  }
                }}
              >
                <h2>Connect an assistant</h2>
                <p>
                  Choose your assistant for setup instructions. You’ll approve each change unless you choose
                  otherwise.
                </p>
                <label htmlFor="assistant-type">Assistant</label>
                <select
                  id="assistant-type"
                  value={assistant}
                  autoFocus={adding}
                  onChange={(e) => selectAssistant(e.target.value as Assistant)}
                >
                  <option value="" disabled>
                    Choose an assistant
                  </option>
                  {Object.entries(assistants).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                <label htmlFor="assistant-name">Assistant name</label>
                <div className="row">
                  <input
                    id="assistant-name"
                    value={name}
                    placeholder="Work assistant"
                    maxLength={64}
                    required
                    onChange={(e) => {
                      if (!assistant) setAssistant('other');
                      setName(e.target.value);
                    }}
                  />
                  {adding && (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        setAdding(false);
                        setName('');
                        setAssistant('');
                      }}
                    >
                      Cancel
                    </button>
                  )}
                  <button type="submit" className="primary" disabled={!name.trim()}>
                    Continue
                  </button>
                </div>
              </form>
            )}
            {clients.map((client) => (
              <div className="assistant-item" key={client.id}>
                <div className="assistant-row">
                  <span className="assistant-mark" aria-hidden="true">
                    {Array.from(client.name)[0]?.toUpperCase()}
                  </span>
                  <div className="stack expand">
                    <strong>{client.name}</strong>
                    <small role="status" className={client.connected ? 'on' : ''}>
                      {client.connected ? 'Connected this session' : 'Waiting for a request'}
                    </small>
                  </div>
                  <select
                    aria-label={'Permissions for ' + client.name}
                    value={client.access}
                    onChange={(e) => {
                      const access = e.target.value as ClientAccess;
                      if (access === 'routine') setConfirm({ kind: 'routine', client });
                      else void ui.act({ kind: 'permission', id: client.id, access });
                    }}
                  >
                    <option value="read">Read only</option>
                    <option value="ask">Ask every time</option>
                    <option value="routine">Allow routine changes</option>
                  </select>
                  <button
                    className="outline"
                    aria-expanded={active === client}
                    aria-label={(active === client ? 'Close setup for ' : 'Set up ') + client.name}
                    onClick={() => setOpened(active === client ? undefined : client.name)}
                  >
                    {active === client ? 'Close' : 'Set up'}
                  </button>
                  <button
                    className="iconbutton"
                    title={'Disconnect ' + client.name}
                    onClick={() => setConfirm({ kind: 'disconnect', client })}
                  >
                    <Link2Off />
                  </button>
                </div>
                {active === client && (
                  <Instructions client={client} project={ui.state.projects.find((p) => !p.archived)?.name} />
                )}
              </div>
            ))}
            {clients.length > 0 && (
              <p className="assistant-note">
                <strong>Routine changes</strong> include adding time, starting or stopping a timer and
                creating a project. You’ll still approve overlaps, edits, deletions and CSV transfers.
              </p>
            )}
            <details className="assistant-more try">
              <summary>Other local apps and troubleshooting</summary>
              <div className="setting">
                <div className="stack">
                  <strong>Allow requests from other local apps</strong>
                  <p>
                    Apps without their own setup code{' '}
                    {settings.control
                      ? 'must ask you before each change.'
                      : 'can only read projects and totals.'}
                  </p>
                </div>
                <input
                  type="checkbox"
                  role="switch"
                  className="toggle"
                  aria-label="Allow requests from other local apps"
                  checked={settings.control}
                  onChange={(e) => ui.act({ kind: 'settings', key: 'control', value: e.target.checked })}
                />
              </div>
              <div className="row">
                <button className="outline" disabled={result === 'Testing…'} onClick={test}>
                  Test local helper
                </button>
                <CopyButton k="helper">Copy test command</CopyButton>
                <CopyButton k="mcp">Copy MCP config</CopyButton>
              </div>
              <div role="status">{result}</div>
            </details>
          </>
        ) : (
          <div className="assistant-new">
            <h2>Track time from a conversation</h2>
            <p>
              After you turn on local access, connect one or more assistants. You can give each one different
              permissions.
            </p>
            <p>Your assistant needs to run commands on this computer or support a local MCP server.</p>
          </div>
        )}
      </section>
      {confirm && (
        <Dialog
          title={
            confirm.kind === 'off'
              ? 'Turn off local access?'
              : confirm.kind === 'routine'
                ? 'Allow routine changes?'
                : 'Disconnect assistant?'
          }
          close={close}
        >
          <p className="dialogcopy">
            {confirm.kind === 'off' ? (
              'This disconnects all assistants and revokes their setup codes. To connect again, you’ll need new instructions. Your time entries stay in place.'
            ) : confirm.kind === 'routine' ? (
              <>
                <b>{confirm.client.name}</b> can add time, start and stop timers and create projects without
                asking. You’ll still review overlaps, edits, deletions and CSV transfers. Anyone using this
                setup code on this computer gets the same access.
              </>
            ) : (
              <>
                The setup code for <b>{confirm.client.name}</b> will stop working. Other assistants and your
                time entries stay in place.
              </>
            )}
          </p>
          <div className="right">
            <button className="ghost" data-initial onClick={close}>
              Cancel
            </button>
            <button
              className="primary"
              onClick={async () => {
                if (
                  await ui.act(
                    confirm.kind === 'off'
                      ? { kind: 'settings', key: 'connector', value: false }
                      : confirm.kind === 'routine'
                        ? { kind: 'permission', id: confirm.client.id, access: 'routine' }
                        : { kind: 'disconnect', id: confirm.client.id },
                  )
                )
                  close();
              }}
            >
              {confirm.kind === 'off'
                ? 'Turn off'
                : confirm.kind === 'routine'
                  ? 'Allow routine changes'
                  : 'Disconnect'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

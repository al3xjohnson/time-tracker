import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  DatabaseBackup,
  FileClock,
  FolderOpen,
  HardDrive,
  History,
  ShieldCheck,
  TriangleAlert,
  Trash2,
} from 'lucide-react';
import type { BackupItem, BackupKind, BackupStatus, BackupTask, RestorePreview } from '../model';
import { api, Heading, running, type UI } from './shared';
import { Dialog } from './Dialogs';

const labels: Record<BackupKind, string> = {
  auto: 'Automatic',
  manual: 'Manual',
  safety: 'Before restore',
  import: 'Before import',
};
const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });

const size = (bytes: number) =>
  bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB';

export function BackupSettings({ ui, back }: { ui: UI; back: () => void }) {
  const [status, setStatus] = useState<BackupStatus>({ items: [], warning: '' });
  const [loaded, setLoaded] = useState(false);
  const [remove, setRemove] = useState<BackupItem | null>(null);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [resume, setResume] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = running(ui.state).length;
  const latest = status.items.find((i) => i.kind === 'auto');
  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      void api
        .backup({ kind: 'list' })
        .then((reply) => {
          if (mounted) {
            setStatus(reply.status ?? { items: [], warning: reply.error || 'Cannot read backups.' });
            setLoaded(true);
          }
        })
        .catch(() => {
          if (mounted) {
            setStatus({ items: [], warning: 'Cannot read backups. Reopen this page to retry.' });
            setLoaded(true);
          }
        });
    };
    const off = api.onBackup((status) => {
      setStatus(status);
      setLoaded(true);
    });
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      mounted = false;
      off();
      window.removeEventListener('focus', refresh);
    };
  }, []);
  async function run(task: BackupTask) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await api.backup(task);
      if (result.status) setStatus(result.status);
      if (task.kind === 'restore') setPreview(null);
      if (task.kind === 'delete') setRemove(null);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (result.preview) {
        setPreview(result.preview);
        setResume(false);
      }
      if (task.kind === 'delete') setNotice('Backup deleted.');
      if (task.kind === 'create') setNotice('Backup saved on this computer.');
      if (result.restored)
        setNotice('Backup restored. Choose the new “Before restore” copy to undo this change.');
    } catch {
      setPreview(null);
      setRemove(null);
      setError('Could not reach Clockstitch. Reopen the app and check your backups.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className="tlink back-settings" aria-label="Back to Settings" onClick={back}>
        <ArrowLeft />
        Settings
      </button>
      <Heading title="Local backups" sub="Saved on this computer">
        <button className="primary" disabled={busy} onClick={() => run({ kind: 'create' })}>
          <DatabaseBackup />
          Back up now
        </button>
      </Heading>
      {!loaded ? (
        <p role="status">Checking backups…</p>
      ) : (
        <div className="backup-status">
          <div className="row">
            {status.warning ? <TriangleAlert className="danger" /> : <ShieldCheck className="on" />}
            <strong>{status.warning ? 'Check automatic backups' : 'Automatic backups are on'}</strong>
          </div>
          <p>
            {latest ? 'Last automatic backup on ' + when(latest.created) + '. ' : ''}Clockstitch checks for
            changes every 30 seconds and backs up running timers every hour.
          </p>
          {status.warning && (
            <p className="danger" role="alert">
              {status.warning}
            </p>
          )}
          <small>
            Clockstitch keeps the latest 10 automatic backups plus one per day for 30 active days. Manual and
            pre-restore copies stay until you remove them.
          </small>
        </div>
      )}
      <div className="toolbar backup-controls">
        <button className="outline" disabled={busy} onClick={() => run({ kind: 'browse' })}>
          <FileClock />
          Restore from file
        </button>
        <button className="ghost" disabled={busy} onClick={() => run({ kind: 'folder' })}>
          <FolderOpen />
          Open folder
        </button>
      </div>
      <div className="error" role="alert">
        {error}
      </div>
      <div className="on" role="status">
        {notice}
      </div>
      <div className="groupname">
        <span>Saved backups</span>
        <span>
          {status.items.length} {status.items.length === 1 ? 'file' : 'files'}
        </span>
      </div>
      {loaded && !status.warning && !status.items.length && (
        <div className="blank">
          <HardDrive />
          <h3>No backups yet</h3>
          <p>Your first project will be backed up automatically.</p>
        </div>
      )}
      {status.items.map((item) => {
        const Icon =
          item.kind === 'auto'
            ? History
            : item.kind === 'safety' || item.kind === 'import'
              ? ShieldCheck
              : DatabaseBackup;
        return (
          <div className="entry backup-entry" key={item.file}>
            <span className={'tile ' + item.kind}>
              <Icon />
            </span>
            <div className="stack expand" title={item.file}>
              <strong>{when(item.created)}</strong>
              <small>
                {labels[item.kind]} · {size(item.size)}
              </small>
            </div>
            <button
              className="outline"
              aria-label={'Restore ' + labels[item.kind] + ' ' + when(item.created)}
              disabled={busy}
              onClick={() => run({ kind: 'preview', file: item.file })}
            >
              Restore
            </button>
            {item.kind !== 'auto' && (
              <button
                className="iconbutton danger"
                title={'Delete ' + labels[item.kind] + ' backup ' + when(item.created)}
                disabled={busy}
                onClick={() => setRemove(item)}
              >
                <Trash2 />
              </button>
            )}
          </div>
        );
      })}
      {remove && (
        <Dialog
          title="Delete this backup?"
          close={() => {
            if (!busy) setRemove(null);
          }}
        >
          <p className="dialogcopy">
            {labels[remove.kind]} · {when(remove.created)}
          </p>
          <p>
            This permanently deletes the backup file. Your current projects and time entries stay in place.
          </p>
          <div className="right">
            <button className="ghost" disabled={busy} data-initial onClick={() => setRemove(null)}>
              Cancel
            </button>
            <button
              className="primary destructive"
              disabled={busy}
              onClick={() => run({ kind: 'delete', file: remove.file })}
            >
              Delete backup
            </button>
          </div>
        </Dialog>
      )}
      {preview && (
        <Dialog
          title="Restore this backup?"
          close={() => {
            if (!busy) setPreview(null);
          }}
        >
          <div className="stack note">
            <b>{when(preview.created)}</b>
            <span>
              {preview.projects} {preview.projects === 1 ? 'project' : 'projects'} · {preview.sessions}{' '}
              {preview.sessions === 1 ? 'entry' : 'entries'}
            </span>
          </div>
          <p className="dialogcopy">
            Clockstitch will save a safety copy, then replace your projects, time entries and preferences.
            Grok Bot and MCP access will turn off.
          </p>
          {active > 0 && (
            <p className="danger">
              This replaces{' '}
              {active === 1 ? 'your current running timer' : 'all ' + active + ' current running timers'}.
            </p>
          )}
          {!!preview.running.length && (
            <div className="stack backup-running">
              <p className="dialogcopy">
                <b>Running in the backup</b> · {preview.running.join(', ')}
              </p>
              <p>By default these entries end at the backup time.</p>
              <label className="check">
                <input type="checkbox" checked={resume} onChange={(e) => setResume(e.target.checked)} />
                Keep running and count the time since this backup
              </label>
            </div>
          )}
          {preview.revision !== ui.state.revision && (
            <p className="danger" role="alert">
              Data changed. Cancel and preview this backup again.
            </p>
          )}
          <div className="right">
            <button className="ghost" disabled={busy} data-initial onClick={() => setPreview(null)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy || preview.revision !== ui.state.revision || !!ui.state.pending}
              onClick={() => run({ kind: 'restore', token: preview.token, resume })}
            >
              Restore backup
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

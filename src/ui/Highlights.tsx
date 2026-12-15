import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CloudCheck,
  History,
  Layers,
  MessageSquareText,
  PanelTop,
  Plug,
  RefreshCw,
  ShieldCheck,
  Timer,
  Trash2,
} from 'lucide-react';
import { compact, Heading, type Page, type UI } from './shared';
import { BackupDestination } from './Backups';
import { Bot } from './Integrations';

type Destination = 'assistants' | 'copies';
type Highlight = {
  version: string;
  title: string;
  description: string;
  icon: typeof Plug;
  action?: Destination;
  archive?: boolean;
};

// Newest first. Only releases with curated highlights advance the unread marker.
const releases: Highlight[] = [
  {
    version: '0.9.0',
    title: 'Track time from chat',
    description:
      'Ask your assistant to start a timer or log past work. You choose which actions need your approval.',
    icon: Plug,
    action: 'assistants',
  },
  {
    version: '0.9.0',
    title: 'A safety copy before database upgrades',
    description:
      'If an update needs to change your database, Clockstitch first saves a verified copy under Local backups.',
    icon: ShieldCheck,
    archive: true,
  },
  {
    version: '0.8.0',
    title: 'Update on your schedule',
    description: 'Updates download in the background. Restart when you’re ready. Your timers keep counting.',
    icon: RefreshCw,
  },
  {
    version: '0.7.0',
    title: 'Connect multiple assistants',
    description: 'Review recent activity and undo automatic time entries from your connected assistants.',
    icon: MessageSquareText,
    archive: true,
  },
  {
    version: '0.6.0',
    title: 'Keep a second copy of your backups',
    description: 'Save new backups to a private folder in OneDrive, Google Drive or another location.',
    icon: CloudCheck,
    action: 'copies',
  },
  {
    version: '0.6.0',
    title: 'Confirm before deleting an entry',
    description: 'Clockstitch asks you to confirm when you delete a time entry from another screen.',
    icon: Trash2,
    archive: true,
  },
  {
    version: '0.5.0',
    title: 'Track several projects at once',
    description: 'Start multiple timers and see where work overlaps in Time entries under Timeline.',
    icon: Timer,
    archive: true,
  },
  {
    version: '0.5.0',
    title: 'Use the mini timer',
    description:
      'Start and stop timers from the menu bar or system tray. Press Escape to hide the panel and keep tracking.',
    icon: PanelTop,
    archive: true,
  },
];
const versions = [...new Set(releases.map((item) => item.version))];
const latest = versions[0];
const readKey = 'clockstitch.highlights.seen';

export function useHighlights(existingProfile: boolean | undefined, page: Page) {
  const [previous] = useState(() => {
    if (compact || !existingProfile) return null;
    try {
      return localStorage.getItem(readKey);
    } catch {
      // Storage may be unavailable. Never block the tracker for an optional notice.
      return latest;
    }
  });
  const [unread, setUnread] = useState(
    !!existingProfile && (!previous || previous.localeCompare(latest, 'en', { numeric: true }) < 0),
  );
  const acknowledge = !existingProfile || (unread && page === 'highlights');
  useEffect(() => {
    if (compact || !acknowledge) return;
    try {
      localStorage.setItem(readKey, latest);
    } catch {
      // Still dismiss the indicator for this window.
    }
    setUnread(false);
  }, [acknowledge]);
  return { unread, since: previous ?? undefined };
}

function TimerExample() {
  return (
    <div className="news-art" aria-hidden="true">
      <div className="news-example">
        <svg viewBox="0 0 360 205" fill="none">
          <path
            d="M62 78C29 108 39 162 99 142M278 131c68 4 54-85 5-74"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="4 5"
            opacity=".65"
          />
          <g fill="currentColor">
            <circle cx="283" cy="57" r="3.6" />
            <path d="M287 17q1 10 11 11-10 1-11 11-1-10-11-11 10-1 11-11M304 14q1 4 5 5-4 1-5 5-1-4-5-5 4-1 5-5M50 161q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8M24 97q1 4 5 5-4 1-5 5-1-4-5-5 4-1 5-5" />
          </g>
        </svg>
        <div className="news-chat">
          <MessageSquareText />
          Start a timer for Design
        </div>
        <div className="news-timer">
          <Layers />
          <b>Design</b>
          <span className="mono">00:12:08</span>
          <i />
        </div>
      </div>
    </div>
  );
}

export function Highlights({ ui }: { ui: UI }) {
  const [releaseIndex, setReleaseIndex] = useState<number | null>(null);
  const history = releaseIndex !== null;
  const [destination, setDestination] = useState<Destination>();
  const returnTo = useRef<number | null>(null);
  const section = useRef<HTMLDivElement>(null);
  const backLabel = history ? 'Back to release history' : 'Back to What’s new';
  const since = releases.findIndex((item) => item.version === ui.highlights.since);
  const recent = since > 0 ? releases.slice(0, since) : releases.filter((item) => !item.archive);
  const [featured, ...others] = recent;
  // Keep setup actions together, ahead of informational changes.
  others.sort((a, b) => Number(!!b.action) - Number(!!a.action));

  useLayoutEffect(() => {
    const panel = section.current!;
    if (destination) {
      panel.closest('main')?.scrollTo(0, 0);
      if (!panel.querySelector(':focus')) panel.querySelector('h1')?.focus();
    } else if (returnTo.current !== null) {
      panel.querySelector<HTMLButtonElement>('[data-highlight="' + returnTo.current + '"]')?.focus();
      returnTo.current = null;
    } else {
      panel.closest('main')?.scrollTo(0, 0);
      panel.querySelector('h1')?.focus();
    }
  }, [history, destination]);
  function back() {
    setDestination(undefined);
  }
  function action(item: Highlight, primary = false) {
    const { action } = item;
    if (!action) return null;
    const index = releases.indexOf(item);
    const label =
      action === 'assistants'
        ? ui.state.clients?.length
          ? 'Manage assistants'
          : 'Connect an assistant'
        : ui.backupConfigured
          ? 'Manage backups'
          : 'Set up backups';
    return (
      <button
        className={primary ? 'primary' : 'outline'}
        data-highlight={index}
        onClick={() => {
          returnTo.current = index;
          setDestination(action);
        }}
      >
        {label}
        <ArrowRight />
      </button>
    );
  }
  function row(item: Highlight) {
    return (
      <div className="news-row" key={item.title}>
        <div className={'news-icon ' + (item.action ?? '')}>
          <item.icon aria-hidden="true" />
        </div>
        <div className="stack expand">
          <h2>{item.title}</h2>
          <p>{item.description}</p>
        </div>
        {action(item)}
      </div>
    );
  }

  return (
    <div ref={section} className="news">
      {destination === 'assistants' ? (
        <Bot ui={ui} back={{ label: backLabel, go: back }} />
      ) : destination === 'copies' ? (
        <>
          <button className="tlink back-settings" onClick={back}>
            <ChevronLeft />
            {backLabel}
          </button>
          <Heading title="Extra backup copies" sub="Your original backups stay on this computer." />
          <BackupDestination />
          <div className="news-row">
            <div className="news-icon copies">
              <ShieldCheck aria-hidden="true" />
            </div>
            <div className="stack expand">
              <h2>What gets copied?</h2>
              <p>
                When you save a folder, Clockstitch makes a backup right away and copies new verified backups
                there. Earlier backups stay local.
              </p>
            </div>
          </div>
        </>
      ) : history ? (
        <>
          <button className="tlink back-settings" onClick={() => setReleaseIndex(null)}>
            <ChevronLeft />
            Back to What’s new
          </button>
          <Heading title="Release history" sub={'Clockstitch ' + versions[releaseIndex]}>
            <button
              className="ghost"
              aria-label="Newer release"
              disabled={releaseIndex === 0}
              onClick={() => setReleaseIndex(releaseIndex - 1)}
            >
              <ChevronLeft /> Newer
            </button>
            <button
              className="ghost"
              aria-label="Older release"
              disabled={releaseIndex === versions.length - 1}
              onClick={() => setReleaseIndex(releaseIndex + 1)}
            >
              Older <ChevronRight />
            </button>
          </Heading>
          <div className="seg news-versions" role="group" aria-label="Choose a release">
            {versions.map((version, index) => (
              <button
                key={version}
                aria-label={'Version ' + version}
                aria-pressed={index === releaseIndex}
                className={index === releaseIndex ? 'picked' : ''}
                onClick={() => setReleaseIndex(index)}
              >
                {version}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            {releases.filter((item) => item.version === versions[releaseIndex]).map(row)}
          </div>
        </>
      ) : (
        <>
          <Heading
            title="What’s new"
            sub={
              since > 0
                ? 'Highlights since version ' + ui.highlights.since
                : 'Recent highlights in Clockstitch'
            }
          >
            <button className="ghost" onClick={() => setReleaseIndex(0)}>
              <History />
              Release history
            </button>
          </Heading>
          <div className="news-feature">
            <div className="news-copy">
              <div className="news-label">
                <featured.icon />
                {featured.action === 'assistants' ? 'Integrations' : 'Featured'}
              </div>
              <h2>{featured.title}</h2>
              <p>{featured.description}</p>
              {action(featured, true)}
            </div>
            {featured.action === 'assistants' && <TimerExample />}
          </div>
          {others.map(row)}
        </>
      )}
    </div>
  );
}

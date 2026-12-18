import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Wallet,
  ArrowDownUp,
  Gauge,
  ChartColumn,
  ChartPie,
  FileDown,
  Clock3,
  EyeOff,
  Zap,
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
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-react';
import { compact, Heading, type Page, type UI } from './shared';
import { BackupDestination } from './Backups';
import { Bot } from './Integrations';

import { selectHighlights } from './highlightSelection';
const icons = {
  Wallet,
  ArrowDownUp,
  Gauge,
  ChartColumn,
  ChartPie,
  FileDown,
  Clock3,
  EyeOff,
  Zap,
  Sparkles,
  History,
  Plug,
  ShieldCheck,
  RefreshCw,
  MessageSquareText,
  CloudCheck,
  Trash2,
  Timer,
  PanelTop,
};
type Destination = 'assistants' | 'copies';
type Entry = {
  id: string;
  version: string;
  title: string;
  description: string;
  icon?: keyof typeof icons;
  action?: Destination | 'projects';
  featured?: boolean;
  includePrevious?: boolean;
  archive?: boolean;
};

declare const __CLOCKSTITCH_HIGHLIGHTS__: Entry[];
const releases = __CLOCKSTITCH_HIGHLIGHTS__.map((item) => ({
  ...item,
  icon: icons[item.icon ?? 'Sparkles'],
}));
type Highlight = (typeof releases)[number];
const versions = [...new Set(releases.map((item) => item.version))];
// Development previews must never advance the read marker.
const latest = versions.find((version) => version !== 'Unreleased')!;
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
    () => !!existingProfile && (!previous || previous.localeCompare(latest, 'en', { numeric: true }) < 0),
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

function BillingExample() {
  return (
    <div className="news-art" aria-hidden="true">
      <div className="news-bill">
        <div>
          <Layers />
          Studio <small>Billable</small>
        </div>
        <div className="mono">
          <Clock3 /> 3h 30m × $80/hr
        </div>
        <div>
          Earnings <b className="mono">$280.00</b>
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
  const backLabel = 'Back to What’s new';
  // Keep catch-up stable while the dot clears, then restore the overview on the next visit.
  const [previous] = useState(() => (ui.highlights.unread ? ui.highlights.since : undefined));
  const { banners, rows, carried, earlier, since, primary } = selectHighlights(
    releases,
    previous,
    history ? versions[releaseIndex] : undefined,
  );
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
      action === 'projects'
        ? 'Open Projects'
        : action === 'assistants'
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
          if (action === 'projects') return ui.go('projects');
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
      <div className="news-row" key={item.id}>
        <div className={'news-icon ' + (item.action ?? '')}>
          <item.icon aria-hidden="true" />
        </div>
        <div className="stack expand">
          <h2>{item.title}</h2>
          <p>{item.description}</p>
        </div>
        {!history && action(item)}
      </div>
    );
  }

  const cards = (
    <>
      {banners.map((featured) => (
        <div className="news-feature" key={featured.id}>
          <div className="news-copy">
            <div className="news-label">
              <featured.icon />
              {featured.action === 'assistants'
                ? 'Integrations · AI agents'
                : featured.action === 'projects'
                  ? 'Featured · Project billing'
                  : 'Featured'}
              {!history && featured.version !== versions[0] && ' · ' + featured.version}
            </div>
            <h2>{featured.title}</h2>
            <p>{featured.description}</p>
            {!history && action(featured, true)}
          </div>
          {featured.action === 'assistants' && <TimerExample />}
          {featured.action === 'projects' && <BillingExample />}
        </div>
      ))}
      {carried.length > 0 && rows.length > 0 && (
        <h2 className="news-earlier">
          {versions[0] === 'Unreleased' ? 'Unreleased' : 'New in ' + versions[0]}
        </h2>
      )}
      {rows.map(row)}
      {[...new Set(carried.map((item) => item.version))].map((version) => (
        <Fragment key={version}>
          <h2 className="news-earlier">{version === 'Unreleased' ? 'Unreleased' : 'New in ' + version}</h2>
          {carried.filter((item) => item.version === version).map(row)}
        </Fragment>
      ))}
    </>
  );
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
            {backLabel}
          </button>
          <Heading
            title="Release history"
            sub={
              versions[releaseIndex] === 'Unreleased' ? 'Unreleased' : 'Clockstitch ' + versions[releaseIndex]
            }
          >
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
          <div aria-live="polite">{cards}</div>
        </>
      ) : (
        <>
          <Heading
            title="What’s new"
            sub={
              since >= primary.length
                ? 'Highlights since version ' + previous
                : 'Recent highlights in Clockstitch'
            }
          >
            <button className="ghost" onClick={() => setReleaseIndex(0)}>
              <History />
              Release history
            </button>
          </Heading>
          {cards}
          {earlier.length > 0 && (
            <>
              <h2 className="news-earlier">From earlier releases</h2>
              {earlier.map(row)}
            </>
          )}
        </>
      )}
    </div>
  );
}

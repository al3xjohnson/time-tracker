import { useRef } from 'react';
import { Check } from 'lucide-react';
import { moneyValue } from './Billing';
import {
  defaultSeriesCount,
  type GraphStyle,
  type Measure,
  type Series,
  type Visibility,
} from '../report-graphs';
import type { PlotPoint } from './TrendPlot';
import type { Project } from '../model';
import type { Money } from '../billing';
import { duration, span, style, Tile } from './shared';

// The chart owns transient state. The project rows double as its legend.
export type ProjectTrend = {
  metric: Measure;
  graph: GraphStyle;
  points: PlotPoint[];
  currency?: string;
  lines: Map<number, Series>;
  choose: (selection: Visibility) => void;
  highlight: (id?: number) => void;
  select: (date: number) => void;
};

export function SeriesLegend({ trend }: { trend: ProjectTrend }) {
  const { lines, choose } = trend;
  const toggle = useRef<HTMLButtonElement>(null);
  const ranked = Array.from(lines.values());
  const count = ranked.filter((s) => s.visible).length;
  const offerTop =
    ranked.length > defaultSeriesCount &&
    (count !== defaultSeriesCount || ranked.slice(0, defaultSeriesCount).some((s) => !s.visible));
  const select = (selection: Visibility) => {
    toggle.current?.focus();
    choose(selection);
  };
  return (
    <div className="spread series-heading">
      <div className="row">
        <h2>Projects</h2>
        {lines.size > 0 && (
          <small aria-live="polite">
            {count} of {lines.size}
            <span className="on-chart"> on chart</span>
          </small>
        )}
      </div>
      {lines.size > 0 && (
        <div className="row">
          {offerTop && (
            <button className="tlink" onClick={() => select({})}>
              Top {defaultSeriesCount}
            </button>
          )}
          {count > 0 && count < lines.size && (
            <button className="tlink" onClick={() => select({ all: true })}>
              Show all
            </button>
          )}
          <button className="tlink" ref={toggle} onClick={() => select({ all: !count })}>
            {count ? 'Total only' : 'Show all'}
          </button>
        </div>
      )}
    </div>
  );
}

// Keep this separate from <summary> so Space can switch a project on or
// off without also opening it. Ineligible projects still have their details.
export function SeriesToggle({ trend, project: p }: { trend: ProjectTrend; project: Project }) {
  const line = trend.lines.get(p.id);
  if (!line)
    return (
      <span className="series-icon">
        <Tile p={p} />
      </span>
    );
  const { visible, dash, values } = line;
  const { currency, graph, points, choose } = trend;
  const description = (visible ? 'Hide ' : 'Show ') + p.name + ' on chart';
  const history = values
    .map((value, i) =>
      value === undefined
        ? null
        : points[i].label + ' ' + (currency ? moneyValue(value, currency) : span(value)),
    )
    .filter(Boolean)
    .join(' · ');
  const figures = (currency ? currency + ' · ' : '') + history;
  return (
    <button
      type="button"
      className="series-toggle"
      aria-pressed={visible}
      aria-label={p.name + ' on chart'}
      aria-description={'The total includes all projects. ' + figures}
      title={description + '\n' + figures}
      onClick={() => choose({ projects: { [p.id]: !visible } })}
    >
      <span className={'line-swatch' + (graph === 'bars' && dash ? ' patterned' : '')} aria-hidden>
        {visible && <Check />}
      </span>
      {graph === 'lines' && dash && (
        <svg width="20" height="5" aria-hidden>
          <path d="M0 2.5H20" strokeDasharray={dash} />
        </svg>
      )}
    </button>
  );
}

type Amounts = { tracked: number; billable?: number; earnings?: Money };
export function TrendAmount({ trend, totals }: { trend: ProjectTrend; totals: Amounts }) {
  const { metric, currency } = trend;
  const hours = (n?: number) => (n === undefined ? '—' : <span title={duration(n)}>{span(n)}</span>);
  const priced = currency ? totals.earnings?.[currency] : undefined;
  return (
    <span className="trend-amount">
      {metric === 'compare' ? (
        <>
          <strong>
            <span className="sr-only">Tracked </span>
            {hours(totals.tracked)}
          </strong>
          <strong>
            <span className="sr-only">Billable </span>
            {hours(totals.billable)}
          </strong>
        </>
      ) : (
        <strong>
          {currency
            ? priced === undefined
              ? '—'
              : moneyValue(priced, currency)
            : hours(metric === 'billable' ? totals.billable : totals.tracked)}
        </strong>
      )}
    </span>
  );
}

// A project can have time on the chart without a row in the selected
// report. Compare hours and single-project charts have no individual traces,
// so take the latest contributing month from the chart points themselves.
export function OtherMonths({
  trend,
  listed,
  projects,
}: {
  trend: ProjectTrend;
  listed: Set<number>;
  projects: Map<number, Project>;
}) {
  const others = new Map<number, PlotPoint>();
  for (const point of trend.points) {
    for (const [key, contribution] of Object.entries(point.byProject)) {
      const id = Number(key);
      if (listed.has(id)) continue;
      if (trend.currency && contribution.earnings[trend.currency] === undefined) continue;
      if (trend.metric === 'billable' && contribution.billable === undefined) continue;
      others.set(id, point);
    }
  }
  if (!others.size) return null;
  return (
    <section className="other-months" aria-label="Projects in other months">
      <div className="groupname">Other months</div>
      {Array.from(others, ([id, last]) => {
        const p = projects.get(id)!;
        return (
          <div
            key={p.id}
            className="project trend-row history-project"
            style={style(p.color)}
            onPointerEnter={() => trend.highlight(p.id)}
            onPointerLeave={() => trend.highlight()}
            onFocus={() => trend.highlight(p.id)}
            onBlur={() => trend.highlight()}
          >
            <SeriesToggle trend={trend} project={p} />
            <button
              className="history-month"
              onClick={() => trend.select(last.date)}
              title={'Open ' + last.description + ' for ' + p.name}
            >
              <strong>{p.name}</strong>
              <span>View {last.label}</span>
            </button>
          </div>
        );
      })}
    </section>
  );
}

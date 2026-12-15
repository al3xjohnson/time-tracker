import { useRef } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import type { BillingReport } from '../billing-report';
import type { Project } from '../model';
import { moneyValue } from './Billing';
import { style } from './shared';

type Trend = BillingReport['trend'];
type Line = {
  project: Project;
  values: (number | undefined)[];
  visible: boolean;
  dash?: string;
};

// A month selection changes the detail amounts, not the set or order of
// projects. Include projects that only had earnings earlier in the window.
export function earningsLines(
  trend: Trend,
  projects: Map<number, Project>,
  currency: string,
  selected?: number[],
): Line[] {
  const totals = new Map<number, number>();
  for (const month of trend) {
    for (const [key, amounts] of Object.entries(month.projectEarnings)) {
      const amount = amounts[currency];
      if (amount === undefined) continue;
      const id = Number(key);
      totals.set(id, (totals.get(id) ?? 0) + amount);
    }
  }
  // A single series would trace the total exactly.
  if (totals.size < 2) return [];
  const ordered = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)! || a - b);
  const visible = new Set(selected ?? ordered.slice(0, 5));
  const patterns = [undefined, '7 4', '2 4', '8 3 2 3'];
  const used = new Map<number, number>();
  return ordered.map((id) => {
    const project = projects.get(id)!;
    const index = used.get(project.color) ?? 0;
    used.set(project.color, index + 1);
    return {
      project,
      values: trend.map((m) => m.projectEarnings[id]?.[currency]),
      visible: visible.has(id),
      dash: patterns[index % patterns.length],
    };
  });
}

export function trendPath(values: (number | undefined)[], top: number) {
  return values
    .map((value, i) => {
      // Missing work is a gap. A real zero-dollar charge is a point at zero.
      if (value === undefined) return '';
      return (values[i - 1] === undefined ? 'M' : 'L') + (50 + i * 100) + ' ' + (180 - (180 * value) / top);
    })
    .filter(Boolean)
    .join(' ');
}

export function ProjectTraces({
  lines,
  top,
  selected,
  highlight,
}: {
  lines: Line[];
  top: number;
  selected: number;
  highlight?: number;
}) {
  return lines.map(({ project, values, dash }) => {
    const active = project.id === highlight;
    return (
      <g
        key={project.id}
        className="project project-trace"
        style={style(project.color)}
        opacity={highlight === undefined || active ? 1 : 0.2}
      >
        <path
          d={trendPath(values, top)}
          vectorEffect="non-scaling-stroke"
          fill="none"
          strokeWidth={active ? 5 : 2}
          strokeDasharray={dash}
          strokeLinejoin="round"
        />
        {values.map((value, i) =>
          value === undefined ? null : (
            <circle
              key={i}
              cx={50 + i * 100}
              cy={180 - (180 * value) / top}
              r={0.5}
              vectorEffect="non-scaling-stroke"
              strokeWidth={i === selected || active ? 7 : 4}
            />
          ),
        )}
      </g>
    );
  });
}

export function ProjectLines({
  lines,
  months,
  index,
  total,
  count,
  currency,
  open,
  choose,
  highlight,
}: {
  lines: Line[];
  months: string[];
  index: number;
  total?: number;
  count: number;
  currency: string;
  open: (id?: number) => void;
  choose: (ids: number[]) => void;
  highlight: (id?: number) => void;
}) {
  const toggle = useRef<HTMLButtonElement>(null);
  const active = lines.filter((line) => line.visible).map((line) => line.project.id);
  const showAll = () => {
    toggle.current?.focus();
    choose(lines.map((line) => line.project.id));
  };
  const amount = (value?: number) => (value === undefined ? '—' : moneyValue(value, currency));
  const history = (line: Line) =>
    line.values
      .map((value, i) => (value === undefined ? null : months[i] + ' ' + amount(value)))
      .filter(Boolean)
      .join(' · ');
  return (
    <div className="project-ranking project-lines">
      <div className="spread chart-caption">
        <h2>Project lines</h2>
        <div className="row">
          {active.length > 0 && active.length < lines.length && (
            <button className="tlink" onClick={showAll}>
              Show all
            </button>
          )}
          <button className="tlink" ref={toggle} onClick={active.length ? () => choose([]) : showAll}>
            {active.length ? 'Total only' : 'Show all'}
          </button>
        </div>
      </div>
      <div className="spread lines-caption">
        <small aria-live="polite">
          {active.length} of {lines.length} shown
        </small>
        <small>
          {months[index]} · {currency}
        </small>
      </div>
      <div className="line-list" role="group" aria-label="Project lines">
        {lines.map((line) => {
          const { project: p, values, visible, dash } = line;
          const description = (visible ? 'Hide ' : 'Show ') + p.name + ' line';
          const figures = history(line);
          return (
            <div className="project line-row" style={style(p.color)} key={p.id}>
              <button
                className="rank-row"
                aria-pressed={visible}
                aria-description={
                  (visible ? 'Hide' : 'Show') +
                  ' line. The total includes all projects. ' +
                  currency +
                  ' · ' +
                  figures
                }
                title={description + '\n' + figures}
                onClick={() => choose(visible ? active.filter((id) => id !== p.id) : [...active, p.id])}
                onPointerEnter={() => highlight(p.id)}
                onPointerLeave={() => highlight()}
                onFocus={(e) => e.target.matches(':focus-visible') && highlight(p.id)}
                onBlur={() => highlight()}
              >
                <span className="line-swatch" aria-hidden>
                  {visible && <Check />}
                </span>
                <span className="cut">{p.name}</span>
                {dash && (
                  <svg width="20" height="10" aria-hidden>
                    <path d="M0 5H20" strokeDasharray={dash} />
                  </svg>
                )}
                <strong>{amount(values[index])}</strong>
              </button>
              {values[index] !== undefined && (
                <button
                  className="iconbutton"
                  title={'Show details for ' + p.name}
                  onClick={() => open(p.id)}
                >
                  <ChevronRight aria-hidden />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="lines-total">
        <i aria-hidden />
        All projects
        <strong>{amount(total)}</strong>
      </div>
      {count > 5 && (
        <button className="tlink" onClick={() => open()}>
          See all {count} projects
        </button>
      )}
    </div>
  );
}

import { useRef } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { moneyValue } from './Billing';
import type { GraphStyle, Series, Visibility } from '../report-graphs';
import { span, style } from './shared';

export function SeriesLegend({
  series,
  labels,
  index,
  caption,
  total,
  count,
  currency,
  graph,
  open,
  choose,
  highlight,
}: {
  series: Series[];
  labels: string[];
  index?: number;
  caption: string;
  total?: number;
  count: number;
  currency?: string;
  graph: GraphStyle;
  open?: (id?: number) => void;
  choose: (selection: Visibility) => void;
  highlight: (id?: number) => void;
}) {
  const toggle = useRef<HTMLButtonElement>(null);
  const active = series.filter((s) => s.visible);
  const bars = graph === 'bars';
  const partial = active.length > 0 && active.length < series.length;
  const showAll = () => {
    toggle.current?.focus();
    choose({ all: true });
  };
  const amount = (value?: number) =>
    value === undefined ? '—' : currency ? moneyValue(value, currency) : span(value);
  const history = (line: Series) =>
    line.values
      .map((value, i) => (value === undefined ? null : labels[i] + ' ' + amount(value)))
      .filter(Boolean)
      .join(' · ');
  return (
    <div className="project-ranking project-lines">
      <div className="spread chart-caption">
        <h2>Projects</h2>
        <div className="row">
          {partial && (
            <button className="tlink" onClick={showAll}>
              Show all
            </button>
          )}
          <button
            className="tlink"
            ref={toggle}
            onClick={active.length ? () => choose({ all: false }) : showAll}
          >
            {active.length ? 'Total only' : 'Show all'}
          </button>
        </div>
      </div>
      <div className="spread lines-caption">
        <small aria-live="polite">
          {active.length} of {series.length} shown
        </small>
        <small>
          {caption}
          {currency && ' · ' + currency}
        </small>
      </div>
      <div className="line-list" role="group" aria-label={bars ? 'Project bars' : 'Project lines'}>
        {series.map((line) => {
          const { project: p, values, visible, dash } = line;
          const value = index === undefined ? line.total : values[index];
          const description = (visible ? 'Hide ' : 'Show ') + p.name + ' on chart';
          const figures = history(line);
          return (
            <div className="project line-row" style={style(p.color)} key={p.id}>
              <button
                className="rank-row"
                aria-pressed={visible}
                aria-description={
                  description +
                  '. The total includes all projects. ' +
                  (currency ? currency + ' · ' : '') +
                  figures
                }
                title={description + '\n' + figures}
                onClick={() => choose({ projects: { [p.id]: !visible } })}
                onPointerEnter={() => highlight(p.id)}
                onPointerLeave={() => highlight()}
                onFocus={(e) => e.target.matches(':focus-visible') && highlight(p.id)}
                onBlur={() => highlight()}
              >
                <span className={'line-swatch' + (bars && dash ? ' patterned' : '')} aria-hidden>
                  {visible && <Check />}
                </span>
                <span className="cut">{p.name}</span>
                {!bars && dash && (
                  <svg width="20" height="10" aria-hidden>
                    <path d="M0 5H20" strokeDasharray={dash} />
                  </svg>
                )}
                <strong>{amount(value)}</strong>
              </button>
              {open && value !== undefined && (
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
        <i aria-hidden className={bars ? 'stack-key' : undefined}>
          {bars &&
            active
              .slice(0, 5)
              .map(({ project: p }) => <span className="project" key={p.id} style={style(p.color)} />)}
          {bars && partial && <span className="other-projects" />}
        </i>
        All projects
        <strong>{amount(total)}</strong>
      </div>
      {open && count > 5 && (
        <button className="tlink" onClick={() => open()}>
          See all {count} projects
        </button>
      )}
    </div>
  );
}

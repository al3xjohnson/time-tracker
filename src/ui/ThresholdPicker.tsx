import { useId, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Check, Plus } from 'lucide-react';
import { maxAlertThresholds } from '../billing-model';
import { thresholdTime } from '../budget';

export const defaultThresholds = [80, 90, 100];
const quickPicks = [50, 75, ...defaultThresholds];
const suggestions = [85, 95, 65, 60, 70, 25, 40, 45, 55, 35];

export function ThresholdPicker({
  thresholds,
  budgetMs,
  custom,
  onCustom,
  onChange,
}: {
  thresholds: number[];
  budgetMs?: number;
  custom: string | null;
  onCustom: (value: string | null) => void;
  onChange: (points: number[], pending: string | null) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const editing = custom !== null;
  const full = thresholds.length >= maxAlertThresholds;
  const choices = [...new Set([...quickPicks, ...thresholds])].sort((a, b) => a - b);
  // Balance the rows so the seventh choice isn’t stranded on its own.
  const columns = Math.ceil(choices.length / Math.ceil(choices.length / 6));
  const point = custom && /^\d+$/.test(custom.trim()) ? Number(custom) : NaN;
  const error = full
    ? 'Deselect an alert to make room for another.'
    : !(point >= 1 && point <= 100)
      ? 'Enter a whole percentage from 1 to 100.'
      : thresholds.includes(point)
        ? 'An alert is already set for ' + point + '%.'
        : '';
  const at = (p: number) => budgetMs && thresholdTime((budgetMs * p) / 100);

  function focusInput() {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
    editor.current?.scrollIntoView({ block: 'nearest' });
  }
  useLayoutEffect(() => {
    if (editing) focusInput();
  }, [editing]);

  function open() {
    if (editing) return focusInput();
    onCustom(String(suggestions.find((p) => !thresholds.includes(p))));
  }
  function cancel() {
    onCustom(null);
    if (full) document.getElementById(id + '-' + thresholds[0])?.focus();
    else trigger.current?.focus();
  }
  function toggle(p: number) {
    if (thresholds.includes(p)) {
      onChange(
        thresholds.filter((n) => n !== p),
        custom,
      );
      // Removing a custom choice also removes the focused button.
      if (!quickPicks.includes(p)) requestAnimationFrame(() => trigger.current?.focus());
    } else {
      onChange([...thresholds, p], p === point ? null : custom);
    }
  }
  function add() {
    if (error) return;
    onChange([...thresholds, point], null);
    requestAnimationFrame(() => {
      const button = document.getElementById(id + '-' + point);
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
    });
  }
  return (
    <div className="threshold-picker" role="group" aria-labelledby={id}>
      <div className="threshold-heading">
        <strong id={id}>Alert me at</strong>
        <button
          type="button"
          className="tlink"
          onClick={() => onChange(thresholds.length ? [] : defaultThresholds, null)}
        >
          {thresholds.length ? 'Alert only when over budget' : 'Use defaults'}
        </button>
        <button
          type="button"
          className="tlink"
          ref={trigger}
          aria-expanded={editing}
          disabled={full}
          onClick={open}
        >
          <Plus aria-hidden="true" /> Custom
        </button>
      </div>
      <div className="threshold-grid" style={{ '--columns': columns } as CSSProperties}>
        {choices.map((p) => {
          const selected = thresholds.includes(p);
          const key = id + '-' + p;
          return (
            <button
              type="button"
              key={p}
              id={key}
              aria-pressed={selected}
              disabled={full && !selected}
              onClick={() => toggle(p)}
            >
              <span>
                {selected && <Check aria-hidden="true" />}
                {p}%
              </span>
              {budgetMs && <small>{at(p)}</small>}
            </button>
          );
        })}
      </div>
      {editing && (
        <div
          className="threshold-custom"
          ref={editor}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              cancel();
            }
          }}
        >
          <div className="threshold-value">
            <input
              ref={input}
              aria-label="Custom alert percentage"
              inputMode="numeric"
              value={custom}
              aria-invalid={!!error}
              aria-describedby={id + '-feedback'}
              onChange={(e) => onCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  add();
                }
              }}
            />
            <span aria-hidden="true">%</span>
          </div>
          <small id={id + '-feedback'} aria-live="polite" className={error ? 'error' : undefined}>
            {error ||
              (budgetMs
                ? at(point) + ' used · ' + at(100 - point) + ' left'
                : 'Set a budget to see alert times.')}
          </small>
          <button type="button" className="ghost" aria-label="Cancel custom alert" onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!!error} onClick={add}>
            Add
          </button>
        </div>
      )}
      <small aria-live="polite">
        {full && !editing && 'All ' + maxAlertThresholds + ' alerts selected. Deselect one to add another. '}
        {!thresholds.length
          ? 'Only the first overage will trigger a notification.'
          : budgetMs
            ? 'You’ll also get one alert when you go over ' + at(100) + '.'
            : 'You’ll also get one alert when you go over budget.'}
      </small>
    </div>
  );
}

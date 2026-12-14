import assert from 'node:assert/strict';
import test from 'node:test';
import { type Action, summary } from '../src/model';
import { Tracker } from '../src/store';

const projects = [1, 2, 3];
const states = [[], [1], [2], [3], [1, 2], [1, 3], [2, 3], [1, 2, 3]];
type Command = Extract<Action, { kind: 'start' | 'stop' | 'stopAll' }>;
const commands: Command[] = [{ kind: 'stopAll' }];
for (const id of projects) {
  commands.push(
    { kind: 'stop', id },
    { kind: 'start', id },
    { kind: 'start', id, mode: 'parallel' },
    { kind: 'start', id, mode: 'switch' },
  );
}

// A repeated start is a no-op even when the command specifies Switch.
// A new project needs an explicit decision if another timer is running.
function predict(active: number[], command: Command) {
  if (command.kind === 'stopAll') return [];
  if (command.kind === 'stop') return active.filter((id) => id !== command.id);
  if (active.includes(command.id)) return active;
  if (!active.length || command.mode === 'switch') return [command.id];
  if (command.mode === 'parallel') return [...active, command.id];
  return undefined;
}

test('timer commands preserve running projects and report totals across all three-project states', () => {
  const minute = 60_000;
  for (const active of states) {
    for (const command of commands) {
      const context = JSON.stringify({ active, command });
      let now = 0;
      const tracker = new Tracker(':memory:', () => now);
      try {
        // Give each project a completed minute. This exercises restarting a
        // stopped project, including a gap before the next running session.
        for (const id of projects) {
          tracker.apply({
            kind: 'create',
            name: String(id),
            color: 0,
            icon: 0,
            pinned: false,
            start: true,
            mode: 'parallel',
          });
        }
        now = minute;
        tracker.apply({ kind: 'stopAll' });
        for (const id of active) {
          now = (id + 1) * minute;
          tracker.apply({ kind: 'start', id, mode: 'parallel' });
        }
        now = 5 * minute;
        const before = tracker.snapshot();
        const next = predict(active, command);
        if (next === undefined) {
          assert.throws(() => tracker.apply(command), /still running/, context);
        } else {
          tracker.apply(command);
        }

        const running = next ?? active;
        const after = tracker.snapshot();
        // Rejections and redundant starts or stops must leave history intact.
        if (running.length === active.length && running.every((id) => active.includes(id)))
          assert.deepEqual(after, before, context);
        const { entries } = after;
        assert.deepEqual(
          entries
            .filter((e) => e.end === null)
            .map((e) => e.projectId)
            .sort(),
          [...running].sort(),
          context,
        );

        // Count occupied minutes independently of the report's interval merge.
        // Each slot credits every active project but contributes to elapsed time once.
        const slots = [projects, [], ...projects.map((n) => active.filter((id) => id <= n)), running];
        now = slots.length * minute;
        const report = summary(entries, 0, now, now);
        for (const id of projects) {
          const starts = slots.filter((slot, i) => slot.includes(id) && !slots[i - 1]?.includes(id));
          const occupied = slots.filter((slot) => slot.includes(id));
          assert.deepEqual(
            { count: report.counts.get(id), time: report.totals.get(id) },
            { count: starts.length, time: occupied.length * minute },
            context + ' project ' + id,
          );
        }
        assert.equal(report.total, slots.flat().length * minute, context);
        assert.equal(report.elapsed, slots.filter((slot) => slot.length).length * minute, context);
      } finally {
        tracker.close();
      }
    }
  }
});

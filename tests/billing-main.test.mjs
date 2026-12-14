import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { test } from 'node:test';
import { desktop } from './main-fixture.mjs';
import { exact } from '../src/billing-model.ts';

const create = { kind: 'create', name: 'Studio', color: 1, icon: 1, pinned: false, start: false };
const query = { period: 'month', day: new Date(2026, 10, 1).getTime() };

test('report IPC checks revisions, input and cancellation before showing an export destination', async (t) => {
  const { calls, invoke, act, dialog } = await desktop(t);
  assert.equal(invoke('budgets'), undefined);
  act(create);
  assert.throws(() => invoke('edit-bounds', 1, 1, 0, 10, 0), /changed/);
  for (const args of [
    [1, 1, 80, 10],
    [0, 1, 0, 5],
    [1, 0, 0, 1],
    [1, '1', 0, 1],
    [1, 2, -1, 0],
    [1, 1, 0, 8640000000000001],
  ])
    assert.throws(() => invoke('edit-bounds', ...args, 1), /Invalid time/);
  assert.equal(invoke('edit-bounds', 1, 1, 0, 10, 1).earliest, 0);
  await assert.rejects(invoke('billing-report', query, 0), /changed/);
  await assert.rejects(invoke('billing-report', { ...query, period: 'year' }, 1));
  await assert.rejects(invoke('billing-report', query, 1), /calculate/);
  await assert.rejects(invoke('billing-csv', { ...query, file: 'forbidden.csv' }, 1));
  assert.match((await invoke('billing-csv', query, 0)).error, /changed/);
  calls.worker.reply = () => ({ report: { totals: { tracked: 0 } } });
  assert.deepEqual(await invoke('billing-report', query, 1), { totals: { tracked: 0 } });
  const paused = Promise.withResolvers();
  calls.worker.reply = () => paused.promise;
  const request = invoke('billing-report', query, 1);
  act({ kind: 'hideAmounts', value: true });
  paused.resolve({ report: {} });
  await assert.rejects(request, /changed/);
  dialog.showSaveDialog = async () => ({ canceled: true });
  assert.deepEqual(await invoke('billing-csv', query, 2), { canceled: true });
  dialog.showSaveDialog = async () => {
    assert.match((await invoke('billing-csv', query, 2)).error, /Finish/);
    act({ kind: 'hideAmounts', value: false });
    return { filePath: 'stale.csv' };
  };
  assert.match((await invoke('billing-csv', query, 2)).error, /changed/);
  assert.ok(!calls.jobs.includes('billing-csv'));
  const jobs = [];
  dialog.showSaveDialog = async (_win, opts) => ({ filePath: opts.defaultPath });
  calls.worker.reply = (job) => {
    jobs.push(job);
    return {};
  };
  assert.deepEqual(await invoke('billing-csv', query, 3), {});
  act({ kind: 'hideAmounts', value: true });
  assert.deepEqual(await invoke('billing-csv', query, 4), {});
  assert.equal(jobs[0].hidden, false);
  assert.equal(jobs[1].hidden, true);
  assert.match(jobs[1].file, /hours-month-2026-11-01/);
  calls.worker.reply = () => ({ error: 'Drive unavailable.' });
  assert.equal((await invoke('billing-csv', query, 4)).error, 'Drive unavailable.');
  dialog.showSaveDialog = async () => {
    throw Error('secret filename');
  };
  assert.match((await invoke('billing-csv', query, 4)).error, /Could not export/);
  await calls.service.restoreWith(async () =>
    assert.throws(() => calls.service.claimBudgetAlerts(['test']), /Restore/),
  );
});

test('desktop budget delivery is opt-in, masks rates and cannot stop a replacement timer', async (t) => {
  for (const notifications of [true, false, 'denied', 'disabled']) {
    const { calls, invoke, act, time } = await desktop(t, { notifications });
    const budget = {
      minutes: 60,
      period: 'lifetime',
      basis: 'billable',
      overage: 'review',
      thresholds: [80, 90, 100],
      desktop: notifications !== 'disabled',
    };
    const billing = {
      effective: '2026-01-01',
      terms: { billable: true, rate: 123.45, currency: 'USD', rounding: exact, budget },
    };
    const meter = { projectId: 1, budget, used: 7200000, from: 0, until: Infinity };
    calls.worker.reply = (job) => (job.kind === 'meters' ? { meters: [meter] } : {});
    act({ ...create, billing, start: true });
    await flush();
    const update = invoke('budgets');
    assert.equal(update.alerts.length, 1);
    assert.match(update.alerts[0].message, /over budget/);
    assert.doesNotMatch(update.alerts[0].message, /123|USD/);
    assert.equal(calls.notifications?.length ?? 0, notifications === true ? 1 : 0);
    if (notifications === 'denied')
      assert.ok(calls.errors.includes('Desktop budget notification unavailable.'));
    calls.notifications?.[0].emit('click');
    time.take(5000)();
    const stale = invoke('snapshot').revision;
    act({ kind: 'stop', id: 1 });
    act({ kind: 'start', id: 1 });
    await flush();
    const current = invoke('snapshot').entries[0];
    assert.match(invoke('act', stale, { kind: 'stop', id: 1 }).error, /changed/);
    assert.deepEqual(invoke('snapshot').entries[0], current);
    assert.equal(current.end, null);
    assert.deepEqual(invoke('budgets').alerts, []);
    assert.equal(calls.notifications?.length ?? 0, notifications === true ? 1 : 0);
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { highlightDefines, planHighlights } from '../scripts/highlights.mjs';

const first = { id: 'timer', title: 'Timer', description: 'Start a timer.' };
const second = { id: 'backups', title: 'Backups', description: 'Keep another copy.', action: 'copies' };
const history = { '0.9.0': ['timer'] };

test('the renderer receives validated highlights, with published entries even in a preview', () => {
  const rows = JSON.parse(highlightDefines().__CLOCKSTITCH_HIGHLIGHTS__);
  const backfill = rows.filter((row) => row.version === '0.10.0');
  assert.equal(backfill.length, 10);
  assert.deepEqual(
    backfill.filter((row) => row.featured).map((row) => row.id),
    ['project-billing', 'assistant-setup'],
  );
  assert.equal(rows.find((row) => row.id === 'chat-timers').version, '0.9.0');
  assert.equal(rows.find((row) => row.id === 'parallel-projects').version, '0.5.0');
  assert.equal(rows.filter((row) => row.id === 'release-highlights').length, 1);
  assert(rows.some((row) => !row.archive));
});

test('preview, patch and minor candidates independently resolve the same pending IDs', () => {
  const catalog = [first, second];
  const preview = planHighlights(catalog, history);
  assert.deepEqual(
    preview.releases.map((item) => item.version),
    ['Unreleased', '0.9.0'],
  );
  const patch = planHighlights(catalog, history, '0.9.1');
  const minor = planHighlights(catalog, history, '0.10.0');
  assert.deepEqual(patch.history, { '0.9.1': ['backups'], ...history });
  assert.deepEqual(minor.history, { '0.10.0': ['backups'], ...history });
  assert.equal(minor.releases[0].action, 'copies');
  assert.equal(minor.releases[0].version, '0.10.0');
  assert.deepEqual(minor.pending, [second]);
  const quiet = planHighlights(
    [{ ...second, action: undefined, archive: true }, first],
    minor.history,
    '1.0.0',
  );
  assert.deepEqual(quiet.history, minor.history);
  assert.deepEqual(quiet.pending, []);
  assert.equal(quiet.releases[0].action, undefined);
  assert.equal(quiet.releases[0].version, '0.10.0');
  assert.deepEqual(history, { '0.9.0': ['timer'] });
});

test('release preparation rejects missing, duplicate, malformed and manually versioned highlights', () => {
  for (const override of [
    { version: '0.10.0' },
    { description: ' ' },
    { title: '' },
    { id: 'two words' },
    { icon: 'Unknown' },
    { action: 'unknown' },
    { archive: 'yes' },
    { archive: true },
  ]) {
    assert.throws(() => planHighlights([first, { ...second, ...override }], history, '0.10.0'), /highlight/i);
  }
  assert.throws(() => planHighlights([first, first], history), /Duplicate highlight/);
  assert.throws(() => planHighlights([second], history), /Missing published/);
  assert.throws(() => planHighlights([first], { '0.9.0': ['timer', 'timer'] }), /Duplicate release/);
  assert.throws(() => planHighlights([first], history, '0.9.0'), /release order/);
  assert.throws(() => planHighlights([first], history, '0.8.0'), /release order/);
  assert.throws(() => planHighlights([first], history, 'v1.0.0'), /version/);
  assert.throws(() => planHighlights([{ ...first, archive: true }], history), /current highlight/);
  assert.throws(() => planHighlights([first], {}), /history/);
});

test('zero, one or two banners per release, never three or mixed carry-over', () => {
  const featured = { ...second, featured: true };
  const other = { ...featured, id: 'other' };
  const old = { ...first, featured: true };
  assert.equal(planHighlights([old, featured, other], history).pending.length, 2);
  assert.throws(
    () => planHighlights([old, featured, other, { ...featured, id: 'third' }], history),
    /at most two/i,
  );
  assert.throws(
    () => planHighlights([old, featured, { ...other, featured: false, includePrevious: true }], history),
    /carry forward/,
  );
  for (const field of ['featured', 'includePrevious']) {
    assert.throws(() => planHighlights([first, { ...second, [field]: 1 }], history), /invalid highlight/i);
  }
});

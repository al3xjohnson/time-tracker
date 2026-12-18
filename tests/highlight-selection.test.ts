import assert from 'node:assert/strict';
import test from 'node:test';
import { selectHighlights } from '../src/ui/highlightSelection';
import catalog from '../src/ui/highlights.json' with { type: 'json' };
import ledger from '../src/ui/highlight-history.json' with { type: 'json' };

// Build the same fixture a development build sees: pending entries plus the ledger.
const published = Object.entries(ledger).flatMap(([version, ids]) =>
  ids.map((id) => ({ ...catalog.find((item) => item.id === id)!, version })),
);
const pending = catalog
  .filter((item) => !published.some((other) => other.id === item.id))
  .map((item) => ({ ...item, version: 'Unreleased' }));
const next = [...pending, ...published];
// A development checkout labels new entries Unreleased; a staged release tree has
// already recorded them under the new version. Either way the first group is current.
const latest = next.filter((item) => item.version === next[0].version);
const ids = (items: { id: string }[]) => items.map((item) => item.id);
const item = (id: string, version: string, extra = {}) => ({ id, version, ...extra });

test('minor releases add to the page for their major version', () => {
  for (const previous of [undefined, '0.10.0', '0.9.0', '0.6.0']) {
    const { banners, rows, carried, earlier, primary } = selectHighlights(next, previous);
    assert.deepEqual(ids(banners), ['project-billing', 'assistant-setup']);
    assert.deepEqual(ids(rows), ids(latest));
    assert(ids(carried).includes('hour-budgets'));
    assert.equal(ids(carried).includes('multiple-assistants'), previous === '0.6.0');
    assert(!ids(carried).includes('chat-timers'));
    assert.deepEqual([...earlier], []);
    assert.equal(primary.length, 7);
  }
});

test('history shows exactly one release', () => {
  const current = selectHighlights(next, undefined, 'Unreleased');
  assert.deepEqual(ids(current.rows), ids(pending));
  assert.deepEqual([...current.banners, ...current.earlier, ...current.carried], []);
  const old = selectHighlights(next, undefined, '0.10.0');
  assert.deepEqual(ids([...old.banners, ...old.rows]), ledger['0.10.0']);
  assert.deepEqual(ids(selectHighlights(next, undefined, '0.9.0').rows), ledger['0.9.0']);
});

test('a major release starts a new page', () => {
  const view = selectHighlights(
    [item('a', '1.0.0'), item('b', '1.0.0', { featured: true }), item('c', '0.10.0', { featured: true })],
    undefined,
  );
  assert.deepEqual(ids(view.banners), ['b']);
  assert.deepEqual(ids(view.rows), ['a']);
  assert.deepEqual(ids(view.carried), []);
  assert.deepEqual(ids(view.earlier), ['c']);
  const grown = selectHighlights([item('d', '1.1.0'), item('a', '1.0.0'), item('c', '0.10.0')]);
  assert.deepEqual(ids(grown.rows), ['d']);
  assert.deepEqual(ids(grown.carried), ['a']);
  assert.deepEqual(ids(grown.earlier), ['c']);
});

test('banners come from the newest release with featured highlights', () => {
  const view = selectHighlights([
    item('n', '0.12.0'),
    item('f1', '0.11.0', { featured: true }),
    item('f2', '0.10.0', { featured: true }),
  ]);
  assert.deepEqual(ids(view.banners), ['f1']);
  assert.deepEqual(ids(view.rows), ['n']);
  assert.deepEqual(ids(view.carried), ['f2']);
  const newest = selectHighlights([
    item('f3', 'Unreleased', { featured: true }),
    item('f1', '0.11.0', { featured: true }),
  ]);
  assert.deepEqual(ids(newest.banners), ['f3']);
  assert.deepEqual(ids(newest.carried), ['f1']);
});

test('read releases outside the current major stay hidden', () => {
  const releases = [
    item('new', '1.1.0'),
    item('major', '1.0.0'),
    item('old', '0.10.0'),
    item('older', '0.9.0'),
    item('arch', '1.0.0', { archive: true }),
  ];
  const read = selectHighlights(releases, '1.0.0');
  assert.deepEqual(ids(read.rows), ['new']);
  assert.deepEqual(ids(read.carried), ['major']);
  assert.deepEqual(ids(read.earlier), []);
  assert.equal(read.since, 1);
  const returning = selectHighlights(releases, '0.9.0');
  assert.deepEqual(ids(returning.earlier), ['old']);
  assert.deepEqual(ids(returning.carried), ['major', 'arch']);
});

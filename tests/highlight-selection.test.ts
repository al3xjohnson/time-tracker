import assert from 'node:assert/strict';
import test from 'node:test';
import { selectHighlights } from '../src/ui/highlightSelection';
import catalog from '../src/ui/highlights.json' with { type: 'json' };
import ledger from '../src/ui/highlight-history.json' with { type: 'json' };

// A staged release also has the candidate in its ledger. Build the same fixture
// in development, patch and minor builds by starting at the published baseline.
const history = Object.entries(ledger);
const published = history
  .slice(history.findIndex(([version]) => version === '0.10.0'))
  .flatMap(([version, ids]) => ids.map((id) => ({ ...catalog.find((item) => item.id === id)!, version })));
const next = [
  { ...catalog.find((item) => item.id === 'project-colors-and-icons')!, version: '0.10.1' },
  ...published,
];
const ids = (items: { id: string }[]) => items.map((item) => item.id);

test('next release retains both features for upgraders and returning readers without copying history', () => {
  for (const previous of [undefined, '0.10.0', '0.9.0', '0.6.0']) {
    const { banners, rows, carried, earlier } = selectHighlights(next, previous);
    assert.deepEqual(ids(banners), ['project-billing', 'assistant-setup']);
    assert.deepEqual(ids(rows), ['project-colors-and-icons']);
    assert.equal(carried.length, 8);
    assert(!ids(earlier).includes('chat-timers'));
    if (previous === '0.6.0') assert(ids(earlier).includes('multiple-assistants'));
  }
  const current = selectHighlights(next, undefined, '0.10.1');
  assert.deepEqual(ids(current.rows), ['project-colors-and-icons']);
  assert.deepEqual([...current.banners, ...current.earlier, ...current.carried], []);
  const old = selectHighlights(next, undefined, '0.10.0');
  assert.deepEqual(ids([...old.banners, ...old.rows]), ledger['0.10.0']);
  assert.deepEqual(ids(selectHighlights(next, undefined, '0.9.0').rows), ledger['0.9.0']);
});

test('the following release uses only its own banner choices', () => {
  for (const featured of [true, false]) {
    const view = selectHighlights([{ version: '0.11.0', featured }, ...next], '0.10.1');
    assert.equal(view.banners.length, Number(featured));
    assert.equal(view.rows.length, Number(!featured));
    assert.deepEqual([...view.earlier, ...view.carried], []);
  }
});

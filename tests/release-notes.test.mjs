import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseChanges } from '../scripts/release-notes.mjs';

test('GitHub release notes only include the requested version from the changelog', () => {
  const text = [
    '# Changelog',
    '## Unreleased',
    'Upcoming work',
    '## [1.2.30](https://example.com) · Upcoming',
    'Other version',
    '## [1.2.3](https://example.com)',
    '### Fixed',
    '- Corrected a timer',
    '## 1.2.2',
    'Previous changes',
  ].join('\r\n');
  assert.equal(releaseChanges(text, '1.2.3'), '### Fixed\n- Corrected a timer');
  assert.equal(releaseChanges(text, '1.2.2'), 'Previous changes');
  const actual = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(releaseChanges(actual, pkg.version).length > 0);
});

test('Missing, empty and duplicate release notes stop publishing', () => {
  for (const text of ['## Unreleased\nSoon', '## [1.2.3]\n\n## 1.2.2\nOld', '## 1.2.3\nA\n## [1.2.3]\nB'])
    assert.throws(() => releaseChanges(text, '1.2.3'), /one non-empty CHANGELOG/);
});

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { latestVersion } from './release-policy.mjs';

export const catalogPath = 'src/ui/highlights.json';
export const historyPath = 'src/ui/highlight-history.json';
const icons = [
  'Sparkles',
  'History',
  'Plug',
  'ShieldCheck',
  'RefreshCw',
  'MessageSquareText',
  'CloudCheck',
  'Trash2',
  'Timer',
  'PanelTop',
];
const fields = ['id', 'title', 'description', 'icon', 'action', 'archive'];
const text = (s) => typeof s === 'string' && s.trim().length > 0 && s === s.trim() && !/[\r\n]/.test(s);

// A stable ID belongs to its first release, even after copy edits or a shortcut change.
export function planHighlights(catalog, history, version) {
  if (
    !Array.isArray(catalog) ||
    !catalog.length ||
    !history ||
    typeof history !== 'object' ||
    Array.isArray(history) ||
    !Object.keys(history).length
  )
    throw Error('Expected a highlight catalog and release history.');
  if (version !== undefined && latestVersion(['v' + version]) !== version)
    throw Error('Invalid highlight release version.');
  const byId = new Map();
  for (const item of catalog) {
    if (
      !item ||
      !text(item.id) ||
      !/^[a-z][a-z0-9-]*$/.test(item.id) ||
      !text(item.title) ||
      !text(item.description) ||
      (item.icon !== undefined && !icons.includes(item.icon)) ||
      (item.action !== undefined && !['assistants', 'copies'].includes(item.action)) ||
      (item.archive !== undefined && typeof item.archive !== 'boolean') ||
      Object.keys(item).some((field) => !fields.includes(field))
    )
      throw Error(
        'Invalid highlight ' +
          (item?.id ?? 'entry') +
          '. Check ' +
          catalogPath +
          ' and omit version numbers.',
      );
    if (byId.has(item.id)) throw Error('Duplicate highlight ID: ' + item.id);
    byId.set(item.id, item);
  }

  const assigned = new Set();
  let newer = version;
  for (const [release, ids] of Object.entries(history)) {
    if (
      latestVersion(['v' + release]) !== release ||
      (newer && (newer === release || latestVersion(['v' + newer, 'v' + release]) !== newer)) ||
      !Array.isArray(ids) ||
      !ids.length
    )
      throw Error('Invalid highlight release order or empty release: ' + release);
    newer = release;
    for (const id of ids) {
      if (!byId.has(id))
        throw Error('Missing published highlight ' + id + '. Keep its ID and archive it instead.');
      if (assigned.has(id)) throw Error('Duplicate release assignment: ' + id);
      assigned.add(id);
    }
  }
  const pending = catalog.filter((item) => !assigned.has(item.id));
  if (version && pending.some((item) => item.archive)) throw Error('New highlights cannot start archived.');
  if (!catalog.some((item) => !item.archive)) throw Error('Keep at least one current highlight.');
  const groups = pending.length
    ? { [version ?? 'Unreleased']: pending.map((item) => item.id), ...history }
    : history;
  const releases = Object.entries(groups).flatMap(([version, ids]) =>
    ids.map((id) => ({ ...byId.get(id), version })),
  );
  return { history: groups, pending, releases };
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: 'pipe' }).trimEnd();

// Tags predating What's new have no ledger. Only those releases use the checked-in seed.
export function publishedHistory(tag, seed) {
  if (!git('ls-tree', '--name-only', tag, '--', historyPath)) return seed;
  return JSON.parse(git('show', tag + ':' + historyPath));
}

export function highlightDefines() {
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const catalog = read(catalogPath);
  const seed = read(historyPath);
  let plan = planHighlights(catalog, seed);
  // Staged candidates and tagged sources are self-contained. In a development
  // checkout, recover already shipped IDs from local tags before previewing new ones.
  if (plan.pending.length && existsSync('.git')) {
    const previous = latestVersion(git('tag', '--list', 'v*').split('\n'));
    if (previous) plan = planHighlights(catalog, publishedHistory('refs/tags/v' + previous, seed));
  }
  return { __CLOCKSTITCH_HIGHLIGHTS__: JSON.stringify(plan.releases) };
}

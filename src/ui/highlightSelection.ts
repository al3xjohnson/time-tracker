type Item = {
  version: string;
  archive?: boolean;
  featured?: boolean;
  action?: string;
};

// Only a major release starts a new What’s new page. Pending entries are labelled
// Unreleased and ship as the next release, so they share the newest published major.
function majors(versions: string[]) {
  const published = versions.find((version) => version !== 'Unreleased');
  const base = published ? Number.parseInt(published, 10) : 0;
  return new Map(
    versions.map((version) => [version, version === 'Unreleased' ? base : Number.parseInt(version, 10)]),
  );
}

// History always shows exactly one release. The overview combines every release
// of the newest major version, newest first, independent of the user's read marker.
export function selectHighlights<T extends Item>(releases: T[], previous?: string, history?: string) {
  const versions = [...new Set(releases.map((item) => item.version))];
  const major = majors(versions);
  const current = history ?? versions[0];
  const primary = history
    ? [current]
    : versions.filter((version) => major.get(version) === major.get(current));
  const since = previous ? versions.indexOf(previous) : -1;
  const visible = releases.filter((item) => {
    if (history) return item.version === history;
    const unread = since > 0 && versions.indexOf(item.version) < since;
    if (!unread && (item.archive || (since > 0 && !primary.includes(item.version)))) return false;
    // Older chat highlights link to the same setup as the new assistant card.
    return !(
      item.archive &&
      item.action &&
      releases.some((other) => !other.archive && other.action === item.action)
    );
  });
  // Banners come from the newest release in the page that has featured highlights.
  const lead = primary.find((version) => visible.some((item) => item.featured && item.version === version));
  const banners: T[] = [];
  const rows: T[] = [];
  const earlier: T[] = [];
  const carried: T[] = [];
  for (const item of visible) {
    if (item.featured && item.version === lead) banners.push(item);
    else if (item.version === current) rows.push(item);
    else if (primary.includes(item.version)) carried.push(item);
    else earlier.push(item);
  }
  return { banners, rows, carried, earlier, since, primary };
}

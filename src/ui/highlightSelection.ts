type Item = {
  version: string;
  archive?: boolean;
  featured?: boolean;
  includePrevious?: boolean;
  action?: string;
};

// History always shows exactly one release. Carry-over is an overview choice
// for one release only, independent of the user's read marker.
export function selectHighlights<T extends Item>(releases: T[], previous?: string, history?: string) {
  const versions = [...new Set(releases.map((item) => item.version))];
  const current = history ?? versions[0];
  const carry = !history && releases.some((item) => item.version === current && item.includePrevious);
  const lead = carry ? versions[1] : current;
  const since = previous ? versions.indexOf(previous) : -1;
  const banners: T[] = [];
  const rows: T[] = [];
  const earlier: T[] = [];
  const carried: T[] = [];
  for (const item of releases) {
    const primary = item.version === current || item.version === lead;
    if (history) {
      if (!primary) continue;
    } else {
      const unread = since > 0 && versions.indexOf(item.version) < since;
      if (!unread && (item.archive || (since > 0 && !primary))) continue;
      // Older chat highlights link to the same setup as the new assistant card.
      if (
        item.archive &&
        item.action &&
        releases.some((other) => !other.archive && other.action === item.action)
      )
        continue;
    }
    if (item.featured && item.version === lead) banners.push(item);
    else if (item.version === current) rows.push(item);
    else if (primary) carried.push(item);
    else earlier.push(item);
  }
  return { banners, rows, carried, earlier, since, carry };
}

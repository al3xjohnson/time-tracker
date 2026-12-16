// SQLite, CSV and backups store these indexes. Append only.
export const colors = [
  ['Iris', '#5852d9', '#afa9ff'],
  ['Tangerine', '#d65e1c', '#ff9e68'],
  ['Lagoon', '#008575', '#5cdbc3'],
  ['Sky', '#2673c2', '#82beff'],
  ['Berry', '#b43e79', '#f5a5cd'],
  ['Moss', '#56841b', '#afdd72'],
  ['Slate', '#606c82', '#b2bfd3'],
  ['Crimson', '#bc293a', '#ff757f'],
  ['Ochre', '#966900', '#ffd256'],
  ['Orchid', '#9138b3', '#dc91ff'],
  ['Cyan', '#007d98', '#53d9ff'],
  ['Chestnut', '#824a33', '#d79b7b'],
] as const;
export const symbolNames = [
  'Layers',
  'Trophy',
  'Blocks',
  'Server',
  'Inbox',
  'Folder',
  'Code',
  'Briefcase',
  'Mechanical engineering',
  'Electrical engineering',
  'Drafting',
  'Software development',
  'Artificial intelligence',
  'Machine learning',
  'Data',
  'Automation',
  'Talent acquisition',
  'Team',
  'Biomedical research',
  'Healthcare',
  'Quick service and restaurants',
  'Manufacturing',
  'Retail',
  'Logistics',
] as const;

type Assignment = { color: number; archived: boolean };
export function projectDefaults(projects: readonly Assignment[]) {
  const usage = colors.map(() => 0);
  function record(project: Assignment) {
    if (!project.archived) usage[project.color]++;
  }
  projects.forEach(record);
  return {
    record,
    next(index: number) {
      return { color: usage.indexOf(Math.min(...usage)), icon: index % symbolNames.length };
    },
  };
}

// Use the matched release section from the tested commit. Do not publish
// roadmap text, other versions or notes from the working directory.
export function releaseChanges(changelog, version) {
  const sections = changelog
    .replace(/\r\n/g, '\n')
    .split(/^##[ \t]+/m)
    .slice(1);
  const matches = sections.filter((section) => {
    const heading = section.split('\n', 1)[0].trim();
    return (
      heading === version ||
      heading === '[' + version + ']' ||
      (heading.startsWith('[' + version + '](') && heading.includes(')'))
    );
  });
  const body = matches[0]?.split('\n').slice(1).join('\n').trim();
  if (matches.length !== 1 || !body)
    throw Error('Expected one non-empty CHANGELOG.md section for ' + version + '.');
  return body;
}

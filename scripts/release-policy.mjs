const numericVersion = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;

export function checkBuild(build, head) {
  if (
    build.head_sha !== head ||
    build.event !== 'push' ||
    build.head_branch !== 'main' ||
    build.path !== '.github/workflows/desktop.yml' ||
    build.status !== 'completed' ||
    build.conclusion !== 'success'
  ) {
    throw Error('Expected a passing Clockstitch desktop push run for this commit on main.');
  }
}

// The attest job depends on the installer build and both native test matrices.
export function requireAttestationJob(jobs) {
  if (!jobs.some((job) => job.name === 'attest' && job.conclusion === 'success')) {
    throw Error(
      'This push has no successful installer attestation. Use a full main build with a new release version.',
    );
  }
}

// gh api --paginate --slurp returns one array per page, including [[]] for a repo without tags.
export function releaseTagRefs(pages) {
  if (!Array.isArray(pages) || !pages.length || !pages.every(Array.isArray)) {
    throw Error('Expected tag pages from GitHub.');
  }
  return pages.flat().map((tag) => {
    if (typeof tag?.name !== 'string' || !tag.name) throw Error('Invalid tag from GitHub.');
    return { ref: 'refs/tags/' + tag.name };
  });
}

// Compare components numerically so 0.10.0 follows 0.9.9. Ignore unrelated tags.
export function isNewVersion(version, refs) {
  if (!numericVersion.test(version)) throw Error('Use a numeric release version.');
  const parts = version.split('.').map(Number);
  for (const { ref } of refs) {
    if (!ref.startsWith('refs/tags/v')) continue;
    const tag = ref.slice('refs/tags/v'.length);
    if (!numericVersion.test(tag)) continue;
    const previous = tag.split('.').map(Number);
    const index = parts.findIndex((value, i) => value !== previous[i]);
    if (index === -1 || parts[index] < previous[index]) return false;
  }
  return true;
}

export function latestBuildId(runs, head) {
  const build = runs[0];
  if (!build || !Number.isSafeInteger(build.id) || build.id < 1)
    throw Error('No desktop push build found for this main commit.');
  if (build.status !== 'completed' || build.conclusion !== 'success')
    throw Error('Wait for a successful desktop push build on main. Check ' + build.html_url);
  checkBuild(build, head);
  return String(build.id);
}

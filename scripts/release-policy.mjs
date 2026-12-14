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

// Release jobs use only the installers from the reusable desktop workflow
// that already passed in this same run. An arbitrary dispatch is ineligible.
export function checkReleaseRun(build, head, runId) {
  if (
    !Number.isSafeInteger(build.id) ||
    String(build.id) !== runId ||
    build.head_sha !== head ||
    build.head_branch !== 'main' ||
    build.event !== 'workflow_dispatch' ||
    build.path !== '.github/workflows/publish.yml' ||
    build.status !== 'in_progress' ||
    build.conclusion !== null
  )
    throw Error('Expected this active Clockstitch release run on main.');
}

// Only scans from this candidate's quality job qualify, never a nightly run.
export function requireSecurityChecks(jobs, hosted = false) {
  const name = hosted ? 'desktop / quality' : 'quality';
  const quality = jobs.find((job) => job.name === name && job.conclusion === 'success');
  for (const check of [
    'Check workflows with zizmor',
    'Scan dependencies with OSV',
    'Verify npm signatures',
  ]) {
    if (!quality?.steps?.some((step) => step.name === check && step.conclusion === 'success'))
      throw Error('Missing successful security check: ' + check);
  }
}

// The attest job depends on the installer build and both native test matrices.
export function requireAttestationJob(jobs, hosted = false) {
  if (
    !jobs.some(
      (job) =>
        (job.name === 'attest' || (hosted && job.name === 'desktop / attest')) &&
        job.conclusion === 'success',
    )
  ) {
    throw Error('Missing successful installer attestation. Start a new release with full installer tests.');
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

export function latestVersion(tags) {
  const versions = tags
    .filter((tag) => tag.startsWith('v') && numericVersion.test(tag.slice(1)))
    .map((tag) => tag.slice(1));
  return versions.sort((a, b) => {
    const left = a.split('.').map(Number);
    const right = b.split('.').map(Number);
    return right[0] - left[0] || right[1] - left[1] || right[2] - left[2];
  })[0];
}

export function nextVersion(tags, bump) {
  const last = latestVersion(tags);
  if (!last) throw Error('No previous stable release tag found.');
  const index = ['major', 'minor', 'patch'].indexOf(bump);
  if (index < 0) throw Error('Choose patch, minor or major.');
  const parts = last.split('.').map(Number);
  parts[index]++;
  parts.fill(0, index + 1);
  const version = parts.join('.');
  if (!numericVersion.test(version)) throw Error('Version component exceeds the supported limit.');
  return version;
}

export function latestStableTag(refs) {
  const tags = refs
    .filter(({ ref }) => ref.startsWith('refs/tags/'))
    .map(({ ref }) => ref.slice('refs/tags/'.length));
  return latestVersion(tags);
}

export function isNewVersion(version, refs) {
  if (!numericVersion.test(version)) throw Error('Use a numeric release version.');
  const latest = latestStableTag(refs);
  return !latest || (version !== latest && latestVersion(['v' + latest, 'v' + version]) === version);
}

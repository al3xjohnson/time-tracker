import { readFileSync } from 'node:fs';
import pkg from '../package.json' with { type: 'json' };
import { isNewVersion } from './release-policy.mjs';

const refs = JSON.parse(readFileSync(0, 'utf8'));
if (!Array.isArray(refs) || refs.some((entry) => typeof entry?.ref !== 'string')) {
  throw Error('Expected a list of tag references from GitHub.');
}
const release = isNewVersion(pkg.version, refs);
console.error(
  release
    ? `Building and testing installers for Clockstitch ${pkg.version}.`
    : `Clockstitch ${pkg.version} is already tagged or superseded. Skipping installers.`,
);
console.log('release=' + release);

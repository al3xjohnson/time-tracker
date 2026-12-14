import { readFileSync } from 'node:fs';
import pkg from '../package.json' with { type: 'json' };
import { isNewVersion, releaseTagRefs } from './release-policy.mjs';

const refs = releaseTagRefs(JSON.parse(readFileSync(0, 'utf8')));
const release = isNewVersion(pkg.version, refs);
console.error(
  release
    ? `Building and testing installers for Clockstitch ${pkg.version}.`
    : `Clockstitch ${pkg.version} is already tagged or superseded. Skipping installers.`,
);
console.log('release=' + release);

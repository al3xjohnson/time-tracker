// NSIS also runs this build-time helper on the uninstaller before embedding it.
import { execFileSync } from 'node:child_process';
import { renameSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
const source = resolve(process.argv[2]);
const {
  CLOCKSTITCH_WINDOWS_SIGNER: custom,
  CLOCKSTITCH_TEST_CERT: cert,
  CLOCKSTITCH_TEST_KEY: key,
  CLOCKSTITCH_SIGNTOOL: tool,
} = process.env;
if (custom) execFileSync(custom, [source], { stdio: 'inherit' });
else {
  if (!key || !cert) throw Error('Missing signing credentials.');
  const output = source + '.signed';
  execFileSync(
    tool,
    [
      'sign',
      '-nolegacy',
      '-certs',
      cert,
      '-key',
      key,
      '-n',
      'Clockstitch',
      '-h',
      'sha256',
      '-in',
      source,
      '-out',
      output,
    ],
    { stdio: 'inherit' },
  );
  renameSync(output, source);
}
execFileSync(tool, ['verify', ...(custom ? [] : ['-ignore-crl', '-CAfile', cert]), '-in', source], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
if (process.env.CLOCKSTITCH_UNINSTALL_COPY) copyFileSync(source, process.env.CLOCKSTITCH_UNINSTALL_COPY);
console.log('Verified Authenticode signature for', source);

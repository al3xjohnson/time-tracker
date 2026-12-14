import { readdir, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { digest } from '../runtime.mjs';

export async function updateChecksums(out) {
  const names = (await readdir(out))
    .filter(
      (n) =>
        /^Clockstitch-(Windows|macOS)-(arm64|x64)\.zip$/.test(n) ||
        ['Clockstitch-Setup.exe', 'Clockstitch.dmg'].includes(n),
    )
    .sort();
  let lines = '';
  for (const n of names) {
    const entry = (await digest(join(out, n))) + '  ' + n + '\n';
    await writeFile(join(out, n + '.sha256'), entry);
    lines += entry;
  }
  const manifest = join(out, 'SHA256SUMS.txt');
  await writeFile(manifest + '.' + process.pid, lines);
  await rename(manifest + '.' + process.pid, manifest);
}

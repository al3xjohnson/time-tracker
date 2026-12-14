import { readdir, writeFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../runtime.mjs';

export async function updateChecksums(out, known = new Map()) {
  const names = (await readdir(out))
    .filter(
      (n) =>
        /^Clockstitch-(Windows|macOS)-(arm64|x64)\.zip$/.test(n) ||
        ['Clockstitch-Setup.exe', 'Clockstitch.dmg'].includes(n),
    )
    .sort();
  let lines = '';
  for (const n of names) {
    const hash = known.get(n) || (await digest(join(out, n)));
    const entry = hash + '  ' + n + '\n';
    await writeFile(join(out, n + '.sha256'), entry);
    lines += entry;
  }
  const manifest = join(out, 'SHA256SUMS.txt');
  await writeFile(manifest + '.' + process.pid, lines);
  await rename(manifest + '.' + process.pid, manifest);
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await updateChecksums(resolve(process.argv[2] || 'release'));
}

import { packager } from '@electron/packager';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cache, runtime, version } from './runtime.mjs';
export async function bundleApp(platform, arch, out) {
  const meta = JSON.parse(await readFile('build/package.json', 'utf8'));
  const mac = platform === 'darwin';
  for (const cpu of arch === 'universal' ? ['arm64', 'x64'] : [arch]) await runtime(platform, cpu);
  const [dir] = await packager({
    dir: resolve('build'),
    name: 'Tandem',
    executableName: 'Tandem',
    out,
    arch,
    platform,
    overwrite: true,
    prune: false,
    asar: true,
    osxUniversal: { mergeASARs: true },
    appBundleId: 'app.tandem.timetracker',
    appCategoryType: 'public.app-category.productivity',
    electronVersion: version,
    electronZipDir: cache,
    appVersion: meta.version,
    icon: resolve('build/mark.' + (mac ? 'icns' : 'ico')),
    ignore: [/^\/(tandem(\.cmd)?|connector\.cjs|mark\.ico|mark\.icns)$/],
    extraResource: [
      resolve('build/connector.cjs'),
      resolve('build/' + (mac ? 'tandem' : 'tandem.cmd')),
      resolve('build/NOTICES.txt'),
    ],
    win32metadata: { CompanyName: 'Tandem', FileDescription: 'Tandem time tracker' },
  });
  return dir;
}

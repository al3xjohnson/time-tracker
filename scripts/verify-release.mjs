// Exercise the same manifest reader, download limits and versioned URLs as the desktop client.
// Never execute or save a public installer. Only fixed Clockstitch endpoints are contacted.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { html, parse } from 'parse5';
import {
  download,
  installers,
  installerLimit,
  installerUrl,
  manifestUrl,
  readManifest,
  releases,
  agent,
} from '../src/updates.ts';

const site = 'https://clockstitch.com/';
const latest = releases + '/latest/download/';
const day = 86400000;

async function destination(url) {
  const result = await fetch(url, {
    method: 'HEAD',
    redirect: 'manual',
    headers: { 'User-Agent': agent },
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
  });
  if (![301, 302, 307, 308].includes(result.status)) throw Error('Expected a release redirect for ' + url);
  return result.headers.get('location');
}

// Walk the parsed document, excluding template contents and text in scripts,
// comments or attributes. Never navigate to a URL supplied by the page.
function checkLinks(source) {
  const nodes = [parse(source)];
  const anchors = [];
  while (nodes.length) {
    const node = nodes.pop();
    if (node.tagName === 'a' && node.namespaceURI === html.NS.HTML) {
      const attribute = (name) => node.attrs.find((a) => a.name === name && !a.namespace)?.value;
      anchors.push({ id: attribute('id'), href: attribute('href') });
    }
    for (const child of node.childNodes ?? []) nodes.push(child);
  }
  for (const [platform, file] of Object.entries(installers)) {
    const buttons = anchors.filter((a) => a.id === platform);
    if (buttons.length !== 1 || buttons[0].href !== latest + file)
      throw Error('Wrong website download for ' + platform);
    if (!anchors.some((a) => a.href === latest + file + '.sha256'))
      throw Error('Missing checksum link for ' + platform);
  }
}

export async function verifyRelease({
  publicKeys,
  expectedTag,
  metadataOnly = false,
  clock = Date.now,
  report = console.log,
}) {
  async function read(url, limit = 65536) {
    const parts = [];
    await download(url, limit, async (bytes) => {
      parts.push(bytes);
    });
    return Buffer.concat(parts);
  }
  const release = readManifest(await read(manifestUrl), publicKeys, clock());
  const tag = 'v' + release.version;
  if (expectedTag !== undefined && tag !== expectedTag)
    throw Error('Expected ' + expectedTag + ', found ' + tag);
  const until = new Date(release.expires).toISOString();
  const remaining = release.expires - clock();
  if (remaining <= 0) throw Error('Signed update expired on ' + until);
  report('Signed update ' + tag + ' expires on ' + until);
  if (remaining <= 14 * day)
    report(
      '::warning::Clockstitch ' +
        tag +
        ' update expires on ' +
        until +
        '. Plan an approved release before expiry.',
    );
  const pinned = releases + '/download/' + tag + '/';
  if ((await destination(manifestUrl)) !== pinned + 'clockstitch-update.json')
    throw Error('The public manifest does not point to ' + tag);
  checkLinks((await read(site, 1024 * 1024)).toString('utf8'));
  for (const [platform, file] of Object.entries(installers)) {
    const url = installerUrl(release.version, file);
    if ((await destination(latest + file)) !== url) throw Error('Wrong release for ' + file);
    if ((await destination(latest + file + '.sha256')) !== url + '.sha256')
      throw Error('Wrong checksum release for ' + file);
    const checksum = (await read(latest + file + '.sha256', 1024)).toString('utf8').trim();
    if (checksum !== release[platform] + '  ' + file) throw Error('Invalid checksum file for ' + file);
    if (!metadataOnly) {
      const hash = createHash('sha256');
      await download(url, installerLimit, async (chunk) => {
        hash.update(chunk);
      });
      if (hash.digest('hex') !== release[platform]) throw Error('Installer hash mismatch for ' + file);
    }
    report(
      file +
        (metadataOnly ? ' links and checksum file verified' : ' download verified') +
        ' · ' +
        release[platform],
    );
  }
  if ((await destination(releases + '/latest')) !== releases + '/tag/' + tag)
    throw Error('The latest public release does not match ' + tag);
  if (release.expires <= clock()) throw Error('Update expired during verification.');
  return tag;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { values } = parseArgs({
    options: { 'metadata-only': { type: 'boolean' }, tag: { type: 'string' } },
  });
  const { publicKeys } = JSON.parse(readFileSync(new URL('../src/update-key.json', import.meta.url), 'utf8'));
  await verifyRelease({
    publicKeys,
    expectedTag: values.tag,
    metadataOnly: values['metadata-only'],
    report(line) {
      console.log(line);
      if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, line.replace('::warning::', '**Warning** ') + '\n\n');
    },
  });
}

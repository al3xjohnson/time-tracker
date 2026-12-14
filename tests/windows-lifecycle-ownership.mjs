import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { digest } from '../scripts/runtime.mjs';

export function requireLifecycleToken(env = process.env) {
  const token =
    typeof env.CLOCKSTITCH_LIFECYCLE_TOKEN === 'string' ? env.CLOCKSTITCH_LIFECYCLE_TOKEN.trim() : '';
  assert.ok(
    token.length >= 16,
    'Set CLOCKSTITCH_LIFECYCLE_TOKEN to a fresh per-run token (>= 16 chars) before using --keep-installed or --uninstall-only.',
  );
  return token;
}

export async function writeOwnershipState({
  stateFile,
  exeMarker,
  token,
  env = process.env,
  root,
  exe,
  uninstall,
  home,
  backups,
}) {
  const installId = (await readFile(join(root, 'App', 'clockstitch-install.id'), 'utf8')).trim();
  const state = {
    token,
    runId: env.GITHUB_RUN_ID || '',
    runAttempt: env.GITHUB_RUN_ATTEMPT || '',
    root,
    exe,
    uninstall,
    home,
    installId,
    exeSha256: await digest(exe),
    uninstallerSha256: await digest(uninstall),
    backups: Object.fromEntries(backups),
  };
  await mkdir(dirname(stateFile), { recursive: true });
  await writeFile(stateFile, JSON.stringify(state) + '\n');
  if (exeMarker) {
    await mkdir(dirname(exeMarker), { recursive: true });
    await writeFile(exeMarker, exe + '\n');
  }
  return state;
}

export async function verifyOwnershipState({
  stateFile,
  token,
  env = process.env,
  root,
  exe,
  uninstall,
  home,
}) {
  assert.ok(existsSync(stateFile), 'Missing Windows lifecycle ownership marker: ' + stateFile);
  const state = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.ok(
    typeof state.token === 'string' && state.token.length >= 16 && state.token === token,
    'Refusing to uninstall: lifecycle run token is missing or does not match.',
  );
  if (env.GITHUB_RUN_ID) {
    assert.equal(state.runId, env.GITHUB_RUN_ID, 'Lifecycle state belongs to a different CI run.');
    assert.equal(
      state.runAttempt,
      env.GITHUB_RUN_ATTEMPT || '',
      'Lifecycle state belongs to a different CI attempt.',
    );
  }
  assert.equal(state.root, root, 'Lifecycle state install root mismatch.');
  assert.equal(state.exe, exe, 'Lifecycle state executable path mismatch.');
  assert.equal(state.uninstall, uninstall, 'Lifecycle state uninstaller path mismatch.');
  assert.equal(state.home, home, 'Lifecycle state profile path mismatch.');
  const installIdFile = join(root, 'App', 'clockstitch-install.id');
  assert.ok(
    existsSync(exe) && existsSync(uninstall) && existsSync(installIdFile),
    'Installed app files missing before verified uninstall.',
  );
  assert.equal(
    (await readFile(installIdFile, 'utf8')).trim(),
    state.installId,
    'Installed app identity does not match the version installed by this run.',
  );
  assert.equal(
    await digest(uninstall),
    state.uninstallerSha256,
    'Uninstaller digest does not match the installation created by this run.',
  );
  assert.equal(
    await digest(exe),
    state.exeSha256,
    'Executable digest does not match the installation created by this run.',
  );
  return new Map(Object.entries(state.backups));
}

export async function runVerifiedUninstall({
  stateFile,
  exeMarker,
  env = process.env,
  root,
  exe,
  uninstall,
  home,
  remove,
  verifyData,
}) {
  const token = requireLifecycleToken(env);
  const copies = await verifyOwnershipState({ stateFile, token, env, root, exe, uninstall, home });
  await remove();
  await verifyData(copies);
  await Promise.all([stateFile, exeMarker].filter(Boolean).map((marker) => rm(marker, { force: true })));
}

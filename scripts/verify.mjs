import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Include each feature's model and its integration boundaries. Some existing
// suites span multiple features, so run the entire file wherever it applies.
const suites = {
  timers: /^(timer-|tracker\.|away\.|calendar\.|duration\.|reliability\.|features\.)/,
  backups: /^(backup|restore-|migrations\.|features\.|reliability\.|main\.)/,
  assistants: /^(assistant-|bridge\.|connections\.|connector\.|features\.|main\.)/,
  updates: /^(updater-|install-update\.|mac-update-|verify-release\.|windows-lifecycle\.|features\.|main\.)/,
};
export function selectTests(feature, files) {
  if (!Object.hasOwn(suites, feature))
    throw Error('Use npm run verify -- ' + Object.keys(suites).join(' | '));
  return files
    .filter((name) => /\.test\.(ts|mjs)$/.test(name) && suites[feature].test(name))
    .sort()
    .map((name) => 'tests/' + name);
}

function runNode(args) {
  const { status, signal, error, stdout, stderr } = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const output = [stdout, stderr, error?.message].filter(Boolean).join('\n');
  if (status !== 0) throw Error('Node exited with ' + (signal ?? status) + '\n' + output);
  return output;
}

const escape = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function html({ feature, passed, started, durationMs, steps, screenshots, tests, counts }) {
  const rows = steps
    .map(
      ({ name, status, ms, log, error }) =>
        `<tr><th>${name}</th><td class="${status}">${status}</td><td>${ms} ms</td><td>${log ? `<a href="${log}">Log</a>` : ''}${error ? ' ' + escape(error) : ''}</td></tr>`,
    )
    .join('');
  const images = screenshots
    .map(
      (file) =>
        `<figure><a href="${file}"><img src="${file}" alt="${file}"></a><figcaption>${file.slice(0, -4).replaceAll('-', ' ')}</figcaption></figure>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'">
<title>Clockstitch · ${feature}</title>
<style>
body{font:16px/1.55 system-ui;color:#1b2440;max-width:1060px;margin:3em auto;padding:0 1em}
h1{margin:.2em 0}h1::first-letter{ text-transform:uppercase }a{color:#4741bf}table{width:100%;border-collapse:collapse;text-align:left}
td,th{padding:.7em;border-bottom:1px solid #d9deed;vertical-align:top;overflow-wrap:anywhere}
.passed{color:#096645}.failed{color:#ae2731}section{display:grid;gap:1em;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr))}
figure{margin:0}img{width:100%;border:1px solid #d9deed;border-radius:.5em}figcaption{text-transform:capitalize}
</style><body>
<strong>Clockstitch · Feature verification</strong><h1>${feature} <span class="${passed ? 'passed' : 'failed'}">${passed ? 'passed' : 'failed'}</span></h1>
<p>${started} · ${durationMs} ms · <a href="report.json">JSON report</a></p>
<table><thead><tr><th>Check</th><th>Result</th><th>Time</th><th>Details</th></tr></thead><tbody>${rows}</tbody></table>
<p>${counts ? `<strong>${counts.pass} of ${counts.tests} Node tests passed</strong> · ${counts.fail} failed · ${counts.skipped} skipped` : 'Test counts unavailable'}</p>
<details><summary>Included test files</summary><ul>${tests.map((file) => `<li>${escape(file)}</li>`).join('')}</ul></details>
<h2>Desktop evidence</h2><p>Temporary profile and synthetic data. ${feature === 'updates' ? 'Signed test offers use inert files and a local download fixture.' : ''}</p>
<section>${images || 'No window could be captured.'}</section></body></html>`;
}

export async function verify(feature, { root = resolve('.cache/verify'), run = runNode, desktop } = {}) {
  const tests = selectTests(feature, readdirSync('tests'));
  if (!tests.length) throw Error('No matching tests for ' + feature);
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, feature + '-'));
  const started = new Date().toISOString();
  const start = performance.now();
  const steps = [];
  let counts;
  function summary(output) {
    const tally = Object.fromEntries(
      [...output.matchAll(/^# (tests|pass|fail|skipped|cancelled|todo) (\d+)\r?$/gm)].map(
        ([, key, count]) => [key, Number(count)],
      ),
    );
    if (tally.tests) counts = tally;
  }
  async function step(name, job) {
    const since = performance.now();
    const log = name + '.log';
    try {
      const output = await job();
      writeFileSync(join(dir, log), output || 'Passed\n');
      steps.push({ name, status: 'passed', ms: Math.round(performance.now() - since), log });
      return true;
    } catch (error) {
      if (name === 'Tests') summary(String(error));
      writeFileSync(join(dir, log), String(error.stack || error) + '\n');
      steps.push({
        name,
        status: 'failed',
        ms: Math.round(performance.now() - since),
        log,
        error: String(error.message || error)
          .split('\n')
          .slice(0, 3)
          .join(' ')
          .trim()
          .slice(0, 220),
      });
      return false;
    }
  }
  const built = await step('Build', () => run(['scripts/build.mjs']));
  await step('Tests', () => {
    const output = run(['--import', 'tsx', '--test', '--test-reporter=tap', ...tests]);
    summary(output);
    if (
      !counts ||
      counts.pass !== counts.tests ||
      counts.fail !== 0 ||
      counts.skipped !== 0 ||
      counts.todo !== 0 ||
      counts.cancelled !== 0
    )
      throw Error('Expected a complete test run\n' + output);
    return output;
  });
  const screenshots = () =>
    readdirSync(dir)
      .filter((file) => /^[a-zA-Z0-9_-]+\.png$/.test(file) && statSync(join(dir, file)).size > 0)
      .sort();
  if (built) {
    await step('Desktop', async () => {
      const check = desktop ?? (await import('../tests/verify-desktop.mjs')).verifyDesktop;
      await check(feature, dir);
      if (screenshots().length < 2) throw Error('Missing desktop screenshots');
    });
  } else steps.push({ name: 'Desktop', status: 'blocked', ms: 0, error: 'Build failed' });
  const report = {
    feature,
    started,
    tests,
    counts,
    steps,
    screenshots: screenshots(),
    durationMs: Math.round(performance.now() - start),
    passed: steps.every((s) => s.status === 'passed'),
  };
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(join(dir, 'index.html'), html(report));
  return { dir, report };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { dir, report } = await verify(process.argv.length === 3 ? process.argv[2] : undefined);
  for (const step of report.steps) console.log(step.name, step.status, step.ms + ' ms', step.error ?? '');
  if (report.counts) console.log(report.counts.pass + ' of ' + report.counts.tests + ' Node tests passed');
  console.log(join(dir, 'index.html'));
  if (!report.passed) process.exitCode = 1;
}

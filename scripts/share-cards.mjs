// Maintainer tool. Render from the same vectors and fonts as the homepage, off the page load path.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Resvg } from '@resvg/resvg-js';

const light = process.argv.includes('--light');
const previews = new URL('../.cache/share/', import.meta.url);
const site = new URL('../site/', import.meta.url);
const asset = (name) => new URL('assets/' + name, site);
const output = (ext) =>
  fileURLToPath(light ? new URL('clockstitch-light.' + ext, previews) : asset('clockstitch-v1.' + ext));
const font = (name) => readFileSync(asset(name + '.woff2')).toString('base64');
const vector = (name) => readFileSync(asset(name + '.svg'), 'utf8');
const mark = vector('mark');
const dial = vector('dial');
const width = 1200;
const height = 630;
const fps = 30;
const duration = 5;

const layout = `<!doctype html><meta charset="utf-8">
<style>
  @font-face { font-family: DM; font-weight: 300 800; src: url(data:font/woff2;base64,${font('dm-sans')}) }
  @font-face { font-family: Instrument; font-style: italic; src: url(data:font/woff2;base64,${font('instrument-serif')}) }
  body {
    height: 100vh; margin: 0; font: 500 32px/1 DM, sans-serif; color: #fbfaff; overflow: hidden;
    background: radial-gradient(ellipse 720px 700px at 79% 17%,#3e386c 0%,#22213e 48%,#131423 78%,#10111b);
  }
  .rings {
    width: 1100px; height: 1100px; border-radius: 50%; position: absolute; left: 362px; top: -235px;
    background: repeating-radial-gradient(circle closest-side,transparent 0 49px,#b6aaff33 50px,transparent 51px 55px);
    mask-image: radial-gradient(closest-side,#000 52%,transparent 100%);
  }
  .wordmark { display: flex; align-items: center; gap: 12px; font-weight: 750; font-size: 42px;
    letter-spacing: -.06em; position: absolute; top: 84px; left: 69px }
  .wordmark svg { width: 66px; height: 66px }
  h1 { position: absolute; left: 70px; top: 211px; margin: 0;
    font: 650 96px/1 DM,sans-serif; letter-spacing: -.065em }
  em { display: block; font: italic 106px/.98 Instrument,serif; color: #b3a9ff; letter-spacing: -.029em }
  footer { position: absolute; left: 74px; bottom: 100px; color: #d4d3e9; font-weight: 500; letter-spacing: -.03em }
  .timer { position: absolute; left: 624px; top: 27px; width: 576px; height: 576px;
    filter: drop-shadow(0 5px 6px #08072866) drop-shadow(0 30px 30px #05041c66) }
  .timer svg { display:block; width:100%; height:100% }
  .timer text { font-family: DM, sans-serif; font-variant-numeric: tabular-nums }
  .elapsed { font-size: 50px; letter-spacing:-3px; font-weight: 700 }
  .caption { font-size: 13px }
  @media (prefers-color-scheme: light) {
    body { color: #191925; background: radial-gradient(ellipse 760px 620px at 78% 43%,#ccc8ff,#eeedfc 59%,#faf9f6) }
    em { color: #5142dc }
    .rings { background: repeating-radial-gradient(circle closest-side, transparent 0 49px,#635fbb55 50px,transparent 51px 55px) }
    footer { color:#4a4663 }
    .timer { filter: drop-shadow(0 4px 5px #25233d1c) drop-shadow(0 29px 26px #322e5235) }
  }
</style>
<div class="rings"></div>
<div class="wordmark">${mark}Clockstitch</div>
<h1>Your timers,<em>one click away.</em></h1>
<footer>Free for Mac and Windows</footer>
<div class="timer">${dial}</div>`;

const browser = await chromium.launch();
const temp = mkdtempSync(join(tmpdir(), 'clockstitch-cards-'));
try {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: light ? 'light' : 'dark' });
  await page.setContent(layout);
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (![...document.fonts].every((face) => face.status === 'loaded'))
      throw new Error('Missing share fonts');
  });
  if (light) mkdirSync(previews, { recursive: true });
  else {
    // Fill the square and let the operating system apply its own corner radius.
    const icon = new Resvg(
      mark.replace('viewBox="0 0 100 100"', 'viewBox="5 5 90 90"').replace('rx="22"', 'rx="0"'),
      { fitTo: { mode: 'width', value: 180 } },
    );
    writeFileSync(new URL('apple-touch-icon.png', site), icon.render().asPng());
  }
  await page.screenshot({ path: output('jpg'), type: 'jpeg', quality: 87 });

  // The first and last frames match the poster. Sweep the old traces away,
  // then show Research running from minute 5 to 35 inside Design's 45 minutes.
  for (let frame = 0; frame < duration * fps; frame++) {
    await page.evaluate((t) => {
      const dial = document.querySelector('.timer');
      const smooth = (value) => {
        const x = Math.min(1, Math.max(0, value));
        return x * x * (3 - 2 * x);
      };
      const wipe = smooth((t - 0.12) / 0.88);
      const minutes = 45 * smooth((t - 1) / 3.24);
      for (const [track, start, stop, radius] of [
        ['outer', 0, 45, 167],
        ['inner', 5, 35, 127],
      ]) {
        const head = t < 1 ? stop : Math.min(stop, Math.max(start, minutes));
        const tail = t < 1 ? start + (stop - start) * wipe : start;
        const length = head - tail;
        let arc = dial.querySelector('.' + track).nextElementSibling;
        while (arc.hasAttribute('pathLength')) {
          arc.setAttribute('stroke-dasharray', length + ' 60');
          arc.setAttribute('transform', 'rotate(' + (6 * tail - 90) + ')');
          arc.style.visibility = length > 0.01 ? 'visible' : 'hidden';
          arc = arc.nextElementSibling;
        }
        arc.setAttribute('transform', 'rotate(' + 6 * head + ') translate(0 -' + radius + ')');
        arc.style.opacity = smooth(length / 2);
      }
      const counter = dial.querySelector('.elapsed');
      counter.textContent = (t < 1 ? 45 : Math.round(minutes)) + ' min';
      counter.style.opacity = t < 1 ? 1 - smooth((t - 0.66) / 0.34) : smooth((t - 1) / 0.28);
      const pulse = dial.querySelector('.pulse');
      const beat = Math.sin(2 * Math.PI * t) * smooth(t / 0.4) * (1 - smooth((t - 4.1) / 0.5));
      pulse.setAttribute('transform', 'translate(0 -34) scale(1 ' + (1 + beat * 0.18) + ') translate(0 34)');
    }, frame / fps);
    await page.screenshot({ path: join(temp, frame + '.png') });
  }
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-framerate',
    String(fps),
    '-i',
    join(temp, '%d.png'),
    '-an',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '16',
    '-preset',
    'slow',
    '-movflags',
    '+faststart',
    output('mp4'),
  ]);
} finally {
  await browser.close();
  rmSync(temp, { recursive: true, force: true });
}

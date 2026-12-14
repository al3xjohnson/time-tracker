import { Resvg } from '@resvg/resvg-js';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

async function logo() {
  const source = await readFile('assets/mark.svg', 'utf8');
  return source.slice(source.indexOf('>') + 1, source.lastIndexOf('</svg>'));
}
export async function finderArtwork(folder) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="370" viewBox="0 0 640 370">
  <defs><linearGradient id="paper" x2="0" y2="1"><stop stop-color="#f3f5ff"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>
  <rect width="640" height="370" fill="url(#paper)"/>
  <g transform="translate(38 33) scale(.41)">
   ${await logo()}
  </g>
  <g font-family="Helvetica Neue, Arial, sans-serif">
  <text x="92" y="63" fill="#171f35" font-weight="bold" font-size="26">Install Clockstitch</text>
  <text x="40" y="103" font-size="16" fill="#52617f">Drag Clockstitch into Applications to install it on this Mac.</text>
  <g stroke="#504ae3" stroke-width="4" stroke-linecap="round" fill="none" stroke-linejoin="round">
    <path d="M278 194 H360 L345 179 M360 194 L345 209"/>
  </g>
  <path d="M40 301H600" stroke="#dfe3f5"/>
  <text x="40" y="335" fill="#596781" font-size="14"><tspan font-weight="bold">Upgrading?</tspan> Quit the previous app first. Replace it if prompted.</text>
  </g>
 </svg>`;
  for (const scale of [1, 2]) {
    const art = new Resvg(svg, { fitTo: { mode: 'zoom', value: scale } }).render();
    await writeFile(join(folder, 'finder' + (scale === 1 ? '' : '@2x') + '.png'), art.asPng());
  }
}
export async function wizardArtwork(folder) {
  const ticks = Array.from(
    { length: 60 },
    (_, i) =>
      `<path transform="rotate(${6 * i} 82 155)" d="M82 98v${i % 5 === 0 ? 9 : 4}" stroke-width="${i % 5 === 0 ? 2 : 1}" opacity="${i % 5 === 0 ? 0.86 : 0.38}"/>`,
  ).join('');
  const art = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314">
  <defs><linearGradient id="wizard" x1="0" y1="0" x2="0.4" y2="1"><stop stop-color="#686afa"/><stop offset="1" stop-color="#302db5"/></linearGradient></defs>
  <rect width="164" height="314" fill="url(#wizard)"/>
  <g fill="none" stroke="white" stroke-linecap="round">
  <circle opacity=".12" cx="82" cy="155" r="71"/><circle opacity=".11" cx="82" cy="155" r="92"/><circle opacity=".1" cx="82" cy="155" r="116"/>
  ${ticks}<path d="M82 84a71 71 0 0 1 71 71" stroke-width="2.5"/><circle cx="153" cy="155" r="3.5" fill="white"/>
  </g>
  <circle cx="82" cy="155" r="49" fill="#f4f5ff"/>
  <g transform="translate(43 116) scale(.78)">${await logo()}</g>
 </svg>`).render();
  const { width, height, pixels } = art;
  // Modern UI uses an uncompressed, bottom-up 24-bit bitmap.
  const stride = (width * 3 + 3) & ~3;
  const bmp = Buffer.alloc(54 + stride * height);
  bmp.write('BM');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeUInt32LE(width, 18);
  bmp.writeUInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(stride * height, 34);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4,
        to = 54 + (height - y - 1) * stride + x * 3;
      for (let c = 0; c < 3; c++) bmp[to + c] = pixels[from + 2 - c];
    }
  await writeFile(join(folder, 'wizard.bmp'), bmp);
  await writeFile(join(folder, 'wizard.png'), art.asPng());
}

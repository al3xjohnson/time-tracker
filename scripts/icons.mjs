import { Resvg } from '@resvg/resvg-js';
import { readFile, writeFile } from 'node:fs/promises';
export async function icons() {
  const mark = await readFile('assets/mark.svg', 'utf8');
  const png = (svg, size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  function buildIco(svg, sizes) {
    const header = Buffer.alloc(6 + 16 * sizes.length);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let pos = header.length;
    const frames = sizes.map((size, index) => {
      const file = png(svg, size),
        i = 6 + index * 16;
      header[i] = header[i + 1] = size % 256;
      header.writeUInt16LE(1, i + 4);
      header.writeUInt16LE(32, i + 6);
      header.writeUInt32LE(file.length, i + 8);
      header.writeUInt32LE(pos, i + 12);
      pos += file.length;
      return file;
    });
    return Buffer.concat([header, ...frames]);
  }
  await writeFile('build/mark.ico', buildIco(mark, [16, 20, 24, 32, 48, 64, 128, 256]));
  function chunk(id, file) {
    const tag = Buffer.alloc(8);
    tag.write(id);
    tag.writeUInt32BE(file.length + 8, 4);
    return Buffer.concat([tag, file]);
  }
  const mac = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024 };
  await writeFile(
    'build/mark.icns',
    chunk('icns', Buffer.concat(Object.entries(mac).map(([type, size]) => chunk(type, png(mark, size))))),
  );
  const template = mark
    .replace(/<defs>.*<\/defs>/, '')
    .replace(/<rect .*\/>/, '')
    .replace('#fff', '#000')
    .replace('opacity=".7"', 'opacity="1"');
  await writeFile('build/trayTemplate.png', png(template, 20));
  await writeFile('build/trayTemplate@2x.png', png(template, 40));
  for (let i = 0; i <= 10; i++) {
    // Keep the icon recognizable when timers run. The tooltip carries the exact count.
    const svg = i
      ? mark.replace(
          '</svg>',
          `<circle cx="79" cy="79" r="23" fill="#131722" stroke="#fff" stroke-width="4"/>
           <text x="79" y="90" font-size="${i === 10 ? 26 : 33}" text-anchor="middle" font-family="Arial" font-weight="bold" fill="white">${i === 10 ? '9+' : i}</text></svg>`,
        )
      : mark;
    await writeFile('build/tray-' + i + '.ico', buildIco(svg, [16, 20, 24, 32, 48]));
  }
}

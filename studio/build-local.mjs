// 로컬판 만들기 (studio/CLAUDE.md 규칙)
//  1) local/art-studio.html       : HTML 파일 하나. 더블클릭 실행. 인터넷 연결 자체를 막음(CSP) — 회사 PC 등 인터넷이 막힌 곳에서도 그대로
//  2) local/art-studio-<판>.zip   : 위 파일 + 사용설명서.html + README.txt
// v0.3.0 부터 바깥으로 요청하는 이미지 생성 기능을 지웠으므로 '로컬판 = 오프라인판' 하나만 만든다.
// 사용: cd studio && npm i && npm run build:local
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(dir, 'local');
const version = (fs.readFileSync(path.join(dir, 'js/util.js'), 'utf8').match(/VERSION = '([^']+)'/) || [])[1] || 'v0';

async function bundle() {
  const res = await build({
    entryPoints: [path.join(dir, 'js/main.js')],
    bundle: true, format: 'iife', minify: true, write: false, target: ['es2020'], charset: 'utf8', legalComments: 'none',
    alias: { three: path.join(dir, 'vendor/three/three.module.min.js') },
  });
  return res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
}

function page(js) {
  const css = fs.readFileSync(path.join(dir, 'studio.css'), 'utf8');
  let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const swap = (from, to) => { const n = html.split(from).length - 1; if (n !== 1) throw new Error(`치환 대상이 ${n}번: ${from.slice(0, 60)}`); html = html.replace(from, () => to); };
  swap('<link rel="icon" href="../icons/icon-192.png">', '<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22%3E%3Ctext y=%22.9em%22 font-size=%2290%22%3E%F0%9F%8E%A8%3C/text%3E%3C/svg%3E">');
  swap('<link rel="stylesheet" href="./studio.css">', `<style>\n${css}</style>`);
  html = html.replace(/\s*<script type="importmap">[\s\S]*?<\/script>/, '');
  swap('<title>나의 아트 스튜디오</title>', `<title>나의 아트 스튜디오</title>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src data: blob:; font-src data:; worker-src blob:; form-action 'none'">`);
  const threeLicense = fs.readFileSync(path.join(dir, 'vendor/three/LICENSE'), 'utf8').trim();
  swap('<script type="module" src="./js/main.js"></script>',
    `<!-- 포함 라이브러리: three.js r170 (MIT) -->\n<script>window.__LOCAL__ = true;</script>\n<script>\n${js}</script>\n<!--\n${threeLicense.replace(/--/g, '- -')}\n-->`);
  if (/src="\.\/|href="\.\/|href="\.\.\//.test(html)) throw new Error('바깥 파일을 부르는 주소가 남아 있습니다');
  // 인터넷 주소가 코드에 남으면 빌드 실패 (SVG 이름공간 w3.org 만 허용) — 이 검사를 지우지 않는다
  if (/pollinations|https?:\/\/(?!www\.w3\.org)/i.test(js)) {
    const m = js.match(/pollinations|https?:\/\/(?!www\.w3\.org)[^\s"'`)]+/i);
    throw new Error('묶음에 인터넷 주소가 남아 있습니다: ' + m[0]);
  }
  return html;
}

// ---------- 아주 작은 ZIP 만들기 (Deflate, UTF-8 파일 이름) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const parts = [], central = [];
  let off = 0;
  for (const [name, content] of files) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const nm = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, nm, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, nm);
    off += 30 + nm.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

const html = page(await bundle());
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (/^art-studio.*\.(zip|html)$/.test(f)) fs.rmSync(path.join(outDir, f)); // 예전 판 정리
fs.writeFileSync(path.join(outDir, 'art-studio.html'), html);
const manual = fs.readFileSync(path.join(dir, 'manual.html'), 'utf8').replaceAll('{{VERSION}}', version);
const readme = `나의 아트 스튜디오 ${version}\r\n\r\n` +
  `1) art-studio.html  : 더블클릭해서 실행. 인터넷에 전혀 연결하지 않습니다(회사 PC 등 인터넷이 막힌 곳에서도 됨).\r\n` +
  `2) 사용설명서.html   : 기능·단축키·주의사항.\r\n\r\n` +
  `크롬 또는 엣지 최신판을 권장합니다(영상 '프레임 정확' 내보내기는 WebCodecs 필요). 작업물은 그 브라우저 안에 저장되므로 중요한 것은 [저장] 버튼으로 파일로 받아 두세요.\r\n`;
const zipName = `art-studio-${version}.zip`;
fs.writeFileSync(path.join(outDir, zipName), zip([['art-studio.html', html], ['사용설명서.html', manual], ['README.txt', '\ufeff' + readme]]));
const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(0) + ' KB';
console.log(`만듦 (${version}):`);
console.log(`  local/art-studio.html  ${kb(html)}`);
console.log(`  local/${zipName}  ${(fs.statSync(path.join(outDir, zipName)).size / 1024).toFixed(0)} KB`);

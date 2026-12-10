// 로컬판 만들기: 웹판(studio/)을 HTML 파일 하나로 묶는다 → 더블클릭으로 열림(file://), 인터넷 없이도 그리기·3D 동작
// 사용: cd studio && npm i && npm run build:local  → local/art-studio-local.html
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(dir, 'local', 'art-studio-local.html');

const res = await build({
  entryPoints: [path.join(dir, 'js/main.js')],
  bundle: true, format: 'iife', minify: true, write: false, target: ['es2020'], charset: 'utf8', legalComments: 'none',
  alias: { three: path.join(dir, 'vendor/three/three.module.min.js') },
});
let js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync(path.join(dir, 'studio.css'), 'utf8');
let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');

const swap = (from, to) => { const n = html.split(from).length - 1; if (n !== 1) throw new Error(`치환 대상이 ${n}번: ${from.slice(0, 60)}`); html = html.replace(from, () => to); };
swap('<link rel="icon" href="../icons/icon-192.png">', '<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22%3E%3Ctext y=%22.9em%22 font-size=%2290%22%3E%F0%9F%8E%A8%3C/text%3E%3C/svg%3E">');
swap('<link rel="stylesheet" href="./studio.css">', `<style>\n${css}</style>`);
html = html.replace(/\s*<script type="importmap">[\s\S]*?<\/script>/, '');
const threeLicense = fs.readFileSync(path.join(dir, 'vendor/three/LICENSE'), 'utf8').trim();
swap('<script type="module" src="./js/main.js"></script>',
  `<!-- 포함 라이브러리: three.js r170 (MIT) -->\n<script>window.__LOCAL__ = true;</script>\n<script>\n${js}</script>\n<!--\n${threeLicense.replace(/--/g, '- -')}\n-->`);
if (/src="\.\/|href="\.\/|href="\.\.\//.test(html)) throw new Error('바깥 파일을 부르는 주소가 남아 있습니다');

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`만듦: ${path.relative(dir, out)} (${(html.length / 1024).toFixed(0)} KB)`);

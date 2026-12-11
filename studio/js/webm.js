// 아주 작은 WebM(Matroska) 묶기 — WebCodecs 로 만든 VP8/VP9 영상 + Opus 소리를 한 파일로
// 바깥 라이브러리 없이 EBML 형식을 직접 쓴다. 되감기(탐색)를 위해 SeekHead·Cues 도 넣는다.
const enc = new TextEncoder();
function idBytes(id) { const a = []; let v = id; while (v > 0) { a.unshift(v & 0xff); v = Math.floor(v / 256); } return a; }
function sizeBytes(n) { // 항상 8바이트 크기 표기 (0x01 + 7바이트) — 단순하고 올바르다
  const b = new Uint8Array(8); b[0] = 0x01; let v = n;
  for (let i = 7; i >= 1; i--) { b[i] = v & 0xff; v = Math.floor(v / 256); }
  return b;
}
function concat(parts) {
  let len = 0; for (const p of parts) len += p.length;
  const out = new Uint8Array(len); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function el(id, payload) { const body = payload instanceof Uint8Array ? payload : concat(payload); return concat([Uint8Array.from(idBytes(id)), sizeBytes(body.length), body]); }
function uint(id, v, fixed = 0) {
  const a = []; let x = v;
  do { a.unshift(x & 0xff); x = Math.floor(x / 256); } while (x > 0);
  while (a.length < fixed) a.unshift(0);
  return el(id, Uint8Array.from(a));
}
function float(id, v) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return el(id, b); }
function str(id, s) { return el(id, enc.encode(s)); }

export function opusHead(channels, sampleRate, preSkip = 312) {
  const b = new Uint8Array(19), d = new DataView(b.buffer);
  b.set(enc.encode('OpusHead'), 0); b[8] = 1; b[9] = channels;
  d.setUint16(10, preSkip, true); d.setUint32(12, sampleRate, true); d.setInt16(16, 0, true); b[18] = 0;
  return b;
}

export class WebmMuxer {
  constructor({ video, audio = null }) { this.video = video; this.audio = audio; this.frames = []; }
  add(track, chunk) {
    const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
    this.frames.push({ track, ts: chunk.timestamp / 1000, key: chunk.type === 'key', data }); // ms
  }
  addVideo(chunk) { this.add(1, chunk); }
  addAudio(chunk) { if (this.audio) this.add(2, chunk); }
  finish(durationMs) {
    const V = this.video, A = this.audio;
    const header = el(0x1a45dfa3, [uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8), str(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2)]);
    const frames = this.frames.sort((a, b) => a.ts - b.ts || a.track - b.track);
    const dur = durationMs ?? (frames.length ? frames[frames.length - 1].ts : 0);
    const info = el(0x1549a966, [uint(0x2ad7b1, 1000000), str(0x4d80, 'art-studio'), str(0x5741, 'art-studio'), float(0x4489, dur)]);
    const tv = el(0xae, [uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), uint(0x9c, 0), str(0x86, V.codec), el(0xe0, [uint(0xb0, V.width), uint(0xba, V.height)])]);
    const entries = [tv];
    if (A) {
      const priv = A.codecPrivate || opusHead(A.channels, A.sampleRate);
      const preSkip = priv[10] | (priv[11] << 8);
      entries.push(el(0xae, [uint(0xd7, 2), uint(0x73c5, 2), uint(0x83, 2), uint(0x9c, 0), str(0x86, 'A_OPUS'), el(0x63a2, priv),
        uint(0x56aa, Math.round((preSkip / 48000) * 1e9)), uint(0x56bb, 80000000), el(0xe1, [float(0xb5, A.sampleRate), uint(0x9f, A.channels)])]));
    }
    const tracks = el(0x1654ae6b, entries);
    // 묶음(Cluster): 영상 키프레임에서, 1초 이상 지났을 때 새로 시작 (상대 시간은 ±32초 이내)
    const clusters = []; let cur = null;
    for (const f of frames) {
      const ts = Math.round(f.ts);
      const need = !cur || (f.track === 1 && f.key && ts - cur.tc >= 1000) || ts - cur.tc > 30000;
      if (need) { cur = { tc: ts, blocks: [], key: f.track === 1 && f.key }; clusters.push(cur); }
      const hd = new Uint8Array(4); const dv = new DataView(hd.buffer);
      hd[0] = 0x80 | f.track; dv.setInt16(1, ts - cur.tc); hd[3] = f.key ? 0x80 : 0;
      cur.blocks.push(el(0xa3, concat([hd, f.data])));
    }
    const clusterBufs = clusters.map((c) => el(0x1f43b675, [uint(0xe7, c.tc), ...c.blocks]));
    // SeekHead 크기는 숫자를 8바이트로 고정해 미리 안다
    const seekEntry = (id, pos) => el(0x4dbb, [el(0x53ab, Uint8Array.from(idBytes(id))), uint(0x53ac, pos, 8)]);
    const seekLen = el(0x114d9b74, [seekEntry(0x1549a966, 0), seekEntry(0x1654ae6b, 0), seekEntry(0x1c53bb6b, 0)]).length;
    let pos = seekLen;
    const infoPos = pos; pos += info.length;
    const tracksPos = pos; pos += tracks.length;
    const cuePoints = [];
    clusterBufs.forEach((b, i) => { if (clusters[i].key || i === 0) cuePoints.push(el(0xbb, [uint(0xb3, clusters[i].tc), el(0xb7, [uint(0xf7, 1), uint(0xf1, pos)])])); pos += b.length; });
    const cuesPos = pos;
    const cues = el(0x1c53bb6b, cuePoints.length ? cuePoints : [el(0xbb, [uint(0xb3, 0), el(0xb7, [uint(0xf7, 1), uint(0xf1, tracksPos + tracks.length)])])]);
    const seek = el(0x114d9b74, [seekEntry(0x1549a966, infoPos), seekEntry(0x1654ae6b, tracksPos), seekEntry(0x1c53bb6b, cuesPos)]);
    const segment = el(0x18538067, [seek, info, tracks, ...clusterBufs, cues]);
    return new Blob([header, segment], { type: 'video/webm' });
  }
}

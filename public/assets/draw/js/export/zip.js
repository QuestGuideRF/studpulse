import { blobStream, readRange } from "../core/binary.js?v=6";
const P = Uint32Array.from({ length: 256 }, (t, n) => {
    for (let e = 0; e < 8; e++) n = 1 & n ? (n >>> 1) ^ 3988292384 : n >>> 1;
    return n >>> 0;
  }),
  _ = new TextEncoder(),
  O = new TextDecoder("utf-8", { fatal: true }),
  h = 4294967295,
  u = () => new Error("Архив Draw повреждён или использует неподдерживаемый формат ZIP.");
async function v(t, n, e) {
  const r = t.getReader(),
    i = [];
  let s = 0,
    o = h;
  try {
    for (;;) {
      const { done: a, value: w } = await r.read();
      if (a) break;
      if (((s += w.byteLength), s > n)) {
        await r.cancel();
        throw u();
      }
      e && i.push(w);
      for (const c of w) o = (o >>> 8) ^ P[255 & (o ^ c)];
    }
  } finally {
    r.releaseLock();
  }
  if (s !== n) throw u();
  return { crc: (h ^ o) >>> 0, chunks: i };
}
function V(t) {
  try {
    return t === "write" ? new CompressionStream("deflate-raw") : new DecompressionStream("deflate-raw");
  } catch {
    return null;
  }
}
function E(t, n, e = [], r = []) {
  const i = new DataView(new ArrayBuffer(t));
  for (const [s, o] of n) i.setUint16(s, o, true);
  for (const [s, o] of e) i.setUint32(s, o, true);
  for (const [s, o] of r) i.setBigUint64(s, BigInt(o), true);
  return i.buffer;
}
function X(t) {
  return t.length
    ? E(
        4 + 8 * t.length,
        [
          [0, 1],
          [2, 8 * t.length],
        ],
        [],
        t.map((n, e) => [4 + 8 * e, n])
      )
    : new ArrayBuffer(0);
}
export async function writeZip(t, n, e) {
  return writeZipEntries([[t, new Blob([JSON.stringify(n)])], ...e.map((r) => ["assets/" + r.id, r.blob])]);
}
export async function writeZipEntries(t, n = "") {
  const e = [],
    r = [];
  let i = 0,
    s = 0,
    o = 0,
    a = false;
  for await (const [c, f] of t) {
    const { crc: g } = await v(blobStream(f), f.size, false),
      d = _.encode(c);
    if (!d.length || d.length > 65535) throw u();
    const D = c === n ? V("write") : null,
      z = D ? await new Response(blobStream(f).pipeThrough(D)).blob() : f,
      L = D ? 8 : 0,
      x = Math.max(z.size, f.size) >= h,
      B = i >= h,
      y = x ? [f.size, z.size] : [],
      m = X(y),
      b = X(B ? [...y, i] : y),
      A = x || B ? 45 : 20;
    a ||= A === 45;
    const M = x ? h : z.size,
      S = x ? h : f.size;
    e.push(
      E(
        30,
        [
          [4, A],
          [6, 2048],
          [8, L],
          [12, 33],
          [26, d.length],
          [28, m.byteLength],
        ],
        [
          [0, 67324752],
          [14, g],
          [18, M],
          [22, S],
        ]
      ),
      d,
      m,
      z
    );
    r.push(
      E(
        46,
        [
          [4, A],
          [6, A],
          [8, 2048],
          [10, L],
          [14, 33],
          [28, d.length],
          [30, b.byteLength],
        ],
        [
          [0, 33639248],
          [16, g],
          [20, M],
          [24, S],
          [42, B ? h : i],
        ]
      ),
      d,
      b
    );
    i += 30 + d.length + m.byteLength + z.size;
    s += 46 + d.length + b.byteLength;
    o++;
  }
  const w = i + s;
  if (!Number.isSafeInteger(w)) throw new Error("Размер архива превышает возможности браузера.");
  a ||= o >= 65535 || i >= h || s >= h || w + 22 >= h;
  a &&
    r.push(
      E(
        56,
        [
          [12, 45],
          [14, 45],
        ],
        [[0, 101075792]],
        [
          [4, 44],
          [24, o],
          [32, o],
          [40, s],
          [48, i],
        ]
      ),
      E(
        20,
        [],
        [
          [0, 117853008],
          [16, 1],
        ],
        [[8, w]]
      )
    );
  r.push(
    E(
      22,
      [
        [8, a ? 65535 : o],
        [10, a ? 65535 : o],
      ],
      [
        [0, 101010256],
        [12, a ? h : s],
        [16, a ? h : i],
      ]
    )
  );
  return new Blob([...e, ...r], { type: "application/zip" });
}
const l = (t, n) => t.getUint16(n, true),
  p = (t, n) => t.getUint32(n, true);
function U(t, n) {
  const e = Number(t.getBigUint64(n, true));
  if (!Number.isSafeInteger(e)) throw u();
  return e;
}
async function k(t, n, e) {
  if (n < 0 || !Number.isSafeInteger(n + e) || n + e > t.size) throw u();
  return new DataView(await readRange(t, n, n + e));
}
async function j(t) {
  const n = Math.max(0, t.size - 65557),
    e = await k(t, n, t.size - n);
  let r = e.byteLength - 22;
  for (; r >= 0 && (p(e, r) !== 101010256 || r + 22 + l(e, r + 20) !== e.byteLength); ) r--;
  if (r < 0 || l(e, r + 4) || l(e, r + 6) || l(e, r + 8) !== l(e, r + 10)) throw u();
  const i = n + r,
    s = l(e, r + 10),
    o = p(e, r + 12),
    a = p(e, r + 16);
  if (s < 65535 && o < h && a < h && a + o === i) return { count: s, length: o, offset: a, end: i };
  const w = await k(t, i - 20, 20);
  if (p(w, 0) !== 117853008 || p(w, 4) || p(w, 16) !== 1) throw u();
  const c = U(w, 8),
    f = await k(t, c, 56);
  if (
    p(f, 0) !== 101075792 ||
    U(f, 4) < 44 ||
    c + 12 + U(f, 4) !== i - 20 ||
    p(f, 16) ||
    p(f, 20) ||
    U(f, 24) !== U(f, 32)
  )
    throw u();
  const g = { count: U(f, 32), length: U(f, 40), offset: U(f, 48), end: c };
  if ((s < 65535 && s !== g.count) || (o < h && o !== g.length) || (a < h && a !== g.offset)) throw u();
  return g;
}
function q(t, n, e, r) {
  const i = r.filter((o) => o === h).length;
  if (!i) return r;
  const s = n + e;
  for (let o = n; o + 4 <= s; ) {
    const a = l(t, o),
      w = l(t, o + 2);
    if (((o += 4), o + w > s)) throw u();
    if (a === 1 && w >= 8 * i) {
      let c = o;
      return r.map((f) => {
        if (f !== h) return f;
        const g = U(t, c);
        c += 8;
        return g;
      });
    }
    o += w;
  }
  throw u();
}
export async function openZip(t, { allowed: n, maxMetadata: e }) {
  const { count: r, length: i, offset: s, end: o } = await j(t);
  if (s + i !== o || i < 46 * r || i > Math.min(e, 1024 * r)) throw u();
  const a = await k(t, s, i),
    w = new Map();
  let c = 0,
    f = 0;
  for (let g = 0; g < r; g++) {
    if (c + 46 > i || p(a, c) !== 33639248) throw u();
    const d = l(a, c + 28),
      D = l(a, c + 30),
      z = c + 46,
      L = z + d,
      x = L + D + l(a, c + 32);
    if (x > i || l(a, c + 34)) throw u();
    const B = O.decode(new Uint8Array(a.buffer, z, d)),
      y = l(a, c + 10),
      [m, b, A] = q(a, L, D, [p(a, c + 24), p(a, c + 20), p(a, c + 42)]);
    if (A >= s || 1 & l(a, c + 8) || ![0, 8].includes(y) || w.has(B) || !n(B) || (y === 0 && m !== b))
      throw u();
    if ((y === 8 && B !== "assets/" && (f += m), f > e))
      throw new Error("Недостаточно памяти для распаковки сжатых данных Draw.");
    w.set(B, { method: y, crc: p(a, c + 16), packed: b, lengthOut: m, at: A });
    c = x;
  }
  if (c !== i) throw u();
  return {
    entries: w,
    get: async (g, d = false, D = "") => {
      const z = w.get(g);
      if (!z) throw u();
      const { method: L, crc: x, packed: B, lengthOut: y, at: m } = z,
        b = await k(t, m, 30);
      if (p(b, 0) !== 67324752 || l(b, 8) !== L || 1 & l(b, 6)) throw u();
      const A = l(b, 26),
        M = m + 30 + A + l(b, 28);
      if (M + B > s || O.decode(await readRange(t, m + 30, m + 30 + A)) !== g) throw u();
      if (d && y > e) throw new Error("Недостаточно памяти для чтения структуры Draw.");
      const S = t.slice(M, M + B);
      let T,
        R = blobStream(S),
        I = L === 8 ? V("read") : null;
      if (L === 8 && !I)
        try {
          I = new DecompressionStream("gzip");
          const Z = Uint8Array.of(31, 139, 8, 0, 0, 0, 0, 0, 0, 255),
            J = E(
              8,
              [],
              [
                [0, x],
                [4, y % (h + 1)],
              ]
            );
          R = blobStream(new Blob([Z, S, J]));
        } catch {
          return null;
        }
      try {
        T = await v(I ? R.pipeThrough(I) : R, y, true);
      } catch (Z) {
        if (L === 8 && t.size <= e) return null;
        throw Z;
      }
      if (T.crc !== x) throw new Error("Проверка целостности архива .draw не пройдена.");
      return new Blob(T.chunks, { type: D });
    },
  };
}

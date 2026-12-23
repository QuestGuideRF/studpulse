import { readRange, throwIfAborted } from "../core/binary.js?v=6";
import { openZip } from "../export/zip.js?v=121";
import { api } from "../../../js/api.js?v=130";
import { filePart, hashArchive, sha256 } from "../../../js/upload-parts.js?v=13";
const k = 524288,
  z = new Set(["DRAW_UPLOAD_MISSING", "DRAW_UPLOAD_EXPIRED", "DRAW_UPLOAD_INCOMPLETE", "DRAW_UPLOAD_HASH"]),
  L = new Set([
    "NETWORK_ERROR",
    "DRAW_UPLOAD_OFFSET",
    "DRAW_UPLOAD_MISSING",
    "DRAW_UPLOAD_EXPIRED",
    "DRAW_UPLOAD_BUSY",
  ]),
  W = Uint32Array.from(
    { length: 256 },
    (e, t) => ((t = Math.imul(t + 1, 2654435761)), Math.imul(t ^ (t >>> 16), 73244475)),
  ),
  R = (e) => "server-blocks:" + e;
export async function archiveBlocks(e, t) {
  const a = await openZip(e, {
      allowed: (e) => "notebook.json" === e || "assets/" === e || /^assets\/[a-f0-9-]{36}$/i.test(e),
      maxMetadata: 33554432,
    }),
    r = [];
  for (const [s, o] of a.entries) {
    if (!o.packed) continue;
    const a = new DataView(await readRange(e, o.at, o.at + 30)),
      n = o.at + 30 + a.getUint16(26, true) + a.getUint16(28, true),
      i = n + o.packed,
      c = "notebook.json" === s && 0 === o.method;
    let d,
      u = n;
    for (let a = n; a < i; ) {
      if ((throwIfAborted(t), r.length >= 32768)) return [];
      const s = Math.min(i, a + (c ? 131072 : k));
      (!d || s > u + d.length) && ((u = a), (d = new Uint8Array(await readRange(e, a, Math.min(i, a + k)))));
      const o = d.subarray(a - u, s - u);
      if (!o.length) throw new Error("Unexpected archive range");
      let n = o.length;
      if (c && n > 16384) {
        let e = 0;
        for (let t = 16352; t < o.length; t++)
          if (((e = (e << 1) + W[o[t]]), t >= 16383 && !(32767 & e))) {
            n = t + 1;
            break;
          }
      }
      r.push([a, n, await sha256(o.subarray(0, n))]);
      a += n;
    }
  }
  return r;
}
export async function rememberArchive(e, t, a, r, s) {
  try {
    if ((await e.get("settings", R(t)))?.stamp === a) return;
    const o = await archiveBlocks(r, s);
    o.length && (await e.put("settings", { id: R(t), stamp: a, blocks: o }));
  } catch {}
}
function N(e, t) {
  const a = new Map(t.map(([e, t, a]) => [a + ":" + t, e])),
    r = e
      .flatMap(([e, t, r]) => {
        const s = a.get(r + ":" + t);
        return void 0 === s ? [] : [{ at: e, end: e + t, offset: s }];
      })
      .sort((e, t) => e.at - t.at),
    s = [];
  for (const e of r) {
    const t = s.at(-1);
    t?.end === e.at && t.offset - t.at === e.offset - e.at ? (t.end = e.end) : s.push(e);
  }
  return s;
}
export async function submitServerArchive({ store: e, book: t, stamp: a, expected: r, variant: s }, o, n, i) {
  const c = "server-upload:" + t,
    d = await e.get("settings", c);
  let u,
    l = d?.stamp === a && d.expected === r && d.variant === s ? d.upload : null,
    h = l ? d.blocks : null;
  if (l)
    try {
      u = await n(l);
    } catch (e) {
      if (!z.has(e.code)) throw e;
      l = null;
    }
  if (!l) {
    const d = await o(),
      p = d.blob ?? d;
    h = d.blocks ?? (await archiveBlocks(p, i).catch(() => []));
    throwIfAborted(i);
    const f = s.startsWith("repair:") ? null : await e.get("settings", R(t)).catch(() => null),
      w = f?.stamp === r && Array.isArray(f.blocks) ? N(h, f.blocks) : [];
    l = await uploadDrawArchive({ book: t, stamp: a, expected: r }, p, i, w, h, d.sha256);
    await e.put("settings", { id: c, stamp: a, expected: r, variant: s, upload: l, blocks: h });
    u = await n(l);
  }
  if (u?.stamp !== a) throw new Error("StudPulse не подтвердил версию тетради.");
  await e.completeServerUpload(t, l, a, h).catch(() => {});
  return u;
}
function T(e, t) {
  return new Promise((a, r) => {
    if (t?.aborted) return r(t.reason);
    const s = setTimeout(() => {
        t?.removeEventListener("abort", o);
        a();
      }, 1e3 * e),
      o = () => {
        clearTimeout(s);
        r(t.reason);
      };
    t?.addEventListener("abort", o, { once: true });
  });
}
export async function uploadDrawArchive(
  { book: e, stamp: t, expected: a = "", purpose: r = "server" },
  s,
  o,
  n = [],
  i = [],
  c,
) {
  if (!(s instanceof Blob) || !Number.isSafeInteger(s.size) || s.size < 1)
    throw new Error("Архив Draw пуст или браузер не может обработать его размер.");
  const d = c ?? (await hashArchive(s, o));
  async function u() {
    const n = await api("/draw/books/" + encodeURIComponent(e) + "/upload", {
      method: "POST",
      body: { stamp: t, expected: a, size: s.size, sha256: d, purpose: r },
      signal: o,
      timeout: 3e4,
    });
    if (
      !n?.id ||
      !Number.isSafeInteger(n.receivedBytes) ||
      n.receivedBytes < 0 ||
      n.receivedBytes > s.size ||
      n.totalBytes !== s.size ||
      !Number.isSafeInteger(n.chunkBytes) ||
      n.chunkBytes < 1 ||
      n.chunkBytes > k
    )
      throw new Error("Сервер не подтвердил подготовку загрузки Draw.");
    return n;
  }
  let l = await u(),
    h = l.receivedBytes,
    p = 0,
    f = 0,
    w = true;
  const m = new Map(i.map(([e, t, a]) => [e, { length: t, digest: a }]));
  for (; h < s.size; ) {
    for (throwIfAborted(o); n[f]?.end <= h; ) f++;
    const t = w && l.reuseRanges ? n[f] : null,
      a = t && t.at <= h,
      r =
        a && Number.isSafeInteger(l.reuseBytes) && l.reuseBytes > l.chunkBytes
          ? Math.min(2097152, l.reuseBytes)
          : l.chunkBytes,
      i = Math.min(s.size, h + r, a ? t.end : (t?.at ?? s.size)),
      c = m.get(h),
      { body: d, headers: y } = await filePart(s, h, i, c?.length === i - h ? c.digest : void 0);
    let b;
    a && (y["X-Draw-Source-Offset"] = String(t.offset + h - t.at));
    try {
      b = await api("/draw/uploads/" + encodeURIComponent(l.id), {
        method: "PUT",
        body: a ? new Blob() : d,
        signal: o,
        timeout: 3e4,
        headers: y,
      });
    } catch (e) {
      if (a && "DRAW_UPLOAD_REUSE" === e.code) {
        w = false;
        continue;
      }
      if ("RATE_LIMITED" === e.code && p++ < 2) {
        await T(Math.max(1, Math.min(60, Number(e.details?.retryAfter) || 60)), o);
        continue;
      }
      if (o?.aborted || !L.has(e.code) || p++ >= 2) throw e;
      l = await u();
      h = l.receivedBytes;
      f = 0;
      continue;
    }
    if (
      !Number.isSafeInteger(b?.receivedBytes) ||
      b.receivedBytes < i ||
      b.receivedBytes > s.size ||
      b.totalBytes !== s.size
    )
      throw new Error("Сервер не подтвердил часть архива Draw.");
    p = 0;
    h = b.receivedBytes;
  }
  return l.id;
}

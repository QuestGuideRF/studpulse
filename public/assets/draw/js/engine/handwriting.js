export const requiredGlyphs = [
  ...Array.from("АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ").flatMap((t) => [t, t.toLocaleLowerCase("ru")]),
  ...Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ").flatMap((t) => [t, t.toLowerCase()]),
  ..."0123456789.,:;!?…-–—/\\()[]{}«»\"'+=−×÷%№@#&*<>",
];
const F = (t, e) => `${e ? "700 " : ""}${t.size}px Caveat, cursive`,
  G = (t, e, n) =>
    " " === e || "\t" === e
      ? n.size * (" " === e ? 0.29 : 1.16)
      : n.glyphs
        ? (n.glyphs[e]?.advance ?? 0.6) * n.size
        : t.measureText(e).width;
export function paintLine(t, e, n, o, a, s) {
  const { size: i, glyphs: r, variation: l, color: c } = a;
  t.textBaseline = "alphabetic";
  t.fillStyle = t.strokeStyle = c;
  let u = n,
    f = 0;
  for (const n of e) {
    t.font = F(a, n.bold);
    const e = u;
    for (const e of n.text) {
      const c = G(t, e, a),
        d = ((31 * e.codePointAt(0) + 19 * s + 13 * f++) % 19) - 9,
        p = l ? d * i * 0.004 : 0;
      if (!/\s/u.test(e)) {
        const a = r?.[e],
          s = l && a?.variants?.length ? [a, ...a.variants] : null,
          c = s ? s[Math.abs(d) % s.length] : a;
        if ((t.save(), t.translate(u, o + p), l && t.rotate(0.003 * d), c)) {
          t.lineWidth = Math.max(1, i * (n.bold ? 0.071 : 0.043));
          t.lineCap = t.lineJoin = "round";
          for (const e of c.paths) {
            t.beginPath();
            const n = i * (a.advance / c.advance);
            for (const [o, a] of e) t.lineTo(o * n, (a - 0.94) * i);
            if (1 === e.length) {
              const [o, a] = e[0];
              t.lineTo(o * n + 0.01, (a - 0.94) * i);
            }
            t.stroke();
          }
        } else r || t.fillText(e, 0, 0);
        t.restore();
      }
      u += c;
    }
    n.underline &&
      ((t.lineWidth = Math.max(0.7, 0.04 * i)),
      t.beginPath(),
      t.moveTo(e, o + 0.12 * i),
      t.lineTo(u, o + 0.12 * i),
      t.stroke());
  }
}
export const HANDWRITING_FONTS = ["Caveat", "Marck Script"],
  GLYPH_ASSET_TYPE = "application/vnd.studpulse.draw.glyphs+json";
export async function loadHandwritingFont(t) {
  if (!HANDWRITING_FONTS.includes(t)) return;
  const e = "Рукопись Aa 123";
  await Promise.all([document.fonts?.load(`100px "${t}"`, e), document.fonts?.load(`700 100px "${t}"`, e)]);
}
const H = /^[\p{Lu}\p{Lt}\p{Nd}]$/u,
  E = /[ДЦЩдруфцщfgjpqy]/u,
  $ = (t, e) => `${e ? "700 " : ""}100px "${t}", cursive`;
function C(t, e) {
  let n = 1 / 0,
    o = -1 / 0,
    a = 1 / 0,
    s = -1 / 0;
  for (const e of t.paths)
    for (const [t, i] of e) {
      n = Math.min(n, t);
      o = Math.max(o, t);
      a = Math.min(a, i);
      s = Math.max(s, i);
    }
  if (!Number.isFinite(n)) return { left: 0, right: 0, top: 0, bottom: 0, anchor: 0.94 };
  const i = new RegExp("\\p{L}|\\p{Nd}", "u").test(e) && !E.test(e) ? s : 0.94;
  return { left: n, right: o, top: a - i, bottom: s - i, anchor: i };
}
function N(t) {
  const e = t.filter((t) => t > 0.12).sort((t, e) => t - e);
  return e.length ? e[Math.floor(e.length / 2)] : null;
}
export function lettering(t, e, n) {
  const { font: o = "Caveat", glyphs: a } = n;
  t.font = $(o, false);
  t.textAlign = "left";
  t.textBaseline = "alphabetic";
  const s = (e, n) =>
      a
        ? (N([...e].flatMap((t) => (a[t] ? [-C(a[t], t).top] : []))) ?? n)
        : (N([...e].map((e) => t.measureText(e).actualBoundingBoxAscent / 100)) ?? n),
    i = s("о", null) ?? s("аенхaxoe", 0.46),
    r = s("О", null) ?? s("АНЕХAHOEX", 0.66);
  return { ...n, font: o, size: e / i, capSize: (1.5 * e) / r, variation: !!n.variation };
}
function R(t, e, n, o) {
  const { size: a, capSize: s, glyphs: i, font: r, variation: l } = o,
    c = H.test(e) ? s : a;
  if (/^\s$/u.test(e)) {
    t.font = $(r, n);
    return {
      advance:
        ((i?.[" "]?.advance ?? (i?.а?.advance ? 0.65 * i.а.advance : t.measureText(" ").width / 100)) || 0.28) *
        a *
        ("\t" === e ? 4 : 1),
      ascent: 0,
      descent: 0,
    };
  }
  if (i) {
    const t = i[e];
    if (!t) return { advance: 0, ascent: 0, descent: 0 };
    const o = l ? [t, ...(t.variants ?? [])] : [t],
      s = c * (n ? 0.071 : 0.043),
      r = o.map((t) => ({ glyph: t, ...C(t, e) })),
      u = Math.max(s / 2, ...r.map((t) => s / 2 - t.left * c));
    return {
      advance: Math.max(t.advance * c, u + s / 2 + Math.max(...r.map((t) => t.right * c)) + 0.025 * a),
      ascent: Math.max(0, ...r.map((t) => -t.top * c + s / 2)),
      descent: Math.max(0, ...r.map((t) => t.bottom * c + s / 2)),
      shapes: r,
      stroke: s,
      scale: c,
      inset: u,
    };
  }
  t.font = $(r, n);
  const u = t.measureText(e),
    f = c / 100,
    d = Math.max(0, (u.actualBoundingBoxLeft ?? 0) * f);
  return {
    advance: d + Math.max(u.width, u.actualBoundingBoxRight ?? 0) * f,
    ascent: Math.max(0, (u.actualBoundingBoxAscent ?? 80) * f),
    descent: Math.max(0, (u.actualBoundingBoxDescent ?? 20) * f),
    scale: c,
    inset: d,
  };
}
export function lineMeasurer(t, e) {
  const n = [new Map(), new Map()];
  return (o, a) => {
    const s = n[+!!a];
    s.has(o) || s.set(o, R(t, o, a, e));
    return s.get(o);
  };
}
function W(t, e, n = false, o = false) {
  if (!e) return;
  const a = t.at(-1);
  a?.bold === n && a?.underline === o ? (a.text += e) : t.push({ text: e, bold: n, underline: o });
}
export function writingWords(t) {
  const e = [];
  for (const n of t)
    for (const t of n.text
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      .match(/\n|[^\S\n]+|\S+/gu) ?? []) {
      const o = "\n" === t ? "break" : /^\s/u.test(t) ? "space" : "word",
        a = e.at(-1);
      a?.kind === o && "break" !== o
        ? W(a.runs, t, n.bold, n.underline)
        : e.push({ kind: o, runs: [{ text: t, bold: !!n.bold, underline: !!n.underline }] });
    }
  return e;
}
export function writingLine(t, e, n, o, a, s = true) {
  let { index: i, offset: r } = e;
  const l = [];
  let c = "",
    u = 0,
    f = 0,
    d = 0,
    p = [];
  const h = (t) => {
      for (const { text: e, bold: n, underline: o, width: s, up: i, down: r } of t) {
        W(l, e, n, o);
        c += e;
        d += s;
        u = Math.max(u, i);
        f = Math.max(f, r, o ? 0.19 * a : 0);
      }
    },
    x = (t, e) => {
      let n = 0,
        a = 0,
        s = r,
        i = true;
      const l = [];
      for (const { text: r, bold: c, underline: u } of t.runs) {
        if (s >= r.length) {
          s -= r.length;
          continue;
        }
        let t = "",
          f = 0,
          d = 0,
          p = 0;
        for (const n of r.slice(s)) {
          const s = o(n, c);
          if (a + f + s.advance > e + 0.001) {
            i = false;
            break;
          }
          t += n;
          f += s.advance;
          d = Math.max(d, s.ascent);
          p = Math.max(p, s.descent);
        }
        if (
          (t &&
            (l.push({ text: t, bold: c, underline: u, width: f, up: d, down: p }), (n += t.length), (a += f)),
          !i)
        )
          break;
        s = 0;
      }
      return { parts: l, total: a, consumed: n, complete: i };
    };
  for (; i < t.length; ) {
    const e = t[i];
    if ("break" === e.kind) {
      c += p.map((t) => t.text).join("") + "\n";
      p = [];
      i++;
      r = 0;
      break;
    }
    if ("space" === e.kind) {
      const t = x(e, Math.max(0, n - d));
      p = t.parts;
      i++;
      r = 0;
      t.complete || ((c += e.runs.map((t) => t.text).join("")), (p = []));
      continue;
    }
    let o = x(e, n - d - p.reduce((t, e) => t + e.width, 0));
    if (!o.complete) {
      if (l.length) break;
      if (((o = x(e, n)), (!o.complete && !s) || !o.consumed)) return null;
      c += p.map((t) => t.text).join("");
      p = [];
    }
    if ((h(p), (p = []), h(o.parts), !o.complete)) {
      r += o.consumed;
      break;
    }
    i++;
    r = 0;
  }
  c += p.map((t) => t.text).join("");
  return { runs: l, raw: c, width: d, ascent: u, descent: f, next: { index: i, offset: r } };
}
export function paintWritingLine(t, e, n, o, a, s, i = lineMeasurer(t, a)) {
  t.textAlign = "left";
  t.textBaseline = "alphabetic";
  t.fillStyle = t.strokeStyle = a.color;
  let r = n,
    l = 0;
  for (const { text: n, bold: c, underline: u } of e) {
    const e = r;
    for (const e of n) {
      const n = i(e, c);
      if (!/^\s$/u.test(e) && n.advance)
        if (n.shapes) {
          const { shapes: a, stroke: i, scale: c, inset: u } = n,
            f = 31 * e.codePointAt(0) + 19 * s + 13 * l,
            { glyph: d, anchor: p } = a[f % a.length];
          t.lineWidth = i;
          t.lineCap = t.lineJoin = "round";
          for (const e of d.paths) {
            t.beginPath();
            for (const [n, a] of e) t.lineTo(r + u + n * c, o + (a - p) * c);
            1 === e.length && t.lineTo(r + u + e[0][0] * c + 0.01, o + (e[0][1] - p) * c);
            t.stroke();
          }
        } else {
          t.font = `${c ? "700 " : ""}${n.scale}px "${a.font}", cursive`;
          t.fillText(e, r + n.inset, o);
        }
      l++;
      r += n.advance;
    }
    u &&
      r > e &&
      ((t.lineWidth = 0.045 * a.size),
      t.beginPath(),
      t.moveTo(e, o + 0.14 * a.size),
      t.lineTo(r, o + 0.14 * a.size),
      t.stroke());
  }
}

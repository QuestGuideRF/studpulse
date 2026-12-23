import { makePage, now, uuid } from "../core/model.js?v=121";
import { bounds, SpatialIndex } from "./geometry.js?v=123";
import {
  GLYPH_ASSET_TYPE,
  lettering,
  lineMeasurer,
  loadHandwritingFont,
  writingLine,
  writingWords,
} from "./handwriting.js?v=118";
import { prepareImage } from "../export/files.js?v=143";
const it = () => ({ index: 0, offset: 0 }),
  st = (t, e) => Math.ceil((t - 1e-4) / e) * e;
export function checkWritingGlyphs(t, e) {
  if (!e) return;
  const a = new Set();
  for (const n of t) {
    const t = "paragraph" === n.type ? n.runs : "table" === n.type ? n.rows.flat(2) : [];
    for (const n of t)
      for (const t of n.text.normalize("NFC"))
        /^\s$/u.test(t) || (Object.hasOwn(e, t) && e[t]?.paths?.some((t) => t.length)) || a.add(t);
  }
  if (a.size) throw new Error("В выбранном почерке отсутствуют символы: " + [...a].join(" "));
}
export async function placeWriting(t, e, a, { point: n, existing: s } = {}) {
  const { store: i, book: o } = t,
    r = t.page.id,
    l = document.createElement("canvas").getContext("2d");
  checkWritingGlyphs(e, (a = { ...a, font: a.font ?? "Caveat" }).glyphs);
  a.glyphs || (await loadHandwritingFont(a.font));
  const p = [...o.pageIds],
    h = new Map(),
    c = [],
    g = new Map(),
    f = [];
  let d = p.indexOf(r),
    m = n?.[1] ?? 0,
    u = 0,
    w = null;
  const x = async () => {
      if (d >= p.length) {
        const e = makePage(o.id, { paper: o.paper ?? t.page.paper });
        e.spacing = h.get(p.at(-1))?.page.spacing ?? t.page.spacing;
        p.push(e.id);
        c.push(e);
        h.set(e.id, { page: e, objects: [], added: [], spatial: new SpatialIndex([]) });
      }
      const e = p[d];
      if (!h.has(e)) {
        const a = t.paperDrafts.get(e) ?? (r === e ? t.page : await i.get("pages", e)),
          n = (r === e ? t.engine.objects : (t.drafts.get(e) ?? (await i.by("objects", "pageId", e)))).filter(
            (t) => t.id !== s?.id,
          );
        h.set(e, { page: a, objects: n, added: [], spatial: new SpatialIndex(n) });
      }
      const a = h.get(e),
        { page: l } = a,
        g = l.spacing,
        f = 2 * g,
        m = l.width - f,
        u = l.height - f;
      return {
        group: a,
        step: g,
        margin: f,
        left: e === r && n ? Math.max(f, Math.min(st(n[0], g), m - g)) : f,
        right: m,
        limit: u,
        blank: c.includes(l),
      };
    },
    y = () => {
      d++;
      m = 0;
      u = 0;
      w = null;
    },
    b = (t, e) => {
      const { group: a } = t,
        n = Math.max(Date.now(), (a.added.at(-1)?.order ?? 0) + 1, (a.objects.at(-1)?.order ?? 0) + 1),
        s = { ...e, id: uuid(), bookId: o.id, pageId: a.page.id, created: now(), order: n };
      a.added.push(s);
      a.spatial.add(s);
      m = s.y + s.h;
      return s;
    },
    M = (t, e, a, n, s) =>
      t.group.spatial.query({ minX: e + 0.005, minY: n + 0.005, maxX: a - 0.005, maxY: s - 0.005 }),
    z = (t, e, a) => {
      if (t.group.page.pdf || e <= 0 || a <= 0) return null;
      for (let n = st(Math.max(t.margin, m), t.step); n + a <= t.limit + 0.001; n += t.step)
        if (!M(t, t.left, t.left + e, n, n + a).length) return n;
      return null;
    },
    j = (t, e) => ({
      layout: 1,
      font: a.glyphs ? "custom" : t.font,
      size: t.size,
      capSize: t.capSize,
      color: t.color,
      variation: t.variation,
      ...e,
    }),
    k = (t, e, a, n, s, i) => {
      const o = Math.max(0.05, e.width),
        r = i - s + Math.max(0.1, e.descent),
        l =
          "text" === w?.type &&
          w.pageId === t.group.page.id &&
          w.x === n &&
          w.size === a.size &&
          Math.abs(i - (w.y + w.baseline + w.lines.length * w.step)) < 0.001 &&
          w.text.length + e.raw.length <= 1e4,
        p = n + Math.max(w?.w ?? 0, o),
        h = s + r;
      l && !M(t, n, p, w.y, h).some((t) => t !== w)
        ? (t.group.spatial.remove(w),
          w.lines.push(e.runs),
          (w.text += e.raw),
          (w.w = p - n),
          (w.h = h - w.y),
          (m = h),
          t.group.spatial.add(w))
        : (w = b(t, {
            type: "text",
            text: e.raw,
            lines: [e.runs],
            x: n,
            y: s,
            w: o,
            h: r,
            ...j(a, { step: 2 * t.step, baseline: i - s }),
          }));
      u = i + 2 * t.step;
    };
  for (const [n, s] of e.entries()) {
    if ("image" === s.type) {
      w = null;
      try {
        if (!g.has(s.file)) {
          const { blob: e, name: a, width: n, height: i } = await prepareImage(s.file);
          g.set(s.file, { width: n, height: i, attachment: await t.asset(e, a) });
        }
        const { width: e, height: a, attachment: n } = g.get(s.file);
        for (;;) {
          const t = await x(),
            s = Math.min(1, (t.right - t.left) / e, (t.limit - t.margin) / a),
            i = e * s,
            o = a * s,
            r = z(t, i, o);
          if (null !== r) {
            b(t, { type: "image", attachment: n.id, x: t.left, y: r, w: i, h: o });
            u = 0;
            break;
          }
          y();
        }
      } catch (t) {
        f.push("Вставьте «" + s.file.name + "» отдельно. " + t.message);
      }
      continue;
    }
    if ("table" === s.type) {
      w = null;
      const t = s.rows[0].length;
      if (t > 100) throw new Error("В таблице слишком много столбцов для размещения на листе.");
      const e = s.rows.map((t) => t.map(writingWords)),
        n = new Map();
      for (const t of s.rows)
        for (const e of t)
          for (const t of e)
            for (const e of t.text.normalize("NFC")) {
              const a = !!t.bold;
              n.set(String(a) + e, { char: e, bold: a });
            }
      let i = 0,
        o = Array.from({ length: t }, it),
        r = null;
      const p = new Map();
      for (; i < e.length; ) {
        const h = await x(),
          c = h.right - h.left,
          g = c / t;
        if (c <= 0 || h.group.page.pdf) {
          y();
          continue;
        }
        const f = h.step + ":" + g;
        if (!p.has(f)) {
          const t = Math.min(4, 0.14 * g),
            e = g - 2 * t;
          let s = lettering(l, Math.min(h.step, 0.26 * g), a),
            i = lineMeasurer(l, s),
            o = 0;
          for (const { char: t, bold: e } of n.values())
            /^\s$/u.test(t) || (o = Math.max(o, i(t, e).advance));
          if (o > e) {
            const t = e / o;
            s = { ...s, size: s.size * t, capSize: s.capSize * t };
            i = lineMeasurer(l, s);
          }
          let r = 0.42 * s.size,
            c = 0.19 * s.size;
          for (const { char: t, bold: e } of n.values()) {
            const a = i(t, e);
            r = Math.max(r, a.ascent);
            c = Math.max(c, a.descent);
          }
          const d = r + c + t;
          p.set(f, { font: s, measure: i, pad: t, cellWidth: e, ascent: r, descent: c, lineStep: d });
        }
        const { font: d, measure: k, pad: v, cellWidth: E, ascent: S, descent: I, lineStep: O } = p.get(f),
          W = (t) => 2 * v + S + I + (t - 1) * O,
          X = (t, e, a) => {
            const n = [],
              s = [],
              i = [];
            let o = 1,
              r = true;
            t.forEach((t, l) => {
              let p = e[l],
                h = "";
              const c = [];
              for (; p.index < t.length && c.length < a; ) {
                const e = writingLine(t, p, E, k, d.size);
                if (!e) throw new Error("Символ не помещается в ячейку таблицы.");
                c.push(e.runs);
                h += e.raw;
                p = e.next;
              }
              r &&= p.index >= t.length;
              o = Math.max(o, c.length);
              n.push(c);
              s.push(h);
              i.push(p);
            });
            return { row: { lines: n, height: W(o) }, cells: s, ends: i, complete: r };
          },
          A = h.limit - h.margin;
        let P = Math.floor((A - W(1)) / O) + 1;
        if (!Number.isFinite(P) || P < 1) {
          if (h.blank) throw new Error("На листе недостаточно места для строки таблицы.");
          y();
          continue;
        }
        let C = null;
        if (s.repeatHeader && i > 0 && r !== h.group.page.id && P > 1) {
          const a = X(e[0], Array.from({ length: t }, it), P - 1);
          a.complete &&
            a.row.height + W(1) <= A &&
            ((C = a), (P = Math.floor((A - a.row.height - W(1)) / O) + 1));
        }
        const F = X(e[i], o, P),
          N = F.row.height + (C?.row.height ?? 0),
          Y = !C && "table" === w?.type && w.pageId === h.group.page.id && w.x === h.left && w.w === c,
          G = Y && m + N <= h.limit && !M(h, h.left, h.right, m, m + N).length ? m : z(h, c, N);
        if (null === G && h.blank && !h.group.added.length && 0 === m)
          throw new Error("Строка таблицы не помещается на листе.");
        null !== G
          ? (Y && Math.abs(w.y + w.h - G) < 0.001
              ? (h.group.spatial.remove(w),
                w.rows.push(F.row),
                w.cells.push(F.cells),
                (w.h += N),
                (m = G + N),
                h.group.spatial.add(w))
              : (w = b(h, {
                  type: "table",
                  x: h.left,
                  y: G,
                  w: c,
                  h: N,
                  rows: C ? [C.row, F.row] : [F.row],
                  cells: C ? [C.cells, F.cells] : [F.cells],
                  ...j(d, { step: O, baseline: v + S, cellPad: v }),
                })),
            (r = h.group.page.id),
            (u = 0),
            F.complete ? (i++, (o = Array.from({ length: t }, it))) : ((o = F.ends), y()))
          : y();
      }
      w = null;
      continue;
    }
    const i = writingWords(s.runs);
    if (!i.length) {
      const t = await x();
      u ? (u += 2 * t.step) : (m += 2 * t.step);
      continue;
    }
    let o = it();
    for (; o.index < i.length; ) {
      const t = await x(),
        { step: s, left: r, right: p, margin: h, limit: c } = t;
      if (p <= r || t.group.page.pdf) {
        y();
        continue;
      }
      const g = lettering(l, s, a),
        f = lineMeasurer(l, g);
      let d = null;
      const w = st(Math.max(u, h + s, m + s), s),
        b = r > h && !writingLine(i, o, p - r, f, g.size, false);
      for (let e = w; e < c && !d; e += s) {
        const a = b && e > w ? h : r;
        for (let n = a; n < p && !d; ) {
          const r = writingLine(i, o, p - n, f, g.size, a === h && n === a);
          if (!r) break;
          const l = e - Math.max(s, r.ascent),
            u = e + Math.max(0.1, r.descent);
          if (l < Math.max(m, h) - 0.001 || u > c + 0.001) break;
          const w = M(t, n, p, l, u)
            .map(bounds)
            .sort((t, e) => t.minX - e.minX)[0];
          if (!w) {
            d = { line: r, x: n, y: l, baseline: e };
            break;
          }
          if (w.minX > n + 0.01) {
            const t = writingLine(i, o, w.minX - n, f, g.size, false);
            if (t) {
              d = { line: t, x: n, y: e - Math.max(s, t.ascent), baseline: e };
              break;
            }
          }
          n = Math.max(n + s, st(w.maxX + 0.01, s));
        }
      }
      if (d) {
        d.line.next.index !== i.length ||
          "paragraph" !== e[n + 1]?.type ||
          d.line.raw.endsWith("\n") ||
          (d.line.raw += "\n");
        k(t, d.line, g, d.x, d.y, d.baseline);
        o = d.line.next;
      } else {
        if (t.blank && !t.group.added.length && 0 === m)
          throw new Error("На выбранной бумаге символ не помещается с сохранением размера клетки.");
        y();
      }
    }
  }
  if (a.glyphs) {
    const e = [...h.values()].flatMap(({ added: t }) => t.filter((t) => 1 === t.layout));
    if (e.length) {
      const n =
        a.fontAttachment ??
        (
          await t.asset(
            new Blob(
              [
                JSON.stringify({
                  title: a.title ?? "Мой почерк",
                  glyphs: Object.fromEntries(
                    Object.entries(a.glyphs).sort(([t], [e]) => (t < e ? -1 : t > e ? 1 : 0)),
                  ),
                }),
              ],
              { type: GLYPH_ASSET_TYPE },
            ),
            "Почерк.draw-font.json",
          )
        ).id;
      e.forEach((t) => {
        t.fontAttachment = n;
      });
    }
  }
  return { groups: h, newPages: c, ids: p, errors: f };
}

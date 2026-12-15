import { box as L, shapeOutline as O, spline as R } from "./geometry.js?v=120";
import { CATEGORIES as W } from "../core/model.js?v=120";
import { lineMeasurer as A, paintLine as C, paintWritingLine as E } from "./handwriting.js?v=117";
function $(e, t) {
  const { width: i, height: o, spacing: l, paper: n } = t;
  if (((e.fillStyle = "#ffffff"), e.fillRect(0, 0, i, o), "blank" !== n && !t.pdf)) {
    e.beginPath(), (e.lineWidth = 0.7), (e.strokeStyle = "grid" === n ? "#dce7f1" : "#d3e0ec");
    for (let t = l; t < o; t += l) e.moveTo(0, t), e.lineTo(i, t);
    if ("grid" === n) for (let t = l; t < i; t += l) e.moveTo(t, 0), e.lineTo(t, o);
    e.stroke();
  }
}
function M(e, t) {
  e.beginPath(),
    e.moveTo(t[0][0], t[0][1]),
    R(t, (t, i) => e.quadraticCurveTo(t[0], t[1], i[0], i[1])),
    e.lineTo(t.at(-1)[0], t.at(-1)[1]);
}
function b(e, t) {
  const i = e[2] ?? 0.5,
    o = Math.hypot(e[3] ?? 0, e[4] ?? 0),
    l = 0.48 + 0.93 * i;
  return "fountain" === t.kind
    ? t.width * (0.27 + 0.83 * i + o / 180)
    : "pencil" === t.kind
      ? t.width * (0.45 + 0.45 * i + o / 100)
      : "brush" === t.kind
        ? t.width * (0.3 + 1.56 * i)
        : t.width * l;
}
// The last normal changes when the next sample arrives. Reuse the rest
// of the contour while the live stroke grows, without retaining old pages.
let scratch = new Float64Array(1024);
function B(e, t, i, o = "pen", preview) {
  if (!t.length) return;
  if (
    ((e.globalAlpha = i.opacity),
    (e.lineCap = "round"),
    (e.lineJoin = "round"),
    (e.strokeStyle = e.fillStyle = i.color),
    "marker" === o && (e.globalCompositeOperation = "multiply"),
    1 === t.length)
  )
    return (
      e.beginPath(),
      e.arc(t[0][0], t[0][1], Math.max(0.2, ("marker" === o ? i.width : b(t[0], i)) / 2), 0, 2 * Math.PI),
      void e.fill()
    );
  if ("marker" === o || ["dashed", "dashdot", "straight"].includes(i.kind))
    return (
      "dashed" === i.kind && e.setLineDash([2.2 * i.width, 2 * i.width]),
      "dashdot" === i.kind && e.setLineDash([3 * i.width, 1.6 * i.width, 0.25 * i.width, 1.6 * i.width]),
      "realistic" === i.kind &&
        ((e.globalAlpha = 0.7 * i.opacity),
        (e.lineWidth = i.width),
        M(e, t),
        e.stroke(),
        (e.globalAlpha = 0.49 * i.opacity)),
      (e.lineWidth = i.width * ("realistic" === i.kind ? 0.66 : 1)),
      M(e, t),
      void e.stroke()
    );
  const size = t.length * 4;
  let start = 0;
  let contour = preview?.contour ?? (preview ? null : scratch);
  if (!contour || size > contour.length) {
    contour = new Float64Array(Math.max(128, size * 2));
    if (preview) preview.contour = contour;
    else if (contour.length <= 65536) scratch = contour;
  } else if (preview?.count < t.length) start = Math.max(0, preview.count - 1);
  if (preview) preview.count = t.length;
  for (let index = start; index < t.length; index++) {
    const point = t[index],
      prev = t[index - 1] ?? point,
      next = t[index + 1] ?? point;
    const dx = next[0] - prev[0],
      dy = next[1] - prev[1];
    const radius = b(point, i) / 2;
    const length = Math.hypot(dx, dy) || 1;
    const nx = (-dy * radius) / length,
      ny = (dx * radius) / length;
    const offset = 4 * index;
    contour[offset] = point[0] + nx;
    contour[offset + 1] = point[1] + ny;
    contour[offset + 2] = point[0] - nx;
    contour[offset + 3] = point[1] - ny;
  }
  if (i.kind === "pencil") e.globalAlpha *= 0.72;
  e.beginPath();
  e.moveTo(contour[0], contour[1]);
  for (let offset = 4; offset < size; offset += 4) e.lineTo(contour[offset], contour[offset + 1]);
  for (let offset = size - 2; offset >= 2; offset -= 4) e.lineTo(contour[offset], contour[offset + 1]);
  e.closePath();
  for (const o of [t[0], t.at(-1)])
    e.moveTo(o[0] + b(o, i) / 2, o[1]), e.arc(o[0], o[1], b(o, i) / 2, 0, 2 * Math.PI);
  e.fill();
}
function J(e, t) {
  const { style: i, kind: o, points: l } = t,
    [n, a] = l,
    { minX: s, minY: r, maxX: f, maxY: h } = L(l);
  if (
    ((e.strokeStyle = i.color),
    (e.globalAlpha = i.opacity),
    (e.lineWidth = i.width),
    (e.lineCap = e.lineJoin = "round"),
    e.beginPath(),
    "rectangle" === o)
  )
    e.rect(s, r, f - s, h - r);
  else if ("ellipse" === o)
    e.ellipse(
      (s + f) / 2,
      (r + h) / 2,
      Math.max(0.1, (f - s) / 2),
      Math.max(0.1, (h - r) / 2),
      0,
      0,
      2 * Math.PI,
    );
  else if ("curve" === o && void 0 === t.bend) M(e, l);
  else if ("curve" === o) {
    const i = a[0] - n[0],
      o = a[1] - n[1],
      l = t.bend ?? 0.35;
    e.moveTo(...n.slice(0, 2)),
      e.quadraticCurveTo((n[0] + a[0]) / 2 - o * l, (n[1] + a[1]) / 2 + i * l, a[0], a[1]);
  } else {
    const i = O(t);
    e.moveTo(i[0][0], i[0][1]);
    for (const t of i.slice(1)) e.lineTo(t[0], t[1]);
  }
  e.stroke();
}
function I(e, t) {
  return "custom" === e.font ? { ...e, glyphs: t.glyphs?.get(e.fontAttachment)?.glyphs ?? {} } : e;
}
function q(e, t, i) {
  if (t.lines) {
    const { x: o, y: l, step: n, baseline: a = n / 2 } = t;
    if (1 === t.layout) {
      const s = I(t, i),
        r = A(e, s);
      t.lines.forEach((t, i) => E(e, t, o, l + a + i * n, s, i, r));
    } else t.lines.forEach((i, s) => C(e, i, o, l + a + s * n, t, s));
    return;
  }
  const { x: o, y: l, w: n, text: a, size: s, lineHeight: r, spacing: f, color: h, font: c, glyphs: d } = t;
  (e.font = t.systemFont ? `${s}px cursive` : `${s}px "${c ?? "Caveat"}", Caveat, cursive`),
    (e.textBaseline = "top"),
    (e.fillStyle = e.strokeStyle = h);
  let p = o,
    g = l;
  for (const i of Array.from(a)) {
    if ("\n" === i) {
      (p = o), (g += s * r);
      continue;
    }
    const l = d?.[i],
      a = (l?.advance ?? e.measureText(i).width / s) * s + f;
    if ((p > o && p + a > o + n && ((p = o), (g += s * r)), l)) {
      (e.lineWidth = Math.max(1, 0.038 * s)), (e.lineCap = e.lineJoin = "round");
      for (const t of l.paths) {
        e.beginPath();
        for (const [i, o] of t) e.lineTo(p + i * s, g + o * s);
        e.stroke();
      }
    } else {
      if ((e.save(), t.variation)) {
        const t = (31 * i.codePointAt(0) + 13 * Math.floor(p)) % 11;
        e.translate(0, (t - 5) * s * 0.006);
      }
      e.fillText(i, p, g), e.restore();
    }
    p += a;
  }
}
function D(e, t, i) {
  if (t.rows) {
    const { x: o, y: l, w: n, h: a, step: s, cells: r } = t,
      f = n / r[0].length;
    (e.fillStyle = "#fff"),
      e.fillRect(o, l, n, a),
      (e.strokeStyle = "#364357"),
      (e.lineWidth = 0.9),
      e.beginPath(),
      e.rect(o, l, n, a);
    for (let t = 1; t < r[0].length; t++) e.moveTo(o + t * f, l), e.lineTo(o + t * f, l + a);
    let h = l;
    for (const i of t.rows) (h += i.height), e.moveTo(o, h), e.lineTo(o + n, h);
    e.stroke(), (h = l);
    const c = 1 === t.layout ? I(t, i) : null,
      d = c ? A(e, c) : null;
    for (const i of t.rows)
      i.lines.forEach((i, l) =>
        i.forEach((i, n) => {
          c
            ? E(e, i, o + l * f + c.cellPad, h + c.baseline + n * s, c, n, d)
            : C(e, i, o + l * f + 4, h + (n + 1) * s, t, n);
        }),
      ),
        (h += i.height);
    return;
  }
  const { x: o, y: l, w: n, h: a, cells: s } = t,
    r = n / s[0].length,
    f = a / s.length;
  (e.fillStyle = "#fff"),
    e.fillRect(o, l, n, a),
    (e.strokeStyle = e.fillStyle = "#364357"),
    (e.lineWidth = 1),
    e.beginPath(),
    e.rect(o, l, n, a);
  for (let t = 1; t < s.length; t++) e.moveTo(o, l + f * t), e.lineTo(o + n, l + f * t);
  for (let t = 1; t < s[0].length; t++) e.moveTo(o + r * t, l), e.lineTo(o + r * t, l + a);
  e.stroke(),
    (e.font = `${Math.min(20, 0.62 * f)}px Manrope, sans-serif`),
    (e.textBaseline = "middle"),
    s.forEach((t, i) =>
      t.forEach((t, n) => {
        t && e.fillText(t, o + n * r + 5, l + i * f + f / 2, Math.max(1, r - 10));
      }),
    );
}
export function drawObject(e, t, i = {}, preview) {
  e.save(), t.matrix && e.transform(...t.matrix);
  const { x: o, y: l, w: n, h: a } = t;
  if ("stroke" === t.type) B(e, t.points, t.style, t.tool, preview);
  else if ("shape" === t.type) J(e, t);
  else if ("text" === t.type) q(e, t, i);
  else if ("table" === t.type) D(e, t, i);
  else if ("image" === t.type) {
    const s = i.images?.get(t.attachment);
    if (s) {
      const [i, r, f, h] = t.crop ?? [0, 0, 1, 1],
        c = s.width,
        d = s.height;
      e.drawImage(s, i * c, r * d, f * c, h * d, o, l, n, a);
    }
  } else if ("flag" === t.type) {
    const n = i.flags?.[t.category] ?? W[t.category]?.color ?? "#477ee5";
    (e.font = "700 13px Manrope, sans-serif"), (e.textBaseline = "middle");
    const a = t.title || W[t.category]?.label || "Раздел",
      s = Math.min(215, e.measureText(a).width + 25);
    (e.fillStyle = n),
      e.beginPath(),
      e.moveTo(o, l),
      e.lineTo(o + s, l),
      e.lineTo(o + s - 9, l + 11),
      e.lineTo(o + s, l + 22),
      e.lineTo(o, l + 22),
      e.closePath(),
      e.fill(),
      (e.strokeStyle = n),
      (e.lineWidth = 2),
      e.beginPath(),
      e.moveTo(o, l),
      e.lineTo(o, l + 34),
      e.stroke(),
      (e.fillStyle = "#fff"),
      e.fillText(a, o + 7, l + 11, s - 14);
  }
  e.restore();
}
export function canvasPage(e, t, i, o = {}) {
  $(e, t);
  const l = o.pdfImage;
  l && e.drawImage(l, 0, 0, t.width, t.height);
  for (const t of i) drawObject(e, t, o);
}

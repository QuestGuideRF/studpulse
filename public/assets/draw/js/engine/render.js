import { box, shapeOutline, spline } from "./geometry.js?v=123";
import { CATEGORIES } from "../core/model.js?v=121";
import { lineMeasurer, paintLine, paintWritingLine } from "./handwriting.js?v=118";
function drawPaper(e, t) {
  const { width: o, height: i, spacing: n, paper: l } = t;
  if (((e.fillStyle = "#ffffff"), e.fillRect(0, 0, o, i), "blank" !== l && !t.pdf)) {
    e.beginPath();
    e.lineWidth = 0.7;
    e.strokeStyle = "grid" === l ? "#dce7f1" : "#d3e0ec";
    for (let t = n; t < i; t += n) {
      e.moveTo(0, t);
      e.lineTo(o, t);
    }
    if ("grid" === l)
      for (let t = n; t < o; t += n) {
        e.moveTo(t, 0);
        e.lineTo(t, i);
      }
    e.stroke();
  }
}
function traceSpline(e, t) {
  e.beginPath();
  e.moveTo(t[0][0], t[0][1]);
  spline(t, (t, o) => e.quadraticCurveTo(t[0], t[1], o[0], o[1]));
  e.lineTo(t.at(-1)[0], t.at(-1)[1]);
}
// Кривая до последнего подтверждённого отрезка неизменна. Один stroke на
// весь путь сохраняет прозрачность в местах самопересечения маркера.
function liveSpline(points, input) {
  if (!input || input.projected || input.finished || typeof Path2D !== "function" || points.length < 32)
    return null;
  if (!input.curve || input.curveNext >= points.length) {
    input.curve = new Path2D();
    input.curve.moveTo(points[0][0], points[0][1]);
    input.curveNext = 1;
  }
  const last = points.length - 1;
  for (; input.curveNext < last - (input.previewTail ? 1 : 0); input.curveNext++) {
    const a = points[input.curveNext],
      b = points[input.curveNext + 1];
    input.curve.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  }
  const path = new Path2D(input.curve);
  if (input.curveNext < last) {
    const a = points[last - 1],
      b = points[last];
    path.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  }
  path.lineTo(points[last][0], points[last][1]);
  return path;
}
function penWidth(e, t) {
  const o = e[2] ?? 0.5,
    i = Math.hypot(e[3] ?? 0, e[4] ?? 0),
    n = 0.48 + 0.93 * o;
  return "fountain" === t.kind
    ? t.width * (0.27 + 0.83 * o + i / 180)
    : "pencil" === t.kind
      ? t.width * (0.45 + 0.45 * o + i / 100)
      : "brush" === t.kind
        ? t.width * (0.3 + 1.56 * o)
        : t.width * n;
}
let scratch = new Float64Array(1024);
function drawStroke(e, t, o, i = "pen", n) {
  if (!t.length) return;
  if (
    ((e.globalAlpha = o.opacity),
    (e.lineCap = "round"),
    (e.lineJoin = "round"),
    (e.strokeStyle = e.fillStyle = o.color),
    "marker" === i && (e.globalCompositeOperation = "multiply"),
    1 === t.length)
  ) {
    e.beginPath();
    e.arc(
      t[0][0],
      t[0][1],
      Math.max(0.2, ("marker" === i ? o.width : penWidth(t[0], o)) / 2),
      0,
      2 * Math.PI,
    );
    return void e.fill();
  }
  if ("marker" === i || ["dashed", "dashdot", "straight"].includes(o.kind)) {
    "dashed" === o.kind && e.setLineDash([2.2 * o.width, 2 * o.width]);
    "dashdot" === o.kind && e.setLineDash([3 * o.width, 1.6 * o.width, 0.25 * o.width, 1.6 * o.width]);
    const path = liveSpline(t, n);
    if (!path) traceSpline(e, t);
    if (o.kind === "realistic") {
      e.globalAlpha = 0.7 * o.opacity;
      e.lineWidth = o.width;
      path ? e.stroke(path) : e.stroke();
      e.globalAlpha = 0.49 * o.opacity;
    }
    e.lineWidth = o.width * (o.kind === "realistic" ? 0.66 : 1);
    path ? e.stroke(path) : e.stroke();
    return;
  }
  const l = 4 * t.length;
  let a = 0,
    r = n?.contour ?? (n ? null : scratch);
  if (
    (n &&
      !n.projected &&
      n.count <= t.length &&
      r &&
      (a = n.count === t.length && !n.hadTail ? n.count : Math.max(0, n.count - 1)),
    !r || l > r.length)
  ) {
    const e = new Float64Array(Math.max(128, 2 * l));
    a && e.set(r.subarray(0, 4 * a));
    r = e;
    n ? (n.contour = r) : r.length <= 65536 && (scratch = r);
  }
  if (n) {
    n.hadTail = !!n.previewTail;
    n.count = t.length - Number(n.hadTail);
  }
  for (let e = a; e < t.length; e++) {
    const i = t[e],
      n = t[e - 1] ?? i,
      l = t[e + 1] ?? i,
      a = l[0] - n[0],
      s = l[1] - n[1],
      f = penWidth(i, o) / 2,
      c = Math.hypot(a, s) || 1,
      h = (-s * f) / c,
      d = (a * f) / c,
      p = 4 * e;
    r[p] = i[0] + h;
    r[p + 1] = i[1] + d;
    r[p + 2] = i[0] - h;
    r[p + 3] = i[1] - d;
  }
  "pencil" === o.kind && (e.globalAlpha *= 0.72);
  const s = n && !n.finished && !n.projected && t.length > 258 && "function" == typeof Path2D;
  let f = e,
    c = 0;
  if (s) {
    for (
      (!n.prefix || n.prefixEnd > a - 1) && ((n.prefix = new Path2D()), (n.prefixEnd = 0));
      n.prefixEnd + 256 < t.length - (n.previewTail ? 2 : 1);

    ) {
      contourSection(n.prefix, r, n.prefixEnd, n.prefixEnd + 256);
      n.prefixEnd += 256;
    }
    f = new Path2D(n.prefix);
    c = n.prefixEnd;
  } else e.beginPath();
  contourSection(f, r, c, t.length - 1);
  for (const e of [t[0], t.at(-1)]) {
    const t = penWidth(e, o) / 2;
    f.moveTo(e[0] + t, e[1]);
    f.arc(e[0], e[1], t, 0, 2 * Math.PI);
  }
  s ? e.fill(f) : e.fill();
}
function contourSection(e, t, o, i) {
  const n = 4 * o,
    l = 4 * i;
  e.moveTo(t[n], t[n + 1]);
  for (let o = n + 4; o <= l; o += 4) e.lineTo(t[o], t[o + 1]);
  for (let o = l + 2; o > n; o -= 4) e.lineTo(t[o], t[o + 1]);
  e.closePath();
}
function drawShape(e, t) {
  const { style: o, kind: i, points: n } = t,
    [l, a] = n,
    { minX: r, minY: s, maxX: f, maxY: c } = box(n);
  if (
    ((e.strokeStyle = o.color),
    (e.globalAlpha = o.opacity),
    (e.lineWidth = o.width),
    (e.lineCap = e.lineJoin = "round"),
    e.beginPath(),
    "rectangle" === i)
  )
    e.rect(r, s, f - r, c - s);
  else if ("ellipse" === i)
    e.ellipse(
      (r + f) / 2,
      (s + c) / 2,
      Math.max(0.1, (f - r) / 2),
      Math.max(0.1, (c - s) / 2),
      0,
      0,
      2 * Math.PI,
    );
  else if ("curve" === i && void 0 === t.bend) traceSpline(e, n);
  else if ("curve" === i) {
    const o = a[0] - l[0],
      i = a[1] - l[1],
      n = t.bend ?? 0.35;
    e.moveTo(...l.slice(0, 2));
    e.quadraticCurveTo((l[0] + a[0]) / 2 - i * n, (l[1] + a[1]) / 2 + o * n, a[0], a[1]);
  } else {
    const o = shapeOutline(t);
    e.moveTo(o[0][0], o[0][1]);
    for (const t of o.slice(1)) e.lineTo(t[0], t[1]);
  }
  e.stroke();
}
function resolveFont(e, t) {
  return "custom" === e.font ? { ...e, glyphs: t.glyphs?.get(e.fontAttachment)?.glyphs ?? {} } : e;
}
function drawText(e, t, o) {
  if (t.lines) {
    const { x: i, y: n, step: l, baseline: a = l / 2 } = t;
    if (1 === t.layout) {
      const r = resolveFont(t, o),
        s = lineMeasurer(e, r);
      t.lines.forEach((t, o) => paintWritingLine(e, t, i, n + a + o * l, r, o, s));
    } else t.lines.forEach((o, r) => paintLine(e, o, i, n + a + r * l, t, r));
    return;
  }
  const { x: i, y: n, w: l, text: a, size: r, lineHeight: s, spacing: f, color: c, font: h, glyphs: d } = t;
  e.font = t.systemFont ? `${r}px cursive` : `${r}px "${h ?? "Caveat"}", Caveat, cursive`;
  e.textBaseline = "top";
  e.fillStyle = e.strokeStyle = c;
  let p = i,
    g = n;
  for (const o of Array.from(a)) {
    if ("\n" === o) {
      p = i;
      g += r * s;
      continue;
    }
    const n = d?.[o],
      a = (n?.advance ?? e.measureText(o).width / r) * r + f;
    if ((p > i && p + a > i + l && ((p = i), (g += r * s)), n)) {
      e.lineWidth = Math.max(1, 0.038 * r);
      e.lineCap = e.lineJoin = "round";
      for (const t of n.paths) {
        e.beginPath();
        for (const [o, i] of t) e.lineTo(p + o * r, g + i * r);
        e.stroke();
      }
    } else {
      if ((e.save(), t.variation)) {
        const t = (31 * o.codePointAt(0) + 13 * Math.floor(p)) % 11;
        e.translate(0, (t - 5) * r * 0.006);
      }
      e.fillText(o, p, g);
      e.restore();
    }
    p += a;
  }
}
function drawTable(e, t, o) {
  if (t.rows) {
    const { x: i, y: n, w: l, h: a, step: r, cells: s } = t,
      f = l / s[0].length;
    e.fillStyle = "#fff";
    e.fillRect(i, n, l, a);
    e.strokeStyle = "#364357";
    e.lineWidth = 0.9;
    e.beginPath();
    e.rect(i, n, l, a);
    for (let t = 1; t < s[0].length; t++) {
      e.moveTo(i + t * f, n);
      e.lineTo(i + t * f, n + a);
    }
    let c = n;
    for (const o of t.rows) {
      c += o.height;
      e.moveTo(i, c);
      e.lineTo(i + l, c);
    }
    e.stroke();
    c = n;
    const h = 1 === t.layout ? resolveFont(t, o) : null,
      d = h ? lineMeasurer(e, h) : null;
    for (const o of t.rows) {
      o.lines.forEach((o, n) =>
        o.forEach((o, l) => {
          h
            ? paintWritingLine(e, o, i + n * f + h.cellPad, c + h.baseline + l * r, h, l, d)
            : paintLine(e, o, i + n * f + 4, c + (l + 1) * r, t, l);
        }),
      );
      c += o.height;
    }
    return;
  }
  const { x: i, y: n, w: l, h: a, cells: r } = t,
    s = l / r[0].length,
    f = a / r.length;
  e.fillStyle = "#fff";
  e.fillRect(i, n, l, a);
  e.strokeStyle = e.fillStyle = "#364357";
  e.lineWidth = 1;
  e.beginPath();
  e.rect(i, n, l, a);
  for (let t = 1; t < r.length; t++) {
    e.moveTo(i, n + f * t);
    e.lineTo(i + l, n + f * t);
  }
  for (let t = 1; t < r[0].length; t++) {
    e.moveTo(i + s * t, n);
    e.lineTo(i + s * t, n + a);
  }
  e.stroke();
  e.font = `${Math.min(20, 0.62 * f)}px Manrope, sans-serif`;
  e.textBaseline = "middle";
  r.forEach((t, o) =>
    t.forEach((t, l) => {
      t && e.fillText(t, i + l * s + 5, n + o * f + f / 2, Math.max(1, s - 10));
    }),
  );
}
export function drawObject(e, t, o = {}, i) {
  e.save();
  t.matrix && e.transform(...t.matrix);
  const { x: n, y: l, w: a, h: r } = t;
  if ("stroke" === t.type) drawStroke(e, t.points, t.style, t.tool, i);
  else if ("shape" === t.type) drawShape(e, t);
  else if ("text" === t.type) drawText(e, t, o);
  else if ("table" === t.type) drawTable(e, t, o);
  else if ("image" === t.type) {
    const i = o.images?.get(t.attachment);
    if (i) {
      const [o, s, f, c] = t.crop ?? [0, 0, 1, 1],
        h = i.width,
        d = i.height;
      e.drawImage(i, o * h, s * d, f * h, c * d, n, l, a, r);
    }
  } else if ("flag" === t.type) {
    const i = o.flags?.[t.category] ?? CATEGORIES[t.category]?.color ?? "#477ee5";
    e.font = "700 13px Manrope, sans-serif";
    e.textBaseline = "middle";
    const a = t.title || CATEGORIES[t.category]?.label || "Раздел",
      r = Math.min(215, e.measureText(a).width + 25);
    e.fillStyle = i;
    e.beginPath();
    e.moveTo(n, l);
    e.lineTo(n + r, l);
    e.lineTo(n + r - 9, l + 11);
    e.lineTo(n + r, l + 22);
    e.lineTo(n, l + 22);
    e.closePath();
    e.fill();
    e.strokeStyle = i;
    e.lineWidth = 2;
    e.beginPath();
    e.moveTo(n, l);
    e.lineTo(n, l + 34);
    e.stroke();
    e.fillStyle = "#fff";
    e.fillText(a, n + 7, l + 11, r - 14);
  }
  e.restore();
}
// Для фоновых растров с изображениями и шрифтами нужен Canvas документа.
// Уступаем ввод между порциями, не меняя порядок слоёв.
export async function renderIdlePage(context, page, objects, options, checkIdle) {
  canvasPage(context, page, [], options);
  let start = performance.now();
  for (let index = 0; index < objects.length; index++) {
    drawObject(context, objects[index], options);
    if ((index & 15) === 15 && performance.now() - start >= 4) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await checkIdle();
      start = performance.now();
    }
  }
}

export function canvasPage(e, t, o, i = {}) {
  drawPaper(e, t);
  const n = i.pdfImage;
  n && e.drawImage(n, 0, 0, t.width, t.height);
  for (const t of o) drawObject(e, t, i);
}

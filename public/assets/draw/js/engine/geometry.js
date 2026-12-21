import { clamp, uuid } from "../core/model.js?v=121";
export const distance = (t, n) => Math.hypot(t[0] - n[0], t[1] - n[1]);
const identityMatrix = [1, 0, 0, 1, 0, 0];
export function transform([t, n, ...e], o = identityMatrix) {
  const [r, s, i, a, h, m] = o;
  return [r * t + i * n + h, s * t + a * n + m, ...e];
}
export function multiply([t, n, e, o, r, s], [i, a, h, m, c, l]) {
  return [t * i + e * a, n * i + o * a, t * h + e * m, n * h + o * m, t * c + e * l + r, n * c + o * l + s];
}
export function about(t, n, e = 1, o = 0, r = 0, s = 0) {
  const i = (o * Math.PI) / 180,
    a = Math.cos(i) * e,
    h = Math.sin(i) * e;
  return [a, h, -h, a, t - a * t + h * n + r, n - h * t - a * n + s];
}
export function box(t) {
  let n = 1 / 0,
    e = 1 / 0,
    o = -1 / 0,
    r = -1 / 0;
  for (const point of t) {
    const s = point[0],
      i = point[1];
    n = Math.min(n, s);
    e = Math.min(e, i);
    o = Math.max(o, s);
    r = Math.max(r, i);
  }
  return t.length ? { minX: n, minY: e, maxX: o, maxY: r } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}
export const rectPoints = ({ minX: t, minY: n, maxX: e, maxY: o }) => [
  [t, n],
  [e, n],
  [e, o],
  [t, o],
];
const strokeMargin = (t, n) =>
  (n.width ?? 2) * ("shape" === t ? 0.5 : ({ fountain: 0.92, brush: 0.93, pencil: 0.9 }[n.kind] ?? 0.71));
export function bounds(object) {
  return objectBounds(object);
}

function objectBounds(object, measured) {
  const { x = 0, y = 0, w = 0, h = 0, style = {}, type, matrix } = object;
  const points = type === "shape" ? shapeOutline(object) : object.points;
  const area = measured ?? (points?.length ? box(points) : { minX: x, minY: y, maxX: x + w, maxY: y + h });
  const margin = type === "stroke" || type === "shape" ? strokeMargin(type, style) : 0;
  const region = {
    minX: area.minX - margin,
    minY: area.minY - margin,
    maxX: area.maxX + margin,
    maxY: area.maxY + margin,
  };
  return matrix ? box(rectPoints(region).map((point) => transform(point, matrix))) : region;
}
const intersects = (t, n) => t.minX <= n.maxX && t.maxX >= n.minX && t.minY <= n.maxY && t.maxY >= n.minY;
export const inside = ([t, n], e) => t >= e.minX && t <= e.maxX && n >= e.minY && n <= e.maxY;
function p(t, n, e) {
  const o = e[0] - n[0],
    r = e[1] - n[1],
    s = clamp(((t[0] - n[0]) * o + (t[1] - n[1]) * r) / (o * o + r * r || 1), 0, 1);
  return Math.hypot(t[0] - n[0] - s * o, t[1] - n[1] - s * r);
}
export function inPolygon(t, n) {
  let e = false;
  for (let o = 0, r = n.length - 1; o < n.length; r = o++) {
    const [s, i] = n[o],
      [a, h] = n[r];
    i > t[1] != h > t[1] && t[0] < ((a - s) * (t[1] - i)) / (h - i) + s && (e = !e);
  }
  return e;
}
export function pointsOnPath(t, n) {
  let e = 0;
  for (let n = 1; n < t.length; n++) e += distance(t[n - 1], t[n]);
  n = Math.max(n, e / 2e4);
  const o = t.slice(0, 1);
  for (let e = 1; e < t.length; e++) {
    const r = t[e - 1],
      s = t[e],
      i = Math.max(1, Math.ceil(distance(r, s) / n));
    for (let t = 1; t <= i; t++) o.push(r.map((n, e) => n + (((s[e] ?? n) - n) * t) / i));
  }
  return o;
}
export function shapeOutline({ kind: t, points: n, bend: e, style: o = {} }) {
  const [r, s] = n;
  if (!s) return n;
  if ("rectangle" === t || "ellipse" === t) {
    const e = box(n);
    if ("rectangle" === t) {
      const t = rectPoints(e);
      return [...t, t[0]];
    }
    const o = (e.maxX + e.minX) / 2,
      r = (e.maxY + e.minY) / 2,
      s = e.maxX - o,
      i = e.maxY - r;
    return Array.from({ length: 65 }, (t, n) => {
      const e = (n * Math.PI) / 32;
      return [o + s * Math.cos(e), r + i * Math.sin(e)];
    });
  }
  if ("polygon" === t) return [...n, r];
  if ("semicircle" === t) {
    const { minX: t, minY: e, maxX: o, maxY: r } = box(n),
      s = (o - t) / 2,
      i = Array.from({ length: 33 }, (n, o) => {
        const i = (o * Math.PI) / 32;
        return [t + s + s * Math.cos(i), r - (r - e) * Math.sin(i)];
      });
    return [...i, i[0]];
  }
  if ("arrow" === t || "doubleArrow" === t) {
    const n = Math.atan2(s[1] - r[1], s[0] - r[0]),
      e = Math.min(0.45 * distance(r, s), Math.max(9, 4 * (o.width ?? 2))),
      i = (t, n, o) => [t[0] - e * Math.cos(n + o), t[1] - e * Math.sin(n + o)];
    return [
      ...("doubleArrow" === t ? [i(r, n + Math.PI, 0.54), r, i(r, n + Math.PI, -0.54), r] : [r]),
      s,
      i(s, n, 0.54),
      s,
      i(s, n, -0.54),
    ];
  }
  if ("curve" === t && void 0 !== e) {
    const t = (r[0] + s[0]) / 2 - (s[1] - r[1]) * e,
      n = (r[1] + s[1]) / 2 + (s[0] - r[0]) * e;
    return Array.from({ length: 33 }, (e, o) => {
      const i = o / 32,
        a = 1 - i;
      return [a * a * r[0] + 2 * i * a * t + i * i * s[0], a * a * r[1] + 2 * i * a * n + i * i * s[1]];
    });
  }
  if ("curve" === t) {
    let t = r;
    const e = [t];
    spline(n, (n, o) => {
      const r = Math.max(2, Math.ceil((distance(t, n) + distance(n, o)) / 5));
      for (let s = 1; s <= r; s++) {
        const i = s / r,
          a = 1 - i;
        e.push([0, 1].map((e) => a * a * t[e] + 2 * a * i * n[e] + i * i * o[e]));
      }
      t = o;
    });
    return [...e, n.at(-1)];
  }
  return n;
}
export function spline(t, n) {
  for (let e = 1; e < t.length - 1; e++) {
    const o = t[e],
      r = t[e + 1];
    n(o, [(o[0] + r[0]) / 2, (o[1] + r[1]) / 2]);
  }
}
function w(t, n, e, o) {
  const r = (t, n, e) => (n[0] - t[0]) * (e[1] - t[1]) - (n[1] - t[1]) * (e[0] - t[0]);
  return r(t, n, e) * r(t, n, o) < 0 && r(e, o, t) * r(e, o, n) < 0
    ? 0
    : Math.min(p(t, e, o), p(n, e, o), p(e, t, n), p(o, t, n));
}
export function eraseStroke(t, n, e, o) {
  const r = t.matrix ?? identityMatrix,
    s = t.points,
    i = (t) => {
      const o = transform(t, r);
      return 1 === n.length ? distance(o, n[0]) <= e : n.some((t, r) => r > 0 && p(o, n[r - 1], t) <= e);
    };
  if (!s?.length) return [t];
  if (((e += strokeMargin(t.type, t.style) * Math.max(Math.hypot(r[0], r[1]), Math.hypot(r[2], r[3]))), !o)) {
    const o = 1 === n.length ? [n[0], n[0]] : n;
    let a = transform(s[0], r);
    if (i(s[0])) return [];
    for (let t = 1; t < s.length; t++) {
      const n = transform(s[t], r);
      if (o.some((t, r) => r > 0 && w(a, n, o[r - 1], t) <= e)) return [];
      a = n;
    }
    return [t];
  }
  const a = pointsOnPath(s, Math.max(0.6, e / 3 / Math.max(0.05, Math.hypot(r[0], r[1]))));
  if (!a.some(i)) return [t];
  const h = [];
  let m = [];
  for (const t of a) i(t) ? (m.length && h.push(m), (m = [])) : m.push(t);
  m.length && h.push(m);
  return h.map((n, e) => ({ ...t, id: 0 === e ? t.id : uuid(), points: n }));
}
export class SpatialIndex {
  cells = new Map();
  overflow = new Set();
  entries = new Map();
  constructor(t, n = 144) {
    this.size = n;
    for (const n of t) this.add(n);
  }
  add(t, measured) {
    const n = objectBounds(t, measured);
    this.entries.set(t, n);
    const e = n.maxX - n.minX,
      o = n.maxY - n.minY,
      r = this.size;
    e * o > r * r * 100 || Math.max(e, o) > 100 * r
      ? this.overflow.add(t)
      : this.visit(n, (n) => {
          this.cells.has(n) || this.cells.set(n, new Set());
          this.cells.get(n).add(t);
        });
  }
  remove(t) {
    const n = this.entries.get(t);
    n &&
      (this.entries.delete(t),
      this.overflow.delete(t) ||
        this.visit(n, (key) => {
          const cell = this.cells.get(key);
          if (cell?.delete(t) && !cell.size) this.cells.delete(key);
        }));
  }
  visit(t, n) {
    const e = this.size;
    for (let o = Math.floor(t.minY / e); o <= Math.floor(t.maxY / e); o++)
      for (let r = Math.floor(t.minX / e); r <= Math.floor(t.maxX / e); r++) n(r + "," + o);
  }
  query(t) {
    const n = new Set(this.overflow);
    this.visit(t, (t) => {
      for (const e of this.cells.get(t) ?? []) n.add(e);
    });
    return [...n].filter((n) => intersects(this.entries.get(n), t));
  }
}

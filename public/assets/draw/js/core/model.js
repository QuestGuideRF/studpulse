export const uuid = () => globalThis.crypto.randomUUID(),
  now = () => new Date().toISOString();
export async function stableId(r) {
  const t = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(r))),
    e = Array.from(t.slice(0, 16), (n) => n.toString(16).padStart(2, "0")).join("");
  return [e.slice(0, 8), e.slice(8, 12), "5" + e.slice(13, 16), "8" + e.slice(17, 20), e.slice(20, 32)].join(
    "-"
  );
}
export function localDay(r = new Date()) {
  const t = new Date(r);
  return [
    t.getFullYear(),
    String(t.getMonth() + 1).padStart(2, "0"),
    String(t.getDate()).padStart(2, "0"),
  ].join("-");
}
const c = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function moscowDay(r = new Date()) {
  if (typeof r == "string" && /^\d{4}-\d{2}-\d{2}$/.test(r)) return r;
  const t = new Date(r),
    e = Object.fromEntries(c.formatToParts(t).map(({ type: n, value: o }) => [n, o]));
  return `${e.year}-${e.month}-${e.day}`;
}
export const clamp = (r, t, e) => Math.max(t, Math.min(e, r)),
  CATEGORIES = {
    lecture: { label: "Лекция", color: "#477ee5" },
    practice: { label: "Практика", color: "#35966e" },
    lab: { label: "Лабораторная", color: "#9857cf" },
    homework: { label: "Домашнее задание", color: "#de802e" },
  },
  PAPER = { grid: "В клетку", lines: "В линейку", blank: "Чистая" },
  TOOLS = {
    pen: "Ручка",
    marker: "Маркер",
    eraser: "Ластик",
    lasso: "Лассо",
    shape: "Фигуры",
    ruler: "Линейка",
    image: "Изображение",
    text: "Рукописный текст",
    flag: "Флажки",
  },
  PEN_TOOLS = new Set(["pen"]),
  inkStyle = (r) => (PEN_TOOLS.has(r) || r === "marker" ? r : "pen"),
  DEFAULTS = {
    theme: "dark",
    accent: "#dfb875",
    neon: false,
    motion: true,
    finger: false,
    snap: false,
    pressure: true,
    tilt: true,
    autoPen: false,
    scratch: false,
    toolbar: "top",
    view: "continuous",
    direction: "vertical",
    fullscreen: "workspace",
    autoSync: true,
    toolOrder: Object.keys(TOOLS),
    flags: Object.fromEntries(Object.entries(CATEGORIES).map(([r, t]) => [r, t.color])),
    pen: { color: "#2b3448", width: 3, opacity: 1, kind: "ball", stabilize: 1 },
    marker: { color: "#f6cb3f", width: 18, opacity: 0.34, kind: "vector", stabilize: 0 },
    eraser: { width: 19, kind: "object" },
    shape: { kind: "rectangle", color: "#2b3448", width: 3, opacity: 1, stabilize: 1 },
  };
export function defaults(r = {}) {
  const t = {
    ...structuredClone(DEFAULTS),
    ...Object.fromEntries(
      Object.entries(r).filter(([e]) => Object.hasOwn(DEFAULTS, e) || ["pens", "recentColors"].includes(e))
    ),
  };
  for (const e of ["flags", "pen", "marker", "eraser", "shape"]) t[e] = { ...DEFAULTS[e], ...r[e] };
  t.flags = Object.fromEntries(Object.keys(CATEGORIES).map((e) => [e, t.flags[e]]));
  t.shape.kind === "curve" && (t.shape.kind = DEFAULTS.shape.kind);
  ["ball", "fountain", "dashed", "dashdot"].includes(t.pen.kind) || (t.pen.kind = DEFAULTS.pen.kind);
  t.pens = Object.fromEntries(
    ["ball", "fountain", "dashed", "dashdot"].map((e) => [
      e,
      { ...DEFAULTS.pen, ...r.pens?.[e], ...(t.pen.kind === e ? t.pen : {}), kind: e },
    ])
  );
  t.pen = t.pens[t.pen.kind];
  t.recentColors = [
    ...new Set(
      (Array.isArray(r.recentColors) ? r.recentColors : [])
        .filter((e) => typeof e == "string" && /^#[0-9a-f]{6}$/i.test(e))
        .map((e) => e.toLowerCase())
    ),
  ].slice(0, 8);
  t.toolOrder = [...new Set([...(r.toolOrder ?? []), ...Object.keys(TOOLS)])].filter((e) =>
    Object.hasOwn(TOOLS, e)
  );
  return t;
}
export function makeNotebook(r, t, e) {
  const n = now();
  return {
    id: uuid(),
    title: r,
    subjectId: t,
    color: e,
    created: n,
    updated: n,
    opened: null,
    deleted: null,
    revision: 0,
    pageIds: [],
  };
}
const l = { width: 840, height: 1188 };
export function makePage(r, { paper: t = "grid" } = {}) {
  return { id: uuid(), bookId: r, ...l, paper: t, spacing: 24, pdf: null };
}
export function orderedFlags(r, t) {
  const e = new Map(r.map((n, o) => [n, o]));
  return t
    .filter((n) => e.has(n.pageId))
    .sort((n, o) => e.get(n.pageId) - e.get(o.pageId) || n.y - o.y || n.x - o.x || n.id.localeCompare(o.id));
}
export function inverse(r) {
  return r
    .slice()
    .reverse()
    .map((t) => ({ ...t, before: t.after, after: t.before }));
}
export function diff(r, t, e) {
  const n = new Map(t.map((a) => [a.id, a])),
    o = new Map(e.map((a) => [a.id, a]));
  return [...new Set([...n.keys(), ...o.keys()])].flatMap((a) => {
    const i = n.get(a) ?? null,
      s = o.get(a) ?? null;
    return i === s || JSON.stringify(i) === JSON.stringify(s) ? [] : [{ store: r, id: a, before: i, after: s }];
  });
}

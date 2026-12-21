const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function deviation(point, start, end, fraction, field) {
  const initial = start[field] ?? 0;
  return Math.abs((point[field] ?? 0) - initial - ((end[field] ?? 0) - initial) * fraction);
}

function simplifyStroke(points, style) {
  if (points.length < 3) return points;
  const tolerance = clamp(0.12 * (style?.width ?? 3), 0.12, 0.35);
  const kept = [points[0]];
  let first = 0;
  for (let next = 2; next < points.length; next++) {
    const start = points[first];
    const end = points[next];
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const lengthSquared = dx * dx + dy * dy;
    let fits = next - first <= 16;
    for (let i = first + 1; fits && i < next; i++) {
      const point = points[i];
      const x = point[0] - start[0];
      const y = point[1] - start[1];
      const fraction = lengthSquared ? clamp((x * dx + y * dy) / lengthSquared, 0, 1) : 0;
      fits =
        Math.hypot(x - dx * fraction, y - dy * fraction) <= tolerance &&
        deviation(point, start, end, fraction, 2) <= 0.018 &&
        deviation(point, start, end, fraction, 3) <= 2 &&
        deviation(point, start, end, fraction, 4) <= 2;
    }
    if (!fits) {
      first = next - 1;
      kept.push(points[first]);
    }
  }
  kept.push(points.at(-1));
  return kept;
}

function appendDelta(bytes, delta) {
  let value = (delta << 1) ^ (delta >> 31);
  while (value >= 128) {
    bytes.push((value & 127) | 128);
    value >>>= 7;
  }
  bytes.push(value);
}

export function packInk(object) {
  if (!object.points?.length || (object.type !== "stroke" && object.type !== "shape")) return object;
  const { points, ...packed } = object;
  const samples = object.type === "stroke" ? simplifyStroke(points, object.style) : points;
  const bytes = [];
  let x = 0,
    y = 0,
    pressure = 128,
    tiltX = 0,
    tiltY = 0;
  // Формат IndexedDB и .draw остаётся прежним. Не создаём массив на каждую точку.
  for (const [px, py, force = 0.5, tx = 0, ty = 0] of samples) {
    const nextX = Math.round(16 * px);
    const nextY = Math.round(16 * py);
    const nextPressure = Math.round(255 * clamp(force, 0, 1));
    const nextTiltX = Math.round(clamp(tx, -90, 90));
    const nextTiltY = Math.round(clamp(ty, -90, 90));
    appendDelta(bytes, nextX - x);
    appendDelta(bytes, nextY - y);
    appendDelta(bytes, nextPressure - pressure);
    appendDelta(bytes, nextTiltX - tiltX);
    appendDelta(bytes, nextTiltY - tiltY);
    x = nextX;
    y = nextY;
    pressure = nextPressure;
    tiltX = nextTiltX;
    tiltY = nextTiltY;
  }
  packed.ink = new Uint8Array(bytes);
  return packed;
}
export function unpackInk(e) {
  if (!e?.ink) return e;
  const { ink: r, ...c } = e,
    a = [],
    s = [0, 0, 128, 0, 0];
  let n = 0;
  for (; n < r.length; ) {
    for (let o = 0; o < s.length; o++) {
      let f,
        t = 0,
        i = 0;
      do {
        if (n >= r.length || i > 28) throw new Error("Повреждён блок рукописных точек.");
        f = r[n++];
        t |= (127 & f) << i;
        i += 7;
      } while (128 & f);
      s[o] += (t >>> 1) ^ -(1 & t);
    }
    a.push([s[0] / 16, s[1] / 16, s[2] / 255, s[3], s[4]]);
  }
  return { ...c, points: a };
}
export function packRevision(e) {
  return {
    ...e,
    changes: e.changes.map((r) =>
      r.store !== "objects"
        ? r
        : { ...r, before: r.before ? packInk(r.before) : null, after: !!r.after || null }
    ),
  };
}
export function unpackHistory(e, r) {
  const c = new Map(r.map((a) => [a.id, a]));
  return e
    .sort((a, s) => s.revision - a.revision)
    .map((a) => {
      const s = [...a.changes]
        .reverse()
        .map((n) => {
          if (n.store !== "objects") return n;
          const o = unpackInk(n.before),
            f = n.after === true ? (c.get(n.id) ?? null) : unpackInk(n.after);
          o ? c.set(n.id, o) : c.delete(n.id);
          return { ...n, before: o, after: f };
        })
        .reverse();
      return { ...a, changes: s };
    })
    .reverse();
}
export function checkpointHistory(e, r) {
  if (!e.length) return [];
  const c = e.sort((t, i) => t.revision - i.revision),
    a = c.at(-1),
    s = c.find((t) => r.has(t.id)) ?? c[0],
    n = [],
    o = new Map(),
    f = new Set();
  for (const t of c) {
    for (const i of t.mergedFrom ?? []) f.add(i);
    if (!(t.revision < s.revision)) {
      if (t !== s)
        for (const i of t.changes) {
          const h = i.store + ":" + i.id,
            u = o.get(h);
          o.set(h, u ? { ...u, after: i.after } : i);
        }
      if (t === s || t === a || r.has(t.id)) {
        const i = [...o.values()].filter((h) => h.before !== h.after);
        n.push({ ...t, changes: i, mergedFrom: [...f], operation: "Контрольная версия", checkpoint: true });
        o.clear();
        f.clear();
      }
    }
  }
  return n;
}

import { localDay, now, uuid } from "../core/model.js?v=121";
import { hashArchive } from "../export/files.js?v=143";
const conflict = Symbol();
function choose(base, local, remote) {
  if (equal(local, remote) || equal(base, remote)) return local;
  return equal(base, local) ? remote : conflict;
}
// Сравнение данных архива без сериализации массивов координат.
function equal(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) if (!equal(left[i], right[i])) return false;
    return true;
  }
  if (Array.isArray(right)) return false;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) if (!Object.hasOwn(right, key) || !equal(left[key], right[key])) return false;
  return true;
}
function indexById(o) {
  return new Map(o.map((t) => [t.id, t]));
}
function mergeRecords(store, base, local, remote) {
  const localById = indexById(local),
    remoteById = indexById(remote);
  const items = [],
    changes = [];
  for (const id of new Set([...base.keys(), ...localById.keys(), ...remoteById.keys()])) {
    const before = localById.get(id);
    const after = choose(base.get(id), before, remoteById.get(id));
    if (after === conflict) return null;
    if (after) items.push(after);
    // choose возвращает локальную ссылку и для эквивалентных независимых копий.
    if (before !== after) changes.push({ store, id, before: before ?? null, after: after ?? null });
  }
  return { items, changes };
}
function mergePageOrder(o, t, u, l) {
  const i = choose(o, t, u);
  if (i !== conflict) return i.filter((r) => l.has(r));
  const n = new Set(o),
    b = o.filter((r) => l.has(r)),
    a = (r) => r.filter((c) => n.has(c) && l.has(c)),
    p = choose(b, a(t), a(u));
  if (p === conflict) return null;
  const d = new Map(),
    g = new Map();
  for (const r of [t, u]) {
    let c = null;
    for (const f of r)
      if (l.has(f))
        if (n.has(f)) c = f;
        else {
          if (g.has(f) && g.get(f) !== c) return null;
          g.set(f, c);
          d.has(c) || d.set(c, new Set());
          d.get(c).add(f);
        }
  }
  const h = [...(d.get(null) ?? [])];
  for (const r of p) h.push(r, ...(d.get(r) ?? []));
  return h.length === l.size ? h : null;
}
export async function mergeBundles(o, t) {
  if (o.book.id !== t.book.id) return null;
  const u = new Set(t.journal.map((e) => e.id)),
    l = o.journal.findLastIndex((e) => u.has(e.id));
  if (l < 0) return null;
  const i = { book: { ...o.book }, pages: indexById(o.pages), objects: indexById(o.objects) };
  for (const e of o.journal.slice(l + 1).reverse())
    for (const s of [...e.changes].reverse()) {
      if (s.store === "book") {
        i.book[s.id] = s.before;
        continue;
      }
      const j = i[s.store];
      j && (s.before ? j.set(s.id, s.before) : j.delete(s.id));
    }
  const n = { ...o.book },
    b = ["title", "subjectId", "color", "cover", "deleted", "paper"];
  for (const e of b) {
    const s = choose(i.book[e] ?? null, o.book[e] ?? null, t.book[e] ?? null);
    if (s === conflict) return null;
    (s !== null || Object.hasOwn(n, e)) && (n[e] = s);
  }
  const pages = mergeRecords("pages", i.pages, o.pages, t.pages);
  if (!pages) return null;
  const objects = mergeRecords("objects", i.objects, o.objects, t.objects);
  if (!objects) return null;
  const a = pages.items,
    p = objects.items;
  const d = new Set(a.map((e) => e.id));
  if (
    p.some((e) => !d.has(e.pageId)) ||
    ((n.pageIds = mergePageOrder(i.book.pageIds, o.book.pageIds, t.book.pageIds, d)), !n.pageIds?.length)
  )
    return null;
  const g = indexById(t.attachments);
  for (const e of o.attachments) {
    const s = g.get(e.id);
    if (s) {
      if (s.blob.size !== e.blob.size || s.blob.type !== e.blob.type) return null;
      if (s.blob !== e.blob) {
        const [j, O] = await Promise.all([s.sha256 ?? hashArchive(s.blob), e.sha256 ?? hashArchive(e.blob)]);
        if (j !== O) return null;
      }
    }
    g.set(e.id, e);
  }
  const h = [
      ...pages.changes.filter((e) => e.after),
      ...objects.changes,
      ...pages.changes.filter((e) => !e.after),
      ...[...b, "pageIds"]
        .filter((e) => !equal(o.book[e] ?? null, n[e] ?? null))
        .map((e) => ({ store: "book", id: e, before: o.book[e] ?? null, after: n[e] ?? null })),
    ],
    r = [o.subject, t.subject].find((e) => e?.id === n.subjectId) ?? null;
  n.revision++;
  n.updated = now();
  const c = o.journal[l].id,
    f = [
      ...new Set(
        t.journal
          .slice(t.journal.findIndex((e) => e.id === c) + 1)
          .flatMap((e) => [e.id, ...(e.mergedFrom ?? [])]),
      ),
    ],
    S = {
      id: uuid(),
      bookId: n.id,
      revision: n.revision,
      mergedFrom: f,
      at: n.updated,
      day: localDay(),
      subject: r?.title ?? "Без предмета",
      notebook: n.title,
      operation: "Объединение изменений",
      changes: h,
    };
  n.stamp = S.id;
  return {
    book: n,
    subject: r,
    pages: a,
    objects: p,
    attachments: [...g.values()],
    journal: [...o.journal, S],
  };
}

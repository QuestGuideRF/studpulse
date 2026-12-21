import { diff, localDay, now, uuid } from "../core/model.js?v=121";
import { hashArchive } from "../export/files.js?v=142";
const k = Symbol(),
  w = (o, t) => o === t || JSON.stringify(o) === JSON.stringify(t),
  I = (o, t, u) => (w(t, u) || w(o, u) ? t : w(o, t) ? u : k);
function m(o) {
  return new Map(o.map((t) => [t.id, t]));
}
function M(o, t, u) {
  const l = m(t),
    i = m(u),
    n = [];
  for (const b of new Set([...o.keys(), ...l.keys(), ...i.keys()])) {
    const a = I(o.get(b), l.get(b), i.get(b));
    if (a === k) return null;
    a && n.push(a);
  }
  return n;
}
function J(o, t, u, l) {
  const i = I(o, t, u);
  if (i !== k) return i.filter((r) => l.has(r));
  const n = new Set(o),
    b = o.filter((r) => l.has(r)),
    a = (r) => r.filter((c) => n.has(c) && l.has(c)),
    p = I(b, a(t), a(u));
  if (p === k) return null;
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
  const i = { book: { ...o.book }, pages: m(o.pages), objects: m(o.objects) };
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
    const s = I(i.book[e] ?? null, o.book[e] ?? null, t.book[e] ?? null);
    if (s === k) return null;
    (s !== null || Object.hasOwn(n, e)) && (n[e] = s);
  }
  const a = M(i.pages, o.pages, t.pages),
    p = M(i.objects, o.objects, t.objects);
  if (!a || !p) return null;
  const d = new Set(a.map((e) => e.id));
  if (
    p.some((e) => !d.has(e.pageId)) ||
    ((n.pageIds = J(i.book.pageIds, o.book.pageIds, t.book.pageIds, d)), !n.pageIds?.length)
  )
    return null;
  const g = m(t.attachments);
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
      ...diff("pages", o.pages, a).filter((e) => e.after),
      ...diff("objects", o.objects, p),
      ...diff("pages", o.pages, a).filter((e) => !e.after),
      ...[...b, "pageIds"]
        .filter((e) => !w(o.book[e] ?? null, n[e] ?? null))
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
          .flatMap((e) => [e.id, ...(e.mergedFrom ?? [])])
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

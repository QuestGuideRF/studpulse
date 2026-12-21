async function hash(e) {
  importScripts("../../vendor/js-sha256-0.11.1/sha256.min.js");
  const { blobStream: a } = await import("../core/binary.js?v=6"),
    s = self.sha256.create(),
    t = a(e).getReader();
  try {
    for (;;) {
      const { done: e, value: a } = await t.read();
      if (e) return s.hex();
      s.update(a);
    }
  } finally {
    t.releaseLock();
  }
}
async function snapshot({ owner: e, id: a, expected: s, flags: t }) {
  const [
      { Store: r },
      { containsVersion: o, bundleStamp: n, attachmentErrors: i },
      { encodeArchive: l },
      { archiveBlocks: c },
    ] = await Promise.all([
      import("../storage/db.js?v=134"),
      import("../sync/server.js?v=143"),
      import("../export/files.js?v=141"),
      import("../sync/uploads.js?v=23"),
    ]),
    p = await new r().open(e, true);
  let h;
  try {
    h = await p.bundle(a);
  } finally {
    p.db.close();
  }
  const { book: d } = h;
  if (d.deleted || d.id !== a || d.stamp !== n(h) || (s && !o(h, s))) return null;
  if ((await i(h)).length) return null;
  t && (d.exportFlags = t);
  h.objects.sort((e, a) => e.order - a.order);
  const m = await l(h);
  return { book: d, blob: m, blocks: await c(m).catch(() => []), sha256: await hash(m) };
}
self.onmessage = async ({ data: { kind: e, value: a } }) => {
  try {
    let s;
    if ("sha256" === e) s = await hash(a);
    else if ("snapshot" === e) s = await snapshot(a);
    else {
      const { encodeArchive: e } = await import("../export/files.js?v=141");
      s = await e(a);
    }
    self.postMessage({ value: s });
  } catch (a) {
    self.postMessage({
      error: a.message || "Архив не обработан.",
      unavailable:
        "snapshot" === e &&
        ("SecurityError" === a.name || "NotSupportedError" === a.name || "TypeError" === a.name),
    });
  }
};

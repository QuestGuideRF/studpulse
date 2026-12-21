import { drawOfflineOwner } from "./offline.js?v=124";
function request(e) {
  return new Promise((t, n) => {
    e.onsuccess = () => t(e.result);
    e.onerror = () => n(e.error);
  });
}
async function transaction(e, t, n) {
  if (!e || drawOfflineOwner()?.id !== e) return null;
  const r = indexedDB.open("studpulse-mail-drafts", 3);
  r.onupgradeneeded = ({ oldVersion: e }) => {
    const t = e
      ? r.transaction.objectStore("drafts")
      : r.result.createObjectStore("drafts", { keyPath: ["owner", "id"] });
    e || t.createIndex("owner", "owner");
    e < 2 && t.createIndex("address", ["owner", "address"]);
    r.result.createObjectStore("attachments");
  };
  const a = await request(r);
  try {
    if (drawOfflineOwner()?.id !== e) return null;
    const r = a.transaction(["drafts", "attachments"], t),
      o = new Promise((e, t) => {
        r.oncomplete = e;
        r.onabort = () => t(r.error || new Error("Не удалось записать черновик"));
      });
    o.catch(() => {});
    try {
      const t = await n(r.objectStore("drafts"), r.objectStore("attachments"));
      await o;
      return drawOfflineOwner()?.id === e ? t : null;
    } catch (e) {
      try {
        r.abort();
      } catch {}
      throw e;
    }
  } finally {
    a.close();
  }
}
async function writeDraft(e, t, n) {
  return transaction(e, "readwrite", async (r, a) => {
    const o = await request(r.get([e, t]));
    if (n?.removeIf) {
      if (o?.saveKey !== n.removeIf || o.changed !== o.saveKeyUpdate) return;
      n = null;
    }
    const s = new Set((o?.pending ?? []).filter((e) => !e.file).map((e) => e.id)),
      c = (n?.pending ?? []).map(({ file: n, ...r }) => {
        if (!s.delete(r.id)) {
          if (!n) throw new Error("Локальное вложение недоступно");
          a.put(n, [e, t, r.id]);
        }
        return r;
      });
    for (const n of s) a.delete([e, t, n]);
    return request(n ? r.put({ ...n, pending: c, owner: e }) : r.delete([e, t]));
  });
}
async function restoreFiles(e, t) {
  await Promise.all(
    (e.pending ?? []).map(async (n) => {
      if ((n.file || (n.file = await request(t.get([e.owner, e.id, n.id]))), !n.file))
        throw new Error("Не удалось восстановить вложение черновика");
    })
  );
  return e;
}
const writes = new Map();
function enqueue(e, t, n) {
  const r = JSON.stringify([e, t]),
    a = writes.get(r);
  if (a) {
    (n?.removeIf && void 0 !== a.next) || (a.next = n);
    return a.promise;
  }
  const o = { next: n };
  writes.set(r, o);
  o.promise = (async () => {
    try {
      let n;
      for (; void 0 !== o.next; ) {
        const r = o.next;
        o.next = void 0;
        n = await writeDraft(e, t, r);
      }
      return n;
    } finally {
      writes.delete(r);
    }
  })();
  return o.promise;
}
export const saveDraftLocally = (e, t) =>
  enqueue(e, t.id, { ...t, pending: t.pending?.map((e) => ({ ...e })) });
export const removeLocalDraft = (e, t, n) => enqueue(e, t, n ? { removeIf: n } : null);
export async function hasLocalDrafts(e, t) {
  return !!(await transaction(e, "readonly", (n) =>
    request(t ? n.index("address").getKey([e, t]) : n.index("owner").getKey(e))
  ));
}
export async function localDraft(e, t, n) {
  return transaction(e, "readonly", async (r, a) => {
    const o = await request(r.get([e, n]));
    return o && o.address === t ? restoreFiles(o, a) : null;
  });
}
export async function localDrafts(e, t, n = true) {
  return (
    (await transaction(e, "readonly", async (r, a) => {
      const o = await request(t ? r.index("address").getAll([e, t]) : r.index("owner").getAll(e));
      return n ? Promise.all(o.map((e) => restoreFiles(e, a))) : o;
    })) ?? []
  ).sort((e, t) => t.updated - e.updated);
}
export async function mountOfflineDrafts(e) {
  const t = drawOfflineOwner()?.id;
  if (!t) return;
  const n = await localDrafts(t);
  if (!e.isConnected || !n.length) return;
  e.hidden = false;
  const r = document.createElement("h2");
  r.textContent = "Почтовые черновики";
  e.replaceChildren(r);
  for (const r of n) {
    const n = document.createElement("details"),
      a = document.createElement("summary");
    a.textContent = r.subject || "Без темы";
    const o = document.createElement("form");
    o.className = "form-grid mt-sm";
    o.onsubmit = (e) => e.preventDefault();
    const s = document.createElement("p");
    s.className = "muted small";
    s.setAttribute("role", "status");
    s.textContent = r.sending ? "Проверьте «Отправленные» после подключения." : "Черновик на этом устройстве";
    const c = () => {
      r.updated = Date.now();
      r.changed = (r.changed ?? 0) + 1;
      r.saveKeyUpdate = null;
      const e = r.changed;
      saveDraftLocally(t, r)
        .then(() => {
          e === r.changed && (s.textContent = "Сохранено на устройстве");
        })
        .catch((e) => {
          s.textContent = e.message || "Не удалось сохранить черновик";
        });
    };
    for (const [e, t] of [
      ["to", "Кому"],
      ["subject", "Тема"],
      ["text", "Текст"],
    ]) {
      const n = document.createElement("label"),
        s = document.createElement("text" === e ? "textarea" : "input");
      n.className = "field";
      n.textContent = t;
      s.value = r[e] ?? "";
      s.disabled = r.sending;
      "to" === e && (s.type = "email");
      "text" === e && (s.rows = 5);
      s.maxLength = "to" === e ? 254 : "text" === e ? 25e3 : 180;
      s.oninput = () => {
        r[e] = s.value;
        "subject" === e && (a.textContent = s.value || "Без темы");
        c();
      };
      n.append(s);
      o.append(n);
    }
    const i = [
      ...(r.files ?? []).filter((e) => !r.removed?.includes(e.id)).map((e) => e.name),
      ...(r.pending ?? []).map((e) => e.file.name),
    ];
    if (i.length) {
      const e = document.createElement("p");
      e.className = "small muted";
      e.textContent = "Вложения: " + i.join(", ");
      o.append(e);
    }
    o.append(s);
    n.append(a, o);
    e.append(n);
  }
}

import { dateValue, dayKey, shiftDay } from "./time.js?v=112";
import { lessonColor, lessonColors as K } from "./lesson-colors.js?v=111";
const databaseName = "studpulse-private-v1",
  ownerKey = "sp-offline-owner-v2",
  dayMs = 864e5,
  ownerTimeIndex = "byOwnerAndTime";
let b = { owner: null, at: 0 };
// Вкладка использует одно соединение. Данные и проверка владельца
// остаются внутри отдельных транзакций, включая параллельные чтения.
let privateDatabase;

function closePrivateDatabase() {
  const current = privateDatabase;
  privateDatabase = undefined;
  current?.then(
    (db) => db.close(),
    () => {}
  );
}

if (typeof window !== "undefined") window.addEventListener("pagehide", closePrivateDatabase);

function openPrivateDatabase() {
  if (privateDatabase) return privateDatabase;
  const connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 3);
    request.onupgradeneeded = ({ oldVersion }) => {
      const store = oldVersion
        ? request.transaction.objectStore("schedule")
        : request.result.createObjectStore("schedule");
      if (oldVersion < 2) store.createIndex(ownerTimeIndex, ["owner", "savedAt", "scope"]);
      store.createIndex("byScope", ["owner", "scope"]);
    };
    request.onsuccess = () => {
      const db = request.result;
      const reset = () => {
        if (privateDatabase === connection) privateDatabase = undefined;
      };
      db.onversionchange = () => {
        reset();
        db.close();
      };
      db.onclose = reset;
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
  privateDatabase = connection;
  connection.catch(() => {
    if (privateDatabase === connection) privateDatabase = undefined;
  });
  return connection;
}

async function digestText(e) {
  const t = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(e));
  return Array.from(new Uint8Array(t), (e) => e.toString(16).padStart(2, "0")).join("");
}
function storedOwner() {
  try {
    return JSON.parse(localStorage.getItem(ownerKey) || "null");
  } catch {
    return null;
  }
}
export function offlineOwner() {
  const e = storedOwner();
  return e?.expiresAt > Date.now() && /^[a-f0-9]{64}$/.test(e.owner) ? e.owner : null;
}
export function offlineAccessExpired() {
  const e = storedOwner();
  return !!(e?.owner && e.expiresAt <= Date.now());
}
function rangeDays(e) {
  const [t, n = t] = e.split(":");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || !/^\d{4}-\d{2}-\d{2}$/.test(n)) return [];
  if (t > n || !Number.isFinite(Date.parse(t)) || !Number.isFinite(Date.parse(n))) return [];
  const r = [];
  for (let e = t; e <= n && r.length < 93; e = shiftDay(e, 1)) r.push(e);
  return r;
}
async function writePrivate(owner, write, current = () => true) {
  if (!owner || offlineOwner() !== owner || !current()) return false;
  const db = await openPrivateDatabase();
  if (offlineOwner() !== owner || !current()) return false;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("schedule", "readwrite");
    let saved = false;
    transaction.onabort = () => reject(transaction.error);
    transaction.oncomplete = () => resolve(saved);
    write(transaction.objectStore("schedule"), () => {
      saved = true;
    });
  });
}

async function encode(e, t) {
  const n = new Date().toISOString();
  return Promise.all(
    t.map(async ([t, r, a]) => {
      const o = JSON.stringify(r),
        [s, c] = await Promise.all([digestText(e + ":" + t), digestText(o)]);
      return [s, { payload: o, checksum: c, savedAt: n, ...a }];
    })
  );
}
async function saveEntries(e, t, n, r) {
  if (!e || offlineOwner() !== e || !t.length) return false;
  try {
    const a = await encode(e, t),
      o = () =>
        writePrivate(
          e,
          (t, o) => {
            const s = () => {
              if (offlineOwner() === e && false !== n?.()) {
                for (const [e, n] of a) t.put(n, e);
                o();
              }
            };
            r ? checkVersion(t, r, s) : s();
          },
          n
        );
    try {
      return await o();
    } catch (t) {
      if ("QuotaExceededError" !== t?.name) throw t;
      await x(e, true);
      return await o();
    }
  } catch {
    return false;
  }
}
function readKey(e, t) {
  return new Promise((n, r) => {
    const a = e.get(t);
    a.onsuccess = () => n(a.result);
    a.onerror = () => r(a.error);
  });
}
async function readEntries(e, t, n = 2592e5) {
  if (!e || offlineOwner() !== e) return [];
  let r;
  try {
    const a = await Promise.all(t.map((t) => digestText(e + ":" + t)));
    r = await openPrivateDatabase();
    const o = r.transaction("schedule").objectStore("schedule"),
      s = t[0]?.startsWith("schedule:"),
      [c, ...i] = await Promise.all([
        s ? readKey(o, versionKey(e, "days")) : void 0,
        ...a.map((e) => readKey(o, e)),
      ]),
      l = Date.now() - n,
      u = await Promise.all(
        i.map(async (e) =>
          e &&
          (!s || (e.days ?? null) === (c ?? null)) &&
          Date.parse(e.savedAt) > l &&
          e.checksum === (await digestText(e.payload))
            ? { data: JSON.parse(e.payload), savedAt: e.savedAt, etag: e.etag, scope: e.scope, range: e.range }
            : null
        )
      );
    return offlineOwner() === e ? u : [];
  } catch {
    return [];
  }
}
export function belongsToOfflineOwner(e, t) {
  const n = storedOwner();
  return !e || (offlineOwner() === e && (!n.context || n.context === t.details?.offlineContext));
}
// Календарная неделя и скользящий диапазон используют одни и те же дни.
// Полная запись живёт в области API (сутки), сокращённая доступна офлайн.
// Пустой день — такая же версия плана, как и день с занятиями.
export async function readPlanCache(owner, range, reserve = null) {
  const dates = rangeDays(range);
  if (!dates.length) return null;
  const rows = await readEntries(
    owner,
    dates.map((date) => "api:plan:" + date),
    dayMs
  );
  // У резервного ответа могут быть и свежие, и просроченные недели.
  // Если сохранена лишь часть диапазона, оставляем остальные дни из ответа.
  if (reserve && rows.length === dates.length) {
    dates.forEach((date, i) => {
      const next = reserve[i * 2][1];
      const previous = rows[i]?.data;
      if (!previous || newerObservation(next.observedAt, previous.observedAt)) {
        rows[i] = { data: JSON.parse(next.payload), savedAt: next.savedAt };
      }
    });
  }
  const first = rows[0];
  if (
    !first ||
    rows.length !== dates.length ||
    rows.some((row) => !row || row.data.group !== first.data.group || row.data.context !== first.data.context)
  )
    return null;

  const details = {
    group: first.data.group,
    offlineContext: first.data.context,
    stale: !!reserve,
    academicWeeks: {},
    dayObservedAt: {},
  };
  rows.forEach(({ data }, i) => {
    details.dayObservedAt[dates[i]] = data.observedAt;
    if (data.week != null) details.academicWeeks[dates[i]] = data.week;
  });
  const data = {
    items: rows.flatMap((row) => row.data.items),
    source: first.data.source,
    observedAt: rows.map((row) => row.data.observedAt).sort()[0],
    details,
  };
  if (!belongsToOfflineOwner(owner, data)) return null;
  return {
    data,
    savedAt: rows.map((row) => row.savedAt).sort()[0],
    etag: rows.every((row) => row.range === range && row.etag === first.etag) ? first.etag : undefined,
  };
}

function offlineLesson({
  id,
  start_at,
  end_at,
  subject_title,
  class_type,
  teacher_name,
  official_room_code,
  subgroup_name,
  subgroup_id,
  status,
  controlAssessments = [],
}) {
  return {
    id,
    start_at,
    end_at,
    subject_title,
    class_type,
    teacher_name,
    official_room_code,
    subgroup_name,
    subgroup_id,
    status,
    controlAssessments,
  };
}

export async function saveSchedule(owner, range, plan, { version, etag, started, current = () => true } = {}) {
  if (!owner || !version || !Array.isArray(plan?.items) || !belongsToOfflineOwner(owner, plan)) return plan;
  const dates = rangeDays(range);
  if (!dates.length || !Number.isFinite(Date.parse(plan.observedAt))) return plan;
  const details = plan.details ?? {};
  const lessons = new Map(dates.map((day) => [day, []]));
  for (const lesson of plan.items) {
    const start = dateValue(lesson.start_at);
    if (start && Number.isFinite(start.getTime())) lessons.get(dayKey(start))?.push(lesson);
  }
  const records = [];
  const staleDays = new Set(details.stale ? (details.staleDays ?? dates) : []);
  for (const [day, items] of lessons) {
    const observedAt = details.dayObservedAt?.[day] ?? plan.observedAt;
    const week = details.academicWeeks?.[day];
    const group = details.group;
    records.push([
      "api:plan:" + day,
      { source: plan.source, group, context: details.offlineContext, observedAt, week, items },
      { owner, scope: "schedule", range, etag, observedAt, started },
    ]);
    records.push([
      "schedule:" + day,
      { details: { group, academicWeeks: { [day]: week } }, items: items.map(offlineLesson) },
      { days: version.days, observedAt },
    ]);
  }
  records.push(["schedule:loaded", true, { days: version.days }]);
  const encoded = await encode(owner, records);
  const marker = encoded.pop();
  const changed = new Set();
  let reread = false;
  let offlineOnly = false;
  // Проверка области, сравнение и запись проходят в одной транзакции IndexedDB.
  // Для одинаковой версии РУЗ учитываем порядок начала запросов (КМ, материалы).
  const commit = () =>
    writePrivate(
      owner,
      (store, done) =>
        checkVersion(store, version, () => {
          if (!current() || !belongsToOfflineOwner(owner, plan)) return;
          let marked = false;
          dates.forEach((day, i) => {
            const [key, next] = encoded[i * 2];
            const [offlineKey, reduced] = encoded[i * 2 + 1];
            const online = store.get(key);
            const offline = store.get(offlineKey);
            offline.onsuccess = () => {
              const old = online.result;
              const saved = offline.result?.days === version.days ? offline.result : null;
              if (
                newerObservation(saved?.observedAt, next.observedAt) &&
                (!old || newerObservation(saved.observedAt, old.observedAt))
              ) {
                offlineOnly = true;
                return;
              }
              if (
                newerObservation(old?.observedAt, next.observedAt) ||
                (old?.observedAt === next.observedAt && (old.started > started || staleDays.has(day)))
              ) {
                reread = true;
                return;
              }
              if (staleDays.has(day)) return;
              if (old?.checksum !== next.checksum) changed.add(day);
              if (
                old?.checksum !== next.checksum ||
                old.etag !== etag ||
                Date.now() - Date.parse(old.savedAt) >= 30000
              )
                store.put(next, key);
              if (saved?.checksum !== reduced.checksum || saved.observedAt !== next.observedAt) {
                store.put(reduced, offlineKey);
                if (!marked) store.put(marker[1], marker[0]);
                marked = true;
              }
            };
          });
          done();
        }),
      current
    );
  let committed;
  try {
    committed = await commit();
  } catch (error) {
    if (error?.name !== "QuotaExceededError") return plan;
    await x(owner, true);
    committed = await commit().catch(() => false);
  }
  if (!committed) return null;
  if (changed.size) cacheChannel()?.postMessage({ planDays: [...changed] });
  // Полная запись уже могла истечь. Тогда экран откроет более свежую
  // сокращённую копию без действий, требующих онлайн-контекста.
  if (offlineOnly) return false;
  if (!reread) return plan;
  const latest = await readPlanCache(owner, range, details.stale ? encoded : null);
  return latest?.data ?? null;
}

// Между вкладками передаются только даты. Сами занятия читаются из хранилища владельца.
export function watchSchedule(callback) {
  const channel = cacheChannel();
  const receive = ({ data }) => {
    if (data?.planInvalidated) callback(null);
    else if (Array.isArray(data?.planDays)) callback(data.planDays);
  };
  channel?.addEventListener("message", receive);
  return () => channel?.removeEventListener("message", receive);
}
export async function readSchedule(e, t) {
  const n = rangeDays(t),
    r = await readEntries(
      e,
      n.map((e) => "schedule:" + e),
      1 / 0
    ),
    a = r.filter(Boolean);
  if (!a.length) return null;
  return {
    savedAt: a
      .map((e) => e.savedAt)
      .sort()
      .at(-1),
    data: {
      items: a.flatMap((e) => e.data.items),
      details: {
        group: a[0].data.details?.group,
        offlineDays: n.filter((e, t) => r[t]),
        academicWeeks: Object.assign({}, ...a.map((e) => e.data.details?.academicWeeks)),
      },
    },
  };
}
export async function hasSavedSchedule(e) {
  return !!(await readEntries(e, ["schedule:loaded"], 1 / 0))[0];
}
export function saveAppearance(e, t) {
  const { theme: n, accent: r, neon: a, lessonColors: o, menu: s, hiddenMenu: c } = t || {};
  return saveEntries(e, [
    ["appearance", { theme: n, accent: r, neon: a, lessonColors: o, menu: s, hiddenMenu: c }],
  ]);
}
export async function readAppearance(e) {
  const t = (await readEntries(e, ["appearance"], 1 / 0))[0]?.data;
  if (!t) return;
  const { theme: n, accent: r, neon: a, lessonColors: o, menu: s, hiddenMenu: c } = t,
    i = { theme: n, accent: r, neon: a, lessonColors: o, menu: s, hiddenMenu: c };
  Object.keys(t).some((e) => !["theme", "accent", "neon", "lessonColors", "menu", "hiddenMenu"].includes(e)) &&
    (await saveEntries(e, [["appearance", i]]));
  return i;
}
export function applyAppearance(e) {
  const t = document.documentElement,
    n = e?.theme,
    r = "system" === n ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : n || "dark";
  t.dataset.theme = r;
  t.toggleAttribute("data-neon", true === e?.neon);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", "dark" === r ? (e?.neon ? "#0e0e12" : "#181818") : "#f5f6fa");
  for (const n of Object.keys(K)) t.style.setProperty(`--lesson-${n}`, lessonColor(n, e?.lessonColors));
  e ? (t.dataset.accent = e.accent) : delete t.dataset.accent;
}
const homeworkPreview = (e) => e.map(({ title: e, due_at: t }) => ({ title: e, due_at: t }));
export function saveOfflineHomework(e, t, n) {
  if (Array.isArray(t)) return saveEntries(e, [["homework", homeworkPreview(t)]], void 0, n);
}
export async function readOfflineHomework(e) {
  return (await readEntries(e, ["homework"]))[0] || null;
}
export async function clearPrivateCache({ preserveDraw: e = false } = {}) {
  invalidateRecent();
  try {
    localStorage.removeItem(ownerKey);
    localStorage.removeItem("sp-appearance");
    !e && localStorage.removeItem("sp-draw-owner");
    sessionStorage.removeItem("sp-owner");
    sessionStorage.removeItem("sp-permission-expiry");
  } catch {}
  await new Promise((e) => {
    closePrivateDatabase();
    const t = indexedDB.deleteDatabase(databaseName);
    t.onsuccess = t.onerror = t.onblocked = e;
  }).catch(() => {});
}
export async function bindOwner(e) {
  forgetRecent();
  bindDrawOfflineOwner(e);
  try {
    const t = e.offlineUntil;
    if (!(t > Date.now())) return await clearPrivateCache(), null;
    const n = dayKey(),
      r = Number(n.slice(0, 4)),
      a = Number(n.slice(5, 7)),
      o = a >= 9 ? r + ":autumn" : 1 === a ? r - 1 + ":autumn" : r + ":spring",
      s = await digestText(
        JSON.stringify([
          e.id,
          e.universityProfile?.group,
          e.group?.id,
          e.group?.termId || o,
          e.group?.role,
          e.group?.validTo,
        ])
      );
    storedOwner()?.owner !== s && (await clearPrivateCache({ preserveDraw: true }));
    localStorage.setItem(ownerKey, JSON.stringify({ owner: s, expiresAt: t, context: e.offlineContext }));
    x(s);
    return s;
  } catch {
    return null;
  }
}
export function drawOfflineOwner() {
  try {
    const e = JSON.parse(localStorage.getItem("sp-draw-owner") || "null");
    return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(e?.id ?? "") &&
      Number.isFinite(e.until) &&
      e.until > Date.now()
      ? e
      : null;
  } catch {
    return null;
  }
}
export function bindDrawOfflineOwner(e) {
  try {
    const t = e?.id,
      n = e?.offlineUntil;
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(t ?? "") && Number.isFinite(n) && n > Date.now()
      ? localStorage.setItem("sp-draw-owner", JSON.stringify({ id: t, until: n }))
      : localStorage.removeItem("sp-draw-owner");
  } catch {}
}
const versionKey = (e, t) => ["version", e, t];
export async function cacheVersion(e, t) {
  if (!e || offlineOwner() !== e) return null;
  let n;
  try {
    n = await openPrivateDatabase();
    const r = versionKey(e, t),
      a = n.transaction("schedule").objectStore("schedule");
    if ("schedule" !== t) return { key: r, value: (await readKey(a, r)) ?? null };
    const [o, s] = await Promise.all([readKey(a, r), readKey(a, versionKey(e, "days"))]);
    return { key: r, value: o ?? null, days: s ?? null };
  } catch {
    return null;
  }
}
function checkVersion(e, t, n) {
  const r = e.get(t.key);
  r.onsuccess = () => {
    (r.result ?? null) === t.value && n();
  };
}
const recent = new Map();
let changes,
  generation = 0;
const reusableKeys = new Set([
  "/grades",
  "/attendance",
  "/rating",
  "/rating/group",
  "/bars/sections",
  "/subjects",
  "/library/subjects",
  "/library/subjects?tree=1",
]);
function forgetRecent() {
  generation++;
  recent.clear();
}
function invalidateRecent(e) {
  e ? (generation++, recent.delete(e)) : forgetRecent();
  cacheChannel()?.postMessage(e ? { key: e } : null);
}
function cacheChannel() {
  if ("undefined" == typeof document || "undefined" == typeof BroadcastChannel) return null;
  if (void 0 === changes)
    try {
      changes = new BroadcastChannel("studpulse-api-cache");
      changes.onmessage = ({ data: e }) => {
        if (e?.planDays) return;
        e?.key ? (generation++, recent.delete(e.key)) : forgetRecent();
      };
      document.addEventListener("visibilitychange", forgetRecent);
      window.addEventListener("pagehide", forgetRecent);
      window.addEventListener("storage", (e) => {
        (e.key && e.key !== ownerKey) || forgetRecent();
      });
    } catch {
      changes = null;
    }
  return changes;
}
export async function readCachedData(e, t) {
  if (!e || offlineOwner() !== e) return null;
  const n = reusableKeys.has(t) && cacheChannel() && !document.hidden,
    r = n && recent.get(t);
  if (r && r.owner === e && r.until > Date.now()) return r.entry;
  const a = generation,
    o = (await readEntries(e, ["api:" + t], dayMs))[0] ?? null;
  if (offlineOwner() !== e) return null;
  if (n && a === generation && o && !document.hidden) {
    const n = Date.parse(o.savedAt) + 6e4;
    n > Date.now() && recent.set(t, { owner: e, until: n, entry: o });
  }
  return o;
}
function newerObservation(e, t) {
  if (!e || !t) return false;
  const n = Date.parse(e),
    r = Date.parse(t);
  if (n !== r) return n > r;
  const a = (e) => (/\.(\d+)/.exec(e)?.[1] ?? "").padEnd(6, "0").slice(3, 6);
  return Number.isFinite(n) && a(e) > a(t);
}
export async function saveCachedData(
  e,
  t,
  n,
  { etag: r, scope: a, unchanged: o, isCurrent: s, version: c, invalidate: i = [] } = {}
) {
  if (!e || offlineOwner() !== e || !a || "/settings" === t) return;
  const l = "api:" + t,
    u = reusableKeys.has(t);
  let d = false;
  u && recent.delete(t);
  try {
    x(e);
    const u = [[l, n, { owner: e, scope: a, etag: r, observedAt: n?.observedAt }]];
    if (("/homework" === t || "/homework?view=cards" === t) && Array.isArray(n?.items)) {
      const e = n.items.filter((e) => !Number(e.completed)).slice(0, 4);
      (n.nextCursor && 4 !== e.length) || u.push(["homework", homeworkPreview(e)]);
    }
    const f = o ? [[await digestText(e + ":" + l)]] : await encode(e, u),
      w = f[0][0],
      h = () =>
        writePrivate(
          e,
          (t, l) => {
            const u = () => {
              const c = t.get(w);
              c.onsuccess = () => {
                if (offlineOwner() !== e || false === s?.()) return;
                const u = c.result;
                if (o) {
                  if (!r || u?.owner !== e || u.scope !== a || u.etag !== r) return;
                  t.put({ ...u, savedAt: new Date().toISOString() }, w);
                } else {
                  if (newerObservation(u?.observedAt, n?.observedAt)) return;
                  if (
                    !i.length &&
                    u?.checksum === f[0][1].checksum &&
                    u.etag === r &&
                    Date.now() - Date.parse(u.savedAt) < 6e4 &&
                    ("session" === a || "notices" === a)
                  )
                    return void l();
                  i.length && clearScopes(t, e, i, w);
                  for (const [e, n] of f) t.put(n, e);
                }
                l();
              };
            };
            c ? checkVersion(t, c, u) : u();
          },
          s
        );
    try {
      d = !(await h());
    } catch (t) {
      if ("QuotaExceededError" !== t?.name) throw t;
      await x(e, true);
      d = !(await h());
    }
  } catch {
    i.length && (await invalidateCachedData(e, i));
  } finally {
    i.length ? invalidateRecent() : u && invalidateRecent(t);
  }
  return d ? (recent.delete(t), (await readCachedData(e, t)) ?? false) : void 0;
}
function clearScopes(e, t, n, r) {
  for (const a of n) {
    e.put(crypto.randomUUID(), versionKey(t, a));
    const n = e.index("byScope").openKeyCursor(IDBKeyRange.only([t, a]));
    n.onsuccess = () => {
      const t = n.result;
      t && (t.primaryKey !== r && e.delete(t.primaryKey), t.continue());
    };
  }
}
function I(e, t) {
  return writePrivate(e, (n) => {
    const r = n.index(ownerTimeIndex).openKeyCursor(IDBKeyRange.bound([e], [e, t]));
    r.onsuccess = () => {
      const t = r.result;
      t && offlineOwner() === e && (n.delete(t.primaryKey), t.continue());
    };
  }).catch(() => {});
}
function x(e, t = false) {
  const n = Date.now();
  if (t || b.owner !== e || !(n - b.at < 9e5)) {
    b = { owner: e, at: n };
    return I(e, new Date(n - dayMs).toISOString());
  }
}
export async function invalidateCachedData(e, t, n = false, r = false) {
  t ??= ["schedule", "bars", "library", "session", "notices"];
  const a = n ? await digestText(e + ":homework") : null;
  t.some((e) => "session" !== e && "notices" !== e) && forgetRecent();
  await writePrivate(e, (n) => {
    clearScopes(n, e, t);
    a && n.delete(a);
    r && n.put(crypto.randomUUID(), versionKey(e, "days"));
  }).catch(() => {});
  t.some((e) => "session" !== e && "notices" !== e) && invalidateRecent();
  if (r) cacheChannel()?.postMessage({ planInvalidated: true });
}

import { api as y } from "../../../js/api.js?v=123";
import { DEFAULTS as B } from "../core/model.js?v=120";
import { exportBackupPdf as _, readDrawResponse as U } from "../export/files.js?v=133";
import { toast as M } from "../ui/dom.js?v=117";
import { notebookJobs as T } from "./jobs.js?v=120";
import { mergeBundles as G } from "./merge.js?v=127";
import { bundleStamp as q, containsVersion as I } from "./server.js?v=135";
import { uploadDrawArchive as N } from "./uploads.js?v=15";
const F = new Set([0, 409, 429, 500, 502, 503, 504]);
export class DriveSync {
  constructor(e) {
    (this.app = e), (this.store = e.store), (this.requests = {});
  }
  start() {
    addEventListener("online", () => {
      this.offlineSync = null;
      this.schedule(0, { pull: true, drive: true, reconnect: true });
    });
    addEventListener("offline", () => {
      this.app.editor?.status();
      this.registerOfflineSync();
    });

    document.addEventListener("visibilitychange", () => {
      document.hidden || this.schedule(250, { pull: !0, drive: !0 });
    }),
      navigator.serviceWorker?.addEventListener("message", (e) => {
        e.data?.type === "draw-sync" && this.schedule(0, { pull: !0, drive: !0, reconnect: !0 });
      }),
      this.schedule(0, { pull: !0, drive: !0 });
  }
  registerOfflineSync() {
    if (this.offlineSync || !navigator.serviceWorker) return;
    this.offlineSync = this.pending()
      .then(async (pending) => {
        if (!pending.server && !pending.catalog && !pending.pens) {
          this.offlineSync = null;
          return;
        }
        const registration = await navigator.serviceWorker.ready;
        await registration.sync?.register("draw-sync");
      })
      .catch(() => {
        this.offlineSync = null;
      });
  }
  schedule(delay = 1500, options = { drive: true }) {
    Object.assign(this.requests, options);
    if (!this.app.editor) this.app.syncIndicator?.refresh();
    clearTimeout(this.timer);
    this.timer = null;
    if (!navigator.onLine) {
      this.registerOfflineSync();
      return;
    }
    // Bound the debounce during long writing sessions.
    const now = performance.now();
    if (delay === 1500) {
      this.firstEdit ??= now;
      delay = Math.min(delay, Math.max(0, this.firstEdit + 15000 - now));
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.firstEdit = null;
      const request = this.requests;
      this.requests = {};
      this.run(request).catch(() => {});
    }, delay);
  }
  async pending() {
    const [e, a, s] = await Promise.all([
      this.store.all("queue"),
      this.store.all("sync"),
      this.store.catalogRecords(),
    ]);
    return {
      server:
        e.some((n) => !n.serverStamp) || a.some((n) => n.purged && !n.serverPurged && !n.serverPurgeBlocked),
      drive: !!this.backupsPending,
      catalog: s.some((n) => !n.stamp || n.stamp !== n.base),
      pens: Object.keys(this.app.settings.pendingPens ?? {}).length > 0,
    };
  }
  async syncStatusRecord() {
    return (
      this.statusRecord ||
        (this.statusRecord = (await this.store.get("settings", "draw-sync-status")) ?? {
          id: "draw-sync-status",
        }),
      this.statusRecord
    );
  }
  async recordSyncStatus(e) {
    const a = { ...(await this.syncStatusRecord()), ...e };
    (this.statusRecord = a), await this.store.put("settings", a), this.app.syncIndicator?.refresh();
  }
  async updateEditor() {
    const e = this.app.editor;
    if (!e) return;
    const { id: a, stamp: s, revision: n } = e.book,
      [p, m] = await Promise.all([
        this.store.get("queue", a),
        this.store.get("settings", "server-book:" + a),
      ]);
    e !== this.app.editor ||
      e.book.revision !== n ||
      e.pending ||
      ((e.syncRecord = { queued: !!p, confirmed: m?.stamp === s }), e.status());
  }
  bookStatus(e) {
    const a = e.syncRecord;
    return a?.confirmed
      ? "Все изменения сохранены"
      : a?.queued && this.running
        ? "Синхронизация…"
        : a?.queued && !navigator.onLine
          ? "Ожидание подключения"
          : a?.queued && this.lastErrorPhase === "server"
            ? "Ошибка синхронизации"
            : "Сохранено на устройстве";
  }
  async exclusive(e) {
    if (navigator.locks)
      return navigator.locks.request(
        "studpulse:draw:" + this.app.owner,
        { ifAvailable: !0 },
        (p) => !!p && e(),
      );
    const a = crypto.randomUUID(),
      s = () => this.store.claimSync(a, Date.now() + 9e4);
    if (!(await s())) return !1;
    const n = setInterval(() => s().catch(() => {}), 3e4);
    try {
      return await e();
    } finally {
      clearInterval(n), await this.store.releaseSync(a);
    }
  }
  async showStatus({ cached: e = !1 } = {}) {
    return navigator.onLine
      ? ((e && this.status && Date.now() - this.statusAt < 12e4) ||
          ((this.status = await y("/draw/status", { timeout: 8e3 })),
          (this.statusAt = Date.now()),
          await this.recordSyncStatus({ driveConnected: this.status.connected })),
        this.status)
      : { connected: !1, offline: !0 };
  }
  async populateSettings(e) {
    const a = e.querySelector("#drive-settings-status"),
      s = e.querySelector("#drive-settings-actions");
    if (!a || !s) return;
    const n = await this.showStatus();
    a.isConnected &&
      ((this.panelNode = a),
      (a.textContent = n.offline
        ? "Подключитесь к интернету для синхронизации."
        : n.connected
          ? "Google Drive подключён."
          : "Тетради сохраняются на StudPulse. Google Drive можно подключить в настройках аккаунта."),
      (s.innerHTML =
        '<button class="primary" id="sync-now">Синхронизировать</button><a class="secondary" href="/settings#integrations">Настройки StudPulse</a>'),
      (s.querySelector("#sync-now").onclick = () => this.syncNow().catch((p) => M(p.message, !0))));
  }
  async syncNow() {
    const editor = this.app.editor;
    if (editor) await Promise.allSettled(editor.pendingInputs);
    if (editor && (await editor.queue, editor.failed))
      throw new Error("Сначала устраните ошибку локального сохранения тетради.");
    return (
      clearTimeout(this.timer),
      (this.timer = null),
      (this.requests = {}),
      this.activeRun && (await this.activeRun.catch(() => {})),
      this.run({ manual: !0, pull: !0, drive: !0, reconnect: !0 })
    );
  }
  run(e = {}) {
    if (this.activeRun) return Object.assign(this.requests, e), this.activeRun;
    const a = this.exclusive(() => this.synchronize(e))
      .then((s) => {
        s === !1 && this.schedule(3500, e);
      })
      .finally(() => {
        this.activeRun === a && (this.activeRun = null),
          this.app.syncIndicator?.refresh(),
          Object.keys(this.requests).length && !this.timer && this.schedule(0, this.requests);
      });
    return (this.activeRun = a);
  }
  async synchronize({ manual: e = !1, pull: a = !1, drive: s = !1, poll: n = !1, reconnect: p = !1 }) {
    if (!navigator.onLine) {
      if (e) throw new Error("Нет подключения. Изменения сохранены на устройстве.");
      return;
    }
    (e || p) && (this.retryCounts = {}),
      (this.running = !0),
      (this.stage = n ? "drive" : "server"),
      (this.runReport = {}),
      (this.lastError = null),
      (this.lastErrorPhase = null);
    const m = {},
      g = (r, u) => {
        (this.stage = r), (this.progress = { phase: r, ...u }), this.app.syncIndicator?.refresh();
      },
      h = (r, u) => {
        const c = u.errors ?? [];
        this.runReport[r] = m[r + "Result"] = {
          completed: u.completed ?? 0,
          waiting: u.waiting ?? 0,
          failed: c.length,
          retrying: u.retrying ?? 0,
          message: c[0]?.message ?? null,
          issues: c.filter((l) => l.notebook).map((l) => ({ name: l.notebook, message: l.message })),
        };
      };
    try {
      if (
        (p || !this.app.online || Date.now() - (this.app.sessionCheckedAt ?? 0) > 1e4) &&
        !(await this.app.verifySession())
      )
        throw Object.assign(new Error("StudPulse временно недоступен."), { status: 0 });
      const r = await this.pending(),
        u = r.server || r.catalog || r.pens;
      let c,
        l = new Set();
      const v = !n || a || u || e;
      if (
        ((a || u) &&
          ((c = await this.app.server.run(this.app.editor, {
            pull: a,
            fresh: e || p,
            catalogPending: r.catalog,
            onProgress: (d) => g("server", d),
          })),
          (this.deferred = c.deferred),
          r.pens && (await this.app.syncPens().catch((d) => c.errors.push(d)))),
        (s || n || e) && (e || n || this.app.settings.autoSync))
      ) {
        (this.stage = "drive"), (this.progress = null);
        try {
          if ((await this.showStatus({ cached: !e })).connected) {
            this.app.syncIndicator?.refresh(), e && (this.manualBackups = !0);
            const d = v ? await this.syncDrive(e, (P) => g("drive", P)) : await this.backupProgress();
            (l = d.recovered ?? l),
              h("drive", d),
              d.errors.length || (this.retryCounts && (this.retryCounts.drive = 0)),
              (this.backupsPending = d.waiting > 0),
              this.backupsPending || (this.manualBackups = !1),
              d.errors.length || d.waiting || (m.driveAt = new Date().toISOString()),
              this.panelNode?.isConnected &&
                (this.panelNode.textContent = d.errors.length
                  ? "Ошибка резервного копирования."
                  : d.waiting
                    ? "Резервное копирование ожидает выполнения."
                    : "Резервное копирование подтверждено.");
          } else (this.backupsPending = !1), h("drive", { errors: [] });
        } catch (d) {
          h("drive", { errors: [d] }),
            (this.lastError = d),
            (this.lastErrorPhase = "drive"),
            !e && this.retryStage("drive", d, 3e4);
        }
      }
      if (c) {
        c.errors = c.errors.filter((d) => !l.has(d.notebookId));
        const transient = c.errors.find((error) => F.has(error.status));
        if (transient && !e) this.retryStage("server", transient, 15000);
        else if (!c.deferred && !c.errors.length && this.retryCounts) this.retryCounts.server = 0;
        if (
          c.deferred &&
          !this.timer &&
          !e &&
          this.app.editor &&
          !this.app.editor.failed &&
          !this.app.editor.closing
        )
          this.scheduleRetry("server", 3500, { pull: a, drive: s });
        h("server", c),
          c.errors.length ||
            (await this.pending()).server ||
            c.deferred ||
            (m.serverAt = new Date().toISOString());
      }
      this.app.editor || (await this.app.library.refresh()),
        (this.runReport.server?.failed || this.runReport.drive?.failed) &&
          ((this.lastErrorPhase = this.runReport.server?.failed ? "server" : "drive"),
          (this.lastError ??= new Error(this.runReport[this.lastErrorPhase].message))),
        e &&
          M(
            this.lastError?.message ??
              (this.backupsPending
                ? "StudPulse обновлён. Резервное копирование передано серверу."
                : "Синхронизация завершена."),
            !!this.lastError,
          );
    } catch (r) {
      if (
        ((this.lastError = r),
        (this.lastErrorPhase = this.stage),
        h(this.stage, { errors: [r] }),
        !e && this.retryStage(this.stage, r, 15e3),
        e)
      )
        throw r;
    } finally {
      Object.keys(this.runReport).length &&
        (await this.recordSyncStatus({ ...m, lastRunPhases: Object.keys(this.runReport) }).catch(() => {})),
        (this.running = !1),
        (this.progress = null),
        (this.stage = null),
        (this.runReport = null),
        await this.updateEditor().catch(() => {}),
        this.app.syncIndicator?.refresh();
    }
  }
  retryStage(e, a, s) {
    if (!F.has(a.status)) return;
    this.scheduleRetry(e, s, { pull: true, drive: true });
  }
  scheduleRetry(phase, delay, options) {
    this.retryCounts ??= {};
    const count = this.retryCounts[phase] ?? 0;
    if (count >= 3) return;
    this.retryCounts[phase] = count + 1;
    this.schedule(delay * 2 ** count, options);
  }
  async downloadDrive(e) {
    const a = new URLSearchParams({ book: e.id, version: e.version, account: this.status.account });
    e.fileId && a.set("file", e.fileId);
    const s = await U("/api/v1/draw/drive/content?" + a, { sha256: e.sha256 });
    if (s.book.id !== e.id) throw new Error("Архив Google Drive относится к другой тетради.");
    return s;
  }
  async savePdf(e) {
    const a = "/draw/books/" + encodeURIComponent(e.id) + "/pdf",
      s = (h) => y(a, { method: "POST", body: { stamp: e.stamp, upload: h }, timeout: 6e4 }),
      n = await s();
    if (n.pdfReady || n.pdfStaged) return;
    const p = `${e.id}:${e.stamp}:${e.sha256}`;
    if (this.pdfDraft?.key !== p) {
      const h = await this.app.server.download(e),
        r = { ...B.flags };
      for (const [c, l] of Object.entries(h.book.exportFlags ?? this.app.settings.flags ?? {}))
        Object.hasOwn(r, c) && typeof l == "string" && /^#[\da-f]{6}$/i.test(l) && (r[c] = l);
      let u;
      await Promise.all(
        ["Caveat", "Marck Script"].map((c) => document.fonts.load('16px "' + c + '"', "Проверка Draw")),
      );
      try {
        u = await _(h, r, { stamp: e.stamp, sha256: e.sha256 });
      } catch (c) {
        throw Object.assign(
          new Error("Не удалось подготовить или проверить резервный PDF. " + c.message, { cause: c }),
          { code: c.code, details: c.details },
        );
      }
      this.pdfDraft = { key: p, blob: u };
    }
    const m = await N({ book: e.id, stamp: e.stamp, expected: e.sha256, purpose: "pdf" }, this.pdfDraft.blob),
      g = await s(m);
    if (g.stamp !== e.stamp || (!g.pdfReady && !g.pdfStaged))
      throw new Error("StudPulse не подтвердил приём PDF для проверки.");
    this.pdfDraft = null;
  }
  async preparePdfs(e, a) {
    return T(
      e.map((s) => ({ ...s, notebookId: s.id })),
      (s) => this.savePdf(s),
      1,
      e.length ? a : null,
    );
  }
  async syncDrive(e, a) {
    const s = this.app.server,
      [n, { items: p }, m, g] = await Promise.all([
        s.books(),
        y("/draw/drive/index?" + new URLSearchParams({ account: this.status.account }), { timeout: 6e4 }),
        this.store.all("queue"),
        this.store.all("sync"),
      ]),
      h = new Map(n.map((t) => [t.id, t])),
      r = new Map(p.map((t) => [t.id, t])),
      u = new Map(m.map((t) => [t.id, t])),
      c = new Map(g.map((t) => [t.id, t])),
      l = new Set(),
      v = [],
      d = new Set(),
      P = new Set([...h.keys(), ...r.keys()]),
      R = await T(
        Array.from(P, (t) => ({ id: t, notebookId: t, title: h.get(t)?.title ?? "Тетрадь на Google Drive" })),
        async ({ id: t }) => {
          let i = h.get(t);
          const o = r.get(t);
          if (i?.purged) {
            if (o && !o.trashed && o.registeredVersion !== o.version)
              throw new Error(
                "На Google Drive есть изменённая копия удалённой тетради. Она сохранена в Drive.",
              );
            return (
              o && !o.trashed && v.push({ book: t, stamp: i.stamp, expected: o.version, refresh: !0 }), null
            );
          }
          const j = u.get(t);
          if (j && j.serverStamp !== i?.stamp) return !1;
          if ((!i && !o) || (!i && c.get(t)?.purged)) return null;
          if (i?.archive_state === "unavailable") return !1;
          const L = o?.version === o?.registeredVersion && o?.backupStamp && o.backupStamp === o.stamp,
            C = !!(
              o &&
              i?.sha256 &&
              (o.sha256 === i.sha256 || (!o.sha256 && L && o.backupStamp === i.stamp))
            );
          if (
            i &&
            C &&
            !o.pending &&
            !o.trashed &&
            o.backupStamp === i.stamp &&
            o.pdfConfirmed &&
            o.historyConfirmed
          )
            return null;
          if (o && (!i || i.archive_state === "missing" || (!C && !L))) {
            const f = await this.downloadDrive(o),
              k = q(f);
            if (i)
              if (i.archive_state === "missing") {
                if ((await s.repair(i, f), !c.get(t)?.localCleared)) {
                  const w = await this.store.get("notebooks", t);
                  (w && !I(f, w.stamp)) || (await s.accept(f, !1, w?.stamp ?? null));
                }
                l.add(t), (i = { ...i, stamp: k, sha256: null });
              } else {
                const w = await s.download(i);
                if (k === i.stamp) await s.conflictCopy(f, o.sha256 ?? o.version, "Диска");
                else if (!I(w, k)) {
                  const S = I(f, q(w)) ? f : await G(w, f);
                  if (S) {
                    if (!c.get(t)?.localCleared && !(await s.accept(S, !0, i.stamp))) return !1;
                    await s.save(S, i), (i = { ...i, stamp: q(S), sha256: null });
                  } else await s.conflictCopy(f, o.sha256 ?? o.version, "Диска");
                }
              }
            else {
              if (!(await s.accept(f, !0, null))) return !1;
              await s.save(f, null), (i = { id: t, stamp: k });
            }
          }
          if (!i || (i.archive_state === "missing" && !l.has(t))) return !1;
          h.set(t, i),
            v.push({
              book: t,
              stamp: i.stamp,
              expected: o?.version ?? "",
              refresh: !o?.pdfConfirmed || !o?.historyConfirmed || !C || o?.pending || o?.trashed || !1,
            }),
            !i.sha256 && d.add(t);
        },
        2,
        a,
      );
    if (d.size) for (const t of await s.books()) h.set(t.id, t);
    const O = v
        .map((t) => h.get(t.book))
        .filter((t) => {
          if (t?.archive_state !== "available" || t.pdf_ready) return !1;
          const i = r.get(t.id);
          return !(
            i?.archiveInPlace &&
            i.pdfConfirmed &&
            i.backupStamp === t.stamp &&
            (!i.sha256 || i.sha256 === t.sha256)
          );
        }),
      D = v.filter((t) => {
        const i = h.get(t.book);
        return i?.stamp === t.stamp && (i.purged || i.archive_state === "available");
      });
    let E;
    this.deferred ||= R.waiting > 0;
    const x = [];
    for (let t = 0; t < D.length; t += 100) {
      E = await y("/draw/drive/backup", {
        method: "POST",
        body: { manual: e, account: this.status.account, items: D.slice(t, t + 100) },
      });
      for (const i of E.rejected)
        x.push(
          Object.assign(new Error("Версия тетради изменилась во время синхронизации."), {
            notebook: h.get(i)?.title,
            notebookId: i,
            status: 409,
          }),
        );
    }
    this.backupRun = new Map(D.map((t) => [t.book, t.stamp]));
    const A = await this.preparePdfs(O, a),
      b = await this.backupProgress(O.length ? null : E, h);
    return {
      ...b,
      completed: b.completed,
      waiting: b.waiting + R.waiting,
      errors: [...R.errors, ...A.errors, ...x, ...b.errors],
      recovered: l,
    };
  }
  async backupProgress(e = null, a = null) {
    const { items: s } = e ?? (await y("/draw/drive/backup"));
    a ??= new Map((await this.app.server.books({ cached: !0 })).map((r) => [r.id, r]));
    const n = [];
    let p = 0,
      m = 0,
      g = 0,
      h = 1 / 0;
    for (const r of s) {
      const u = a.get(r.id);
      if (r.archiveStamp) {
        const c = "drive-checkpoint:" + r.id;
        (await this.store.get("settings", c))?.stamp !== r.archiveStamp &&
          (await this.store.put("settings", { id: c, stamp: r.archiveStamp }));
      }
      (u && r.stamp !== u.stamp) ||
        (r.queued
          ? (p++, r.attempts && m++, (h = Math.min(h, Date.parse(r.nextAt))))
          : r.error
            ? n.push(
                Object.assign(new Error(r.message), { notebook: u?.title, notebookId: r.id, code: r.error }),
              )
            : this.backupRun?.get(r.id) === r.stamp && r.completedStamp === r.stamp && g++);
    }
    if ((clearTimeout(this.backupTimer), p && (this.app.settings.autoSync || this.manualBackups))) {
      const r = Math.max(5e3, Math.min(45e3, h - Date.now() + 8e3));
      this.backupTimer = setTimeout(() => this.schedule(0, { poll: !0 }), r);
    }
    return { waiting: p, retrying: m, completed: g, errors: n };
  }
}

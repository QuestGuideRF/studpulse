import { api } from "../../../js/api.js?v=130";
import { DEFAULTS } from "../core/model.js?v=121";
import { exportBackupPdf, readDrawResponse } from "../export/files.js?v=143";
import { toast } from "../ui/dom.js?v=118";
import { notebookJobs } from "./jobs.js?v=121";
import { mergeBundles } from "./merge.js?v=137";
import { bundleStamp, containsVersion } from "./server.js?v=145";
import { uploadDrawArchive } from "./uploads.js?v=25";
const F = new Set([0, 409, 429, 500, 502, 503, 504]);
export class DriveSync {
  constructor(t) {
    this.app = t;
    this.store = t.store;
    this.requests = {};
  }
  start() {
    addEventListener("online", () => {
      this.offlineSync = null;
      this.schedule(0, { pull: !0, drive: !0, reconnect: !0 });
    });
    addEventListener("offline", () => {
      this.app.editor?.status();
      this.registerOfflineSync();
    });
    document.addEventListener("visibilitychange", () => {
      document.hidden ? this.flushOnHide() : this.schedule(250, { pull: true, drive: true, reconnect: true });
    });
    addEventListener("pagehide", () => this.flushOnHide());
    navigator.serviceWorker?.addEventListener("message", (t) => {
      "draw-sync" === t.data?.type && this.schedule(0, { pull: true, drive: true, reconnect: true });
    });
    if (this.app.online) this.schedule(0, { pull: true, drive: true });
    else if (navigator.onLine) this.schedule(10000, { pull: true, drive: true, reconnect: true });
    else this.registerOfflineSync();
  }
  flushOnHide() {
    const t = this.app.editor;
    !this.app.locked &&
      t?.engine &&
      (t.engine.endInput(),
      t.pending || t.pendingInputs.size || !t.syncRecord?.queued || this.running || this.schedule(0, {}));
  }
  registerOfflineSync() {
    !this.offlineSync &&
      navigator.serviceWorker &&
      (this.offlineSync = this.pending()
        .then(async (t) => {
          if (!t.server && !t.catalog && !t.pens) return void (this.offlineSync = null);
          const e = await navigator.serviceWorker.ready;
          await e.sync?.register("draw-sync");
        })
        .catch(() => {
          this.offlineSync = null;
        }));
  }
  schedule(t = 1500, e = { drive: true }) {
    if (this.app.locked) return;
    if (
      (Object.assign(this.requests, e),
      this.app.editor || this.app.syncIndicator?.refresh(),
      clearTimeout(this.timer),
      (this.timer = null),
      !navigator.onLine)
    )
      return void this.registerOfflineSync();
    const s = performance.now();
    1500 === t && ((this.firstEdit ??= s), (t = Math.min(t, Math.max(0, this.firstEdit + 15e3 - s))));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.firstEdit = null;
      const t = this.requests;
      this.requests = {};
      this.run(t).catch(() => {});
    }, t);
  }
  async pending() {
    const [t, e, s] = await Promise.all([
      this.store.all("queue"),
      this.store.all("sync"),
      this.store.catalogRecords(),
    ]);
    return {
      server:
        t.some((t) => !t.serverStamp) || e.some((t) => t.purged && !t.serverPurged && !t.serverPurgeBlocked),
      drive: !!this.backupsPending,
      catalog: s.some((t) => !t.stamp || t.stamp !== t.base),
      pens: Object.keys(this.app.settings.pendingPens ?? {}).length > 0,
    };
  }
  async syncStatusRecord() {
    this.statusRecord ||
      (this.statusRecord = (await this.store.get("settings", "draw-sync-status")) ?? {
        id: "draw-sync-status",
      });
    return this.statusRecord;
  }
  async recordSyncStatus(t) {
    const e = { ...(await this.syncStatusRecord()), ...t };
    this.statusRecord = e;
    await this.store.put("settings", e);
    this.app.syncIndicator?.refresh();
  }
  async updateEditor() {
    const t = this.app.editor;
    if (!t) return;
    const { id: e, stamp: s, revision: r } = t.book,
      [i, a] = await Promise.all([
        this.store.get("queue", e),
        this.store.get("settings", "server-book:" + e),
      ]);
    t !== this.app.editor ||
      t.book.revision !== r ||
      t.pending ||
      ((t.syncRecord = { queued: !!i, confirmed: a?.stamp === s }), t.status());
  }
  bookStatus(t) {
    const e = t.syncRecord;
    return e?.confirmed
      ? "Все изменения сохранены"
      : e?.queued && this.running
        ? "Синхронизация…"
        : e?.queued && !navigator.onLine
          ? "Ожидание подключения"
          : e?.queued && "server" === this.lastErrorPhase
            ? "Ошибка синхронизации"
            : "Сохранено на устройстве";
  }
  async exclusive(t) {
    if (navigator.locks)
      return navigator.locks.request(
        "studpulse:draw:" + this.app.owner,
        { ifAvailable: true },
        (e) => !!e && t(),
      );
    const e = crypto.randomUUID(),
      s = () => this.store.claimSync(e, Date.now() + 9e4);
    if (!(await s())) return false;
    const r = setInterval(() => s().catch(() => {}), 3e4);
    try {
      return await t();
    } finally {
      clearInterval(r);
      await this.store.releaseSync(e);
    }
  }
  async showStatus({ cached: t = false } = {}) {
    return navigator.onLine
      ? ((t && this.status && Date.now() - this.statusAt < 12e4) ||
          ((this.status = await api("/draw/status", { timeout: 8e3 })),
          (this.statusAt = Date.now()),
          await this.recordSyncStatus({ driveConnected: this.status.connected })),
        this.status)
      : { connected: false, offline: true };
  }
  async populateSettings(t) {
    const e = t.querySelector("#drive-settings-status"),
      s = t.querySelector("#drive-settings-actions");
    if (!e || !s) return;
    const r = await this.showStatus();
    e.isConnected &&
      ((this.panelNode = e),
      (e.textContent = r.offline
        ? "Подключитесь к интернету для синхронизации."
        : r.connected
          ? "Google Drive подключён."
          : "Тетради сохраняются на StudPulse. Google Drive можно подключить в настройках аккаунта."),
      (s.innerHTML =
        '<button class="primary" id="sync-now">Синхронизировать</button><a class="secondary" href="/settings#integrations">Настройки StudPulse</a>'),
      (s.querySelector("#sync-now").onclick = () => this.syncNow().catch((t) => toast(t.message, true))));
  }
  async syncNow() {
    const t = this.app.editor;
    if (
      t &&
      (await Promise.allSettled(t.pendingInputs),
      await t.queue,
      t.failed && (await t.retryWrites()),
      t.failed)
    )
      throw new Error("Сначала устраните ошибку локального сохранения тетради.");
    clearTimeout(this.timer);
    this.timer = null;
    this.requests = {};
    this.activeRun && (await this.activeRun.catch(() => {}));
    return this.run({ manual: true, pull: true, drive: true, reconnect: true });
  }
  run(t = {}) {
    if (this.activeRun) {
      Object.assign(this.requests, t);
      return this.activeRun;
    }
    const e = this.exclusive(() => this.synchronize(t))
      .then((e) => {
        false === e ? this.scheduleRetry("lock", 3500, t) : this.retryCounts && (this.retryCounts.lock = 0);
      })
      .finally(() => {
        this.activeRun === e && (this.activeRun = null);
        this.app.syncIndicator?.refresh();
        Object.keys(this.requests).length && !this.timer && this.schedule(0, this.requests);
      });
    return (this.activeRun = e);
  }
  async synchronize({
    manual: t = false,
    pull: e = false,
    drive: s = false,
    poll: r = false,
    reconnect: i = false,
  }) {
    if (this.app.locked) return;
    if (!navigator.onLine) {
      if (t) throw new Error("Нет подключения. Изменения сохранены на устройстве.");
      return;
    }
    (t || i) && (this.retryCounts = {});
    this.running = true;
    this.app.editor?.status();
    this.stage = r ? "drive" : "server";
    this.runReport = {};
    this.lastError = null;
    this.lastErrorPhase = null;
    const a = {},
      n = (t, e) => {
        this.stage = t;
        this.progress = { phase: t, ...e };
        this.app.syncIndicator?.refresh();
      },
      o = (t, e) => {
        const s = e.errors ?? [];
        this.runReport[t] = a[t + "Result"] = {
          completed: e.completed ?? 0,
          waiting: e.waiting ?? 0,
          failed: s.length,
          retrying: e.retrying ?? 0,
          message: s[0]?.message ?? null,
          issues: s.filter((t) => t.notebook).map((t) => ({ name: t.notebook, message: t.message })),
        };
      };
    try {
      if (
        (i || !this.app.online || Date.now() - (this.app.sessionCheckedAt ?? 0) > 1e4) &&
        !(await this.app.verifySession())
      )
        throw Object.assign(new Error("StudPulse временно недоступен."), { status: 0 });
      const c = await this.pending(),
        h = c.server || c.catalog || c.pens;
      let d,
        p = new Set();
      const l = !r || e || h || t;
      if (
        ((e || h) &&
          ((d = await this.app.server.run(this.app.editor, {
            pull: e,
            fresh: t || i,
            catalogPending: c.catalog,
            onProgress: (t) => n("server", t),
          })),
          (this.deferred = d.deferred),
          c.pens && (await this.app.syncPens().catch((t) => d.errors.push(t)))),
        (s || r || t) && (t || r || this.app.settings.autoSync))
      ) {
        this.stage = "drive";
        this.progress = null;
        try {
          if ((await this.showStatus({ cached: !t })).connected) {
            this.app.syncIndicator?.refresh();
            t && (this.manualBackups = true);
            const e = l ? await this.syncDrive(t, (t) => n("drive", t)) : await this.backupProgress();
            p = e.recovered ?? p;
            o("drive", e);
            e.errors.length || (this.retryCounts && (this.retryCounts.drive = 0));
            this.backupsPending = e.waiting > 0;
            this.backupsPending || (this.manualBackups = false);
            e.errors.length || e.waiting || (a.driveAt = new Date().toISOString());
            this.panelNode?.isConnected &&
              (this.panelNode.textContent = e.errors.length
                ? "Ошибка резервного копирования."
                : e.waiting
                  ? "Резервное копирование ожидает выполнения."
                  : "Резервное копирование подтверждено.");
          } else {
            this.backupsPending = false;
            o("drive", { errors: [] });
          }
        } catch (e) {
          o("drive", { errors: [e] });
          this.lastError = e;
          this.lastErrorPhase = "drive";
          !t && this.retryStage("drive", e, 3e4);
        }
      }
      if (d) {
        d.errors = d.errors.filter((t) => !p.has(t.notebookId));
        const r = d.errors.find((t) => F.has(t.status));
        r && !t
          ? this.retryStage("server", r, 15e3)
          : d.deferred || d.errors.length || !this.retryCounts || (this.retryCounts.server = 0);
        !d.deferred ||
          this.timer ||
          t ||
          !this.app.editor ||
          this.app.editor.failed ||
          this.app.editor.closing ||
          this.scheduleRetry("server", 3500, { pull: e, drive: s });
        o("server", d);
        d.errors.length ||
          (await this.pending()).server ||
          d.deferred ||
          (a.serverAt = new Date().toISOString());
      }
      this.app.editor || (await this.app.library.refresh());
      (this.runReport.server?.failed || this.runReport.drive?.failed) &&
        ((this.lastErrorPhase = this.runReport.server?.failed ? "server" : "drive"),
        (this.lastError ??= new Error(this.runReport[this.lastErrorPhase].message)));
      t &&
        toast(
          this.lastError?.message ??
            (this.backupsPending
              ? "StudPulse обновлён. Резервное копирование передано серверу."
              : "Синхронизация завершена."),
          !!this.lastError,
        );
    } catch (e) {
      if (
        ((this.lastError = e),
        (this.lastErrorPhase = this.stage),
        o(this.stage, { errors: [e] }),
        !t && this.retryStage(this.stage, e, 15e3),
        t)
      )
        throw e;
    } finally {
      Object.keys(this.runReport).length &&
        (await this.recordSyncStatus({ ...a, lastRunPhases: Object.keys(this.runReport) }).catch(() => {}));
      this.running = false;
      this.progress = null;
      this.stage = null;
      this.runReport = null;
      await this.updateEditor().catch(() => {});
      this.app.syncIndicator?.refresh();
    }
  }
  retryStage(t, e, s) {
    F.has(e.status) && this.scheduleRetry(t, s, { pull: true, drive: true });
  }
  scheduleRetry(t, e, s) {
    this.retryCounts ??= {};
    const r = this.retryCounts[t] ?? 0;
    r >= 3 || ((this.retryCounts[t] = r + 1), this.schedule(e * 2 ** r, s));
  }
  async downloadDrive(t) {
    const e = new URLSearchParams({ book: t.id, version: t.version, account: this.status.account });
    t.fileId && e.set("file", t.fileId);
    const s = await readDrawResponse("/api/v1/draw/drive/content?" + e, {
      owner: this.app.owner,
      sha256: t.sha256,
    });
    if (s.book.id !== t.id) throw new Error("Архив Google Drive относится к другой тетради.");
    return s;
  }
  async waitForInk() {
    while (true) {
      if (this.app.locked) throw new DOMException("Сеанс завершён", "AbortError");
      const editor = this.app.editor;
      if (
        !editor?.engine?.active &&
        !editor?.engine?.touches.size &&
        performance.now() - (editor?.lastInk ?? -Infinity) > 400
      )
        return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  async savePdf(t) {
    const e = "/draw/books/" + encodeURIComponent(t.id) + "/pdf",
      s = (s) => api(e, { method: "POST", body: { stamp: t.stamp, upload: s }, timeout: 6e4 }),
      r = await s();
    if (r.pdfReady || r.pdfStaged) return;
    const i = `${t.id}:${t.stamp}:${t.sha256}`;
    if (this.pdfDraft?.key !== i) {
      await this.waitForInk();
      const e = await this.app.server.download(t),
        s = { ...DEFAULTS.flags };
      for (const [t, r] of Object.entries(e.book.exportFlags ?? this.app.settings.flags ?? {}))
        Object.hasOwn(s, t) && "string" == typeof r && /^#[\da-f]{6}$/i.test(r) && (s[t] = r);
      let r;
      await Promise.all(
        ["Caveat", "Marck Script"].map((t) => document.fonts.load('16px "' + t + '"', "Проверка Draw")),
      );
      try {
        r = await exportBackupPdf(e, s, { stamp: t.stamp, sha256: t.sha256 }, () => this.waitForInk());
      } catch (t) {
        throw Object.assign(
          new Error("Не удалось подготовить или проверить резервный PDF. " + t.message, { cause: t }),
          { code: t.code, details: t.details },
        );
      }
      this.pdfDraft = { key: i, blob: r };
    }
    const a = await uploadDrawArchive(
        { book: t.id, stamp: t.stamp, expected: t.sha256, purpose: "pdf" },
        this.pdfDraft.blob,
      ),
      n = await s(a);
    if (n.stamp !== t.stamp || (!n.pdfReady && !n.pdfStaged))
      throw new Error("StudPulse не подтвердил приём PDF для проверки.");
    this.pdfDraft = null;
  }
  async preparePdfs(t, e) {
    return notebookJobs(
      t.map((t) => ({ ...t, notebookId: t.id })),
      (t) => this.savePdf(t),
      1,
      t.length ? e : null,
    );
  }
  async syncDrive(t, e) {
    const s = this.app.server,
      [r, { items: i }, a, n] = await Promise.all([
        s.books(),
        api("/draw/drive/index?" + new URLSearchParams({ account: this.status.account }), { timeout: 6e4 }),
        this.store.all("queue"),
        this.store.all("sync"),
      ]),
      o = new Map(r.map((t) => [t.id, t])),
      c = new Map(i.map((t) => [t.id, t])),
      h = new Map(a.map((t) => [t.id, t])),
      d = new Map(n.map((t) => [t.id, t])),
      p = new Set(),
      l = [],
      u = new Set(),
      f = new Set([...o.keys(), ...c.keys()]),
      g = await notebookJobs(
        Array.from(f, (t) => ({ id: t, notebookId: t, title: o.get(t)?.title ?? "Тетрадь на Google Drive" })),
        async ({ id: t }) => {
          let e = o.get(t);
          const r = c.get(t);
          if (e?.purged) {
            if (r && !r.trashed && r.registeredVersion !== r.version)
              throw new Error(
                "На Google Drive есть изменённая копия удалённой тетради. Она сохранена в Drive.",
              );
            return (
              r && !r.trashed && l.push({ book: t, stamp: e.stamp, expected: r.version, refresh: true }), null
            );
          }
          const i = h.get(t);
          if (i && i.serverStamp !== e?.stamp) return false;
          if ((!e && !r) || (!e && d.get(t)?.purged)) return null;
          if ("unavailable" === e?.archive_state) return false;
          const a = r?.version === r?.registeredVersion && r?.backupStamp && r.backupStamp === r.stamp,
            n = !(
              !r ||
              !e?.sha256 ||
              (r.sha256 !== e.sha256 && (r.sha256 || !a || r.backupStamp !== e.stamp))
            );
          if (
            e &&
            n &&
            !r.pending &&
            !r.trashed &&
            r.backupStamp === e.stamp &&
            r.pdfConfirmed &&
            r.historyConfirmed
          )
            return null;
          if (r && (!e || "missing" === e.archive_state || (!n && !a))) {
            const i = await this.downloadDrive(r),
              a = bundleStamp(i);
            if (e)
              if ("missing" === e.archive_state) {
                if ((await s.repair(e, i), !d.get(t)?.localCleared)) {
                  const e = await this.store.get("notebooks", t);
                  (e && !containsVersion(i, e.stamp)) || (await s.accept(i, false, e?.stamp ?? null));
                }
                p.add(t);
                e = { ...e, stamp: a, sha256: null };
              } else {
                const n = await s.download(e);
                if (a === e.stamp) await s.conflictCopy(i, r.sha256 ?? r.version, "Диска");
                else if (!containsVersion(n, a)) {
                  const a = containsVersion(i, bundleStamp(n)) ? i : await mergeBundles(n, i);
                  if (a) {
                    if (!d.get(t)?.localCleared && !(await s.accept(a, true, e.stamp))) return false;
                    await s.save(a, e);
                    e = { ...e, stamp: bundleStamp(a), sha256: null };
                  } else await s.conflictCopy(i, r.sha256 ?? r.version, "Диска");
                }
              }
            else {
              if (!(await s.accept(i, true, null))) return false;
              await s.save(i, null);
              e = { id: t, stamp: a };
            }
          }
          if (!e || ("missing" === e.archive_state && !p.has(t))) return false;
          o.set(t, e);
          l.push({
            book: t,
            stamp: e.stamp,
            expected: r?.version ?? "",
            refresh: !r?.pdfConfirmed || !r?.historyConfirmed || !n || r?.pending || r?.trashed || false,
          });
          !e.sha256 && u.add(t);
        },
        2,
        e,
      );
    if (u.size) for (const t of await s.books()) o.set(t.id, t);
    const m = l
        .map((t) => o.get(t.book))
        .filter((t) => {
          if ("available" !== t?.archive_state || t.pdf_ready) return false;
          const e = c.get(t.id);
          return !(
            e?.archiveInPlace &&
            e.pdfConfirmed &&
            e.backupStamp === t.stamp &&
            (!e.sha256 || e.sha256 === t.sha256)
          );
        }),
      v = l.filter((t) => {
        const e = o.get(t.book);
        return e?.stamp === t.stamp && (e.purged || "available" === e.archive_state);
      });
    let w;
    this.deferred ||= g.waiting > 0;
    const b = [];
    for (let e = 0; e < v.length; e += 100) {
      w = await api("/draw/drive/backup", {
        method: "POST",
        body: { manual: t, account: this.status.account, items: v.slice(e, e + 100) },
      });
      for (const t of w.rejected)
        b.push(
          Object.assign(new Error("Версия тетради изменилась во время синхронизации."), {
            notebook: o.get(t)?.title,
            notebookId: t,
            status: 409,
          }),
        );
    }
    this.backupRun = new Map(v.map((t) => [t.book, t.stamp]));
    const k = await this.preparePdfs(m, e),
      S = await this.backupProgress(m.length ? null : w, o);
    return {
      ...S,
      completed: S.completed,
      waiting: S.waiting + g.waiting,
      errors: [...g.errors, ...k.errors, ...b, ...S.errors],
      recovered: p,
    };
  }
  async backupProgress(t = null, e = null) {
    const { items: s } = t ?? (await api("/draw/drive/backup"));
    e ??= new Map((await this.app.server.books({ cached: true })).map((t) => [t.id, t]));
    const r = [];
    let i = 0,
      a = 0,
      n = 0,
      o = 1 / 0;
    for (const t of s) {
      const s = e.get(t.id);
      if (t.archiveStamp) {
        const e = "drive-checkpoint:" + t.id;
        (await this.store.get("settings", e))?.stamp !== t.archiveStamp &&
          (await this.store.put("settings", { id: e, stamp: t.archiveStamp }));
      }
      (s && t.stamp !== s.stamp) ||
        (t.queued
          ? (i++, t.attempts && a++, (o = Math.min(o, Date.parse(t.nextAt))))
          : t.error
            ? r.push(
                Object.assign(new Error(t.message), { notebook: s?.title, notebookId: t.id, code: t.error }),
              )
            : this.backupRun?.get(t.id) === t.stamp && t.completedStamp === t.stamp && n++);
    }
    if ((clearTimeout(this.backupTimer), i && (this.app.settings.autoSync || this.manualBackups))) {
      const t = Math.max(5e3, Math.min(45e3, o - Date.now() + 8e3));
      this.backupTimer = setTimeout(() => this.schedule(0, { poll: true }), t);
    }
    return { waiting: i, retrying: a, completed: n, errors: r };
  }
}

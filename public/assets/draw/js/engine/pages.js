import { throwIfAborted } from "../core/binary.js?v=6";
import { canvasPage, drawObject } from "./render.js?v=126";
import { distance } from "./geometry.js?v=123";
export class PageStack {
  constructor(t) {
    this.editor = t;
    this.scroll = t.scroller;
    this.wrap = this.scroll.querySelector(".stage-wrap");
    this.wrap.replaceChildren();
    this.wrap.classList.add("continuous-pages");
    this.entries = new Map();
    this.visible = new Set();
    this.previewed = new Set();
    this.pendingInput = new Map();
    this.listeners = new AbortController();
    this.constrained = (navigator.deviceMemory ?? (navigator.maxTouchPoints > 0 ? 2 : 4)) < 4;
    this.scroll.addEventListener("scroll", () => this.onScroll(), { signal: this.listeners.signal });
    this.scroll.addEventListener(
      "wheel",
      (t) => {
        !t.ctrlKey && t.deltaY > 0 && !t.defaultPrevented && this.atEnd() && this.extend();
      },
      { signal: this.listeners.signal, passive: true },
    );
  }
  async prepare() {
    const t = await this.editor.store.by("pages", "bookId", this.editor.book.id);
    for (const e of t) this.entries.set(e.id, { page: e });
  }
  async get(t) {
    if (!this.entries.has(t)) {
      const e = this.editor.paperDrafts.get(t) ?? (await this.editor.store.get("pages", t));
      if (!e) throw new Error("Страница не найдена.");
      this.entries.set(t, { page: e });
    }
    return this.entries.get(t);
  }
  layout(t, e = true) {
    if (this.closed) return;
    const i = Math.max(100, this.scroll.clientWidth - 38);
    let s = 18,
      n = i;
    this.layoutVersion = (this.layoutVersion ?? 0) + 1;
    this.pages = this.editor.book.pageIds.map((t) => this.entries.get(t)).filter(Boolean);
    for (const e of this.pages) {
      const a = this.editor.paperDrafts.get(e.page.id) ?? e.page;
      e.scale = this.editor.engine.lockedScale ?? Math.min(1, i / a.width) * t;
      e.top = s;
      e.width = a.width * e.scale;
      e.height = a.height * e.scale;
      s += e.height;
      n = Math.max(n, e.width);
    }
    this.wrap.style.width = Math.ceil(n + 38) + "px";
    this.wrap.style.height = Math.ceil(s + 18) + "px";
    this.refresh(e);
  }
  indexAt(t) {
    let e = 0,
      i = this.pages.length - 1;
    for (; e < i; ) {
      const s = Math.floor((e + i) / 2),
        n = this.pages[s];
      t >= n.top + n.height ? (e = s + 1) : (i = s);
    }
    return e;
  }
  refresh(t = true) {
    if (!this.pages?.length) return;
    const e = this.scroll.scrollTop,
      i = this.indexAt(e),
      s = this.indexAt(e + this.scroll.clientHeight),
      n = e >= (this.lastScrollTop ?? e);
    this.lastScrollTop = e;
    const a = this.constrained || this.scroll.clientWidth < 520 || this.pages[i].page.pdf ? 1 : 2,
      o = new Set(this.pages.slice(Math.max(0, i - (n ? 1 : a)), s + (n ? a : 1) + 1));
    if (
      (this.active && this.pages.includes(this.active) && o.add(this.active),
      this.switching && o.add(this.switching),
      this.editor.engine.active)
    )
      for (const t of this.previewed) o.add(t);
    for (const t of this.pendingInput.keys()) o.add(t);
    for (const t of this.visible) o.has(t) || this.unmount(t);
    // Делим бюджет между смонтированными парами холстов, сохраняя разрешение активного листа.
    const count = o.size;
    this.sideBudget = this.constrained
      ? Math.min(1.5e6, 2.25e6 / Math.max(1, count - 1))
      : Math.min(3e6, 8e6 / Math.max(1, count - 1));
    for (const e of o) {
      this.mount(e);
      t && this.paint(e);
      e === this.switching ||
        e.ready ||
        e.loading ||
        this.load(e).catch((t) => {
          "AbortError" !== t?.name && this.editor.report(t);
        });
    }
  }
  unmount(t) {
    if (this.closed || !this.pendingInput.has(t)) {
      this.editor.dirtyPages.has(t.page.id) || delete t.pendingInk;
      t.loading?.abort.abort();
      t.loading = null;
      t.options?.release?.();
      for (const e of t.stage.children) e.width = e.height = 1;
      t.stage.remove();
      t.stage = null;
      t.mountedTop = t.mountedWidth = t.mountedHeight = null;
      t.objects = null;
      t.options = null;
      t.ready = false;
      this.visible.delete(t);
    }
  }
  mount(t) {
    if (!t.stage) {
      const e = document.createElement("div");
      e.className = "page-stage";
      e.dataset.page = t.page.id;
      e.innerHTML =
        '<canvas class="canvas-paper" aria-hidden="true"></canvas><canvas class="canvas-input" aria-label="Рукописная страница"></canvas>';
      this.wrap.append(e);
      t.stage = e;
      this.visible.add(t);
    }
    const e = t.stage.style;
    t.mountedTop !== t.top && (e.top = (t.mountedTop = t.top) + "px");
    t.mountedWidth !== t.width && (e.width = (t.mountedWidth = t.width) + "px");
    t.mountedHeight !== t.height && (e.height = (t.mountedHeight = t.height) + "px");
  }
  async load(t, e = false) {
    if (t.loading) return t.loading.promise;
    const i = new AbortController(),
      s = { abort: i };
    t.loading = s;
    const { signal: n } = i,
      a = this.editor,
      o = t.page.id;
    s.promise = (async () => {
      const i =
          a.drafts.get(o) ??
          (e ? null : t.objects) ??
          a.store.by("objects", "pageId", o).then((t) => t.sort((t, e) => t.order - e.order)),
        [r, h] = await (s.content = Promise.all([
          a.paperDrafts.get(o) ?? (e ? a.store.get("pages", o) : t.page),
          i,
        ]));
      if ((throwIfAborted(n), (t.page = r ?? t.page), (t.objects = a.drafts.get(o) ?? h), t.pendingInk)) {
        const e = new Map(t.objects.map((t) => [t.id, t]));
        for (const i of t.pendingInk) e.set(i.id, i);
        t.objects = [...e.values()].sort((t, e) => t.order - e.order);
        a.dirtyPages.has(o) && a.drafts.set(o, t.objects);
        delete t.pendingInk;
      }
      if (
        ((t.options ??= { images: new Map(), flags: a.settings.flags }),
        !t.page.pdf &&
          !t.objects.some((t) => t.attachment || t.fontAttachment || "text" === t.type || "table" === t.type))
      )
        return (
          t.options.release?.(),
          (t.options = { images: new Map(), flags: a.settings.flags }),
          t === this.active && (a.engine.options = t.options),
          this.paint(t, true),
          void (t.ready = true)
        );
      this.paint(t, true);
      const l = t.page,
        c = t.options,
        d = await a.pageMedia(l, t.objects, this.constrained ? 1400 : 2100, n);
      if (n.aborted || t.page !== l || t.options !== c || !t.stage)
        return d.release(), void throwIfAborted(n);
      t.options.release?.();
      t.ready = true;
      t.options = { ...d, flags: a.settings.flags };
      t === this.active ? ((a.engine.options = t.options), a.engine.redraw()) : this.paint(t, true);
    })().finally(() => {
      t.loading === s && (t.loading = null);
    });
    return s.promise;
  }
  paint(entry, force = false) {
    if (!entry.stage) return;
    const { page, scale } = entry;
    const ratio = Math.min(
      scale * (devicePixelRatio || 1),
      2600 / Math.max(page.width, page.height),
      Math.sqrt(
        (entry === this.active ? (this.constrained ? 1.5e6 : 3e6) : (this.sideBudget ?? 1.5e6)) /
          (page.width * page.height),
      ),
    );
    const width = Math.max(1, Math.ceil(page.width * ratio));
    const height = Math.max(1, Math.ceil(page.height * ratio));
    for (const canvas of entry.stage.children) {
      const resized = canvas.width !== width || canvas.height !== height;
      if (!resized && !force) continue;
      if (resized) {
        canvas.width = width;
        canvas.height = height;
      }
      const overlay = canvas.classList.contains("canvas-input");
      const ctx = canvas.getContext("2d", overlay ? undefined : { alpha: false });
      ctx.setTransform(width / page.width, 0, 0, height / page.height, 0, 0);
      if (overlay) continue;
      // Полная перерисовка уже включает штрихи, ожидающие ближайшего кадра.
      if (entry === this.active && entry.objects === this.editor.engine.objects) {
        this.editor.engine.flushInk(true);
      }
      canvasPage(ctx, page, entry.objects ?? [], entry.options ?? undefined);
    }
  }
  async prime(t) {
    const e = this.entries.get(t.parentElement?.dataset.page);
    return !(
      !e ||
      this.closed ||
      (e.objects ||
        (e.loading ||
          this.load(e).catch((t) => {
            "AbortError" !== t.name && this.editor.report(t);
          }),
        await e.loading?.content),
      !t.isConnected || this.closed || !e.objects)
    );
  }
  retainInput(t) {
    const e = this.entries.get(t.parentElement?.dataset.page);
    if (this.closed || !e?.stage || t.parentElement !== e.stage) return () => {};
    this.pendingInput.set(e, (this.pendingInput.get(e) ?? 0) + 1);
    let i = false;
    return () => {
      if (i) return;
      i = true;
      const t = this.pendingInput.get(e) ?? 0;
      t > 1 ? this.pendingInput.set(e, t - 1) : this.pendingInput.delete(e);
    };
  }
  activate(t) {
    const e = this.entries.get(t.parentElement?.dataset.page);
    if (!e?.objects) return false;
    if (e === this.active) return true;
    const i = this.editor,
      s = this.active;
    return (
      s && s.stage && ((s.objects = i.engine.objects), (s.page = i.page), (s.options = i.engine.options)),
      (this.active = e),
      (i.page = e.page),
      i.engine.set(e.page, e.objects, e.options, e.stage),
      this.scheduleResolution(),
      i.updatePageStatus(),
      i.paintOptions(true),
      i.panel.querySelector(".thumb.active")?.classList.remove("active"),
      i.panel.querySelector('[data-jump="' + e.page.id + '"]')?.classList.add("active"),
      true
    );
  }
  scheduleResolution() {
    // Не перерисовываем весь лист прямо в pointerdown при смене страницы.
    clearTimeout(this.resolutionTimer);
    this.resolutionTimer = setTimeout(() => {
      if (this.closed) return;
      const engine = this.editor.engine;
      if (engine.active || engine.touches.size) return this.scheduleResolution();
      for (const entry of this.visible) this.paint(entry);
      engine.invalidate();
    }, 180);
  }
  async resetPages() {
    for (const t of this.visible) this.unmount(t);
    this.active = null;
    this.entries.clear();
    await this.prepare();
  }
  async show(t, e, i = false) {
    const s = await this.get(t);
    if (this.closed) return;
    this.switching = s;
    const n = this.editor;
    try {
      this.layout(n.engine.zoom);
      i && s.loading && (s.loading.abort.abort(), (s.loading = null));
      const t = i || !s.ready ? this.load(s, i) : null;
      if ((t && (t.catch(() => {}), await s.loading?.content), this.closed || !s.stage)) return;
      s === this.active
        ? ((n.page = s.page), n.engine.set(s.page, s.objects, s.options, s.stage))
        : this.activate(s.stage.lastElementChild);
      Math.abs(s.top - this.scroll.scrollTop) > 1 && (this.scroll.scrollTop = s.top);
      e && n.engine.highlight(e.x, e.y);
      n.readyForInk = true;
      await t;
    } finally {
      this.switching === s && (this.switching = null);
      this.closed || this.refresh();
    }
  }
  atEnd() {
    return this.scroll.scrollHeight - this.scroll.scrollTop - this.scroll.clientHeight < 3;
  }
  onScroll() {
    this.frame ||
      (this.frame = requestAnimationFrame(() => {
        if (((this.frame = 0), !this.pages?.length || this.closed)) return;
        this.refresh();
        const t = this.editor;
        if (
          !(
            t.loading ||
            t.engine.active ||
            t.engine.touches.size ||
            t.engine.rulerPointers?.size ||
            t.placement
          )
        ) {
          const t = this.viewEntry();
          t?.stage && t.objects && this.activate(t.stage.lastElementChild);
        }
        t.rememberPosition();
      }));
  }
  viewEntry() {
    return this.pages?.[this.indexAt(this.scroll.scrollTop + Math.min(110, this.scroll.clientHeight / 3))];
  }
  pan(t) {
    t > 0 && this.atEnd() && this.extend();
  }
  extend() {
    const t = this.editor;
    t.loading ||
      t.closing ||
      t.replaying ||
      t.failed ||
      t.engine.active ||
      performance.now() - (this.extendedAt ?? -5e3) < 1250 ||
      ((this.extendedAt = performance.now()), t.newPage(false).catch((e) => t.report(e)));
  }
  canCross(t) {
    return "stroke" === t.object?.type && !t.projected;
  }
  split(t, input = {}) {
    const e = this.active;
    if (!e) return null;
    // Только подтверждённые точки дописываются в конец. При изменении разметки
    // предыдущие пересечения непригодны даже при том же количестве точек.
    let cache = input.splitCache;
    if (
      !cache ||
      cache.page !== e ||
      cache.layout !== this.layoutVersion ||
      cache.points !== t.points ||
      cache.next > t.points.length
    ) {
      cache = input.splitCache = {
        page: e,
        layout: this.layoutVersion,
        points: t.points,
        next: 1,
        parts: [],
      };
    }
    const i = (t) => e.top + t[1] * e.scale,
      s = (t, s) => [
        Math.max(
          0,
          Math.min(t.page.width, ((s[0] - e.page.width / 2) * e.scale) / t.scale + t.page.width / 2),
        ),
        Math.max(0, Math.min(t.page.height, (i(s) - t.top) / t.scale)),
        ...s.slice(2),
      ],
      n = cache.parts,
      a = (t, e, i) => {
        const a = n.at(-1),
          o = s(t, e),
          r = s(t, i);
        a?.entry === t && distance(a.points.at(-1), o) < 0.01
          ? a.points.push(r)
          : n.push({ entry: t, points: [o, r] });
      };
    for (let e = cache.next; e < t.points.length; e++) {
      const s = t.points[e - 1],
        n = t.points[e],
        o = i(s),
        r = i(n),
        h = this.indexAt(o),
        l = this.indexAt(r),
        c = h <= l ? 1 : -1;
      for (let t = h; ; t += c) {
        const e = this.pages[t],
          i = e.top + e.height;
        if (Math.max(o, r) >= e.top && Math.min(o, r) <= i) {
          const t = (t) => {
              const e = (t - o) / (r - o || 1);
              return s.map((t, i) => t + ((n[i] ?? t) - t) * e);
            },
            h = Math.max(e.top, Math.min(o, r)),
            l = Math.min(i, Math.max(o, r));
          a(
            e,
            o <= r ? (h === o ? s : t(h)) : l === o ? s : t(l),
            o <= r ? (l === r ? n : t(l)) : h === r ? n : t(h),
          );
        }
        if (t === l) break;
      }
    }
    cache.next = t.points.length;
    return n;
  }
  clearPreview() {
    for (const t of this.previewed)
      t.stage?.lastElementChild.getContext("2d")?.clearRect(0, 0, t.page.width, t.page.height);
    this.previewed.clear();
  }
  preview(t) {
    this.clearPreview();
    const e = t.crossed && this.split(t.object, t);
    if (!e) return false;
    for (const part of e) {
      const { entry: i, points: s } = part;
      const e = i.stage?.lastElementChild.getContext("2d");
      e &&
        (drawObject(e, { ...t.object, points: s }, i.options, (part.render ??= {})),
        i !== this.active && this.previewed.add(i));
    }
    return true;
  }
  commit(t) {
    const e = t.crossed && this.split(t.object, t);
    return !!e?.length && (this.editor.addSpanning(t.object, e), true);
  }
  destroy() {
    this.closed = true;
    this.listeners.abort();
    cancelAnimationFrame(this.frame);
    clearTimeout(this.resolutionTimer);
    this.clearPreview();
    for (const t of this.visible) this.unmount(t);
    this.pendingInput.clear();
    this.active = null;
  }
}

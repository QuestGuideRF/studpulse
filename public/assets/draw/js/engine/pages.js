import { throwIfAborted as x } from "../core/binary.js?v=4";
import { canvasPage as A, drawObject as S } from "./render.js?v=122";
import { distance as P } from "./geometry.js?v=120";
export class PageStack {
  constructor(t) {
    (this.editor = t),
      (this.scroll = t.scroller),
      (this.wrap = this.scroll.querySelector(".stage-wrap")),
      this.wrap.replaceChildren(),
      this.wrap.classList.add("continuous-pages"),
      (this.entries = new Map()),
      (this.visible = new Set()),
      (this.previewed = new Set()),
      (this.pendingInput = new Map()),
      (this.listeners = new AbortController()),
      (this.constrained = (navigator.deviceMemory ?? (navigator.maxTouchPoints > 0 ? 2 : 4)) < 4),
      this.scroll.addEventListener("scroll", () => this.onScroll(), { signal: this.listeners.signal }),
      this.scroll.addEventListener(
        "wheel",
        (e) => {
          !e.ctrlKey && e.deltaY > 0 && !e.defaultPrevented && this.atEnd() && this.extend();
        },
        { signal: this.listeners.signal, passive: !0 },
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
  layout(t, e = !0) {
    if (this.closed) return;
    const s = Math.max(100, this.scroll.clientWidth - 38);
    let i = 18,
      n = s;
    this.pages = this.editor.book.pageIds.map((o) => this.entries.get(o)).filter(Boolean);
    for (const o of this.pages) {
      const a = this.editor.paperDrafts.get(o.page.id) ?? o.page;
      (o.scale = this.editor.engine.lockedScale ?? Math.min(1, s / a.width) * t),
        (o.top = i),
        (o.width = a.width * o.scale),
        (o.height = a.height * o.scale),
        (i += o.height),
        (n = Math.max(n, o.width));
    }
    (this.wrap.style.width = Math.ceil(n + 38) + "px"),
      (this.wrap.style.height = Math.ceil(i + 18) + "px"),
      this.refresh(e);
  }
  indexAt(t) {
    let e = 0,
      s = this.pages.length - 1;
    for (; e < s; ) {
      const i = Math.floor((e + s) / 2),
        n = this.pages[i];
      t >= n.top + n.height ? (e = i + 1) : (s = i);
    }
    return e;
  }
  refresh(t = !0) {
    if (!this.pages?.length) return;
    const e = this.scroll.scrollTop,
      s = this.indexAt(e),
      i = this.indexAt(e + this.scroll.clientHeight),
      n = e >= (this.lastScrollTop ?? e);
    this.lastScrollTop = e;
    const o = this.constrained || this.scroll.clientWidth < 520 || this.pages[s].page.pdf ? 1 : 2,
      a = new Set(this.pages.slice(Math.max(0, s - (n ? 1 : o)), i + (n ? o : 1) + 1));
    if (
      (this.active && this.pages.includes(this.active) && a.add(this.active),
      this.switching && a.add(this.switching),
      this.editor.engine.active)
    )
      for (const r of this.previewed) a.add(r);
    for (const entry of this.pendingInput.keys()) a.add(entry);
    for (const r of this.visible) a.has(r) || this.unmount(r);
    for (const r of a)
      this.mount(r),
        t && this.paint(r),
        r === this.switching ||
          r.ready ||
          r.loading ||
          this.load(r).catch((c) => {
            c?.name !== "AbortError" && this.editor.report(c);
          });
  }
  unmount(t) {
    if (!this.closed && this.pendingInput.has(t)) return;
    if (!this.editor.dirtyPages.has(t.page.id)) delete t.pendingInk;
    t.loading?.abort.abort(), (t.loading = null), t.options?.release?.();
    for (const e of t.stage.children) e.width = e.height = 1;
    t.stage.remove(),
      (t.stage = null),
      (t.objects = null),
      (t.options = null),
      (t.ready = !1),
      this.visible.delete(t);
  }
  mount(t) {
    if (!t.stage) {
      const e = document.createElement("div");
      (e.className = "page-stage"),
        (e.dataset.page = t.page.id),
        (e.innerHTML =
          '<canvas class="canvas-paper" aria-hidden="true"></canvas><canvas class="canvas-input" aria-label="Рукописная страница"></canvas>'),
        this.wrap.append(e),
        (t.stage = e),
        this.visible.add(t);
    }
    Object.assign(t.stage.style, { top: t.top + "px", width: t.width + "px", height: t.height + "px" });
  }
  async load(t, e = !1) {
    if (t.loading) return t.loading.promise;
    const s = new AbortController(),
      i = { abort: s };
    t.loading = i;
    const { signal: n } = s,
      o = this.editor,
      a = t.page.id;
    return (
      (i.promise = (async () => {
        // Share the object read with pointer input. Media may finish much later.
        const objects =
          o.drafts.get(a) ??
          (e ? null : t.objects) ??
          o.store
            .by("objects", "pageId", a)
            .then((rows) => rows.sort((left, right) => left.order - right.order));
        const [r, c] = await (i.content = Promise.all([
          o.paperDrafts.get(a) ?? (e ? o.store.get("pages", a) : t.page),
          objects,
        ]));
        x(n);
        t.page = r ?? t.page;
        t.objects = o.drafts.get(a) ?? c;
        if (t.pendingInk) {
          const objects = new Map(t.objects.map((object) => [object.id, object]));
          for (const object of t.pendingInk) objects.set(object.id, object);
          t.objects = [...objects.values()].sort((left, right) => left.order - right.order);
          if (o.dirtyPages.has(a)) o.drafts.set(a, t.objects);
          delete t.pendingInk;
        }
        (t.options ??= { images: new Map(), flags: o.settings.flags }), this.paint(t, !0);
        const h = t.page,
          l = t.options,
          d = await o.pageMedia(h, t.objects, this.constrained ? 1400 : 2100, n);
        if (n.aborted || t.page !== h || t.options !== l || !t.stage) return d.release(), void x(n);
        t.options.release?.(),
          (t.ready = !0),
          (t.options = { ...d, flags: o.settings.flags }),
          t === this.active ? ((o.engine.options = t.options), o.engine.redraw()) : this.paint(t, !0);
      })().finally(() => {
        t.loading === i && (t.loading = null);
      })),
      i.promise
    );
  }
  paint(t, e = !1) {
    if (!t.stage) return;
    const { page: s, scale: i } = t,
      n = Math.min(
        i * (devicePixelRatio || 1),
        2600 / Math.max(s.width, s.height),
        Math.sqrt((this.constrained ? 15e5 : 3e6) / (s.width * s.height)),
      );
    for (const o of t.stage.children) {
      const a = Math.max(1, Math.ceil(s.width * n)),
        r = Math.max(1, Math.ceil(s.height * n)),
        c = o.width !== a || o.height !== r;
      if (!c && !e) continue;
      c && ((o.width = a), (o.height = r));
      const h = o.classList.contains("canvas-input"),
        l = o.getContext("2d", h ? void 0 : { alpha: !1 });
      l.setTransform(a / s.width, 0, 0, r / s.height, 0, 0),
        h || A(l, s, t.objects ?? [], t.options ?? void 0);
    }
  }
  async prime(t) {
    const e = this.entries.get(t.parentElement?.dataset.page);
    if (!e || this.closed) return !1;
    if (!e.objects) {
      if (!e.loading)
        this.load(e).catch((error) => {
          if (error.name !== "AbortError") this.editor.report(error);
        });
      await e.loading?.content;
    }
    return !!(t.isConnected && !this.closed && e.objects);
  }
  retainInput(target) {
    const entry = this.entries.get(target.parentElement?.dataset.page);
    if (this.closed || !entry?.stage || target.parentElement !== entry.stage) return () => {};
    this.pendingInput.set(entry, (this.pendingInput.get(entry) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = this.pendingInput.get(entry) ?? 0;
      if (count > 1) this.pendingInput.set(entry, count - 1);
      else this.pendingInput.delete(entry);
    };
  }
  activate(t) {
    const e = this.entries.get(t.parentElement?.dataset.page);
    if (!e?.objects) return !1;
    if (e === this.active) return !0;
    const s = this.editor,
      i = this.active;
    return (
      i && i.stage && ((i.objects = s.engine.objects), (i.page = s.page), (i.options = s.engine.options)),
      (this.active = e),
      (s.page = e.page),
      s.engine.set(e.page, e.objects, e.options, e.stage),
      s.updatePageStatus(),
      s.paintOptions(!0),
      s.panel.querySelector(".thumb.active")?.classList.remove("active"),
      s.panel.querySelector('[data-jump="' + e.page.id + '"]')?.classList.add("active"),
      !0
    );
  }
  async show(t, e, s = !1) {
    const i = await this.get(t);
    if (!this.closed) {
      this.switching = i;
      try {
        if (
          (this.layout(this.editor.engine.zoom),
          this.mount(i),
          s && i.loading && (i.loading.abort.abort(), (i.loading = null)),
          (i.ready && !s) || (await this.load(i, s)),
          this.closed)
        )
          return;
        if (i === this.active) {
          const n = this.editor;
          (n.page = i.page),
            (n.engine.page = i.page),
            (n.engine.options = i.options),
            n.engine.setObjects(i.objects);
        } else this.activate(i.stage.lastElementChild);
        Math.abs(i.top - this.scroll.scrollTop) > 1 && (this.scroll.scrollTop = i.top),
          e && this.editor.engine.highlight(e.x, e.y);
      } finally {
        this.switching === i && (this.switching = null), this.closed || this.refresh();
      }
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
          const e = this.viewEntry();
          e?.stage && e.objects && this.activate(e.stage.lastElementChild);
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
      ((this.extendedAt = performance.now()), t.newPage(!1).catch((e) => t.report(e)));
  }
  canCross(t) {
    return t.object?.type === "stroke" && !t.projected;
  }
  split(t) {
    const e = this.active;
    if (!e) return null;
    const s = (a) => e.top + a[1] * e.scale,
      i = (a, r) => [
        Math.max(
          0,
          Math.min(a.page.width, ((r[0] - e.page.width / 2) * e.scale) / a.scale + a.page.width / 2),
        ),
        Math.max(0, Math.min(a.page.height, (s(r) - a.top) / a.scale)),
        ...r.slice(2),
      ],
      n = [],
      o = (a, r, c) => {
        const h = n.at(-1),
          l = i(a, r),
          d = i(a, c);
        h?.entry === a && P(h.points.at(-1), l) < 0.01
          ? h.points.push(d)
          : n.push({ entry: a, points: [l, d] });
      };
    for (let a = 1; a < t.points.length; a++) {
      const r = t.points[a - 1],
        c = t.points[a],
        h = s(r),
        l = s(c),
        d = this.indexAt(h),
        f = this.indexAt(l),
        v = d <= f ? 1 : -1;
      for (let g = d; ; g += v) {
        const p = this.pages[g],
          y = p.top + p.height;
        if (Math.max(h, l) >= p.top && Math.min(h, l) <= y) {
          const m = (M) => {
              const j = (M - h) / (l - h || 1);
              return r.map((b, E) => b + ((c[E] ?? b) - b) * j);
            },
            u = Math.max(p.top, Math.min(h, l)),
            w = Math.min(y, Math.max(h, l));
          o(
            p,
            h <= l ? (u === h ? r : m(u)) : w === h ? r : m(w),
            h <= l ? (w === l ? c : m(w)) : u === l ? c : m(u),
          );
        }
        if (g === f) break;
      }
    }
    return n;
  }
  clearPreview() {
    for (const t of this.previewed)
      t.stage?.lastElementChild.getContext("2d")?.clearRect(0, 0, t.page.width, t.page.height);
    this.previewed.clear();
  }
  preview(t) {
    this.clearPreview();
    const e = t.crossed && this.split(t.object);
    if (!e) return !1;
    for (const { entry: s, points: i } of e) {
      const n = s.stage?.lastElementChild.getContext("2d");
      n && (S(n, { ...t.object, points: i }, s.options), s !== this.active && this.previewed.add(s));
    }
    return !0;
  }
  commit(t) {
    const e = t.crossed && this.split(t.object);
    if (!e?.length) return false;
    this.editor.addSpanning(t.object, e);
    return true;
  }
  destroy() {
    (this.closed = !0), this.listeners.abort(), cancelAnimationFrame(this.frame), this.clearPreview();
    for (const t of this.visible) this.unmount(t);
    this.pendingInput.clear();
    this.active = null;
  }
}

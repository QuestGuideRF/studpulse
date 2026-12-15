import { PEN_TOOLS as z, clamp as y, inkStyle as q, now as C, uuid as B } from "../core/model.js?v=120";
import {
  about as S,
  bounds as w,
  box as f,
  distance as I,
  eraseStroke as T,
  inPolygon as L,
  inside as E,
  multiply as D,
  pointsOnPath as W,
  rectPoints as j,
  shapeOutline as O,
  SpatialIndex as H,
  transform as Y,
} from "./geometry.js?v=120";
import { canvasPage as F, drawObject as X } from "./render.js?v=122";
const P = new Set([...z, "marker", "shape"]),
  N = new Set(["stroke", "shape", "flag", "image", "text", "table"]),
  v = ({ minX: m, minY: t, maxX: e, maxY: a }, i) => ({ minX: m - i, minY: t - i, maxX: e + i, maxY: a + i }),
  Z = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330, 360],
  A = (m) => ((m % 360) + 360) % 360,
  K = (m) => {
    m = A(m);
    const t = Z.find((e) => Math.abs(e - m) <= 3);
    return A(t ?? m);
  };
export class Surface {
  zoom = 1;
  objects = [];
  selected = new Set();
  touches = new Map();
  ruler = { visible: !1, x: 0, y: 0, angle: 0 };
  rulerPositions = new Map();
  constructor(t, e) {
    (this.scroller = t),
      (this.stage = t.querySelector(".page-stage")),
      (this.paper = this.stage.querySelector(".canvas-paper")),
      (this.overlay = this.stage.querySelector(".canvas-input")),
      (this.base = this.paper.getContext("2d", { alpha: !1 })),
      (this.live = this.overlay.getContext("2d")),
      (this.callbacks = e),
      (this.tool = "pen"),
      (this.indexDirty = !0),
      (this.fit = this.fit.bind(this)),
      (this.resizer = new ResizeObserver(this.fit)),
      this.resizer.observe(t),
      (this.events = new AbortController());
    const a = this.events.signal;
    this.scroller.addEventListener(
      "pointerdown",
      (i) => {
        if (i.target.classList.contains("canvas-input")) {
          if (
            (i.preventDefault(),
            (this.lastPointerType = i.pointerType),
            this.active &&
              (this.active.id === i.pointerId ||
                (i.pointerType === "pen" && this.active.pointer === "touch")) &&
              this.endInput(),
            !this.active &&
              !this.touches.size &&
              !this.rulerPointers?.size &&
              (this.deferredInk || this.callbacks.activate?.(i.target) === !1))
          ) {
            if (!this.callbacks.blocked() && i.button === 0) this.deferInk(i);
            return;
          }
          this.pointerdown(i);
        }
      },
      { signal: a, passive: !1 },
    );
    for (const i of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"])
      window.addEventListener(
        i,
        (s) => {
          const r = this.deferredPointers?.get(s.pointerId);
          r
            ? (s.cancelable && s.preventDefault(),
              r.events.push(s),
              i !== "pointermove" && this.deferredPointers.delete(s.pointerId))
            : this[i](s);
        },
        { signal: a, passive: !1 },
      );
    const interrupt = () => this.endInput();
    window.addEventListener("blur", interrupt, { signal: a });
    window.addEventListener("pagehide", interrupt, { signal: a });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) interrupt();
      },
      { signal: a },
    );
    const moved = () => {
      if (this.active) this.active.rect = null;
    };
    t.addEventListener("scroll", moved, { signal: a, passive: true });
    window.addEventListener("resize", moved, { signal: a });
    t.addEventListener("wheel", (i) => this.wheel(i), { passive: !1, signal: a }),
      this.scroller.addEventListener(
        "dblclick",
        (i) => {
          if (
            this.lastPointerType !== "mouse" ||
            !i.target.classList.contains("canvas-input") ||
            this.callbacks.activate?.(i.target) === !1
          )
            return;
          const point = this.point(i);
          const s = this.objects.findLast(
            (object) => object.type !== "stroke" && object.type !== "shape" && E(point, v(w(object), 3)),
          );
          s && this.callbacks.edit(s);
        },
        { signal: a },
      );
  }
  endInput() {
    cancelAnimationFrame(this.flingFrame);
    if (this.deferredPointers?.size) {
      for (const [pointerId, pending] of this.deferredPointers) {
        pending.events.push({ type: "pointercancel", pointerId });
      }
      this.deferredPointers.clear();
    }
    const active = this.active;
    const ids = new Set([...this.touches.keys(), ...(this.rulerPointers?.keys() ?? [])]);
    this.touches.clear();
    this.gesture = null;
    this.rulerPointers?.clear();
    if (active) {
      ids.add(active.id);
      this.finish({ pointerId: active.id, pointerType: active.pointer }, true);
    }
    for (const id of ids) {
      if (this.overlay.hasPointerCapture?.(id)) this.overlay.releasePointerCapture(id);
    }
  }
  destroy() {
    this.events.abort(),
      this.resizer.disconnect(),
      cancelAnimationFrame(this.raf),
      cancelAnimationFrame(this.flingFrame),
      clearTimeout(this.zoomTimer);
  }
  set(t, e, a, i = this.stage) {
    if ((this.cancel(), clearTimeout(this.zoomTimer), this.page?.id !== t.id)) {
      const { visible: s, x: r, y: h, angle: o, rawAngle: n } = this.ruler;
      this.page && this.rulerPositions.set(this.page.id, { x: r, y: h, angle: o, rawAngle: n }),
        (this.ruler = {
          visible: s,
          ...(this.rulerPositions.get(t.id) ?? {
            x: 0.5 * t.width,
            y: 0.45 * t.height,
            angle: o,
            rawAngle: n,
          }),
        });
    }
    this.stage !== i &&
      (this.page && this.live.clearRect(0, 0, this.page.width, this.page.height),
      (this.stage = i),
      (this.paper = i.querySelector(".canvas-paper")),
      (this.overlay = i.querySelector(".canvas-input")),
      (this.base = this.paper.getContext("2d", { alpha: !1 })),
      (this.live = this.overlay.getContext("2d"))),
      (this.page = t),
      (this.previewBounds = null),
      (this.previewClean = !1),
      (this.objects = e),
      (this.options = a),
      this.selected.clear(),
      (this.indexDirty = !0),
      (this.index = null),
      this.invalidate();
    if (this.callbacks.pages) this.scale = this.callbacks.pages.active.scale;
    else {
      this.fit(true);
      this.scroller.scrollTo(0, 0);
    }
  }
  setObjects(objects, added, painted = false) {
    this.objects = objects;
    if (!painted && added?.length) {
      for (const object of added) {
        if (!this.indexDirty && N.has(object.type)) this.index.add(object);
        X(this.base, object, this.options);
      }
    } else if (!painted) {
      this.indexDirty = true;
      this.index = null;
      this.redraw();
    }
    this.invalidate();
  }
  replayTail(changes) {
    if (changes.length !== 1) return false;
    const { before, after } = changes[0];
    const last = this.objects.at(-1);
    if (!before && after && (!last || after.order > last.order)) {
      this.objects.push(after);
      this.setObjects(this.objects, [after]);
      return true;
    }
    if (after || !before || last?.id !== before.id || last.type !== "stroke") return false;
    this.objects.pop();
    if (!this.indexDirty) this.index.remove(last);
    this.repaintRegion(v(w(last), 3));
    this.invalidate();
    return true;
  }
  query(t) {
    return (
      this.indexDirty &&
        ((this.index = new H(this.objects.filter((e) => N.has(e.type)))), (this.indexDirty = !1)),
      this.index.query(t)
    );
  }
  fit(t = !1, e = !0) {
    if (this.active) this.active.rect = null;
    if (!this.page) return;
    if (this.callbacks.pages)
      return (
        this.callbacks.pages.layout(this.zoom, e),
        (this.scale = this.callbacks.pages.active?.scale ?? 1),
        void (e && (this.redraw(), this.invalidate()))
      );
    const { width: a, height: i } = this.page,
      s = Math.max(100, this.scroller.clientWidth - 38),
      r = this.scale;
    if (
      ((this.scale = this.lockedScale ?? Math.min(1, s / a) * this.zoom),
      (t !== !0 && Math.abs(this.scale - r) < 0.002) ||
        ((this.stage.style.width = Math.round(a * this.scale) + "px"),
        (this.stage.style.height = Math.round(i * this.scale) + "px"),
        !e))
    )
      return;
    const h = Math.min(this.scale * (devicePixelRatio || 1), 4096 / Math.max(a, i), Math.sqrt(1e7 / (a * i)));
    const width = Math.max(1, Math.ceil(a * h)),
      height = Math.max(1, Math.ceil(i * h));
    for (const canvas of [this.paper, this.overlay]) {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      canvas.getContext("2d").setTransform(width / a, 0, 0, height / i, 0, 0);
    }
    this.redraw(), this.invalidate();
  }
  zoomAt(t, e, a, i = !1) {
    if (!this.page || this.active || (this.lockedScale != null && !i)) return;
    const s = this.overlay.getBoundingClientRect(),
      r = (e - s.left) / s.width,
      h = (a - s.top) / s.height,
      o = this.zoom;
    (this.zoom = y(this.zoom * t, 0.45, 3.5)),
      this.lockedScale != null && (this.lockedScale *= this.zoom / o),
      this.fit(!0, !1),
      clearTimeout(this.zoomTimer),
      (this.zoomTimer = setTimeout(() => this.fit(!0), 145));
    const n = this.overlay.getBoundingClientRect();
    this.scroller.scrollBy(n.left + r * n.width - e, n.top + h * n.height - a),
      this.callbacks.zoom(this.zoom);
  }
  toggleZoomLock() {
    if (this.lockedScale != null) {
      const t = Math.min(1, Math.max(100, this.scroller.clientWidth - 38) / this.page.width);
      (this.zoom = y(this.lockedScale / t, 0.45, 3.5)), (this.lockedScale = null), this.fit(!0);
    } else this.lockedScale = this.scale;
    this.callbacks.zoom(this.zoom);
  }
  capture(t) {
    try {
      this.overlay.setPointerCapture(t);
    } catch {}
  }
  deferInk(t) {
    const e = t.target,
      a = { events: [], tool: this.tool, settings: structuredClone(this.callbacks.settings()) };
    // Retain synchronously, including time spent behind earlier queued strokes.
    const release = this.callbacks.pages.retainInput(e);
    (this.deferredPointers ??= new Map()), this.deferredPointers.set(t.pointerId, a);
    try {
      e.setPointerCapture(t.pointerId);
    } catch {}
    const pending = this.callbacks.pendingInputs;
    const task = (this.deferredInk ?? Promise.resolve())
      .then(async () => {
        const i = await this.callbacks.pages.prime(e);
        if (!(this.events.signal.aborted || !i || this.callbacks.blocked() || !this.callbacks.activate(e))) {
          if (this.deferredPointers.get(t.pointerId) === a) this.deferredPointers.delete(t.pointerId);
          const current = this.tool;
          try {
            this.tool = a.tool;
            this.pointerdown(t, a.settings);
          } finally {
            this.tool = current;
          }
          for (const s of a.events) this[s.type](s);
        }
      })
      .catch((i) => this.callbacks.report?.(i))
      .finally(() => {
        release();
        this.deferredPointers.get(t.pointerId) === a && this.deferredPointers.delete(t.pointerId);
        pending.delete(task);
        if (this.deferredInk === task) this.deferredInk = null;
      });
    pending.add(task);
    this.deferredInk = task;
  }
  wheel(t) {
    if (t.ctrlKey)
      return t.preventDefault(), void this.zoomAt(Math.exp(-t.deltaY / 330), t.clientX, t.clientY);
    const e = this.overlay.getBoundingClientRect();
    if (
      this.page &&
      t.clientX >= e.left &&
      t.clientX <= e.right &&
      t.clientY >= e.top &&
      t.clientY <= e.bottom &&
      this.onRuler(this.point(t))
    )
      return (
        t.preventDefault(),
        void this.rotateRuler((this.ruler.rawAngle ?? this.ruler.angle) + y(0.15 * t.deltaY, -12, 12))
      );
    if (this.callbacks.pages) return;
    const a = this.callbacks.settings().direction === "horizontal",
      i = (a && t.deltaX) || t.deltaY,
      s = this.scroller,
      r = a ? s.scrollWidth - s.clientWidth : s.scrollHeight - s.clientHeight,
      h = a ? s.scrollLeft : s.scrollTop;
    if (
      (a && !t.deltaX && r > 2 && (t.preventDefault(), (s.scrollLeft += i)),
      (i > 0 && h >= r - 2) || (i < 0 && h <= 1))
    ) {
      const o = performance.now();
      (o - (this.wheelTime ?? -1e3) > 700 || i * this.wheelDistance < 0) &&
        ((this.wheelDistance = 0), (this.wheelStart = o), (this.wheelEvents = 0)),
        (this.wheelDistance = (this.wheelDistance ?? 0) + i * (t.deltaMode === 1 ? 16 : 1)),
        (this.wheelEvents = (this.wheelEvents ?? 0) + 1),
        (this.wheelTime = o),
        this.wheelEvents >= 2 &&
          Math.abs(this.wheelDistance) > 150 &&
          o - this.wheelStart > 95 &&
          o - (this.lastFlip ?? -1e3) > 800 &&
          ((this.lastFlip = o), (this.wheelDistance = 0), this.callbacks.turn(Math.sign(i), !1));
    } else (this.wheelDistance = 0), (this.wheelTime = void 0);
  }
  redraw() {
    this.page && F(this.base, this.page, this.objects, this.options);
  }
  invalidate() {
    this.raf ||
      (this.raf = requestAnimationFrame(() => {
        (this.raf = 0), this.drawLive();
      }));
  }
  drawLive() {
    if (!this.page) return;
    const t = this.live,
      e = this.active,
      a = !this.ruler.visible && !this.selected.size && (!e || (e.object?.type === "stroke" && !e.crossed));
    if (a && this.previewBounds) {
      const { minX: i, minY: s, maxX: r, maxY: h } = this.previewBounds;
      t.clearRect(i, s, r - i, h - s);
    } else (!a || !this.previewClean) && t.clearRect(0, 0, this.page.width, this.page.height);
    if (
      ((this.previewBounds = a && e?.bounds ? v(e.bounds, (e.style?.width ?? 3) * 2 + 3) : null),
      (this.previewClean = a && !e),
      this.ruler.visible && this.drawRuler(),
      e?.object
        ? this.callbacks.pages?.preview(e) || X(t, e.object, this.options, e)
        : this.callbacks.pages?.clearPreview(),
      e?.tool === "lasso" && !e.drag && e.points.length > 1)
    ) {
      t.save(),
        (t.strokeStyle = "#4b75b3"),
        (t.fillStyle = "#4b75b31a"),
        (t.lineWidth = 1.5),
        t.setLineDash([5, 4]),
        t.beginPath();
      const i = e.mode === "free" ? e.points : j(f([e.points[0], e.points.at(-1)]));
      for (const [s, r] of i) t.lineTo(s, r);
      t.closePath(), t.fill(), t.stroke(), t.restore();
    }
    if (e?.tool === "eraser" && e.points.length) {
      const i = e.points.at(-1);
      t.beginPath(),
        t.arc(i[0], i[1], e.radius, 0, 2 * Math.PI),
        (t.strokeStyle = "#4b75b3"),
        (t.lineWidth = 1.2),
        t.stroke();
    }
    if (this.selected.size) {
      t.save(), (t.strokeStyle = "#4b75b3"), (t.lineWidth = 1.2), t.setLineDash([5, 3]);
      const i = e?.drag ? [e.points.at(-1)[0] - e.points[0][0], e.points.at(-1)[1] - e.points[0][1]] : [0, 0];
      for (const s of this.objects.filter((r) => this.selected.has(r.id))) {
        const { minX: r, minY: h, maxX: o, maxY: n } = w(s);
        t.strokeRect(r - 3 + i[0], h - 3 + i[1], o - r + 6, n - h + 6),
          e?.drag &&
            X(t, { ...s, matrix: D(S(0, 0, 1, 0, ...i), s.matrix ?? [1, 0, 0, 1, 0, 0]) }, this.options);
      }
      t.restore();
    }
  }
  drawRuler() {
    const { x: t, y: e, angle: a } = this.ruler,
      i = this.live;
    i.save(), i.translate(t, e), i.rotate((a * Math.PI) / 180);
    const s = Math.min(0.8 * this.page.width, 530),
      r = -s / 2;
    (i.fillStyle = "#e8c98bc4"),
      (i.strokeStyle = "#785b34"),
      (i.lineWidth = 1),
      i.fillRect(r, 0, s, 43),
      i.strokeRect(r, 0, s, 43),
      i.beginPath();
    for (let h = 0; h < s; h += 8) i.moveTo(r + h, 0), i.lineTo(r + h, h % 40 == 0 ? 13 : 7);
    i.stroke(),
      (i.fillStyle = "#533b1a"),
      (i.font = "14px Manrope, sans-serif"),
      (i.textAlign = "center"),
      i.fillText(Math.round(a) + "°", 0, 34),
      i.restore();
  }
  onRuler(t) {
    if (!this.ruler.visible) return !1;
    const { x: e, y: a, angle: i } = this.ruler,
      s = (i * Math.PI) / 180,
      r = t[0] - e,
      h = t[1] - a;
    return (
      Math.abs(r * Math.cos(s) + h * Math.sin(s)) <= Math.min(0.8 * this.page.width, 530) / 2 &&
      h * Math.cos(s) - r * Math.sin(s) >= 0 &&
      h * Math.cos(s) - r * Math.sin(s) <= 43
    );
  }
  rotateRuler(t) {
    (this.ruler.rawAngle = A(t)),
      (this.ruler.angle = K(t)),
      this.callbacks.rulerAngle?.(this.ruler.angle),
      this.invalidate();
  }
  moveRuler(t, e) {
    const [a, i] = t,
      [s, r] = e;
    if (i && r) {
      const h = Math.atan2(r[1] - s[1], r[0] - s[0]) - Math.atan2(i[1] - a[1], i[0] - a[0]),
        o = (a[0] + i[0]) / 2,
        n = (a[1] + i[1]) / 2,
        c = (s[0] + r[0]) / 2 - o,
        l = (s[1] + r[1]) / 2 - n;
      ([this.ruler.x, this.ruler.y] = Y([this.ruler.x, this.ruler.y], S(o, n, 1, (180 * h) / Math.PI, c, l))),
        this.rotateRuler((this.ruler.rawAngle ?? this.ruler.angle) + (180 * h) / Math.PI);
    } else (this.ruler.x += s[0] - a[0]), (this.ruler.y += s[1] - a[1]);
    (this.ruler.x = y(this.ruler.x, 0, this.page.width)),
      (this.ruler.y = y(this.ruler.y, 0, this.page.height)),
      this.invalidate();
  }
  point(t, e = this.overlay.getBoundingClientRect(), a = !1) {
    const i = ((t.clientX - e.left) * this.page.width) / e.width,
      s = ((t.clientY - e.top) * this.page.height) / e.height;
    let r = t.tiltX || 0,
      h = t.tiltY || 0;
    if (
      t.pointerType === "pen" &&
      !r &&
      !h &&
      Number.isFinite(t.altitudeAngle) &&
      Number.isFinite(t.azimuthAngle) &&
      t.altitudeAngle < Math.PI / 2
    ) {
      const o = Math.tan(t.altitudeAngle);
      (r = (180 / Math.PI) * Math.atan2(Math.cos(t.azimuthAngle), o)),
        (h = (180 / Math.PI) * Math.atan2(Math.sin(t.azimuthAngle), o));
    }
    return [
      y(i, 0, this.page.width),
      a ? s : y(s, 0, this.page.height),
      t.pointerType === "pen" && Number.isFinite(t.pressure) ? t.pressure : 0.5,
      r,
      h,
      Math.round(t.timeStamp),
    ];
  }
  snap(t, enabled = this.callbacks.settings().snap) {
    const e = this.page.spacing;
    return enabled && this.page.paper === "grid"
      ? [Math.round(t[0] / e) * e, Math.round(t[1] / e) * e, ...t.slice(2)]
      : t;
  }
  project(t, e) {
    const { x: a, y: i, angle: s, visible: r } = this.ruler;
    if (!r) return t;
    const h = (s * Math.PI) / 180,
      o = Math.cos(h),
      n = Math.sin(h),
      c = t[0] - a,
      l = t[1] - i;
    if (
      !e &&
      (Math.abs(l * o - c * n) > 22 ||
        Math.abs(c * o + l * n) > Math.min(0.8 * this.page.width, 530) / 2 + 12)
    )
      return t;
    const p = c * o + l * n;
    return [a + p * o, i + p * n, ...t.slice(2)];
  }
  pointerdown(t, i = this.callbacks.settings()) {
    if ((cancelAnimationFrame(this.flingFrame), !this.page || t.button !== 0 || this.callbacks.blocked()))
      return;
    const rect = this.overlay.getBoundingClientRect();
    const e = this.point(t, rect);
    if (t.pointerType !== "pen" && !this.active && !this.gesture && this.tool !== "place" && this.onRuler(e))
      return (
        (this.rulerPointers ??= new Map()),
        this.rulerPointers.set(t.pointerId, e),
        void this.capture(t.pointerId)
      );
    if (this.rulerPointers?.size) {
      if (t.pointerType !== "pen") return;
      this.rulerPointers.clear();
    }
    if (t.pointerType === "touch") {
      if (this.active?.pointer === "pen") return;
      if (
        (this.touches.set(t.pointerId, { x: t.clientX, y: t.clientY }),
        this.capture(t.pointerId),
        this.touches.size === 1 &&
          (this.gesture = { time: performance.now(), max: 1, moved: 0, dx: 0, dy: 0 }),
        this.touches.size > 1)
      )
        return (this.gesture.max = Math.max(this.gesture.max, this.touches.size)), void this.cancel();
      if (!i.finger && this.tool !== "place") return;
    } else if (t.pointerType === "pen") {
      this.touches.clear();
      this.gesture = null;
    }
    if (this.active) return;
    if (t.pointerType !== "touch") this.capture(t.pointerId);
    const a = e;
    if (this.tool === "place") return void this.callbacks.place(a);
    const s = {
        id: t.pointerId,
        pointer: t.pointerType,
        tool: this.tool,
        rect,
        points: [a],
        created: C(),
        snap: i.snap,
        scratch: i.scratch,
        autoPen: i.autoPen,
      };
    if (
      (this.tool === "eraser" &&
        ((s.radius = i.eraser.width / 2),
        (s.partial = i.eraser.kind === "partial"),
        (s.original = this.objects),
        this.erase(s, [a])),
      this.tool === "lasso" &&
        ((s.mode = this.callbacks.selection().mode),
        (s.drag = this.query(v(f([a]), 4)).some((r) => this.selected.has(r.id))),
        s.drag || (this.selected.clear(), this.callbacks.selectionChanged())),
      P.has(this.tool))
    ) {
      (s.stylus = { pressure: i.pressure, tilt: i.tilt }),
        this.applyStylus(a, s.stylus),
        (s.style = { ...i[i[this.tool] ? this.tool : q(this.tool)] });
      s.stabilize = [1, 0.76, 0.56, 0.42][s.style.stabilize] ?? 1;
      const r = this.tool === "pen" ? this.project(a, !1) : a;
      (s.projected = r !== a), (s.points = [r]), (s.bounds = f(s.points)), (s.object = this.objectFor(s));
    }
    (this.active = s), this.invalidate();
  }
  applyStylus(t, e) {
    e.pressure || (t[2] = 0.5), e.tilt || (t[3] = t[4] = 0);
  }
  objectFor(t) {
    const e = {
      type: "stroke",
      tool: z.has(t.tool) ? "pen" : t.tool,
      points: t.points,
      style: t.style,
      created: t.created,
    };
    if (z.has(t.tool) || t.tool === "marker")
      return t.projected
        ? { ...e, points: t.points.length === 1 ? t.points : [t.points[0], t.points.at(-1)] }
        : e;
    let a = this.snap(t.points[0], t.snap),
      i = this.snap(t.points.at(-1), t.snap);
    const s = t.style.kind;
    if (s === "circle" || s === "square") {
      const g = Math.max(Math.abs(i[0] - a[0]), Math.abs(i[1] - a[1]));
      i = [a[0] + (Math.sign(i[0] - a[0]) || 1) * g, a[1] + (Math.sign(i[1] - a[1]) || 1) * g];
    }
    const { minX: r, minY: h, maxX: o, maxY: n } = f([a, i]),
      c = (o - r) / 2,
      l = (n - h) / 2,
      p = r + c,
      b = h + l,
      d = {
        triangle: [
          [p, h],
          [o, n],
          [r, n],
        ],
        rhombus: [
          [p, h],
          [o, b],
          [p, n],
          [r, b],
        ],
        trapezoid: [
          [p - 0.55 * c, h],
          [p + 0.55 * c, h],
          [o, n],
          [r, n],
        ],
      };
    if (d[s]) return { ...e, type: "shape", kind: "polygon", points: d[s] };
    const u = { polygon: 5, pentagon: 5, hexagon: 6, star: 10 }[s];
    if (u) {
      const g = Array.from({ length: u }, (k, x) => {
        const M = (2 * x * Math.PI) / u - Math.PI / 2,
          R = s === "star" && x % 2 ? 0.42 : 1;
        return this.snap([p + c * R * Math.cos(M), b + l * R * Math.sin(M)], t.snap);
      });
      return { ...e, type: "shape", kind: "polygon", points: g };
    }
    return { ...e, type: "shape", kind: { circle: "ellipse", square: "rectangle" }[s] ?? s, points: [a, i] };
  }
  pointermove(t) {
    if (this.rulerPointers?.has(t.pointerId)) {
      const h = [...this.rulerPointers.values()];
      return (
        this.rulerPointers.set(t.pointerId, this.point(t)),
        void this.moveRuler(h, [...this.rulerPointers.values()])
      );
    }
    if (this.touches.has(t.pointerId) && this.gesture) {
      const h = this.touches.get(t.pointerId),
        o = this.touches.size >= 2 ? [...this.touches.values()] : null;
      this.touches.set(t.pointerId, { x: t.clientX, y: t.clientY });
      const n = this.gesture,
        c = t.clientX - h.x,
        l = t.clientY - h.y;
      (n.moved += Math.hypot(c, l)), (n.dx += c), (n.dy += l);
      const p = performance.now(),
        b = y(p - (n.lastMotion ?? p - 16), 8, 75);
      if (
        ((n.vx = 0.48 * (n.vx ?? 0) - (c / b) * 0.52),
        (n.vy = 0.48 * (n.vy ?? 0) - (l / b) * 0.52),
        (n.lastMotion = p),
        this.touches.size >= 2)
      ) {
        const [d, u] = [...this.touches.values()],
          [g, k] = o,
          x = Math.hypot(g.x - k.x, g.y - k.y),
          M = Math.hypot(d.x - u.x, d.y - u.y);
        x > 10 && Math.abs(M - x) > 1.1 && this.zoomAt(M / x, (d.x + u.x) / 2, (d.y + u.y) / 2);
      }
      if (!this.active) {
        const d = this.scroller,
          u = this.callbacks.settings().direction === "horizontal",
          g = u ? d.scrollLeft : d.scrollTop,
          k = u ? d.scrollWidth - d.clientWidth : d.scrollHeight - d.clientHeight;
        return (
          n.edge === void 0 && (n.edge = g <= 1 ? -1 : g >= k - 2 ? 1 : 0),
          k <= 2 && (n.edge = 2),
          d.scrollBy(-c / (this.touches.size || 1), -l / (this.touches.size || 1)),
          void (this.touches.size === 1 && n.max === 1 && this.callbacks.pages?.pan(-l))
        );
      }
    }
    const e = this.active;
    if (!e || e.id !== t.pointerId) return;
    t.cancelable && t.preventDefault();
    const coalesced = t.getCoalescedEvents?.();
    const i = (e.rect ??= this.overlay.getBoundingClientRect());
    const s = this.callbacks.pages?.canCross(e);
    const r = t.type === "pointerup";
    const length = coalesced?.length ?? 0;
    const count = length + (r || !length ? 1 : 0);
    const previousLength = e.points.length;
    for (let index = 0; index < count; index++) {
      const h = coalesced?.[index] ?? t;
      let o = this.point(h, i, s);
      const n = e.points.at(-1);
      r && h === t && h.pointerType === "pen" && h.pressure === 0 && (o[2] = n[2]),
        e.stylus && this.applyStylus(o, e.stylus),
        e.projected && (o = this.project(o, !0));
      const c = I(o, n);
      if (
        c < 0.05 ||
        (c < 0.18 && Math.abs(o[2] - n[2]) < 0.018 && Math.abs(o[3] - n[3]) < 2 && Math.abs(o[4] - n[4]) < 2)
      )
        continue;
      const l = e.stabilize ?? 1,
        p = r || e.projected ? 1 : l + (1 - l) * y((c * this.scale) / 25, 0, 0.62);
      P.has(e.tool) && ((o[0] = n[0] + (o[0] - n[0]) * p), (o[1] = n[1] + (o[1] - n[1]) * p)),
        s && (o[1] < 0 || o[1] > this.page.height) && (e.crossed = !0),
        e.points.push(o),
        e.bounds &&
          ((e.bounds.minX = Math.min(e.bounds.minX, o[0])),
          (e.bounds.minY = Math.min(e.bounds.minY, o[1])),
          (e.bounds.maxX = Math.max(e.bounds.maxX, o[0])),
          (e.bounds.maxY = Math.max(e.bounds.maxY, o[1])));
    }
    if (e.points.length === previousLength) return;
    if (e.tool === "eraser") {
      this.erase(e, e.points);
      e.points[0] = e.points.at(-1);
      e.points.length = 1;
    }
    if (e.tool === "shape" || e.projected) {
      e.points[1] = e.points.at(-1);
      e.points.length = 2;
      e.object = this.objectFor(e);
    }
    this.invalidate();
  }
  fling({ vx: t = 0, vy: e = 0 }) {
    const a = performance.now();
    let i = a;
    const s = (r) => {
      if (this.active || this.touches.size || r - a > 330) return;
      const h = Math.min(26, r - i),
        o = Math.exp(-h / 85);
      (i = r),
        (t *= o),
        (e *= o),
        Math.hypot(t, e) < 0.05 ||
          (this.scroller.scrollBy(t * h, e * h), (this.flingFrame = requestAnimationFrame(s)));
    };
    this.flingFrame = requestAnimationFrame(s);
  }
  pointerup(t) {
    this.finish(t, !1);
  }
  pointercancel(t) {
    this.finish(t, !0);
  }
  lostpointercapture(t) {
    this.overlay.hasPointerCapture?.(t.pointerId) ||
      ((this.active?.id === t.pointerId ||
        this.touches.has(t.pointerId) ||
        this.rulerPointers?.has(t.pointerId)) &&
        this.finish(t, !0));
  }
  finish(t, e) {
    if (this.rulerPointers?.delete(t.pointerId)) return;
    if (this.touches.delete(t.pointerId) && !this.touches.size && this.gesture) {
      const { max: i, moved: s, time: r, dx: h, dy: o, edge: n } = this.gesture;
      if (
        (!e &&
          i > 1 &&
          s < 20 &&
          performance.now() - r < 430 &&
          (i === 2 && this.callbacks.undo(), i === 3 && this.callbacks.redo()),
        !e && i === 1 && !this.active)
      ) {
        const c = this.callbacks.settings().direction === "horizontal",
          l = c ? h : o;
        !this.callbacks.pages &&
          Math.abs(l) > 94 &&
          Math.abs(l) > 1.4 * Math.abs(c ? o : h) &&
          (n === 2 || -Math.sign(l) === n) &&
          this.callbacks.turn(-Math.sign(l), !1);
      }
      !e &&
        i === 1 &&
        !this.active &&
        this.callbacks.pages &&
        s > 36 &&
        performance.now() - (this.gesture.lastMotion ?? 0) < 80 &&
        this.fling(this.gesture),
        (this.gesture = null);
    }
    const a = this.active;
    if (a && a.id === t.pointerId) {
      if (!e) this.pointermove(t);
      if (a.tool === "eraser") {
        const i = this.objects;
        return (
          (this.active = null),
          (this.objects = a.original),
          i !== a.original && this.callbacks.change(i, "Стирание", [...a.changes.values()]),
          a.autoPen && this.callbacks.previousTool(),
          void this.invalidate()
        );
      }
      if ((this.cancel(), !e || (P.has(a.tool) && (a.pointer === "pen" || a.points.length > 1)))) {
        if (a.tool === "lasso") this.select(a);
        else if (a.object) {
          if (
            this.callbacks.pages?.commit(a) ||
            (z.has(a.tool) && a.scratch && this.scratch(a.points)) ||
            (a.object.type === "shape" && I(a.points[0], a.points.at(-1)) < 2 && !a.normal)
          )
            return;
          this.callbacks.add(
            a.object,
            a.object.type === "shape"
              ? "Фигура"
              : a.tool === "marker"
                ? "Выделение маркером"
                : "Рукописный штрих",
          );
        }
      }
    }
  }
  cancel() {
    this.active?.original &&
      this.objects !== this.active.original &&
      ((this.objects = this.active.original), (this.indexDirty = !0), this.redraw()),
      (this.active = null),
      this.invalidate();
  }
  erase(t, e) {
    const a = this.query(v(f(e), t.radius)),
      i = new Map();
    for (const o of a)
      if (o.type !== "flag")
        if (o.type === "stroke") {
          const n = T(o, e, t.radius, t.partial);
          n[0] !== o && i.set(o.id, n);
        } else if (o.type === "shape") {
          const n = { ...o, type: "stroke", tool: "pen", points: O(o) },
            c = T(n, e, t.radius, t.partial);
          c[0] !== n && i.set(o.id, c);
        } else
          !t.partial &&
            W(e, Math.max(2, t.radius / 2)).some((n) => E(n, v(w(o), t.radius))) &&
            i.set(o.id, []);
    if (!i.size) return;
    const s = a.filter((o) => i.has(o.id)),
      r = v(f(s.flatMap((o) => j(w(o)))), 3);
    // Track only affected IDs. A split fragment can itself be erased in the
    // same gesture, in which case its creation and removal cancel each other.
    t.changes ??= new Map();
    for (const o of s) {
      const parts = i.get(o.id);
      const before = t.changes.has(o.id) ? t.changes.get(o.id).before : o;
      if (!parts.length && !before) t.changes.delete(o.id);
      else t.changes.set(o.id, { store: "objects", id: o.id, before, after: parts[0] ?? null });
      for (let k = 1; k < parts.length; k++) {
        const part = parts[k];
        t.changes.set(part.id, { store: "objects", id: part.id, before: null, after: part });
      }
      this.index.remove(o);
      for (const n of i.get(o.id)) this.index.add(n);
    }
    this.objects = this.objects.flatMap((o) => i.get(o.id) ?? [o]);
    this.repaintRegion(r);
  }
  repaintRegion(r) {
    const h = this.base;
    // Fractional clip edges blend the old ink or grid back into the new paper.
    const sx = this.paper.width / this.page.width,
      sy = this.paper.height / this.page.height;
    const left = Math.floor(r.minX * sx),
      top = Math.floor(r.minY * sy);
    const right = Math.ceil(r.maxX * sx),
      bottom = Math.ceil(r.maxY * sy);
    h.save(),
      h.resetTransform(),
      h.beginPath(),
      h.rect(left, top, right - left, bottom - top),
      h.clip(),
      h.setTransform(sx, 0, 0, sy, 0, 0),
      F(
        h,
        this.page,
        this.query(v(r, 2 / Math.min(sx, sy))).sort((o, n) => o.order - n.order),
        this.options,
      ),
      h.restore();
  }
  scratch(t) {
    if (t.length < 14) return !1;
    const e = f(t),
      a = e.maxX - e.minX,
      i = e.maxY - e.minY;
    if (a < 30 || i < 11) return !1;
    const s = a >= i ? 0 : 1;
    let r = 0,
      h = 0,
      o = 0,
      n = t[0];
    for (const l of t.slice(1)) {
      o += I(l, n);
      const p = l[s] - n[s];
      if (Math.abs(p) > 2) {
        const b = Math.sign(p);
        r && r !== b && h++, (r = b);
      }
      n = l;
    }
    if (h < 5 || o < 3.1 * Math.max(a, i)) return !1;
    const c = new Set(
      this.query(e)
        .filter((l) => l.type === "stroke" && T(l, t, 5, !1).length === 0)
        .map((l) => l.id),
    );
    return (
      !!c.size &&
      (this.callbacks.change(
        this.objects.filter((l) => !c.has(l.id)),
        "Зачёркивание",
      ),
      !0)
    );
  }
  select(t) {
    if (t.drag) {
      const s = t.points.at(-1),
        r = t.points[0];
      return void (I(r, s) > 1 && this.transformSelection(1, 0, s[0] - r[0], s[1] - r[1]));
    }
    const e = f(t.points),
      a = Math.abs(e.maxX - e.minX) + Math.abs(e.maxY - e.minY) < 8,
      i = this.callbacks.selection().filters;
    for (const s of this.query(v(e, a ? 5 : 0))) {
      const r = s.type === "stroke" ? (s.tool === "marker" ? "marker" : "pen") : s.type;
      if (i.has(r)) {
        if (
          t.mode === "free" &&
          !a &&
          !(s.points ?? j(w(s))).some((h) => L(s.points ? Y(h, s.matrix) : h, t.points))
        )
          continue;
        this.selected.add(s.id);
      }
    }
    this.callbacks.selectionChanged(), this.invalidate();
  }
  transformSelection(t, e, a = 0, i = 0) {
    const s = this.objects.filter((n) => this.selected.has(n.id)),
      r = f(s.flatMap((n) => j(w(n)))),
      h = S((r.minX + r.maxX) / 2, (r.minY + r.maxY) / 2, t, e, a, i),
      o = this.objects.map((n) => {
        if (!this.selected.has(n.id)) return n;
        if (n.type === "flag") {
          const [c, l] = Y([n.x, n.y], h);
          return { ...n, x: c, y: l };
        }
        return { ...n, matrix: D(h, n.matrix ?? [1, 0, 0, 1, 0, 0]) };
      });
    this.callbacks.change(o, "Преобразование выделения");
  }
  highlight(t, e) {
    this.stage.scrollIntoView({ block: "nearest", inline: "nearest" });
    const a = this.stage.getBoundingClientRect(),
      i = this.scroller.getBoundingClientRect();
    this.scroller.scrollBy(
      a.left - i.left + t * this.scale - i.width / 2,
      a.top - i.top + e * this.scale - 0.33 * i.height,
    );
  }
  attach(t) {
    const e = t.order ?? Math.max(Date.now(), (this.objects.at(-1)?.order ?? 0) + 1);
    return {
      ...t,
      id: t.id ?? B(),
      bookId: this.page.bookId,
      pageId: this.page.id,
      created: t.created ?? C(),
      order: e,
    };
  }
}

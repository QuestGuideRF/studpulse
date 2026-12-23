import { PEN_TOOLS, clamp, inkStyle, now, uuid } from "../core/model.js?v=121";
import {
  about,
  bounds,
  box,
  distance,
  eraseStroke,
  inPolygon,
  inside,
  multiply,
  pointsOnPath,
  rectPoints,
  shapeOutline,
  SpatialIndex,
  transform,
} from "./geometry.js?v=123";
import { canvasPage, drawObject } from "./render.js?v=126";
// Внутренний идентификатор для касания Pencil без соответствующего PointerEvent.
const touchPenId = -2;
const drawingTools = new Set([...PEN_TOOLS, "marker", "shape"]),
  indexedTypes = new Set(["stroke", "shape", "flag", "image", "text", "table"]),
  expandBounds = ({ minX: t, minY: e, maxX: i, maxY: s }, n) => ({
    minX: t - n,
    minY: e - n,
    maxX: i + n,
    maxY: s + n,
  }),
  rulerAngles = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330, 360],
  normalizeAngle = (t) => ((t % 360) + 360) % 360,
  snapAngle = (t) => {
    t = normalizeAngle(t);
    const e = rulerAngles.find((e) => Math.abs(e - t) <= 3);
    return normalizeAngle(e ?? t);
  };
export class Surface {
  zoom = 1;
  objects = [];
  selected = new Set();
  touches = new Map();
  ruler = { visible: false, x: 0, y: 0, angle: 0 };
  rulerPositions = new Map();
  constructor(t, e) {
    this.scroller = t;
    this.stage = t.querySelector(".page-stage");
    this.paper = this.stage.querySelector(".canvas-paper");
    this.overlay = this.stage.querySelector(".canvas-input");
    this.base = this.paper.getContext("2d", { alpha: false });
    this.live = this.overlay.getContext("2d");
    this.callbacks = e;
    this.tool = "pen";
    this.indexDirty = true;
    this.fit = this.fit.bind(this);
    this.resizer = new ResizeObserver(this.fit);
    this.resizer.observe(t);
    this.events = new AbortController();
    const i = this.events.signal;
    this.scroller.addEventListener("pointerdown", (t) => this.startInput(t), { signal: i, passive: false });
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
      t.addEventListener(type, (event) => this.stylusTouch(event), {
        signal: i,
        passive: type === "touchmove" || type === "touchcancel",
      });
    }
    const s = { signal: i, capture: true, passive: false };
    window.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "pen" && !event.target?.classList?.contains("canvas-input")) {
        this.cancelledPen = event.pointerId;
      }
    }, s);
    for (const t of ["pointermove", "pointerup", "pointercancel"])
      window.addEventListener(t, (t) => this.routeInput(t), s);
    window.addEventListener(
      "lostpointercapture",
      (t) => {
        const e = t.pointerId,
          i = this.deferredPointers?.get(e)?.target ?? (this.ownsPointer(e) ? this.overlay : null);
        i !== t.target || i.hasPointerCapture?.(e) || this.capture(e, i);
      },
      s,
    );
    window.addEventListener(
      "pointerout",
      (t) => {
        if (t.relatedTarget || "touch" === t.pointerType) return;
        const e = t.pointerId,
          i = this.deferredPointers?.get(e)?.target ?? this.overlay;
        i.hasPointerCapture?.(e) || this.interruptInput(e);
      },
      s,
    );
    const n = () => this.endInput();
    window.addEventListener("blur", n, { signal: i });
    window.addEventListener("pagehide", n, { signal: i });
    document.addEventListener(
      "visibilitychange",
      () => {
        document.hidden && n();
      },
      { signal: i },
    );
    const a = () => {
      this.inkRect = null;
      this.active && (this.active.rect = null);
    };
    t.addEventListener("scroll", a, { signal: i, passive: true });
    window.addEventListener("resize", a, { signal: i });
    t.addEventListener("wheel", (t) => this.wheel(t), { passive: false, signal: i });
    this.scroller.addEventListener(
      "dblclick",
      (t) => {
        if (
          "mouse" !== this.lastPointerType ||
          !t.target.classList.contains("canvas-input") ||
          false === this.callbacks.activate?.(t.target)
        )
          return;
        const e = this.point(t),
          i = this.objects.findLast(
            (t) => "stroke" !== t.type && "shape" !== t.type && inside(e, expandBounds(bounds(t), 3)),
          );
        i && this.callbacks.edit(i);
      },
      { signal: i },
    );
  }
  ownsPointer(t) {
    return this.active?.id === t || this.touches.has(t) || this.rulerPointers?.has(t);
  }
  interruptInput(t) {
    const e = this.deferredPointers?.get(t),
      i = { type: "pointercancel", pointerId: t };
    e ? (e.events.push(i), this.deferredPointers.delete(t)) : this.ownsPointer(t) && this.pointercancel(i);
  }
  // На iPad у одного контакта бывают оба потока событий. Предпочитаем
  // PointerEvent с замерами нажима, Touch используем при пропуске начала.
  stylusTouch(event) {
    for (const touch of event.changedTouches) {
      const start = event.type === "touchstart";
      const move = event.type === "touchmove";
      const target = touch.target;
      if (start) {
        if (!target?.classList?.contains("canvas-input")) continue;
        const pen = this.active?.pointer === "pen" && this.overlay === target
          ? this.active.id
          : this.deferredPen(target);
        // Не связываем ладонь с уже активным пером при отсутствии touchType.
        if (touch.touchType !== "stylus" &&
            (touch.touchType || pen == null || this.penContact || event.touches.length !== 1)) continue;
        this.penContact = { identifier: touch.identifier, id: pen ?? touchPenId };
      }
      const contact = this.penContact;
      if (!contact || touch.identifier !== contact.identifier) continue;

      // Подавляем распознавание двойного тапа только для одиночного пера.
      if ((start || event.type === "touchend") && event.cancelable && event.touches.length === (start ? 1 : 0)) {
        event.preventDefault();
      }
      if (!start && !move) this.penContact = null;
      const id = contact.id;
      if (id !== touchPenId && (start || move)) continue;
      if (!start && !this.ownsPointer(id) && !this.deferredPointers?.has(id)) continue;

      const sample = {
        type: start ? "pointerdown" : move ? "pointermove" : event.type === "touchend" ? "pointerup" : "pointercancel",
        pointerType: "pen",
        pointerId: id,
        isPrimary: true,
        target,
        button: move ? -1 : 0,
        buttons: start || move ? 1 : 0,
        clientX: touch.clientX,
        clientY: touch.clientY,
        pressure: start || move ? clamp(touch.force || 0.5, 0, 1) : 0,
        altitudeAngle: touch.altitudeAngle,
        azimuthAngle: touch.azimuthAngle,
        timeStamp: event.timeStamp,
      };
      if (start) {
        this.startInput(sample);
        // startInput может завершить предыдущее касание пальцем.
        this.penContact = contact;
      } else this.routeInput(sample);
    }
  }
  deferredPen(target) {
    if (!this.deferredPointers?.size) return;
    for (const [id, input] of this.deferredPointers) {
      if (input.pointerType === "pen" && input.target === target) return id;
    }
  }
  adoptPen(pointerId, target) {
    // touchstart опередил pointerdown. Сохраняем первую точку и привязываем
    // тот же штрих к реальному указателю, в том числе в очереди загрузки.
    const pending = this.deferredPointers?.get(touchPenId);
    if (pending?.target === target) {
      pending.sample.pointerId = pointerId;
      for (const sample of pending.events) sample.pointerId = pointerId;
      this.deferredPointers.delete(touchPenId);
      this.deferredPointers.set(pointerId, pending);
    } else if (this.active?.id === touchPenId && target === this.overlay) {
      this.active.id = pointerId;
    } else return false;
    this.penContact.id = pointerId;
    this.capture(pointerId, target);
    return true;
  }
  startInput(event) {
    const { target, pointerId, pointerType, isPrimary } = event;
    if (event.button !== 0 || !target.classList.contains("canvas-input")) return;
    if (event.cancelable) event.preventDefault();
    if (pointerType === "pen") {
      this.cancelledPen = null;
      if (pointerId !== touchPenId && this.penContact?.id === touchPenId && this.adoptPen(pointerId, target)) return;
      if (pointerId !== touchPenId) this.penContact = null;
    }
    this.lastPointerType = pointerType;

    // Один и тот же pointerId часто используется для всей серии штрихов.
    // Если браузер пропустил отпускание, сохраняем уже полученные точки.
    const pen = pointerType === "pen";
    if (this.active || this.touches.size || this.deferredPointers?.size) {
      const replaces = (id, type) =>
        id === pointerId ||
        (pen && (type === "touch" || (type === "pen" && isPrimary))) ||
        (pointerType === "touch" && type === "touch" && isPrimary);
      for (const [id, input] of this.deferredPointers ?? []) {
        if (replaces(id, input.pointerType)) this.interruptInput(id);
      }
      if (
        (this.active && replaces(this.active.id, this.active.pointer)) ||
        (this.touches.size && pointerType === "touch" && isPrimary)
      ) {
        this.endInput();
      }
    }

    if (this.callbacks.blocked()) {
      const ready = this.callbacks.inputReady?.(target);
      if (ready) this.deferInk(event, ready);
      return;
    }
    if (!this.active && !this.touches.size && !this.rulerPointers?.size) {
      // Запись в базу и отрисовка предыдущего штриха не блокируют pointerdown.
      if (this.deferredInk || (target !== this.overlay && this.callbacks.activate?.(target) === false)) {
        return this.deferInk(event);
      }
    }
    this.pointerdown(event);
  }
  routeInput(t) {
    if (t.pointerType === "pen") {
      if (t.type === "pointercancel") this.cancelledPen = t.pointerId;
      if (
        t.type === "pointermove" && t.pointerId !== touchPenId && t.pointerId !== this.cancelledPen &&
        t.buttons === 1 && t.pressure > 0 && !this.ownsPointer(t.pointerId) &&
        !this.deferredPointers?.has(t.pointerId) && drawingTools.has(this.tool) &&
        t.target?.classList?.contains("canvas-input") && this.scroller.contains(t.target)
      ) {
        if (this.penContact?.id === touchPenId) this.adoptPen(t.pointerId, t.target);
        else if (!this.active && !this.deferredPointers?.size) this.recoverPen(t);
      }
    }
    const pending = this.deferredPointers?.get(t.pointerId);
    if (!pending && !this.ownsPointer(t.pointerId)) return;
    if (t.type === "pointermove" && t.pointerType !== "touch" &&
        t.button === -1 && t.buttons === 0 && t.pressure === 0) {
      if (t.pointerType === "mouse") this.interruptInput(t.pointerId);
      return;
    }
    if (!pending) return this[t.type](t);
    if (t.cancelable) t.preventDefault();
    pending.events.push(this.inputSample(t, pending.target));
    if (t.type !== "pointermove") this.deferredPointers.delete(t.pointerId);
  }
  recoverPen(event) {
    // Восстанавливаем начало только по реальному замеру с нажимом.
    const first = event.getCoalescedEvents?.()?.find((point) => point.pressure > 0) ?? event;
    this.startInput({
      type: "pointerdown",
      pointerType: "pen",
      pointerId: event.pointerId,
      button: 0,
      isPrimary: event.isPrimary,
      target: event.target,
      clientX: first.clientX,
      clientY: first.clientY,
      pressure: first.pressure,
      tiltX: first.tiltX,
      tiltY: first.tiltY,
      altitudeAngle: first.altitudeAngle,
      azimuthAngle: first.azimuthAngle,
      timeStamp: first.timeStamp,
    });
  }
  endInput() {
    this.penContact = null;
    if (this.active?.pointer === "pen") this.cancelledPen = this.active.id;
    if (this.flingFrame) {
      cancelAnimationFrame(this.flingFrame);
      this.flingFrame = 0;
    }
    if (this.deferredPointers?.size) for (const t of this.deferredPointers.keys()) this.interruptInput(t);
    if (!this.active && !this.touches.size && !this.rulerPointers?.size && !this.gesture) return;
    const t = this.active,
      e = new Set([...this.touches.keys(), ...(this.rulerPointers?.keys() ?? [])]);
    this.touches.clear();
    this.gesture = null;
    this.rulerPointers?.clear();
    t && (e.add(t.id), this.finish({ pointerId: t.id, pointerType: t.pointer }, true));
    for (const t of e) this.overlay.hasPointerCapture?.(t) && this.overlay.releasePointerCapture(t);
  }
  destroy() {
    this.stopIndex();
    this.events.abort();
    cancelAnimationFrame(this.pinchFrame);
    for (const canvas of [this.paper, this.overlay]) if (canvas) canvas.width = canvas.height = 1;
    this.resizer.disconnect();
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.flingFrame);
    clearTimeout(this.zoomTimer);
  }
  set(t, e, i, s = this.stage) {
    this.inkRect = null;
    this.flushInk();
    if ((this.flushRepaint(), this.cancel(), clearTimeout(this.zoomTimer), this.page?.id !== t.id)) {
      const { visible: e, x: i, y: s, angle: n, rawAngle: a } = this.ruler;
      this.page && this.rulerPositions.set(this.page.id, { x: i, y: s, angle: n, rawAngle: a });
      this.ruler = {
        visible: e,
        ...(this.rulerPositions.get(t.id) ?? { x: 0.5 * t.width, y: 0.45 * t.height, angle: n, rawAngle: a }),
      };
    }
    this.stage !== s &&
      (this.page && this.live.clearRect(0, 0, this.page.width, this.page.height),
      (this.stage = s),
      (this.paper = s.querySelector(".canvas-paper")),
      (this.overlay = s.querySelector(".canvas-input")),
      (this.base = this.paper.getContext("2d", { alpha: false })),
      (this.live = this.overlay.getContext("2d")));
    this.page = t;
    this.previewBounds = null;
    this.previewClean = false;
    this.objects = e;
    this.options = i;
    this.selected.clear();
    this.resetIndex();
    this.invalidate();
    this.callbacks.pages
      ? (this.scale = this.callbacks.pages.active.scale)
      : (this.fit(true), this.scroller.scrollTo(0, 0));
  }
  // Страница и история получают штрих сразу. В кадр переносим только
  // добавление в пространственный индекс и рисование на основном холсте.
  inkPaint = [];

  queueStroke(object, input) {
    // У свободного штриха границы уже накоплены при вводе. При работе
    // с линейкой остаются только две точки, границы надо пересчитать.
    this.inkPaint.push({
      object,
      measured: input.projected ? undefined : input.bounds,
      preview: input.contour ? input : undefined,
    });
  }

  setObjects(objects, added, alreadyPainted = false) {
    this.objects = objects;
    if (!alreadyPainted && added?.length) {
      this.flushInk();
      for (const object of added) {
        if (!this.indexDirty && indexedTypes.has(object.type)) this.index.add(object);
        drawObject(this.base, object, this.options);
      }
    } else if (!alreadyPainted) {
      this.resetIndex();
      this.redraw();
    }
    this.invalidate();
  }

  flushInk(repainting = false) {
    if (!this.inkPaint.length) return;
    for (const { object, preview, measured } of this.inkPaint) {
      // Индекс мог достроиться в паузе между вводом и кадром.
      if (!this.indexDirty && !this.index.entries.has(object)) this.index.add(object, measured);
      if (!repainting) drawObject(this.base, object, this.options, preview);
    }
    this.inkPaint.length = 0;
  }
  replayTail(changes) {
    if (changes.length !== 1) return false;
    const { before, after } = changes[0];
    const last = this.objects.at(-1);
    if (!before && after && (!last || after.order > last.order)) {
      this.objects.push(after);
      if (after.type === "stroke") {
        this.inkPaint.push({ object: after });
        this.invalidate();
      } else {
        this.setObjects(this.objects, [after]);
      }
      return true;
    }
    if (after || !before || last?.id !== before.id || last.type !== "stroke") return false;

    this.objects.pop();
    const region = this.index?.entries.get(last);
    this.index?.remove(last);
    this.indexOffset = Math.min(this.indexOffset ?? 0, this.objects.length);
    // Если до кадра успели отменить штрих, на основном холсте его ещё нет.
    if (this.inkPaint.at(-1)?.object === last) this.inkPaint.pop();
    else this.queueRepaint(expandBounds(region ?? bounds(last), 3));
    this.invalidate();
    return true;
  }
  stopIndex() {
    null != this.indexTask &&
      ("function" == typeof cancelIdleCallback
        ? cancelIdleCallback(this.indexTask)
        : clearTimeout(this.indexTask),
      (this.indexTask = null));
  }
  resetIndex() {
    this.stopIndex();
    this.index = null;
    this.indexDirty = true;
    this.indexOffset = 0;
    if (this.objects.length < 128) return;

    const schedule = () => {
      this.indexTask =
        typeof requestIdleCallback === "function"
          ? requestIdleCallback(build, { timeout: 250 })
          : setTimeout(build, 16);
    };
    const build = (deadline) => {
      this.indexTask = null;
      if (!this.indexDirty || this.events.signal.aborted) return;
      // Во время письма оставляем больше времени на события пера.
      const budget = this.active || this.inkPaint.length ? 1 : 4;
      this.fillIndex(performance.now() + Math.min(budget, Math.max(1, deadline?.timeRemaining() ?? 3)));
      if (this.indexDirty) schedule();
    };
    schedule();
  }
  fillIndex(t = 1 / 0) {
    for (
      this.index ??= new SpatialIndex([]), this.indexOffset ??= 0;
      this.indexOffset < this.objects.length;

    ) {
      const e = this.objects[this.indexOffset++];
      if (
        (indexedTypes.has(e.type) && this.index.add(e),
        t !== 1 / 0 && !(this.indexOffset % 32) && performance.now() >= t)
      )
        return;
    }
    this.indexDirty = false;
  }
  query(area) {
    // Ластик и выделение могут прийти раньше кадра с последним штрихом.
    this.flushInk();
    if (this.indexDirty) {
      this.stopIndex();
      this.fillIndex();
    }
    return this.index.query(area);
  }
  fit(t = false, e = true) {
    this.inkRect = null;
    if ((this.active && (this.active.rect = null), !this.page)) return;
    if (this.callbacks.pages) {
      this.callbacks.pages.layout(this.zoom, e);
      this.scale = this.callbacks.pages.active?.scale ?? 1;
      return void (e && this.invalidate());
    }
    const { width: i, height: s } = this.page,
      n = Math.max(100, this.scroller.clientWidth - 38),
      a = this.scale;
    if (
      ((this.scale = this.lockedScale ?? Math.min(1, n / i) * this.zoom),
      (true !== t && Math.abs(this.scale - a) < 0.002) ||
        ((this.stage.style.width = Math.round(i * this.scale) + "px"),
        (this.stage.style.height = Math.round(s * this.scale) + "px"),
        !e))
    )
      return;
    const o = Math.min(
        this.scale * (devicePixelRatio || 1),
        4096 / Math.max(i, s),
        Math.sqrt(((navigator.deviceMemory ?? (navigator.maxTouchPoints ? 2 : 4)) < 4 ? 5e6 : 1e7) / (i * s)),
      ),
      r = Math.max(1, Math.ceil(i * o)),
      h = Math.max(1, Math.ceil(s * o));
    for (const t of [this.paper, this.overlay]) {
      t.width !== r && (t.width = r);
      t.height !== h && (t.height = h);
      t.getContext("2d").setTransform(r / i, 0, 0, h / s, 0, 0);
    }
    this.redraw();
    this.invalidate();
  }
  applyPinch() {
    cancelAnimationFrame(this.pinchFrame);
    this.pinchFrame = 0;
    const gesture = this.gesture;
    if (!gesture?.pinch || this.touches.size < 2) return;
    const { distance, x, y } = gesture.pinch;
    gesture.pinch = null;
    const scaling =
      gesture.distance > 10 &&
      distance > 10 &&
      Math.abs(distance - gesture.distance) > (gesture.scaled ? 0.1 : 1.1);
    const dx = gesture.centerX - x;
    const dy = gesture.centerY - y;
    const beforeX = this.scroller.scrollLeft;
    const beforeY = this.scroller.scrollTop;
    if (scaling && this.lockedScale == null) {
      this.zoomAt(distance / gesture.distance, x, y, false, gesture);
      gesture.distance = distance;
      gesture.scaled = true;
      gesture.centerX = x;
      gesture.centerY = y;
    } else {
      this.scroller.scrollBy(dx, dy);
      // Не теряем дробные перемещения, когда браузер округляет scrollLeft/Top.
      gesture.centerX = x + clamp(dx - (this.scroller.scrollLeft - beforeX), -0.5, 0.5);
      gesture.centerY = y + clamp(dy - (this.scroller.scrollTop - beforeY), -0.5, 0.5);
    }
  }
  zoomAt(t, e, i, s = false, gesture = null) {
    if (!this.page || this.active || (null != this.lockedScale && !s)) return;
    const n = this.overlay.getBoundingClientRect(),
      a = ((gesture?.centerX ?? e) - n.left) / n.width,
      o = ((gesture?.centerY ?? i) - n.top) / n.height,
      r = this.zoom;
    this.zoom = clamp(this.zoom * t, 0.45, 3.5);
    null != this.lockedScale && (this.lockedScale *= this.zoom / r);
    this.fit(true, false);
    clearTimeout(this.zoomTimer);
    this.zoomTimer = setTimeout(() => this.fit(true), 145);
    const h = this.overlay.getBoundingClientRect();
    this.scroller.scrollBy(h.left + a * h.width - e, h.top + o * h.height - i);
    this.callbacks.zoom(this.zoom);
  }
  toggleZoomLock() {
    if (null != this.lockedScale) {
      const t = Math.min(1, Math.max(100, this.scroller.clientWidth - 38) / this.page.width);
      this.zoom = clamp(this.lockedScale / t, 0.45, 3.5);
      this.lockedScale = null;
      this.fit(true);
    } else this.lockedScale = this.scale;
    this.callbacks.zoom(this.zoom);
  }
  capture(t, e = this.overlay) {
    if (t === touchPenId) return;
    try {
      e.setPointerCapture(t);
    } catch {}
  }
  inputSample(t, e) {
    const { type: i, pointerId: s, pointerType: n, button: a, clientX: o, clientY: r, pressure: h } = t,
      l = { type: i, pointerId: s, pointerType: n, button: a, clientX: o, clientY: r, pressure: h };
    if ("pointercancel" === i) return l;
    "pointerdown" === i && (l.created = now());
    const c = e.getBoundingClientRect(),
      p = this.callbacks.pages?.entries?.get(e.parentElement?.dataset.page),
      d = p?.page ?? this.page;
    l.pagePoint = this.point(t, c, true, d);
    l.inputScale = p?.scale ?? c.width / d.width;
    const u = t.getCoalescedEvents?.();
    u?.length && (l.samples = u.map((t) => ({ pagePoint: this.point(t, c, true, d) })));
    return l;
  }
  deferInk(event, ready) {
    const { target, pointerId, pointerType } = event;
    const pointers = (this.deferredPointers ??= new Map());
    const sample = this.inputSample(event, target);
    this.capture(pointerId, target);
    if (pointerType === "touch") {
      for (const input of pointers.values()) {
        if (input.target === target && input.pointerType === "touch") {
          input.events.push(sample);
          pointers.set(pointerId, input);
          return;
        }
      }
    }

    // Пока лист загружается, фиксируем координаты и настройки именно
    // текущего инструмента. Не копируем всю палитру и настройки редактора.
    const tool = this.tool;
    const settings = this.callbacks.settings();
    const { finger, snap, scratch, autoPen, pressure, tilt } = settings;
    const key = settings[tool] ? tool : inkStyle(tool);
    const input = {
      target,
      pointerType,
      tool,
      sample,
      events: [],
      settings: { finger, snap, scratch, autoPen, pressure, tilt, [key]: { ...settings[key] } },
    };
    pointers.set(pointerId, input);

    // Одна загрузка и одно удержание листа на последовательность штрихов.
    // При переходе на другой лист воспроизводим группы в порядке ввода.
    const previous = this.deferredInk;
    if (previous?.target === target) {
      previous.inputs.push(input);
      return;
    }
    const { pages, pendingInputs } = this.callbacks;
    const release = pages?.retainInput(target);
    const pageId = pages ? target.parentElement.dataset.page : this.page.id;
    const batch = { target, inputs: [input] };
    const replay = async () => {
      try {
        if (ready) await ready;
        if (
          this.events.signal.aborted ||
          !target.isConnected ||
          (pages ? target.parentElement.dataset.page !== pageId : this.page?.id !== pageId) ||
          (pages && !(await pages.prime(target))) ||
          this.callbacks.blocked() ||
          (pages && !this.callbacks.activate(target))
        )
          return;
        const tool = this.tool;
        try {
          for (const input of batch.inputs) {
            this.tool = input.tool;
            this.pointerdown(input.sample, input.settings);
            for (const sample of input.events) {
              if (sample.type === "pointerdown") this.pointerdown(sample, input.settings);
              else this[sample.type](sample);
            }
          }
        } finally {
          this.tool = tool;
        }
      } catch (error) {
        this.callbacks.report?.(error);
      } finally {
        // pointerId мог быть выдан повторно на другом листе.
        for (const [id, current] of pointers) {
          if (batch.inputs.includes(current)) pointers.delete(id);
        }
        release?.();
        pendingInputs.delete(batch.done);
        if (this.deferredInk === batch) this.deferredInk = null;
      }
    };
    batch.done = (previous?.done ?? Promise.resolve()).then(replay);
    pendingInputs.add(batch.done);
    this.deferredInk = batch;
  }
  wheel(t) {
    if (t.ctrlKey) {
      t.preventDefault();
      return void this.zoomAt(Math.exp(-t.deltaY / 330), t.clientX, t.clientY);
    }
    if (this.callbacks.pages && !this.ruler.visible) return;
    const e = this.overlay.getBoundingClientRect();
    if (
      this.page &&
      t.clientX >= e.left &&
      t.clientX <= e.right &&
      t.clientY >= e.top &&
      t.clientY <= e.bottom &&
      this.onRuler(this.point(t, e))
    ) {
      t.preventDefault();
      return void this.rotateRuler(
        (this.ruler.rawAngle ?? this.ruler.angle) + clamp(0.15 * t.deltaY, -12, 12),
      );
    }
    if (this.callbacks.pages) return;
    const i = "horizontal" === this.callbacks.settings().direction,
      s = (i && t.deltaX) || t.deltaY,
      n = this.scroller,
      a = i ? n.scrollWidth - n.clientWidth : n.scrollHeight - n.clientHeight,
      o = i ? n.scrollLeft : n.scrollTop;
    if (
      (i && !t.deltaX && a > 2 && (t.preventDefault(), (n.scrollLeft += s)),
      (s > 0 && o >= a - 2) || (s < 0 && o <= 1))
    ) {
      const e = performance.now();
      (e - (this.wheelTime ?? -1e3) > 700 || s * this.wheelDistance < 0) &&
        ((this.wheelDistance = 0), (this.wheelStart = e), (this.wheelEvents = 0));
      this.wheelDistance = (this.wheelDistance ?? 0) + s * (1 === t.deltaMode ? 16 : 1);
      this.wheelEvents = (this.wheelEvents ?? 0) + 1;
      this.wheelTime = e;
      this.wheelEvents >= 2 &&
        Math.abs(this.wheelDistance) > 150 &&
        e - this.wheelStart > 95 &&
        e - (this.lastFlip ?? -1e3) > 800 &&
        ((this.lastFlip = e), (this.wheelDistance = 0), this.callbacks.turn(Math.sign(s), false));
    } else {
      this.wheelDistance = 0;
      this.wheelTime = void 0;
    }
  }
  redraw() {
    this.flushInk(true);
    this.repaintArea = null;
    if (this.page) canvasPage(this.base, this.page, this.objects, this.options);
  }

  invalidate() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.drawLive();
    });
  }
  previewPen(input) {
    // У короткой черты иногда есть только начало и конец. Показываем
    // первые точки на верхнем холсте до следующего кадра, без работы с БД.
    if (
      input.pointer === "pen" && input.object?.type === "stroke" &&
      input.points.length <= 8 && !input.crossed && !this.raf &&
      !this.inkPaint.length && !this.repaintArea && !this.ruler.visible &&
      !this.selected.size && (this.previewClean || this.previewBounds)
    ) {
      this.drawLive();
    } else {
      this.invalidate();
    }
  }

  drawPreview(ctx, input) {
    if (this.callbacks.pages?.preview(input)) return;
    const tail = input.previewTail;
    if (!tail) return drawObject(ctx, input.object, this.options, input);
    // Временная точка существует лишь внутри синхронного вызова Canvas.
    input.points.push(tail);
    try {
      drawObject(ctx, input.object, this.options, input);
    } finally {
      input.points.pop();
    }
  }
  drawLive() {
    this.inkRect = null;
    this.flushInk();
    this.flushRepaint();
    if (!this.page) return;
    const t = this.live,
      e = this.active,
      i = !(this.ruler.visible || this.selected.size || (e && ("stroke" !== e.object?.type || e.crossed)));
    if (i && this.previewBounds) {
      const { minX: e, minY: i, maxX: s, maxY: n } = this.previewBounds;
      t.clearRect(e, i, s - e, n - i);
    } else (!i || !this.previewClean) && t.clearRect(0, 0, this.page.width, this.page.height);
    this.previewBounds = null;
    if (i && e?.bounds) {
      const margin = 2 * (e.style?.width ?? 3) + 3;
      const area = expandBounds(e.bounds, margin);
      if (e.previewTail) {
        const [x, y] = e.previewTail;
        area.minX = Math.min(area.minX, x - margin);
        area.maxX = Math.max(area.maxX, x + margin);
        area.minY = Math.min(area.minY, y - margin);
        area.maxY = Math.max(area.maxY, y + margin);
      }
      this.previewBounds = area;
    }
    if (
      ((this.previewClean = i && !e),
      this.ruler.visible && this.drawRuler(),
      e?.object ? this.drawPreview(t, e) : this.callbacks.pages?.clearPreview(),
      "lasso" === e?.tool && !e.drag && e.points.length > 1)
    ) {
      t.save();
      t.strokeStyle = "#4b75b3";
      t.fillStyle = "#4b75b31a";
      t.lineWidth = 1.5;
      t.setLineDash([5, 4]);
      t.beginPath();
      const i = "free" === e.mode ? e.points : rectPoints(box([e.points[0], e.points.at(-1)]));
      for (const [e, s] of i) t.lineTo(e, s);
      t.closePath();
      t.fill();
      t.stroke();
      t.restore();
    }
    if ("eraser" === e?.tool && e.points.length) {
      const i = e.points.at(-1);
      t.beginPath();
      t.arc(i[0], i[1], e.radius, 0, 2 * Math.PI);
      t.strokeStyle = "#4b75b3";
      t.lineWidth = 1.2;
      t.stroke();
    }
    if (this.selected.size) {
      t.save();
      t.strokeStyle = "#4b75b3";
      t.lineWidth = 1.2;
      t.setLineDash([5, 3]);
      const i = e?.drag ? [e.points.at(-1)[0] - e.points[0][0], e.points.at(-1)[1] - e.points[0][1]] : [0, 0];
      for (const s of this.objects.filter((t) => this.selected.has(t.id))) {
        const { minX: n, minY: a, maxX: o, maxY: r } = bounds(s);
        t.strokeRect(n - 3 + i[0], a - 3 + i[1], o - n + 6, r - a + 6);
        e?.drag &&
          drawObject(
            t,
            { ...s, matrix: multiply(about(0, 0, 1, 0, ...i), s.matrix ?? [1, 0, 0, 1, 0, 0]) },
            this.options,
          );
      }
      t.restore();
    }
  }
  drawRuler() {
    const { x: t, y: e, angle: i } = this.ruler,
      s = this.live;
    s.save();
    s.translate(t, e);
    s.rotate((i * Math.PI) / 180);
    const n = Math.min(0.8 * this.page.width, 530),
      a = -n / 2;
    s.fillStyle = "#e8c98bc4";
    s.strokeStyle = "#785b34";
    s.lineWidth = 1;
    s.fillRect(a, 0, n, 43);
    s.strokeRect(a, 0, n, 43);
    s.beginPath();
    for (let t = 0; t < n; t += 8) {
      s.moveTo(a + t, 0);
      s.lineTo(a + t, t % 40 == 0 ? 13 : 7);
    }
    s.stroke();
    s.fillStyle = "#533b1a";
    s.font = "14px Manrope, sans-serif";
    s.textAlign = "center";
    s.fillText(Math.round(i) + "°", 0, 34);
    s.restore();
  }
  onRuler(t) {
    if (!this.ruler.visible) return false;
    const { x: e, y: i, angle: s } = this.ruler,
      n = (s * Math.PI) / 180,
      a = t[0] - e,
      o = t[1] - i;
    return (
      Math.abs(a * Math.cos(n) + o * Math.sin(n)) <= Math.min(0.8 * this.page.width, 530) / 2 &&
      o * Math.cos(n) - a * Math.sin(n) >= 0 &&
      o * Math.cos(n) - a * Math.sin(n) <= 43
    );
  }
  rotateRuler(t) {
    this.ruler.rawAngle = normalizeAngle(t);
    this.ruler.angle = snapAngle(t);
    this.callbacks.rulerAngle?.(this.ruler.angle);
    this.invalidate();
  }
  moveRuler(t, e) {
    const [i, s] = t,
      [n, a] = e;
    if (s && a) {
      const t = Math.atan2(a[1] - n[1], a[0] - n[0]) - Math.atan2(s[1] - i[1], s[0] - i[0]),
        e = (i[0] + s[0]) / 2,
        o = (i[1] + s[1]) / 2,
        r = (n[0] + a[0]) / 2 - e,
        h = (n[1] + a[1]) / 2 - o;
      [this.ruler.x, this.ruler.y] = transform(
        [this.ruler.x, this.ruler.y],
        about(e, o, 1, (180 * t) / Math.PI, r, h),
      );
      this.rotateRuler((this.ruler.rawAngle ?? this.ruler.angle) + (180 * t) / Math.PI);
    } else {
      this.ruler.x += n[0] - i[0];
      this.ruler.y += n[1] - i[1];
    }
    this.ruler.x = clamp(this.ruler.x, 0, this.page.width);
    this.ruler.y = clamp(this.ruler.y, 0, this.page.height);
    this.invalidate();
  }
  point(t, e, i = false, s = this.page) {
    if (t.pagePoint) {
      const e = t.pagePoint;
      i || (e[1] = clamp(e[1], 0, s.height));
      return e;
    }
    e ??= this.overlay.getBoundingClientRect();
    const n = ((t.clientX - e.left) * s.width) / e.width,
      a = ((t.clientY - e.top) * s.height) / e.height;
    let o = t.tiltX || 0,
      r = t.tiltY || 0;
    if (
      "pen" === t.pointerType &&
      !o &&
      !r &&
      Number.isFinite(t.altitudeAngle) &&
      Number.isFinite(t.azimuthAngle) &&
      t.altitudeAngle < Math.PI / 2
    ) {
      const e = Math.tan(t.altitudeAngle);
      o = (180 / Math.PI) * Math.atan2(Math.cos(t.azimuthAngle), e);
      r = (180 / Math.PI) * Math.atan2(Math.sin(t.azimuthAngle), e);
    }
    return [
      clamp(n, 0, s.width),
      i ? a : clamp(a, 0, s.height),
      "pen" === t.pointerType && Number.isFinite(t.pressure) ? t.pressure : 0.5,
      o,
      r,
      Math.round(t.timeStamp),
    ];
  }
  snap(t, e = this.callbacks.settings().snap) {
    const i = this.page.spacing;
    return e && "grid" === this.page.paper
      ? [Math.round(t[0] / i) * i, Math.round(t[1] / i) * i, ...t.slice(2)]
      : t;
  }
  project(t, e) {
    const { x: i, y: s, angle: n, visible: a } = this.ruler;
    if (!a) return t;
    const o = (n * Math.PI) / 180,
      r = Math.cos(o),
      h = Math.sin(o),
      l = t[0] - i,
      c = t[1] - s;
    if (
      !e &&
      (Math.abs(c * r - l * h) > 22 ||
        Math.abs(l * r + c * h) > Math.min(0.8 * this.page.width, 530) / 2 + 12)
    )
      return t;
    const p = l * r + c * h;
    return [i + p * r, s + p * h, ...t.slice(2)];
  }
  pointerdown(event, settings = this.callbacks.settings()) {
    if (!this.page || event.button !== 0) return;
    if (this.flingFrame) {
      cancelAnimationFrame(this.flingFrame);
      this.flingFrame = 0;
    }
    const { pointerId, pointerType } = event;
    const pen = pointerType === "pen";
    if (pen) {
      this.rulerPointers?.clear();
      this.touches.clear();
      this.gesture = null;
    } else if (this.active?.pointer === "pen" && pointerType === "touch") {
      return;
    }

    // При нескольких касаниях в одном кадре геометрия холста не меняется.
    // Прокрутка, смена страницы и масштаба сбрасывают её досрочно.
    const rect = event.pagePoint
      ? null
      : pen && drawingTools.has(this.tool)
        ? (this.inkRect ??= this.overlay.getBoundingClientRect())
        : this.overlay.getBoundingClientRect();
    const point = this.point(event, rect);

    if (!pen && !this.active && !this.gesture && this.tool !== "place" && this.onRuler(point)) {
      (this.rulerPointers ??= new Map()).set(pointerId, point);
      if (!event.pagePoint) this.capture(pointerId);
      return;
    }
    if (!pen && this.rulerPointers?.size) return;
    if (pointerType === "touch") {
      this.touches.set(pointerId, { x: event.clientX, y: event.clientY });
      if (!event.pagePoint) this.capture(pointerId);
      if (this.touches.size === 1) {
        this.gesture = { time: performance.now(), max: 1, moved: 0, dx: 0, dy: 0 };
      } else {
        this.gesture.distance = null;
        this.gesture.pinch = null;
        this.gesture.max = Math.max(this.gesture.max, this.touches.size);
        return this.cancel();
      }
      if (!settings.finger && this.tool !== "place") return;
    }
    if (this.active) return;
    if (pointerType !== "touch" && !event.pagePoint) this.capture(pointerId);
    if (this.tool === "place") return this.callbacks.place(point);

    const input = {
      id: pointerId,
      pointer: pointerType,
      tool: this.tool,
      rect,
      points: [point],
      created: event.created ?? now(),
      snap: settings.snap,
      scratch: settings.scratch,
      autoPen: settings.autoPen,
    };
    if (drawingTools.has(this.tool)) {
      this.callbacks.inkStarted?.();
      input.stylus = { pressure: settings.pressure, tilt: settings.tilt };
      this.applyStylus(point, input.stylus);
      input.style = { ...(settings[this.tool] ?? settings[inkStyle(this.tool)]) };
      input.stabilize = [1, 0.84, 0.67, 0.5][input.style.stabilize] ?? 1;
      const first = this.tool === "pen" && this.ruler.visible ? this.project(point, false) : point;
      input.projected = first !== point;
      input.points[0] = first;
      input.bounds = { minX: first[0], maxX: first[0], minY: first[1], maxY: first[1] };
      input.object = this.objectFor(input);
    } else if (this.tool === "eraser") {
      input.radius = settings.eraser.width / 2;
      input.partial = settings.eraser.kind === "partial";
      input.original = this.objects;
      this.erase(input, input.points);
    } else if (this.tool === "lasso") {
      input.mode = this.callbacks.selection().mode;
      input.drag = this.query(expandBounds(box(input.points), 4)).some((obj) => this.selected.has(obj.id));
      if (!input.drag) {
        this.selected.clear();
        this.callbacks.selectionChanged();
      }
    }
    this.active = input;
    if (event.pagePoint) this.invalidate();
    else this.previewPen(input);
  }
  applyStylus(t, e) {
    e.pressure || (t[2] = 0.5);
    e.tilt || (t[3] = t[4] = 0);
  }
  objectFor(t) {
    const e = {
      type: "stroke",
      tool: PEN_TOOLS.has(t.tool) ? "pen" : t.tool,
      points: t.points,
      style: t.style,
      created: t.created,
    };
    if (PEN_TOOLS.has(t.tool) || "marker" === t.tool)
      return t.projected
        ? { ...e, points: 1 === t.points.length ? t.points : [t.points[0], t.points.at(-1)] }
        : e;
    let i = this.snap(t.points[0], t.snap),
      s = this.snap(t.points.at(-1), t.snap);
    const n = t.style.kind;
    if ("circle" === n || "square" === n) {
      const t = Math.max(Math.abs(s[0] - i[0]), Math.abs(s[1] - i[1]));
      s = [i[0] + (Math.sign(s[0] - i[0]) || 1) * t, i[1] + (Math.sign(s[1] - i[1]) || 1) * t];
    }
    const { minX: a, minY: o, maxX: r, maxY: h } = box([i, s]),
      l = (r - a) / 2,
      c = (h - o) / 2,
      p = a + l,
      d = o + c,
      u = {
        triangle: [
          [p, o],
          [r, h],
          [a, h],
        ],
        rhombus: [
          [p, o],
          [r, d],
          [p, h],
          [a, d],
        ],
        trapezoid: [
          [p - 0.55 * l, o],
          [p + 0.55 * l, o],
          [r, h],
          [a, h],
        ],
      };
    if (u[n]) return { ...e, type: "shape", kind: "polygon", points: u[n] };
    const g = { polygon: 5, pentagon: 5, hexagon: 6, star: 10 }[n];
    if (g) {
      const i = Array.from({ length: g }, (e, i) => {
        const s = (2 * i * Math.PI) / g - Math.PI / 2,
          a = "star" === n && i % 2 ? 0.42 : 1;
        return this.snap([p + l * a * Math.cos(s), d + c * a * Math.sin(s)], t.snap);
      });
      return { ...e, type: "shape", kind: "polygon", points: i };
    }
    return { ...e, type: "shape", kind: { circle: "ellipse", square: "rectangle" }[n] ?? n, points: [i, s] };
  }
  pointermove(t) {
    if (this.rulerPointers?.has(t.pointerId)) {
      const e = [...this.rulerPointers.values()];
      this.rulerPointers.set(t.pointerId, this.point(t));
      return void this.moveRuler(e, [...this.rulerPointers.values()]);
    }
    if (this.touches.has(t.pointerId) && this.gesture) {
      const e = this.touches.get(t.pointerId),
        i = this.touches.size >= 2 && !(this.gesture.distance > 10) ? [...this.touches.values()] : null;
      this.touches.set(t.pointerId, { x: t.clientX, y: t.clientY });
      const s = this.gesture,
        n = t.clientX - e.x,
        a = t.clientY - e.y;
      s.moved += Math.hypot(n, a);
      s.dx += n;
      s.dy += a;
      const o = performance.now(),
        r = clamp(o - (s.lastMotion ?? o - 16), 8, 75);
      if (
        ((s.vx = 0.48 * (s.vx ?? 0) - (n / r) * 0.52),
        (s.vy = 0.48 * (s.vy ?? 0) - (a / r) * 0.52),
        (s.lastMotion = o),
        this.touches.size >= 2)
      ) {
        const [first, second] = this.touches.values();
        const distance = Math.hypot(first.x - second.x, first.y - second.y);
        if (!s.distance || s.distance <= 10) {
          const [left, right] = i;
          s.distance = Math.hypot(left.x - right.x, left.y - right.y) || distance;
          s.centerX = (left.x + right.x) / 2;
          s.centerY = (left.y + right.y) / 2;
        }
        s.pinch = { distance, x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
        if (!this.pinchFrame) this.pinchFrame = requestAnimationFrame(() => this.applyPinch());
        return;
      }
      if (!this.active) {
        const t = this.scroller,
          e = "horizontal" === this.callbacks.settings().direction,
          i = e ? t.scrollLeft : t.scrollTop,
          o = e ? t.scrollWidth - t.clientWidth : t.scrollHeight - t.clientHeight;
        void 0 === s.edge && (s.edge = i <= 1 ? -1 : i >= o - 2 ? 1 : 0);
        o <= 2 && (s.edge = 2);
        t.scrollBy(-n / (this.touches.size || 1), -a / (this.touches.size || 1));
        return void (1 === this.touches.size && 1 === s.max && this.callbacks.pages?.pan(-a));
      }
    }
    const e = this.active;
    if (!e || e.id !== t.pointerId) return;
    t.cancelable && t.preventDefault();
    const samples = t.samples ?? t.getCoalescedEvents?.();
    const rect = t.pagePoint ? null : (e.rect ??= this.overlay.getBoundingClientRect());
    const canCross = this.callbacks.pages?.canCross(e);
    const released = t.type === "pointerup";
    const count = samples?.length ?? 0;
    const before = e.points.length;
    const stabilize = e.stabilize ?? 1;
    const smooth = !released && !e.projected && stabilize !== 1 && drawingTools.has(e.tool);

    // Браузер может прислать несколько замеров за событие. На отпускании
    // учитываем также координату самого pointerup и последнее давление пера.
    for (let index = 0; index < count + (released || !count ? 1 : 0); index++) {
      const sample = samples?.[index] ?? t;
      let point = this.point(sample, rect, canCross);
      const last = e.points.at(-1);
      if (released && sample === t && sample.pointerType === "pen" && sample.pressure === 0) {
        point[2] = last[2];
      }
      if (e.stylus) this.applyStylus(point, e.stylus);
      if (e.projected) point = this.project(point, true);
      const gap = distance(point, last);
      if (
        gap < 0.05 ||
        (gap < 0.18 &&
          Math.abs(point[2] - last[2]) < 0.018 &&
          Math.abs(point[3] - last[3]) < 2 &&
          Math.abs(point[4] - last[4]) < 2)
      )
        continue;
      // Сглаживаем постоянный контур, конец предпросмотра следует за пером.
      e.previewTail = smooth && e.pointer === "pen" ? point.slice() : null;
      if (smooth) {
        const factor =
          stabilize + (1 - stabilize) * clamp((gap * (t.inputScale ?? this.scale)) / 25, 0, 0.62);
        point[0] = last[0] + (point[0] - last[0]) * factor;
        point[1] = last[1] + (point[1] - last[1]) * factor;
      }
      if (canCross && (point[1] < 0 || point[1] > this.page.height)) e.crossed = true;
      e.points.push(point);
      if (e.bounds) {
        e.bounds.minX = Math.min(e.bounds.minX, point[0]);
        e.bounds.minY = Math.min(e.bounds.minY, point[1]);
        e.bounds.maxX = Math.max(e.bounds.maxX, point[0]);
        e.bounds.maxY = Math.max(e.bounds.maxY, point[1]);
      }
    }
    if (before === e.points.length) return;
    if (
      !released &&
      !e.crossed &&
      !e.projected &&
      e.pointer === "pen" &&
      e.object?.type === "stroke" &&
      rect &&
      typeof t.getPredictedEvents === "function" &&
      e.points.length >= 3
    ) {
      // Только ближайший прогноз, в направлении движения и не дальше 8 CSS-пикселей.
      const last = e.previewTail ?? e.points.at(-1),
        prev = e.points.at(-2);
      let prediction;
      try {
        prediction = t.getPredictedEvents()?.[0];
      } catch {
        /* API недоступен для этого события */
      }
      if (prediction && prediction.timeStamp > last[5] && prediction.timeStamp - last[5] <= 12) {
        const next = this.point(prediction, rect);
        const dx = next[0] - last[0],
          dy = next[1] - last[1];
        const gap = Math.hypot(dx, dy);
        if (
          gap * this.scale <= 8 &&
          gap <= 1.5 * distance(last, prev) &&
          dx * (last[0] - prev[0]) + dy * (last[1] - prev[1]) > 0
        ) {
          e.previewTail = [next[0], next[1], ...last.slice(2)];
        }
      }
    }
    if (e.crossed) e.previewTail = null;
    if (e.tool === "eraser") {
      this.erase(e, e.points);
      e.points[0] = e.points.at(-1);
      e.points.length = 1;
    } else if (e.tool === "shape" || e.projected) {
      e.points[1] = e.points.at(-1);
      e.points.length = 2;
      e.object = this.objectFor(e);
    }
    if (!t.pagePoint && before === 1) this.previewPen(e);
    else if (!released) this.invalidate();
  }
  fling({ vx: t = 0, vy: e = 0 }) {
    const i = performance.now();
    let s = i;
    const n = (a) => {
      if (this.active || this.touches.size || a - i > 330) return;
      const o = Math.min(26, a - s),
        r = Math.exp(-o / 85);
      s = a;
      t *= r;
      e *= r;
      Math.hypot(t, e) < 0.05 ||
        (this.scroller.scrollBy(t * o, e * o), (this.flingFrame = requestAnimationFrame(n)));
    };
    this.flingFrame = requestAnimationFrame(n);
  }
  pointerup(t) {
    this.finish(t, false);
  }
  pointercancel(t) {
    this.finish(t, true);
  }
  finish(event, cancelled) {
    const id = event.pointerId;
    if (this.rulerPointers?.delete(id)) return;
    if (this.pinchFrame && this.touches.has(id)) this.applyPinch();
    const removed = this.touches.delete(id);
    if (removed && this.gesture) this.gesture.distance = null;
    if (removed && !this.touches.size && this.gesture) {
      const { max, moved, time, dx, dy, edge, lastMotion } = this.gesture;
      if (!cancelled && !this.gesture.scaled && max > 1 && moved < 20 && performance.now() - time < 430) {
        if (max === 2) this.callbacks.undo();
        if (max === 3) this.callbacks.redo();
      }
      if (!cancelled && max === 1 && !this.active) {
        const horizontal = this.callbacks.settings().direction === "horizontal";
        const delta = horizontal ? dx : dy;
        if (
          !this.callbacks.pages &&
          Math.abs(delta) > 94 &&
          Math.abs(delta) > 1.4 * Math.abs(horizontal ? dy : dx) &&
          (edge === 2 || -Math.sign(delta) === edge)
        ) {
          this.callbacks.turn(-Math.sign(delta), false);
        }
        if (this.callbacks.pages && moved > 36 && performance.now() - (lastMotion ?? 0) < 80) {
          this.fling(this.gesture);
        }
      }
      this.gesture = null;
    }
    const input = this.active;
    if (!input || input.id !== id) return;
    // В pointerup может прийти последняя точка, даже если не было pointermove.
    if (!cancelled) this.pointermove(event);
    input.previewTail = null;
    this.active = null;
    this.invalidate();

    if (input.tool === "eraser") {
      const objects = this.objects;
      this.objects = input.original;
      if (objects !== input.original) this.callbacks.change(objects, "Стирание", [...input.changes.values()]);
      if (input.autoPen) this.callbacks.previousTool();
      return;
    }
    if (cancelled && (!drawingTools.has(input.tool) || (input.pointer !== "pen" && input.points.length < 2)))
      return;
    if (input.tool === "lasso") return this.select(input);
    if (!input.object) return;
    if (input.crossed && this.callbacks.pages?.commit(input)) return;
    if (input.scratch && PEN_TOOLS.has(input.tool) && this.scratch(input.points, input.bounds)) return;
    const shape = input.object.type === "shape";
    if (shape && !input.normal && distance(input.points[0], input.points.at(-1)) < 2) return;

    input.finished = true;
    const label = shape ? "Фигура" : input.tool === "marker" ? "Выделение маркером" : "Рукописный штрих";
    this.callbacks.add(input.object, label, shape ? undefined : input);
  }
  cancel() {
    this.active?.original &&
      this.objects !== this.active.original &&
      ((this.objects = this.active.original), this.resetIndex(), this.redraw());
    this.active = null;
    this.invalidate();
  }
  erase(t, e) {
    const i = this.query(expandBounds(box(e), t.radius)),
      s = new Map();
    for (const n of i)
      if ("flag" !== n.type)
        if ("stroke" === n.type) {
          const i = eraseStroke(n, e, t.radius, t.partial);
          i[0] !== n && s.set(n.id, i);
        } else if ("shape" === n.type) {
          const i = { ...n, type: "stroke", tool: "pen", points: shapeOutline(n) },
            a = eraseStroke(i, e, t.radius, t.partial);
          a[0] !== i && s.set(n.id, a);
        } else
          !t.partial &&
            pointsOnPath(e, Math.max(2, t.radius / 2)).some((e) =>
              inside(e, expandBounds(bounds(n), t.radius)),
            ) &&
            s.set(n.id, []);
    if (!s.size) return;
    const n = i.filter((t) => s.has(t.id)),
      a = expandBounds(box(n.flatMap((t) => rectPoints(this.index.entries.get(t) ?? bounds(t)))), 3);
    t.changes ??= new Map();
    for (const e of n) {
      const i = s.get(e.id),
        n = t.changes.has(e.id) ? t.changes.get(e.id).before : e;
      i.length || n
        ? t.changes.set(e.id, { store: "objects", id: e.id, before: n, after: i[0] ?? null })
        : t.changes.delete(e.id);
      for (let e = 1; e < i.length; e++) {
        const s = i[e];
        t.changes.set(s.id, { store: "objects", id: s.id, before: null, after: s });
      }
      this.index.remove(e);
      for (const t of s.get(e.id)) this.index.add(t);
    }
    if (n.length <= 8 && n.every((t) => s.get(t.id).length <= 64)) {
      this.objects === t.original && (this.objects = this.objects.slice());
      for (const t of n) {
        const e = this.objects.indexOf(t);
        e >= 0 && this.objects.splice(e, 1, ...s.get(t.id));
      }
    } else {
      const t = [];
      for (const e of this.objects) {
        const i = s.get(e.id);
        if (i) for (const e of i) t.push(e);
        else t.push(e);
      }
      this.objects = t;
    }
    this.repaintRegion(a);
  }
  queueRepaint(t) {
    const e = this.repaintArea;
    e
      ? ((e.minX = Math.min(e.minX, t.minX)),
        (e.minY = Math.min(e.minY, t.minY)),
        (e.maxX = Math.max(e.maxX, t.maxX)),
        (e.maxY = Math.max(e.maxY, t.maxY)))
      : (this.repaintArea = t);
  }
  flushRepaint() {
    if (!this.repaintArea) return;
    const t = this.repaintArea;
    this.repaintArea = null;
    this.repaintRegion(t);
  }
  repaintRegion(t) {
    const e = this.base,
      i = this.paper.width / this.page.width,
      s = this.paper.height / this.page.height,
      n = Math.floor(t.minX * i),
      a = Math.floor(t.minY * s),
      o = Math.ceil(t.maxX * i),
      r = Math.ceil(t.maxY * s);
    e.save();
    e.resetTransform();
    e.beginPath();
    e.rect(n, a, o - n, r - a);
    e.clip();
    e.setTransform(i, 0, 0, s, 0, 0);
    canvasPage(
      e,
      this.page,
      this.query(expandBounds(t, 2 / Math.min(i, s))).sort((t, e) => t.order - e.order),
      this.options,
    );
    e.restore();
  }
  scratch(points, area) {
    if (points.length < 14) return false;
    area ??= box(points);
    const width = area.maxX - area.minX, height = area.maxY - area.minY;
    if (width < 30 || height < 11) return false;
    const axis = width >= height ? 0 : 1;
    let direction = 0, reversals = 0, length = 0;
    for (let index = 1; index < points.length; index++) {
      const current = points[index], previous = points[index - 1];
      length += distance(current, previous);
      const delta = current[axis] - previous[axis];
      if (Math.abs(delta) <= 2) continue;
      const sign = Math.sign(delta);
      if (direction && direction !== sign) reversals++;
      direction = sign;
    }
    if (reversals < 5 || length < 3.1 * Math.max(width, height)) return false;
    const erased = new Set();
    for (const stroke of this.query(area)) {
      if (stroke.type !== "stroke" || eraseStroke(stroke, points, 5, false).length) continue;
      erased.add(stroke.id);
    }
    if (!erased.size) return false;
    this.callbacks.change(this.objects.filter((object) => !erased.has(object.id)), "Зачёркивание");
    return true;
  }
  select(t) {
    if (t.drag) {
      const e = t.points.at(-1),
        i = t.points[0];
      return void (distance(i, e) > 1 && this.transformSelection(1, 0, e[0] - i[0], e[1] - i[1]));
    }
    const e = box(t.points),
      i = Math.abs(e.maxX - e.minX) + Math.abs(e.maxY - e.minY) < 8,
      s = this.callbacks.selection().filters;
    for (const n of this.query(expandBounds(e, i ? 5 : 0))) {
      const e = "stroke" === n.type ? ("marker" === n.tool ? "marker" : "pen") : n.type;
      if (s.has(e)) {
        if (
          "free" === t.mode &&
          !i &&
          !(n.points ?? rectPoints(bounds(n))).some((e) =>
            inPolygon(n.points ? transform(e, n.matrix) : e, t.points),
          )
        )
          continue;
        this.selected.add(n.id);
      }
    }
    this.callbacks.selectionChanged();
    this.invalidate();
  }
  transformSelection(t, e, i = 0, s = 0) {
    const n = this.objects.filter((t) => this.selected.has(t.id)),
      a = box(n.flatMap((t) => rectPoints(bounds(t)))),
      o = about((a.minX + a.maxX) / 2, (a.minY + a.maxY) / 2, t, e, i, s),
      r = this.objects.map((t) => {
        if (!this.selected.has(t.id)) return t;
        if ("flag" === t.type) {
          const [e, i] = transform([t.x, t.y], o);
          return { ...t, x: e, y: i };
        }
        return { ...t, matrix: multiply(o, t.matrix ?? [1, 0, 0, 1, 0, 0]) };
      });
    this.callbacks.change(r, "Преобразование выделения");
  }
  highlight(t, e) {
    this.stage.scrollIntoView({ block: "nearest", inline: "nearest" });
    const i = this.stage.getBoundingClientRect(),
      s = this.scroller.getBoundingClientRect();
    this.scroller.scrollBy(
      i.left - s.left + t * this.scale - s.width / 2,
      i.top - s.top + e * this.scale - 0.33 * s.height,
    );
  }
  attach(object, owned = false) {
    // Объект только что завершённого штриха принадлежит этому вводу.
    // Для вставки и прочих инструментов оставляем исходные данные вызывающему коду.
    const attached = owned ? object : { ...object };
    attached.id ??= uuid();
    attached.bookId = this.page.bookId;
    attached.pageId = this.page.id;
    attached.created ??= now();
    attached.order ??= Math.max(Date.now(), (this.objects.at(-1)?.order ?? 0) + 1);
    return attached;
  }
}

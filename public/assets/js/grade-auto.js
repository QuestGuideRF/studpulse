import { esc } from "./ui.js?v=116";
import { icon } from "./icons.js?v=115";
import { readCachedData, saveCachedData } from "./offline.js?v=124";

const decisions = new Map();
const pending = new Set();
const unresolved = new Map();
const retryAt = new Map();
const channelName = "studpulse-exam-auto";
const labels = { accepted: "Автомат принят", declined: "Отказ от автомата подтверждён" };

function canSend(ctx, grades) {
  return (
    navigator.onLine && !ctx.offlineData && !grades.details?.stale && ctx.state.user?.barsConnected !== false
  );
}

export function autoButton(course, ctx, grades) {
  const { id, exam_auto: auto } = course;
  const status = decisions.get(auto?.ref) ?? auto?.status;
  const button = (label, action = "", hint = "") => {
    const symbol = action === "gradeAuto" ? "grades" : action === "askExamAuto" ? "bolt"
      : status === "accepted" ? "check" : status === "declined" ? "close" : "clock";
    return `<button type="button" class="grade-auto-trigger" data-value="${esc(id)}"
      ${action ? `data-action="${action}"` : "disabled"}>
      <span class="auto-symbol">${icon(symbol)}</span>
      <span>${label}${hint ? `<small>${esc(hint)}</small>` : ""}</span>
      ${action ? icon("chevron") : ""}
    </button>`;
  };
  if (labels[status]) return button(labels[status]);
  if (pending.has(id)) return button("Проверяем решение…");
  if (status === "unknown" || unresolved.has(auto?.ref)) return button("Проверить решение в БАРС", "recheckExamAuto");
  if (status === "available" && auto.offer && canSend(ctx, grades))
    return button("Автомат", "askExamAuto", `Оценка ${auto.grade} · до ${auto.until}`);
  return button("А что с автоматом?", "gradeAuto", "Прогноз по КМ и пропускам");
}

export function bindExamAuto(ctx, grades, courses) {
  for (const { exam_auto: auto } of courses.values()) {
    if (labels[auto?.status]) decisions.set(auto.ref, auto.status);
  }
  if (![...courses.values()].some(({ exam_auto: auto }) => auto && ["available", "unknown"].includes(auto.status))) return;

  const owner = ctx.state.cacheOwner;
  const user = ctx.state.user.id;
  const sameUser = () => owner === ctx.state.cacheOwner && user === ctx.state.user?.id;
  const current = () => sameUser() && ctx.isCurrent?.() !== false;
  const refresh = (data) => ctx.refresh({ statistics: { resource: "grades", data } });
  const signal = ctx.reads?.signal;
  let channel;
  let prompt;

  function available(id) {
    const auto = courses.get(id)?.exam_auto;
    return (
      current() &&
      canSend(ctx, grades) &&
      auto?.status === "available" &&
      auto.offer &&
      !pending.has(id) &&
      !decisions.has(auto.ref) &&
      !unresolved.has(auto.ref)
    );
  }

  function updateButtons() {
    for (const button of document.querySelectorAll('[data-action="askExamAuto"], [data-exam-decision]')) {
      const id = button.dataset.value;
      button.disabled = !available(id);
      const status = decisions.get(courses.get(id)?.exam_auto?.ref);
      if (labels[status] && button.dataset.action === "askExamAuto") button.textContent = labels[status];
    }
  }

  window.addEventListener("offline", updateButtons, { signal });
  window.addEventListener("online", updateButtons, { signal });
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(channelName);
    signal?.addEventListener("abort", () => channel.close(), { once: true });
    channel.onmessage = async ({ data }) => {
      if (!current() || !data?.ref || courses.get(data.id)?.exam_auto?.ref !== data.ref) return;
      const cached = await readCachedData(owner, "/grades");
      const auto = cached?.data?.details?.subjects?.find((course) => course.id === data.id)?.exam_auto;
      if (!current() || auto?.ref !== data.ref || !labels[auto.status]) return;
      decisions.set(auto.ref, auto.status);
      unresolved.delete(auto.ref);
      updateButtons();
      await refresh(cached.data);
    };
  }

  function showDecision(id, declining = false) {
    if (!available(id)) return updateButtons();
    const { title, exam_auto: auto } = courses.get(id);
    if (showWait(auto.ref)) return;
    const action = (name, label, style) =>
      `<button type="button" class="btn ${style}" data-action="chooseExamAuto"
        data-exam-decision="${name}" data-value="${esc(id)}">${label}</button>`;
    ctx.modal(
      declining ? "Ты точно хочешь отказаться от автомата?" : "Автомат",
      `<div class="grade-auto">
        <section class="auto-hero">
          <div><span class="auto-caption">${declining ? "Отказ от оценки" : "Предложение БАРС"}</span>
            <h3>${esc(title)}</h3></div>
          <strong class="auto-grade" aria-label="Оценка ${esc(auto.grade)}">${esc(auto.grade)}</strong>
        </section>
        <p class="auto-deadline">${icon("clock")}<span>Решение до <strong>${esc(auto.until)}</strong> включительно</span></p>
        <p class="auto-warning">${icon("info")}<span>Чтобы отозвать согласие или отказ, потребуется заявление начальнику курса.</span></p>
        <div class="auto-actions">${
         declining
           ? action("decline", "Да", "danger") + action("back", "Нет", "primary")
           : action("accept", "Согласиться", "primary") + action("ask", "Отказаться", "danger")
       }</div></div>`
    );
    prompt = document.querySelector("#modal [data-exam-decision]")?.parentElement;
    if (declining) prompt?.querySelector('[data-exam-decision="back"]')?.focus();
  }

  function showWait(ref) {
    const seconds = Math.ceil(((retryAt.get(ref) ?? 0) - Date.now()) / 1000);
    if (seconds <= 0) {
      retryAt.delete(ref);
      return false;
    }
    ctx.toast(`Временное ограничение БАРС. Повторите через ${seconds} сек.`, true);
    return true;
  }

  async function request(ref, path, options = {}) {
    let retryAfter;
    try {
      return await ctx.api(path, {
        ...options,
        onResponse: (response) => { retryAfter = response.headers.get("Retry-After"); },
      });
    } catch (error) {
      const headerMs = retryAfter && /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000 : Date.parse(retryAfter || "") - Date.now();
      const delay = error.details?.retryAfterMs ?? (headerMs > 0 ? headerMs : Number(error.details?.retryAfter) * 1000);
      if (error.status === 429 || Number.isFinite(delay) && delay > 0) {
        retryAt.set(ref, Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 30000));
      }
      throw error;
    }
  }

  function confirmedAuto(snapshot, id, ref) {
    if (!snapshot || snapshot.details?.stale) return undefined;
    const auto = snapshot.details?.subjects?.find((course) => course.id === id)?.exam_auto;
    return auto?.ref && (!ref || auto.ref === ref) && labels[auto.status] ? auto : undefined;
  }

  async function verifiedSnapshot(id, ref, snapshot, decision) {
    const official = confirmedAuto(snapshot, id, ref);
    if (!official || !sameUser()) return false;
    ref = official.ref;
    let status = official.status;
    if (owner) {
      const newer = await saveCachedData(owner, "/grades", snapshot, {
        scope: "bars", invalidate: ["bars"], isCurrent: sameUser,
      }).catch(() => null);
      if (!sameUser()) return false;
      const newerAuto = confirmedAuto(newer?.data, id, ref);
      if (newerAuto) {
        snapshot = newer.data;
        status = newerAuto.status;
      }
    }
    decisions.set(ref, status);
    unresolved.delete(ref);
    if (owner && typeof BroadcastChannel !== "undefined") {
      const notice = new BroadcastChannel(channelName);
      notice.postMessage({ id, ref });
      notice.close();
    }
    if (current()) {
      const expected = decision === "accept" ? "accepted" : decision === "decline" ? "declined" : null;
      const mismatch = expected && expected !== status;
      const text = mismatch
        ? status === "declined"
          ? "Согласие не записано. БАРС показывает отказ от автомата."
          : "Отказ не записан. БАРС показывает, что автомат принят."
        : labels[status];
      ctx.toast(text, Boolean(mismatch));
      pending.delete(id);
      await refresh(snapshot);
    }
    return true;
  }

  async function freshGrades(ref) {
    const snapshot = await request(ref, "/grades?view=cards&fresh=1");
    const seconds = Number(snapshot.details?.retryAfter);
    if (snapshot.details?.stale && Number.isFinite(seconds) && seconds > 0) {
      retryAt.set(ref, Date.now() + seconds * 1000);
    }
    return snapshot;
  }

  async function check(id, auto, decision) {
    let snapshot;
    try {
      snapshot = await freshGrades(auto.ref);
    } catch {
      return false;
    }
    return verifiedSnapshot(id, auto.ref, snapshot, decision);
  }

  function unresolvedSnapshot(id, ref) {
    return {
      ...grades,
      details: {
        ...grades.details,
        subjects: grades.details.subjects.map((subject) =>
          subject.id === id ? { ...subject, exam_auto: { status: "unknown", ref } } : subject
        ),
      },
    };
  }

  ctx.actions.recheckExamAuto = async (button) => {
    const id = button.dataset.value;
    const auto = courses.get(id)?.exam_auto;
    if (!auto || !current() || !navigator.onLine || pending.has(id) || showWait(auto.ref)) return;
    pending.add(id);
    button.disabled = true;
    try {
      if (!(await check(id, auto, unresolved.get(auto.ref))) && current() && !showWait(auto.ref)) {
        ctx.toast("БАРС пока не подтвердил решение. Проверьте ведомость позже.", true);
      }
    } finally {
      pending.delete(id);
      if (current()) button.disabled = false;
    }
  };

  ctx.actions.askExamAuto = (button) => showDecision(button.dataset.value);
  ctx.actions.chooseExamAuto = async (button) => {
    const { value: id, examDecision: decision } = button.dataset;
    if (!prompt?.contains(button) || !button.closest("dialog")?.open || !available(id)) return;
    if (decision === "ask" || decision === "back") return showDecision(id, decision === "ask");
    if (decision !== "accept" && decision !== "decline") return;
    const auto = courses.get(id).exam_auto;
    if (showWait(auto.ref)) return;
    prompt = null;
    pending.add(id);
    updateButtons();
    try {
      let response;
      let error;
      try {
        response = await request(auto.ref, "/grades/auto", {
          method: "POST",
          body: { courseId: id, offer: auto.offer, decision, confirm: true },
        });
      } catch (failure) {
        error = failure;
      }
      if (!sameUser()) return;
      if (current() && button.isConnected && button.closest("dialog")?.open) ctx.closeModal();
      if (await verifiedSnapshot(id, auto.ref, response?.grades, decision)) return;
      if (!sameUser()) return;
      if (error?.status === 429) {
        if (current()) showWait(auto.ref);
        return;
      }
      if ([401, 403, 422].includes(error?.status)) {
        if (current()) ctx.toast(error.message || "БАРС отклонил действие. Решение не записано.", true);
        return;
      }
      if (error?.code === "BARS_AUTO_CHANGED") {
        try {
          const snapshot = await freshGrades(auto.ref);
          if (await verifiedSnapshot(id, auto.ref, snapshot, decision)) return;
          if (current() && snapshot && !snapshot.details?.stale) {
            ctx.toast("Предложение изменилось. Решение не отправлено.", true);
            pending.delete(id);
            await refresh(snapshot);
            return;
          }
        } catch {
          // Сервер отклонил устаревшую форму до записи.
        }
        if (current() && !showWait(auto.ref)) ctx.toast(error.message, true);
        return;
      }
      // При потерянном ответе выполняем только чтение ведомости.
      unresolved.set(auto.ref, decision);
      if (navigator.onLine && (retryAt.get(auto.ref) ?? 0) <= Date.now() && await check(id, auto, decision)) return;
      if (!current()) return;
      if (!showWait(auto.ref)) ctx.toast("БАРС пока не подтвердил решение. Проверьте ведомость позже.", true);
      pending.delete(id);
      await refresh(unresolvedSnapshot(id, auto.ref));
    } finally {
      pending.delete(id);
      if (current()) updateButtons();
    }
  };
}

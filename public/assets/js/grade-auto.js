import { esc } from "./ui.js?v=116";
import { icon } from "./icons.js?v=115";
import { readCachedData, saveCachedData } from "./offline.js?v=124";

const decisions = new Map();
const pending = new Set();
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
  const button = (label, action = "") =>
    `<button type="button" class="grade-auto-trigger" data-value="${esc(id)}"
       ${action ? `data-action="${action}"` : "disabled"}><span>${label}</span>${action ? icon("chevron") : ""}</button>`;
  if (labels[status]) return button(labels[status]);
  if (pending.has(id)) return button("Проверяем решение…");
  if (status === "unknown") return button("Проверьте решение в БАРС");
  if (status === "available" && auto.offer && canSend(ctx, grades)) return button("Автомат", "askExamAuto");
  return button("А что с автоматом?", "gradeAuto");
}

export function bindExamAuto(ctx, grades, courses) {
  for (const { exam_auto: auto } of courses.values()) {
    if (labels[auto?.status]) decisions.set(auto.ref, auto.status);
  }
  if (![...courses.values()].some((course) => course.exam_auto?.status === "available")) return;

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
      !decisions.has(auto.ref)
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
      updateButtons();
      await refresh(cached.data);
    };
  }

  function showDecision(id, declining = false) {
    if (!available(id)) return updateButtons();
    const { title, exam_auto: auto } = courses.get(id);
    const action = (name, label) =>
      `<button type="button" class="btn" data-action="chooseExamAuto" data-exam-decision="${name}" data-value="${esc(id)}">${label}</button>`;
    ctx.modal(
      declining ? "Ты точно хочешь отказаться от автомата?" : "Автомат",
      `<div class="stack"><p>${esc(title)} · Оценка <strong>${esc(auto.grade)}</strong></p>
       <p>Решение можно принять до ${esc(auto.until)} включительно.</p>
       <p>Чтобы отозвать согласие или отказ, потребуется заявление начальнику курса.</p>
       <div class="row">${
         declining
           ? action("decline", "Да") + action("back", "Нет")
           : action("accept", "Согласиться") + action("ask", "Отказаться")
       }</div></div>`
    );
    prompt = document.querySelector("#modal [data-exam-decision]")?.parentElement;
  }

  ctx.actions.askExamAuto = (button) => showDecision(button.dataset.value);
  ctx.actions.chooseExamAuto = async (button) => {
    const { value: id, examDecision: decision } = button.dataset;
    if (!prompt?.contains(button) || !button.closest("dialog")?.open || !available(id)) return;
    if (decision === "ask" || decision === "back") return showDecision(id, decision === "ask");
    if (decision !== "accept" && decision !== "decline") return;
    const auto = courses.get(id).exam_auto;
    prompt = null;
    pending.add(id);
    updateButtons();
    let snapshot;
    let error;
    try {
      // После потери ответа допустимо лишь контрольное чтение. В офлайн-очередь решение не попадает.
      try {
        const result = await ctx.api("/grades/auto", {
          method: "POST",
          body: { courseId: id, offer: auto.offer, decision, confirm: true },
        });
        if (result.confirmed === true && result.decision === decision) snapshot = result.grades;
      } catch (failure) {
        error = failure;
      }
      if (!sameUser()) return;
      if (!snapshot && navigator.onLine && ![401, 403, 422, 429].includes(error?.status)) {
        snapshot = await ctx.api("/grades?view=cards&fresh=1").catch(() => null);
      }
      if (!sameUser()) return;
      if (snapshot?.details?.stale) snapshot = null;
      if (snapshot && owner) {
        const newer = await saveCachedData(owner, "/grades", snapshot, {
          scope: "bars",
          invalidate: ["bars"],
          isCurrent: sameUser,
        });
        snapshot = newer?.data ?? snapshot;
      }
      const result = snapshot?.details?.subjects?.find((course) => course.id === id)?.exam_auto;
      const verified = result?.ref === auto.ref && labels[result.status];
      if (verified) {
        decisions.set(auto.ref, result.status);
        if (typeof BroadcastChannel !== "undefined") {
          const notice = new BroadcastChannel(channelName);
          notice.postMessage({ id, ref: auto.ref });
          notice.close();
        }
      }
      if (!current()) return;
      if (button.isConnected && button.closest("dialog")?.open) ctx.closeModal();
      if (!snapshot) {
        snapshot = structuredClone(grades);
        const subject = snapshot.details.subjects.find((course) => course.id === id);
        if (subject) subject.exam_auto = { status: "unknown" };
      }
      ctx.toast(verified || error?.message || "БАРС не подтвердил решение. Проверьте ведомость.", !verified);
      pending.delete(id);
      await refresh(snapshot);
    } finally {
      pending.delete(id);
      if (current()) updateButtons();
    }
  };
}

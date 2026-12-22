import { icon } from "./icons.js?v=115";
import { esc } from "./ui.js?v=116";

const target = 4.2;
const format = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
const isCredit = (score) => /^(?:К|зач[её]т|зачтено)$/iu.test(String(score ?? "").trim());

export function gradePlan(assessments) {
  let totalWeight = 0;
  let earned = 0;
  const remaining = [];
  for (const item of assessments) {
    if (isCredit(item.score) || item.weight === 0) continue;
    const weight = Number(item.weight);
    const text = String(item.score ?? "").trim();
    const score = !text || /^[–—−-]+$/.test(text) ? null : Number(text.replace(",", "."));
    if (!(weight > 0) || (item.maximum != null && Number(item.maximum) !== 5)
      || (score !== null && (!Number.isFinite(score) || score < 0 || score > 5))) return null;
    totalWeight += weight;
    if (score === null) remaining.push({ title: item.title, weight });
    else earned += score * weight;
  }
  if (Math.abs(totalWeight - 100) > 0.01) return null;
  const left = remaining.reduce((sum, item) => sum + item.weight, 0);
  if (!left) return { projected: earned / 100, remaining };
  const needed = (target * 100 - earned) / left;
  if (needed > 5 + 1e-8) return { impossible: true, projected: (earned + 5 * left) / 100, remaining };

  // Для автомата каждую оставшуюся работу нужно сдать хотя бы на тройку.
  const baseline = Math.max(3, Math.ceil(needed - 1e-8));
  let projected = earned + baseline * left;
  const plan = remaining.map((item) => ({ ...item, score: baseline }));
  for (const item of [...plan].sort((a, b) => a.weight - b.weight)) {
    const margin = Math.floor((projected - target * 100 + 1e-8) / item.weight);
    const reduction = Math.max(0, Math.min(item.score - 3, margin));
    item.score -= reduction;
    projected -= reduction * item.weight;
  }
  return { projected: projected / 100, remaining: plan };
}

function attendanceInfo(course, attendance) {
  const key = (title) => title.toLowerCase().replaceAll("ё", "е").trim();
  const matches = (attendance?.courses || []).filter((item) => key(item.title) === key(course.title));
  const { planned, total, excused, unclassified } = matches[0] || {};
  if (matches.length !== 1 || !Number.isInteger(planned) || planned <= 0 ||
      !Number.isInteger(total) || !Number.isInteger(excused) || total < excused || excused < 0 || unclassified > 0)
    return '<p class="muted">Для расчёта нужны учебный план и подтверждённые причины пропусков.</p>';

  const limit = Math.floor(planned / 16);
  const missed = total - excused;
  const available = limit - missed;
  const status = available < 0 ? "Лимит превышен" : available === 0 ? "Лимит исчерпан" : `Осталось ${available}`;
  return `<div class="auto-metric"><strong>${missed} из ${limit}</strong>
      <span class="${available < 0 ? "auto-negative" : "muted"}">${status}</span></div>
    ${limit ? `<progress class="auto-progress" value="${Math.min(missed, limit)}" max="${limit}" aria-label="Пропуски без уважительной причины"></progress>` : ""}
    <p class="muted">Занятий по плану — ${planned}. Лимит пропусков — 6,25%.</p>`;
}

function forecast(course, assessments) {
  const plan = gradePlan(assessments);
  if (assessments.some(({ score }) => /^(?:0|1|2)$/.test(String(score))))
    return "<p>Для автомата нужно пересдать КМ с оценками ниже тройки.</p>";
  if (!plan) return '<p class="muted">Для прогноза нужны веса всех КМ и пятибалльная шкала.</p>';
  if (!plan.remaining.length) {
    const score = Number(String(course.score ?? format.format(plan.projected)).replace(",", "."));
    return score >= target
      ? "<p>Все КМ оценены. Целевой балл достигнут.</p>"
      : "<p>Все КМ оценены. Результат ниже порога для автомата.</p>";
  }
  const projected = esc(format.format(plan.projected));
  if (plan.impossible) return `<p>Даже с пятёрками за оставшиеся работы получится <strong>${projected}</strong>.</p>`;
  return `<p>Один из вариантов на <strong>${projected}</strong></p>
    <ul class="grade-plan-marks">${plan.remaining.map((item) => `
      <li><span>${esc(item.title)}<small>Вес ${esc(format.format(item.weight))}%</small></span>
        <b>${item.score}</b></li>`).join("")}</ul>`;
}

export function renderGradePlan(course, assessments, attendance) {
  const numeric = assessments.filter((item) => !isCredit(item.score) && item.weight !== 0);
  const graded = numeric.filter(({ score }) => /^\d+(?:[.,]\d+)?$/.test(String(score))).length;
  return `<div class="grade-auto">
    <button class="auto-back" data-action="openGradeCourse" data-value="${esc(course.id)}">
      ${icon("left")}<span>${esc(course.title)}</span>
    </button>
    <section class="auto-hero">
      <div><span class="auto-caption">Балл по КМ</span>
        <h3>Цель — 4,20</h3>
        <p>Оценено работ — ${graded} из ${numeric.length}</p></div>
      <strong class="auto-grade">${esc(course.score ?? "—")}</strong>
    </section>
    <section class="auto-panel">
      <h3>${icon("flag")} Прогноз по работам</h3>
      ${forecast(course, assessments)}
    </section>
    <section class="auto-panel">
      <h3>${icon("attendance")} Пропуски без уважительной причины</h3>
      ${attendanceInfo(course, attendance)}
    </section>
    <p class="auto-note">Прогноз ориентировочный. Решение можно принять, когда БАРС откроет доступ к автомату.</p>
  </div>`;
}

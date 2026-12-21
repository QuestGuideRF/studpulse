import { icon } from "./icons.js?v=115";
import { esc } from "./ui.js?v=116";
const f = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
export function gradePlan(t) {
  if (!t.length) return null;
  let e = 0,
    n = 0;
  const r = [];
  for (const s of t) {
    if (/^(?:К|зач[её]т|зачтено)$/iu.test(String(s.score ?? "").trim())) continue;
    const t = Number(s.weight),
      a = String(s.score ?? "").trim(),
      i = !a || /^[–—−-]+$/iu.test(a) ? null : Number(a.replace(",", "."));
    if (
      !(t > 0) ||
      (null != s.maximum && 5 !== Number(s.maximum)) ||
      (null !== i && (!Number.isFinite(i) || i < 0 || i > 5))
    )
      return null;
    e += t;
    null === i ? r.push({ title: s.title, weight: t }) : (n += i * t);
  }
  if (Math.abs(e - 100) > 0.01) return null;
  const s = r.reduce((t, e) => t + e.weight, 0);
  if (!s) return { projected: n / 100, remaining: r };
  const a = (420 - n) / s;
  if (a > 5 + 1e-8) return { impossible: true, projected: (n + 5 * s) / 100, remaining: r };
  const i = Math.max(2, Math.min(5, Math.ceil(a - 1e-8)));
  let o = n + i * s;
  const l = r.map((t) => ({ ...t, score: i }));
  for (const t of [...l].sort((t, e) => t.weight - e.weight)) {
    const e = Math.max(0, Math.min(t.score - 2, Math.floor((o - 420 + 1e-8) / t.weight)));
    t.score -= e;
    o -= e * t.weight;
  }
  return { projected: o / 100, remaining: l };
}
export function renderGradePlan(t, e, n) {
  const r = gradePlan(e);
  let s = '<p class="muted">Для расчёта нужны веса всех КМ и оценки по пятибалльной шкале.</p>';
  if (r) {
    const t = f.format(r.projected);
    s = r.impossible
      ? `<strong>Даже с пятёрками получится ${esc(t)}</strong>`
      : r.remaining.length
        ? `<strong>Один вариант на ${esc(t)}</strong><ul class="grade-plan-marks">${r.remaining.map((t) => `<li><span>${esc(t.title)}<small>Вес ${esc(t.weight)}%</small></span><b>${t.score}</b></li>`).join("")}</ul>`
        : `<strong>Средневзвешенный балл КМ · ${esc(t)}</strong>`;
  }
  return `<div class="grade-auto">\n    <button class="btn text" data-action="openGradeCourse" data-value="${esc(t.id)}">${icon("left")} К предмету</button>\n    <p class="muted">${esc(t.title)}</p>\n    <section class="card card-pad"><h3>Пропуски</h3>${(function (
    t,
    e
  ) {
    const n = (t) => t.toLowerCase().replaceAll("ё", "е").trim(),
      r = (e?.courses || []).filter((e) => n(e.title) === n(t.title));
    if (1 !== r.length)
      return '<p class="muted">БАРС пока не передал однозначный учебный план по предмету.</p>';
    const s = r[0],
      a = Math.floor(s.planned / 16),
      i = s.total - s.excused,
      o = a - i;
    return `<strong>${o < 0 ? "Лимит пропусков превышен" : `Можно пропустить без УП ещё ${o}`}</strong>\n    <p class="muted">${i} из ${a} · ${s.planned} занятий по плану</p>\n    ${a > 0 ? `<progress class="absence-bar" value="${Math.min(i, a)}" max="${a}" aria-label="Пропуски без уважительной причины"></progress>` : ""}`;
  })(
    t,
    n
  )}</section>\n    <section class="card card-pad"><h3>Оценки · цель 4,20</h3>${s}</section>\n    <p class="annotation">Это расчёт по данным БАРС. Согласие и остальные условия проверяются в БАРС.</p>\n  </div>`;
}

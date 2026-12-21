export const lessonColors = {
  lecture: ["Лекции", "#6479e6"],
  practice: ["Практики и семинары", "#2d9d77"],
  laboratory: ["Лабораторные", "#b06ad3"],
  consultation: ["Консультации", "#cc8730"],
  assessment: ["Зачёты и экзамены", "#d35d76"],
  control: ["Занятие с КМ", "#b33443"],
  other: ["Другие занятия", "#658497"],
};
export function lessonColor(t, o) {
  const e = o?.[t];
  return /^#[0-9a-f]{6}$/i.test(e) ? e : lessonColors[t][1];
}
export function lessonColorType(t) {
  const o = String(t ?? "")
    .trim()
    .toLowerCase();
  return /^лаб|^лб\.?$/u.test(o)
    ? "laboratory"
    : /^(практ|семинар)|^пр\.?$/u.test(o)
      ? "practice"
      : /^лек|^лк\.?$/u.test(o)
        ? "lecture"
        : /^конс/u.test(o)
          ? "consultation"
          : /экзамен|зач[её]т|аттестаци/u.test(o)
            ? "assessment"
            : "other";
}

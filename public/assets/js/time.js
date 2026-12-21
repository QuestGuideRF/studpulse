export function dateValue(t) {
  return t ? new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(t) ? t : `${t.replace(" ", "T")}Z`) : null;
}
const dayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }),
  formats = new Map();
function dateFormat(t) {
  const e = JSON.stringify(t, (t, e) => (void 0 === e ? null : e));
  formats.has(e) ||
    (formats.size >= 32 && formats.delete(formats.keys().next().value),
    formats.set(
      e,
      new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "long", ...t })
    ));
  return formats.get(e);
}
export function dayKey(t = new Date()) {
  const e = dayFormat.formatToParts(t),
    n = (t) => e.find((e) => e.type === t)?.value;
  return `${n("year")}-${n("month")}-${n("day")}`;
}
export function shiftDay(t, e) {
  const n = new Date(`${t}T12:00:00+03:00`);
  n.setUTCDate(n.getUTCDate() + e);
  return dayKey(n);
}
export function weekDays(t) {
  const e = shiftDay(t, 1 - (new Date(`${t}T12:00:00+03:00`).getUTCDay() || 7));
  return Array.from({ length: 7 }, (t, n) => shiftDay(e, n));
}
export function formatDate(t, e = {}) {
  const n =
    "string" == typeof t && /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(`${t}T12:00:00+03:00`) : dateValue(t);
  return n && !Number.isNaN(n.getTime()) ? dateFormat(e).format(n) : "Нет даты";
}
export function time(t) {
  return formatDate(t, { day: void 0, month: void 0, hour: "2-digit", minute: "2-digit" });
}
export function preciseScore(t) {
  return null == t ? "Нет данных" : String(t).replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}
export function lessonState(t, e = Date.now()) {
  if ("cancelled" === t.status) return "cancelled";
  const n = dateValue(t.start_at).getTime();
  return e >= dateValue(t.end_at).getTime() ? "past" : e >= n ? "current" : "future";
}
const russianPlural = new Intl.PluralRules("ru"),
  deadlineUnits = [
    [864e5, "день", "дня", "дней"],
    [36e5, "час", "часа", "часов"],
    [6e4, "минута", "минуты", "минут"],
  ];
export function timeUntilDeadline(t, e = Date.now()) {
  const n = dateValue(t)?.getTime() - e;
  if (!Number.isFinite(n)) return null;
  if (n <= 0) return { text: "Срок истёк", tone: "expired" };
  const [a, r, o, i] = deadlineUnits.find(([t]) => n >= t) || deadlineUnits[2],
    u = Math.max(1, Math.floor(n / a));
  return {
    text: "Осталось " + u + " " + { one: r, few: o, many: i }[russianPlural.select(u)],
    tone: a < 864e5 ? "soon" : "",
  };
}

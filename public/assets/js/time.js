export function dateValue(t){return t?new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(t)?t:`${t.replace(" ","T")}Z`):null}export function dayKey(t=new Date){const e=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(t),n=t=>e.find(e=>e.type===t)?.value;return`${n("year")}-${n("month")}-${n("day")}`}export function shiftDay(t,e){const n=new Date(`${t}T12:00:00+03:00`);return n.setUTCDate(n.getUTCDate()+e),dayKey(n)}export function weekDays(t){const e=shiftDay(t,1-(new Date(`${t}T12:00:00+03:00`).getUTCDay()||7));return Array.from({length:7},(t,n)=>shiftDay(e,n))}export function formatDate(t,e={}){const n="string"==typeof t&&/^\d{4}-\d{2}-\d{2}$/.test(t)?new Date(`${t}T12:00:00+03:00`):dateValue(t);return n&&!Number.isNaN(n.getTime())?new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"numeric",month:"long",...e}).format(n):"Нет даты"}export function time(t){return formatDate(t,{day:void 0,month:void 0,hour:"2-digit",minute:"2-digit"})}export function preciseScore(t){return null==t?"Нет данных":String(t).replace(/(\.\d*?[1-9])0+$|\.0+$/,"$1")}export function lessonState(t,e=Date.now()){if("cancelled"===t.status)return"cancelled";const n=dateValue(t.start_at).getTime();return e>=dateValue(t.end_at).getTime()?"past":e>=n?"current":"future"}
const russianPlural = new Intl.PluralRules("ru");
const deadlineUnits = [
    [86400000, "день", "дня", "дней"],
    [3600000, "час", "часа", "часов"],
    [60000, "минута", "минуты", "минут"]
];

export function timeUntilDeadline(value, now = Date.now()) {
    const remaining = dateValue(value)?.getTime() - now;
    if (!Number.isFinite(remaining)) return null;
    if (remaining <= 0) return { text: "Срок истёк", tone: "expired" };
    const [unit, one, few, many] = deadlineUnits.find(([milliseconds]) => remaining >= milliseconds) || deadlineUnits[2];
    const count = Math.max(1, Math.floor(remaining / unit));
    const word = ({ one, few, many })[russianPlural.select(count)];
    return { text: "Осталось " + count + " " + word, tone: unit < 86400000 ? "soon" : "" };
}

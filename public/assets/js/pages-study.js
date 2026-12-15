import{icon as $}from"./icons.js?v=114";import{esc as d,heading as N,blocked as B,empty as U,freshness as V,lessonsHtml as X,weekStrip as he,drawLessonLink as me,ruzRoomLink as ve,lessonMaterialsButton as pe,lessonTeacherButton as fe}from"./ui.js?v=113";import{dateValue as C,dayKey as k,shiftDay as O,weekDays as z,formatDate as A,time as Z,lessonState as ee,preciseScore as te}from"./time.js?v=110";import{saveSchedule as ae,readSchedule as $e,hasSavedSchedule as ge,belongsToOfflineOwner as se}from"./offline.js?v=119";import{endpoint as be}from"./api.js?v=123";
const scheduleTools = () => import("./schedule-tools.js?v=115");

async function openScheduleQr(page, button) {
    const {openQrScanner} = await import("./pages-qr.js?v=113");
    if (button.isConnected && !document.querySelector("dialog[open]")) openQrScanner(page);
}

function Ee(o){const[c,e]=o.split("-").map(Number),r=e>=9?`${c}-09-01`:e>=2?`${c}-02-01`:c-1+"-09-01",n=(Date.parse(z(o)[0])-Date.parse(z(r)[0]))/6048e5;return Math.floor(n)+1}export async function renderPage(o,c){
    if (c === "/grades" || c === "/bars" || c.startsWith("/subjects/") || c.startsWith("/teachers/")) {
        // В оценках и карточках предметов тоже есть ссылки на расписание преподавателя.
        o.actions.ruzTeacher = async button => {
            const {bindRuzTeacher} = await scheduleTools();
            if (!button.isConnected) return;
            bindRuzTeacher(o);
            return o.actions.ruzTeacher(button);
        };
    }
    if (c === "/schedule") return (async function(e) {
        e.actions.openScheduleQr = button => openScheduleQr(e, button);
        const r=new URLSearchParams(location.search),n=r.get("date"),i=/^\d{4}-\d{2}-\d{2}$/.test(n||"")?n:k(),p=k(),a=z(i),m=t=>e.navigate(`/schedule?date=${t}`),y=t=>m(O(a[0],7*t)),M=t=>m(O(i,t));e.actions.prevDay=()=>M(-1),e.actions.nextDay=()=>M(1),e.actions.prevWeek=()=>y(-1),e.actions.nextWeek=()=>y(1),e.actions.today=()=>e.navigate(`/schedule?date=${k()}`),e.actions.day=t=>e.navigate(`/schedule?date=${t.dataset.value}`);const Q=async t=>{const{openLessonMaterials:s}=await import("./pages-workspace.js?v=141");await s(e,t)};let h;e.actions.lessonMaterials=t=>Q(t.dataset.value);let T,K,g=!1,q="";
        const loadWeek = async function(t,s,w=s){const _=t.state.cacheOwner,D=`${s}:${w}`,b=async()=>{const u=await $e(_,D);return{result:u?.data,savedAt:u?.savedAt,offline:!0,hasSaved:!!u||await ge(_)}};if(!navigator.onLine)return b();try{const u=await t.api(`/schedule?from=${s}&to=${w}`,{timeout:4500});return se(_,u)&&!t.offlineData?(await ae(_,D,u),{result:u,savedAt:u.observedAt,offline:!1}):b()}catch(u){if(u.status===0||u.status>=500||u.code==="BARS_LOGIN_REQUIRED"){const L=await b();if(L.hasSaved||u.status===0||!navigator.onLine)return L}throw u}};
        const [{bindRuzTeacher, markControlLessons}, week] = await Promise.all([
            scheduleTools(),
            loadWeek(e, a[0], a[6]).catch(error => {
                if (error.code === "BLOCKED_EXTERNAL") return null;
                if (!error.code?.startsWith("RUZ_")) throw error;
                q = error.message;
                return null;
            })
        ]);
        bindRuzTeacher(e);
        if (week) ({result:h, offline:g, savedAt:T, hasSaved:K} = week);
        const oe=!g||h?.details?.offlineDays?.includes(i);h&&(h={...h,items:h.items.filter(t=>k(C(t.start_at))===i)});const G=(t,s)=>(s?'<p class="notice neutral">Показано сохранённое расписание РУЗ. Обновление недоступно.</p>':"")+X(t,"",!g,!0);let H=JSON.stringify([h?.items||[],!!h?.details?.stale]);const R=new Map((h?.items||[]).map(t=>[t.id,t])),J=(t,s=Date.now())=>{const w=ee(t,s);if(w==="cancelled")return"Занятие отменено";if(w==="past")return"Занятие завершено";const _=Number(C(t.start_at)),D=Number(C(t.end_at)),b=Math.ceil((w==="current"?D-s:_-s)/6e4),u=Math.floor(b/1440),L=Math.floor(b/60)%24,x=[u&&`${u} дн.`,L&&`${L} ч`,b%60+" мин"].filter(Boolean).join(" ");return w==="current"?`Занятие идёт · до конца ${x}`:`До начала ${x}`};e.actions.lessonTeacherDetails=t=>{const s=R.get(t.dataset.value);if(s?.teacher_name)return s.source!=="ruz"&&s.teacher_id?e.navigate(`/teachers/${encodeURIComponent(s.teacher_id)}`):e.actions.ruzTeacher({dataset:{value:s.teacher_name,date:k(C(s.start_at))}})},e.actions.lessonDetails=async t=>{const s=R.get(t.dataset.value);s&&e.modal(s.subject_title,`<div class="stack lesson-details">
      <p class="muted">${d([s.class_type,s.subgroup_name].filter(Boolean).join(" · "))}</p>
      <p>${d(A(s.start_at,{weekday:"long"}))} · ${d(Z(s.start_at))}–${d(Z(s.end_at))}</p>
      <p class="badge accent" data-lesson-timing="${d(s.id)}">${d(J(s))}</p>
      <div class="row">${s.official_room_code?g?d(s.official_room_code):ve(s.official_room_code):""}${g?d(s.teacher_name):fe(s)}</div>
      ${g?"":pe(s)}
      ${g?"":me(s)}
    </div>`)},e.onChange=t=>{t.target.id==="schedule-date"&&t.target.value&&e.navigate(`/schedule?date=${t.target.value}`)},e.mounted=()=>{const t=document.querySelector("#schedule-content");markControlLessons(t,h?.items||[]);const s=l=>{if(l.target.closest("button,a,input,select,textarea"))return;const v=l.target.closest("[data-lesson-card]");v&&e.actions.lessonDetails({dataset:{value:v.dataset.lessonCard}})};let w=[...t.querySelectorAll("[data-lesson-card]")];const _=()=>{const l=Date.now();for(const f of w){const S=R.get(f.dataset.lessonCard),j=ee(S,l),E=f.querySelector(".lesson-progress");if(E.hidden=j!=="current",!E.hidden){const F=Number(C(S.start_at)),de=Number(C(S.end_at));E.value=(l-F)/(de-F)*100}f.classList.toggle("current",j==="current"),f.classList.toggle("past",j==="past")}const v=document.querySelector("dialog[open] [data-lesson-timing]");v&&R.has(v.dataset.lessonTiming)&&(v.textContent=J(R.get(v.dataset.lessonTiming),l))};_(),e.refreshSchedule=async()=>{const l=t.querySelector("[data-schedule-lessons]");if(!l?.isConnected||g||document.querySelector("dialog[open]"))return;let v=!1;const f=await e.api(`/schedule?from=${a[0]}&to=${a[6]}`,{revalidate:!0,onCachedFallback:()=>{v=!0}});if(!l.isConnected||document.querySelector("dialog[open]")||!se(e.state.cacheOwner,f)||(v||await ae(e.state.cacheOwner,`${a[0]}:${a[6]}`,f),!l.isConnected))return;const S=f.items.filter(E=>k(C(E.start_at))===i),j=JSON.stringify([S,!!(f.details?.stale||v)]);j!==H&&(H=j,R.clear(),S.forEach(E=>R.set(E.id,E)),l.innerHTML=G(S,f.details?.stale||v),markControlLessons(l,S),w=[...l.querySelectorAll("[data-lesson-card]")],_())};const D=setInterval(_,1e3);t.addEventListener("click",s);let b=null;const u=l=>{b=l.changedTouches[0]},L=l=>{if(!b)return;const v=l.changedTouches[0],f=v.clientX-b.clientX,S=v.clientY-b.clientY;b=null,Math.abs(f)>80&&Math.abs(f)>1.5*Math.abs(S)&&M(f<0?1:-1)},x=l=>{/INPUT|TEXTAREA|SELECT/.test(l.target.tagName)||document.querySelector("dialog[open]")||(l.key==="ArrowLeft"&&M(-1),l.key==="ArrowRight"&&M(1))};t.addEventListener("touchstart",u,{passive:!0}),t.addEventListener("touchend",L,{passive:!0}),document.addEventListener("keydown",x),e.cleanup=()=>{clearInterval(D),t.removeEventListener("click",s),document.removeEventListener("keydown",x),t?.removeEventListener("touchstart",u),t?.removeEventListener("touchend",L)};const Y=r.get("materialLesson");if(!g&&/^[a-f0-9-]{36}$/i.test(Y||"")){const l=new URL(location.href);l.searchParams.delete("materialLesson"),history.replaceState(history.state,"",l),Q(Y).catch(v=>e.toast(v.message,!0))}};const ce=!g||h&&oe?h?G(h.items,h.details?.stale):q?U("Расписание недоступно",q,"schedule",'<a class="btn" href="https://ts.mpei.ru/ruz/main" target="_blank" rel="noreferrer">Открыть РУЗ МЭИ</a>'):B("Расписание"):U(K?"Дата вне сохранённого расписания":"Нет сохранённых данных","","wifi"),le=h?.details?.group||e.state.user.universityProfile?.group||e.state.user.group?.code||"Группа не указана",I=h?.details?.academicWeeks?.[i]??Ee(i);return`<div class="schedule-overview">
    ${N("Расписание","",`
      ${g?"":`<a class="schedule-shortcut" href="/attendance/scan" data-action="openScheduleQr">${$("qr")}<span>QR</span></a>`}
      <span class="schedule-shortcut schedule-week-number" role="img" aria-label="${I}-я учебная неделя" title="${I}-я учебная неделя"><strong>${I}</strong></span>
      ${g?"":`<a class="schedule-shortcut" href="/map">${$("map")}<span>Карта</span></a>`}

    `)}
    ${g?`<div class="notice neutral mb">${$("wifi")}<span>Офлайн · сохранённые данные${T?` · Последняя синхронизация ${d(A(T,{hour:"2-digit",minute:"2-digit"}))}`:""}</span></div>`:""}
    <div class="schedule-days">
      <button class="icon-btn" data-action="prevWeek" aria-label="Предыдущая неделя">${$("left")}</button>
      ${he(i)}
      <button class="icon-btn" data-action="nextWeek" aria-label="Следующая неделя">${$("chevron")}</button>
    </div>
    <section id="schedule-content" aria-label="Занятия">
      <div class="schedule-day-head"><h2>${d(A(i,{weekday:"long"}))}</h2>
      <button class="btn ${i===p?"soft":""}" data-action="today">Сегодня</button></div>
      <div data-schedule-lessons>${ce}</div>
      <div class="schedule-utilities"><span class="muted">${d(le)}</span><label><span class="sr-only">Выбрать дату</span><input class="date-input" id="schedule-date" type="date" value="${d(i)}"></label>${h&&!g?`<a class="icon-btn" href="${be(`/calendar.ics?from=${a[0]}&to=${O(a[6],21)}`)}" download aria-label="Скачать календарь">${$("download")}</a>`:""}</div>
    </section>
  </div>`})(o);if(c==="/grades")return ne(o);
    if (c === "/rating") {
        const params = new URLSearchParams(location.search);
        const personal = (params.get("view") === "bars" || !params.has("view") && params.has("metric"))
            && !params.has("student") && !params.has("subject");
        const body = personal ? await ie(o, "/rating?view=bars")
            : await (await import("./group-rating.js?v=130")).renderGroupRating(o, params);
        return `<div class="rating-overview">${body}</div>`;
    }
    return c==="/attendance"?re(o):c==="/bars"?(await loadBars()).barsCabinet(o,{attendance:re,grades:ne,"rating-study":ie}):c.startsWith("/subjects/")?(async function(e,r){const n=await e.api(`/subjects/${r}`),i=new URLSearchParams(location.search).get("tab")||"overview";e.actions.favoriteSubject=async()=>{const a=new Set(e.state.settings.favorites);a.has(r)?a.delete(r):a.add(r);const m=await e.api("/settings",{method:"PATCH",body:{revision:e.state.settingsRevision,preferences:{...e.state.settings,favorites:[...a]}}});e.state.settings=m.preferences,e.state.settingsRevision=m.revision,e.toast("Избранное сохранено"),await e.refresh()};let p="";if(i==="notes")p=`<a class="btn" href="/notes?subject=${r}">${$("book")}Открыть блокноты предмета</a>`;else if(i==="topics")p=`<section class="card">${n.topics.length?n.topics.map((a,m)=>`<div class="list-item"><span class="badge accent">${m+1}</span><div class="list-item-main"><h3>${d(typeof a=="string"?a:a.title)}</h3></div></div>`).join(""):U("Темы не предоставлены","Содержимое курса появится при доступном разрешённом источнике.","book")}</section>`;else if(i==="grades"){const a=await P(e,"grades"),m=a?.items.filter(y=>y.subject_id===r)||[];p=`<section class="card card-pad"><h2 class="mb">Контрольные мероприятия</h2>${a?m.length?m.map(y=>`<div class="setting-row"><div><h3>${d(y.assessment_title)}</h3><p>Обнаружено ${d(A(y.snapshot_time))}</p></div><span class="score">${d(y.source_score||te(y.raw_score))}<small> / ${d(te(y.max_score))}</small></span></div>`).join(""):U("Оценок пока нет","Отсутствие балла не означает ноль.","grades"):B("Оценки")}</section>`}else if(["homework","materials"].includes(i))p=await(await import("./pages-workspace.js?v=141")).renderEmbedded(e,i,r);else{let a;try{a=await e.api(`/schedule?from=${k()}&to=${O(k(),7)}`)}catch(m){if(m.code!=="BLOCKED_EXTERNAL")throw m}p=`<div class="two-col"><section class="card"><div class="card-head"><h2>Ближайшие занятия</h2></div>${a?X(a.items.filter(m=>m.subject_id===r).slice(0,5)):B("Занятия")}${V(a)}</section><section class="card card-pad"><div class="icon-box mb">${$("book")}</div><h2>Всё по предмету</h2><p class="annotation">Темы и КМ доступны только из разрешённого источника. Задания, материалы и блокноты — самостоятельные функции StudPulse.</p><div class="row mt"><a class="btn soft" href="/subjects/${r}?tab=homework">${$("homework")}Задания</a><a class="btn" href="/notes?subject=${r}">${$("book")}Блокноты</a></div><div class="source-note mt">Источник: ${d(n.provider)}</div></section></div>`}return`${N(n.title,"Единое пространство предмета",`<button class="btn ${e.state.settings.favorites.includes(r)?"soft":""}" data-action="favoriteSubject">${$("heart")}В избранное</button>`)}<div class="filter-bar"><nav class="tabs" aria-label="Разделы предмета">${Object.entries({overview:"Обзор",topics:"Темы",grades:"Оценки и КМ",homework:"Задания",materials:"Материалы",notes:"Блокноты"}).map(([a,m])=>`<a class="tab ${a===i?"active":""}" href="${a==="notes"?"/notes?subject="+r:"/subjects/"+r+"?tab="+a}" ${a===i?'aria-current="page"':""}>${m}</a>`).join("")}</nav></div>${p}`})(o,c.split("/")[2]):c.startsWith("/teachers/")?(async function(e,r){const n=new URLSearchParams(location.search).get("date")||k(),i=await e.api(`/teachers/${r}?from=${n}&to=${O(n,6)}`),p=i.teacher;return e.actions.day=a=>e.navigate(`/teachers/${r}?date=${a.dataset.value}`),`${N(p.name,p.department||"Кафедра не предоставлена")}<div class="notice neutral mb">${$("shield")}<span>Показаны только разрешённые занятия вашей группы. Полное расписание преподавателя и закрытые контакты не раскрываются.</span></div><div class="card"><div class="card-head"><h2>Занятия на неделю</h2></div>${X(i.schedule.items)}${V(i.schedule)}</div>`})(o,c.split("/")[2]):c.startsWith("/rooms/")?(async function(e,r){const n=await e.api(`/rooms/${r}`);return`${N(n.official_room_code,n.building_name)}<div class="card card-pad"><div class="icon-box mb">${$("pin")}</div><h2>${d(n.building_name)}</h2><p class="annotation">${d(n.address)}</p><div class="row wrap mt"><a class="btn" href="/map?room=${encodeURIComponent(n.official_room_code||"")}">${$("pin")}На карте кампуса</a>${n.building_verified?`<a class="btn primary" href="${i=n.address,p=n.lat,a=n.lon,`https://yandex.ru/maps/?mode=routes&rtext=~${encodeURIComponent(p&&a?`${p},${a}`:i)}`}" target="_blank" rel="noreferrer">${$("map")}Маршрут до корпуса</a>`:""}</div>${n.building_verified?"":'<div class="notice amber mt">Расположение не подтверждено. Маршрут не построен.</div>'}<p class="annotation">${n.location_verified&&n.floor!==null?`Этаж: ${d(n.floor)}`:"Положение аудитории внутри здания не подтверждено. Схема этажа не предоставлена."}</p></div>`;var i,p,a})(o,c.split("/")[2]):""}
async function P(o,c){
    if (o.statistics?.resource === c) return o.statistics.data;
    try{return await o.api(`/${c}`)}catch(e){if(e.code==="BLOCKED_EXTERNAL")return null;throw e}}
const loadBars = () => import("./pages-bars.js?v=126");
const loadStatistics = () => import("./pages-statistics.js?v=127");
async function ne(o){
    const [{renderGradeBook}, c] = await Promise.all([loadBars(), P(o, "grades")]);
    return`<div class="grades-overview">${c?renderGradeBook(o,c):N("Оценки","Результаты обучения")+`<div class="card">${B("Оценки")}</div>`}</div>`}
async function ie(context, path = "/rating") {
    const [{renderRating, ratingTabs}, data] = await Promise.all([loadStatistics(), P(context, "rating")]);
    const tabs = path.startsWith("/rating") ? ratingTabs("bars") : "";
    return tabs + (data ? renderRating(context, data, path) : N("Рейтинг") + B("Рейтинг"));
}
async function re(context, path = "/attendance") {
    const [{renderAttendance}, data] = await Promise.all([loadStatistics(), P(context, "attendance")]);
    return renderAttendance(context, data, path);
}

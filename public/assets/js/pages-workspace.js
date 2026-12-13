import{icon as p}from"./icons.js?v=114";import{esc as t,heading as C,empty as j,subjectOptions as te,safeSubjects as B,btn as _,markdown as N,bindReport as ae}from"./ui.js?v=113";import{formatDate as I,dayKey as ie,dateValue as re,timeUntilDeadline}from"./time.js?v=110";import{endpoint as T}from"./api.js?v=123";import{renderBarsBlocks as se}from"./pages-bars.js?v=125";import{journal as le}from"./pages-journal.js?v=117";import{finishDriveCopies as ne}from"./drive-sync.js?v=123";export async function renderPage(i,c){if(c==="/homework"){const e=new URLSearchParams(location.search),n=e.get("source")==="bars"&&i.state.user.barsConnected,a=e.get("lessonTitle"),m=i.state.user.barsConnected&&!a?`<nav class="tabs study-source-tabs" aria-label="Задания">
      <a class="tab ${n?"":"active"}" href="/homework">Задания</a>
      <a class="tab ${n?"active":""}" href="/homework?source=bars">БАРС</a>
    </nav>`:"",r=C(a||"Задания",a?"К паре":"")+m;if(n)try{return r+se(await i.api("/bars/section?section=assignments"),"Задания")}catch(d){if(d.status===401)throw d;return r+`<section class="card">${j("Задания БАРС",d.message,"homework")}</section>`}return r+await W(i)}return c.startsWith("/homework/")?(async function(e,n){const a=await e.api(`/homework/${n}`),m=await B(e.api);Q(e,m,null,a),ae(e,"homework",n);const r=a.author_user_id===e.state.user.id||e.state.user.group?.canManageContent;return e.actions.completeHomework=async()=>{await e.api(`/homework/${n}/complete`,{method:"POST",body:{completed:!a.completed}}),e.toast("Личный статус сохранён"),await e.refresh()},e.actions.deleteHomework=()=>{e.modal("Удалить задание?",`<div class="modal-actions">${_("Отмена","closeModal")}${_("Удалить","confirmDeleteHomework","trash","danger")}</div>`)},e.actions.confirmDeleteHomework=async()=>{await e.api(`/homework/${n}`,{method:"DELETE",body:{revision:Number(a.revision)}}),e.closeModal(),e.toast("Задание удалено"),await e.navigate("/homework")},e.actions.addExample,e.actions.addExample=async()=>{const d=(await e.api("/library?visibility=group")).items.filter(h=>h.owner_user_id===e.state.user.id);e.modal("Пример выполненного задания",d.length?`<div class="notice amber">${p("info")}<span>Это решение пользователя, не проверенное преподавателем. Не публикуйте чужие работы и персональные данные без прав.</span></div><form data-form="example" class="form-grid"><label class="field">Название<input name="title" required maxlength="180"></label><label class="field">Ваш групповой материал<select name="materialId" required>${d.map(h=>`<option value="${t(h.id)}">${t(h.title)}</option>`).join("")}</select></label><label class="field">Описание<textarea name="description" maxlength="5000"></textarea></label><label><input name="rights" type="checkbox" required>У меня есть право на публикацию этой работы</label><button class="btn primary" type="submit">Опубликовать пример</button></form>`:j("Сначала добавьте материал","Загрузите свой файл в библиотеку с видимостью «Для группы», затем прикрепите его как пример.","upload",'<a class="btn primary" href="/library">В библиотеку</a>'))},e.actions["form:example"]=async d=>{await e.api(`/homework/${n}/examples`,{method:"POST",body:{materialId:d.get("materialId"),title:d.get("title"),description:d.get("description"),rightsConfirmed:d.get("rights")==="on"}}),e.closeModal(),e.toast("Пример опубликован для группы"),await e.refresh()},e.actions.revokeExample=async d=>{await e.api(`/homework/${n}/examples/${d.dataset.value}`,{method:"DELETE",body:{}}),e.toast("Пример отозван, доступ к его материалу закрыт"),await e.refresh()},e.actions.attachHomework=async()=>{const d=(await e.api(a.group_id?"/library?visibility=group":"/library?visibility=private")).items;e.modal("Прикрепить материал",`<form data-form="attachHomework" class="form-grid"><label class="field">Материал<select name="materialId" required>${d.map(h=>`<option value="${t(h.id)}">${t(h.title)}</option>`).join("")}</select></label><button class="btn primary" type="submit">Прикрепить</button></form>`)},e.actions["form:attachHomework"]=async d=>{await e.api(`/homework/${n}/attachments`,{method:"POST",body:{materialId:d.get("materialId")}}),e.closeModal(),e.toast("Материал прикреплён"),await e.refresh()},`${homeworkHeading(a,r?`<button class="btn" data-action="editHomework">${p("edit")}Изменить</button><button class="icon-btn" data-action="deleteHomework" aria-label="Удалить задание">${p("trash")}</button>`:"")}<div class="two-col"><div class="stack"><section class="card card-pad"><div class="row mb"><a class="btn" href="/notes?${t(new URLSearchParams({homework:a.id,title:a.title,subject:a.subject_id||"",subjectTitle:a.subject_title||"",back:"/homework/"+a.id}))}">${p("book")}В блокнот</a></div><span class="badge">${a.group_id?t(e.state.user.group?.code):"Личное"}</span>${a.subject_title?`<span class="badge">${t(a.subject_title)}</span>`:""}<div class="prose mt">${N(a.description||"Описание не добавлено")}</div><button class="btn ${a.completed?"soft":"primary"} mt" data-action="completeHomework">${p("check")}${a.completed?"Выполнено мной · отменить":"Отметить выполненным"}</button><p class="annotation">Статус виден только вам и не меняет задание для группы.</p></section></form></section></div><div class="stack"><section class="card card-pad"><div class="between"><h2>Примеры выполнения</h2><button class="icon-btn" data-action="addExample" aria-label="Добавить пример">${p("plus")}</button></div><p class="annotation">Решения пользователей, не проверенные преподавателем.</p>${a.examples.length?a.examples.map(d=>`<div class="setting-row"><div><h3><a href="/materials/${t(d.material_id)}">${t(d.title)}</a></h3><p>${t(d.author_name)} · Не проверено</p></div>${d.uploader_user_id===e.state.user.id?`<button class="icon-btn" data-action="revokeExample" data-value="${t(d.id)}" aria-label="Отозвать пример">${p("trash")}</button>`:""}</div>`).join(""):'<p class="annotation">Пока никто не поделился примером.</p>'}<button class="btn soft wide mt" data-action="addExample">${p("plus")}Поделиться примером</button></section><section class="card card-pad"><div class="between"><h2>Вложения</h2>${r?`<button class="icon-btn" data-action="attachHomework" aria-label="Прикрепить материал">${p("plus")}</button>`:""}</div>${a.attachments.map(d=>`<a class="btn wide mt" href="/materials/${t(d.id)}">${p("file")}${t(d.title)}</a>`).join("")||'<p class="annotation">Вложений пока нет.</p>'}</section><section class="card card-pad"><div class="between"><h2>История изменений</h2><button class="btn text" data-action="reportContent">Сообщить о проблеме</button></div>${a.versions.length?a.versions.map(d=>`<p class="annotation">${t(d.editor_name)} · ${t(I(d.created_at,{hour:"2-digit",minute:"2-digit"}))}</p>`).join(""):'<p class="annotation">После создания задание не менялось.</p>'}</section></div></div>`})(i,c.split("/")[2]):c==="/library"?C("Библиотека")+await Z(i):c.startsWith("/materials/")?(async function(e,n){let a;try{a=await e.api(`/materials/${n}`)}catch(o){if(o.code!=="DRIVE_LIBRARY_REQUIRED")throw o;return`<section class="card">${j("Подключите Google Drive",o.message,"cloud",H)}</section>`}const m=a.owner_user_id===e.state.user.id,r=new Map(a.files.map(o=>[o.id,o])),d=new AbortController,download=materialDownload(e,r,d.signal),h=async o=>{const f=r.get(o.dataset.filePreview);if(!f)return;const $=`/files/${f.id}`;try{const g=await e.api(`${$}/preview`);if(!o.isConnected)return;if(g.kind==="pdf"){const{renderPdfFirstPage:l}=await import("./pdf-preview.js?v=121");return void await l(o,T($)+"?preview=1",f.original_name,d.signal)}o.removeAttribute("role"),o.innerHTML=(function(l,s,u){const b=t(s+"?preview=1");switch(l.kind){case"image":return`<img class="file-preview-image" src="${b}" alt="${t(u)}">`;case"audio":return`<audio controls preload="metadata" src="${b}"></audio>`;case"video":return`<video controls playsinline preload="metadata" src="${b}"></video>`;case"text":return`<pre class="file-preview-text" tabindex="0"><code>${t(l.text||"Файл пуст")}</code></pre>`;case"document":return`<p class="muted">Текст документа</p><pre class="file-preview-text prose-preview" tabindex="0">${t(l.text.trim()||"В документе нет текста для предпросмотра.")}</pre>`;case"slides":return`<p class="muted">Текст первых слайдов</p>${l.slides.map((w,D)=>`<section><h3>Слайд ${D+1}</h3><pre class="file-preview-text prose-preview">${t(w.trim()||"На слайде нет текста.")}</pre></section>`).join("")}`;case"spreadsheet":return`<p class="muted">Первые строки таблицы</p>${l.sheets.map((w,D)=>`<details${D===0?" open":""}><summary>Лист ${D+1}</summary><div class="table-wrap" tabindex="0"><table class="data-table"><tbody>${w.map(P=>`<tr>${P.map(S=>`<td>${t(S)}</td>`).join("")}</tr>`).join("")}</tbody></table>${w.length?"":'<p class="muted">Нет данных для просмотра.</p>'}</div></details>`).join("")}`;case"archive":return`<p class="muted">Содержимое ZIP</p><ul class="file-preview-archive">${l.entries.map(w=>`<li>${t(w)}</li>`).join("")}</ul>`;default:return'<p class="muted">Этот файл можно открыть после скачивания.</p>'}})(g,T($),f.original_name)+(g.partial?'<p class="muted mt-sm">Показана часть файла.</p>':""),o.querySelector("img, audio, video")?.addEventListener("error",()=>{o.textContent="Браузер не смог открыть этот формат. Можно скачать оригинал."},{once:!0})}catch(g){o.isConnected&&(o.textContent=g.message)}};e.mounted=()=>{const[o,...f]=document.querySelectorAll(".material-detail [data-file-preview]");if(e.cleanup=()=>d.abort(),o&&h(o),!f.length)return;const $=new IntersectionObserver(g=>{for(const{target:l,isIntersecting:s}of g)s&&l.isConnected&&($.unobserve(l),h(l))},{rootMargin:"240px"});f.forEach(g=>$.observe(g)),e.cleanup=()=>{$.disconnect(),d.abort()}};e.actions.copyMaterialLink=async()=>{await navigator.clipboard.writeText(new URL("/materials/"+n,location.origin).href);e.toast("Ссылка скопирована")};const k=a.visibility==="group"?" Файлы связанной библиотеки Drive можно переместить в корзину отдельно в настройках синхронизации.":"",y=async(o,f)=>{if(await G(e,n,o.drive))return e.closeModal(),f?e.navigate("/library"):e.refresh();e.actions.retryCopyDeletion=async()=>{const $=await e.api(`/materials/${n}/drive`,{method:"POST",body:{phase:"delete"}});await y({drive:$},f)},e.actions.leaveCopyDeletion=async()=>(e.closeModal(),f?e.navigate("/library"):e.refresh()),e.modal("Удалено в StudPulse",`<p>Удаление части копий Google Drive не подтверждено.</p><div class="modal-actions">${_("Закрыть","leaveCopyDeletion")}${_("Повторить удаление копий","retryCopyDeletion","refresh")}</div>`)};e.actions.editMaterial=()=>e.modal("Изменить материал",`<form data-form="materialEdit" class="form-grid">
    <label class="field">Название<input name="title" value="${t(a.title)}" maxlength="180" required></label>
    <label class="field">Описание<textarea name="description" maxlength="50000">${t(a.description||"")}</textarea></label>
    <label class="field">Категория<select name="category">${O(a.category)}</select></label>
    <button class="btn primary" type="submit">Сохранить</button></form>`),e.actions["form:materialEdit"]=async o=>{await e.api(`/materials/${n}`,{method:"PATCH",body:Object.fromEntries(o)}),e.closeModal(),await e.refresh()},e.actions.deleteMaterial=()=>e.modal("Удалить материал?",`<p>Материал и его файлы исчезнут из библиотеки.${k}</p><div class="modal-actions">${_("Отмена","closeModal")}${_("Удалить","confirmDeleteMaterial","trash","danger")}</div>`),e.actions.confirmDeleteMaterial=async()=>{const o=await e.api(`/materials/${n}`,{method:"DELETE",body:{}});await y(o,!0)},e.actions.deleteMaterialFile=o=>{const f=a.files.find($=>$.id===o.dataset.file);f&&(e.actions.confirmDeleteMaterialFile=async()=>{const $=await e.api(`/files/${f.id}`,{method:"DELETE",body:{}});await y($,!1)},e.modal("Удалить файл?",`<p>«${t(f.original_name)}» исчезнет из карточки.${k}</p>
      <div class="modal-actions">${_("Отмена","closeModal")}${_("Удалить","confirmDeleteMaterialFile","trash","danger")}</div>`))},e.actions.addMaterialFile=()=>e.modal("Добавить файлы",`<form data-form="version" class="form-grid">
    <label class="field">Файлы<input name="file" type="file" required multiple></label>
    <button class="btn primary" type="submit">${p("plus")}Добавить</button>
  </form>`),e.actions.replaceMaterialFile=o=>e.modal("Загрузить новую версию",`<form data-form="version" class="form-grid">
    <input type="hidden" name="replaces" value="${t(o.dataset.file)}">
    <label class="field">Новая версия файла<input name="file" type="file" required></label>
    <button class="btn primary" type="submit">Загрузить</button></form>`),e.actions["form:version"]=async(o,f)=>{const $=z(o);if(!$.length)throw new Error("Выберите файлы");await K(e,n,$,f,o.get("replaces")),e.closeModal(),await e.refresh()},e.actions.retryMaterialCopies=async()=>{const o=await e.api(`/materials/${n}/drive`,{method:"POST",body:{phase:"copy"}});await G(e,n,o),await e.refresh()};const x=[a.visibility==="private"?"Личный материал":a.library_teacher,a.subject_title,R[a.category],a.author_name,I(a.created_at)].filter(Boolean).join(" · "),E=a.lessons.map(o=>`<a class="btn" href="/schedule?date=${t(ie(re(o.start_at)))}${a.visibility==="group"?`&amp;materialLesson=${t(o.id)}`:""}">${p("schedule")}${t(I(o.start_at,{hour:"2-digit",minute:"2-digit"}))} · ${t(o.class_type)}</a>`).join(""),M=a.files.map(o=>`<article class="material-file"><h3 class="material-file-title">${t(o.original_name)}${materialSize(o.size_bytes)}</h3>
    <div class="file-preview" data-file-preview="${t(o.id)}" role="status">Загружаем предпросмотр…</div>
    <div class="row material-file-actions">${(function(f){const g=f.drive_url&&f.drive_status==="synced"?`<a class="btn" href="${t(f.drive_url)}" target="_blank" rel="noopener noreferrer">${p("cloud")}Открыть в Google Drive</a>`:"";return`${download(f)}${g}`})(o)}
    ${m?`<button class="btn" data-action="replaceMaterialFile" data-file="${t(o.id)}">Новая версия</button>
        <button class="icon-btn danger" data-action="deleteMaterialFile" data-file="${t(o.id)}" aria-label="Удалить ${t(o.original_name)}">${p("trash")}</button>`:""}</div></article>`).join("");return`<div class="material-detail">${C(a.title,x,copyMaterialLinkButton+(m?`${_("Изменить","editMaterial","edit")}${a.visibility==="group"&&a.files.length?_("Синхронизировать копии","retryMaterialCopies","refresh"):""}<button class="btn danger" data-action="deleteMaterial">${p("trash")}Удалить</button>`:""))}
    <section class="card card-pad">
      ${E?`<div class="row mb">${E}</div>`:""}
      ${a.description?`<div class="prose mb">${N(a.description)}</div>`:""}
      <div class="between material-files-head"><h2>Файлы</h2>${m?_("Добавить","addMaterialFile","plus","primary"):""}</div>
      <div data-material-files>${M||'<p class="annotation">Пока нет файлов</p>'}</div>
    </section></div>`})(i,c.split("/")[2]):c==="/notifications"?(async function(e){const n=new URLSearchParams(location.search),a=`/notifications?${n}`,m=n.get("unread")==="1",r=n.get("type")||"",d={"":"Все категории",homework:"Домашние задания",deadline:"Дедлайны",announcement:"Объявления",example:"Примеры решений",journal:"Журнал",bars_grade:"Оценки БАРС",bars_absence:"Пропуски БАРС",bars_retake:"Пересдачи",bars_grade_change:"Изменения оценок",bars_assessment:"Аттестации",bars_thanks:"Благодарности",bars_order:"Приказы",bars_discipline:"Дисциплина",bars_event:"События БАРС",bars_status:"Статус обучения",bars_other:"Прочее в БАРС",schedule_change:"Расписание",control_reminder:"Контрольные мероприятия",market:"СтудМаркет",material:"Материалы",push_test:"Проверка доставки",mpei_mail:"Почта МЭИ"},h=(s,u)=>{const b=new URLSearchParams(n);b.delete("cursor"),s?b.set("unread","1"):b.delete("unread");const w=b.toString();return`<a class="tab ${s===m?"active":""}" href="/notifications${w?"?"+t(w):""}" ${s===m?'aria-current="page"':""}>${u}</a>`},k=s=>s.type==="market"&&s.related_type==="marketReports"?'<a class="text-link" href="/market/admin?tab=reports">Открыть жалобы СтудМаркета</a>':s.type==="market"&&s.related_type==="marketAdmin"?'<a class="text-link" href="/market/admin?tab=orders">Открыть заказы СтудМаркета</a>':s.type==="market"&&["marketFinance","marketSettings"].includes(s.related_type)?'<a class="text-link" href="/market?view=settings">Открыть настройки СтудМаркета</a>':s.type==="market"?`<a class="text-link" href="/market?${s.related_type==="marketOrder"?"order":s.related_type==="marketChat"?"chat":"listing"}=${encodeURIComponent(s.related_id??"")}">Открыть в СтудМаркете</a>`:s.type==="material"?'<a class="text-link" href="/materials/'+encodeURIComponent(s.related_id)+'">Открыть материал</a>':s.related_type==="homework"?`<a class="text-link" href="/homework/${t(s.related_id)}">Открыть задание</a>`:s.related_type==="journal"?'<a class="text-link" href="/headman?view=past">Открыть журнал</a>':s.related_type==="mpei_mail"?s.mailQuery?`<a class="text-link" href="/mail?${t(new URLSearchParams({...s.mailQuery,notice:s.id}))}">Открыть письмо</a>`:'<a class="text-link" href="/mail">Открыть почту</a>':["bars_grade","bars_grade_change","bars_retake"].includes(s.type)?'<a class="text-link" href="/grades">Оценки</a>':s.type==="bars_absence"?'<a class="text-link" href="/attendance">Пропуски</a>':s.type==="control_reminder"&&/^\d{4}-\d{2}-\d{2}$/.test(s.related_id||"")?`<a class="text-link" href="/schedule?date=${t(s.related_id)}">Расписание</a>`:s.type==="schedule_change"?'<a class="text-link" href="/schedule">Расписание</a>':s.type.startsWith("bars_")&&["thanks","orders","events","rating-discipline","attestations","scholarships","profile"].includes(s.related_type)?'<a class="text-link" href="/bars?section='+encodeURIComponent(s.related_type)+'">Открыть в кабинете БАРС</a>':"",y=({items:s,nextCursor:u})=>`<div class="card">${s.length?s.map(b=>`<article class="list-item notification-item ${b.read_at?"":"unread"}">
    <div class="icon-box">${p("notifications")}</div>
    <div class="list-item-main"><h3>${t(b.title)}</h3><p>${t(b.body)}</p>
      <div class="meta"><time>${t(I(b.receivedAt||b.created_at,{hour:"2-digit",minute:"2-digit"}))}</time>${k(b)}</div>
      <div class="row mt-sm">
        ${b.read_at?"":`<button type="button" class="btn" data-action="readNotification" data-value="${t(b.id)}">${p("check")}Отметить прочитанным</button>`}
        <button type="button" class="btn" data-action="deleteNotification" data-value="${t(b.id)}">${p("trash")}Удалить</button>
      </div>
    </div></article>`).join(""):j(m?"Нет непрочитанных":"Уведомлений нет","","notifications")}</div>${U({nextCursor:u})}`;let x,E="",M=0,o=!1;async function f(){if(o)return;const s=++M,u=await e.api(a);if(o||s!==M)return;const b=document.querySelector("#notification-list"),w=y(u);b&&w!==E&&(b.innerHTML=w,E=w,e.refreshUnread())}const $=()=>{document.hidden||!navigator.onLine||n.has("cursor")||f().catch(()=>{})};e.mounted=()=>{x=setInterval($,3e4),document.addEventListener("visibilitychange",$)},e.cleanup=()=>{o=!0,clearInterval(x),document.removeEventListener("visibilitychange",$)};const g=async(s,u,b="")=>{await e.api(`/notifications/${encodeURIComponent(s.dataset.value)}${b}`,{method:u,body:{}}),await f()};e.actions.readNotification=s=>g(s,"PATCH","/read"),e.actions.deleteNotification=s=>g(s,"DELETE"),e.onChange=({target:s})=>{if(s.id!=="notification-type")return;const u=new URLSearchParams(n);u.delete("cursor"),s.value?u.set("type",s.value):u.delete("type"),e.navigate(u.size?"/notifications?"+u:"/notifications",!0)};const l=await e.api(a);return(r==="comment"||l.items.some(s=>s.type==="comment"))&&(d.comment="Комментарии"),E=y(l),`${C("Уведомления","",'<a class="btn" href="/settings#notification-settings">Настроить</a>')}
    <div class="notification-controls">
    <nav class="tabs" aria-label="Уведомления">${h(!1,"Все")}${h(!0,"Непрочитанные")}</nav>
    <div class="filter-bar"><label for="notification-type">Категория</label><select name="type" id="notification-type">
      ${Object.entries(d).map(([s,u])=>`<option value="${t(s)}" ${s===r?"selected":""}>${t(u)}</option>`).join("")}</select>
      </div></div>
    ${n.has("cursor")?'<p><a class="text-link" href="/notifications">К новым уведомлениям</a></p>':""}
    <div id="notification-list">${E}</div>`})(i):c.startsWith("/headman")?le(i):`<div class="card">${j("Раздел не найден","Выберите пункт в меню.","book")}</div>`}export async function renderEmbedded(i,c,e){return c==="homework"?W(i,e):c==="materials"?Z(i,e):""}function V(i=null){const c=new URLSearchParams(location.search);return c.delete("tab"),c.delete("lessonTitle"),i&&c.set("subject",i),c}function U(i){if(!i.nextCursor)return"";const c=new URL(location.href);return c.searchParams.set("cursor",i.nextCursor),`<div class="row mt"><a class="btn" href="${t(c.pathname+c.search)}">Следующая страница ${p("chevron")}</a></div>`}function q(i){i.actions["form:filter"]=c=>{const e=new URL(location.href);e.searchParams.delete("cursor");for(const[n,a]of c)a?e.searchParams.set(n,a):e.searchParams.delete(n);i.navigate(e.pathname+e.search)}}async function W(context, subject = null) {
    const filters = V(subject);
    const [page, subjects] = await Promise.all([context.api("/homework?" + filters), B(context.api)]);
    q(context);
    const lesson = filters.get("lessonId") ? { lessonId: filters.get("lessonId"), lessonDate: filters.get("lessonDate") }
        : filters.get("meetingId") ? { meetingId: filters.get("meetingId") } : null;
    Q(context, subjects, subject, null, lesson);
    context.actions.completeHomework = async button => {
        const listWasOpen = Boolean(document.querySelector("[data-homework-completed]")?.open);
        const pageUrl = location.href;
        await context.api("/homework/" + button.dataset.value + "/complete", {
            method: "POST", body: { completed: button.dataset.completed !== "1" }
        });
        context.toast("Ваш статус выполнения сохранён");
        await context.refresh();
        const completed = document.querySelector("[data-homework-completed]");
        if (completed && listWasOpen && location.href === pageUrl) completed.open = true;
    };
    const now = Date.now(), open = [], completed = [];
    for (const task of page.items) {
        (task.completed ? completed : open).push(homeworkCard(task, now));
    }
    return `<div class="filter-bar"><form data-form="filter" class="row grow"><label><span class="sr-only">Поиск задания</span><input name="q" type="search" placeholder="Найти задание…" value="${t(filters.get("q")||"")}"></label><label><span class="sr-only">Статус задания</span><select name="status"><option value="">Все задания</option><option value="open" ${filters.get("status")==="open"?"selected":""}>Не выполнено</option><option value="completed" ${filters.get("status")==="completed"?"selected":""}>Выполнено мной</option></select></label><button class="btn" type="submit">${p("search")}Найти</button></form><button class="btn primary" data-action="createHomework">${p("plus")}Добавить задание</button></div>${open.length || !page.items.length ? `<div class="card">${open.join("") || j("Пока без заданий","Добавьте общее задание для своей проверенной группы.","homework",_("Добавить задание","createHomework","plus","primary"))}</div>` : ""}
        ${completed.length ? `<details class="card homework-completed" data-homework-completed>
            <summary>Выполненные задания (${completed.length})</summary>
            ${completed.join("")}
        </details>` : ""}
        ${U(page)}`;
}

function homeworkCard(r, now) {
    return `<article class="list-item"><button class="icon-btn ${r.completed?"active":""}" data-action="completeHomework" data-value="${t(r.id)}" data-completed="${r.completed?"1":"0"}" aria-label="${r.completed?"Снять отметку выполнения":"Отметить выполненным"}">${r.completed?p("check"):'<span class="check-circle"></span>'}</button><div class="list-item-main"><a href="/homework/${t(r.id)}"><h3>${t(r.title)}</h3></a><p>${t(r.description.slice(0,180))}</p><div class="meta"><span class="badge accent">${t(r.subject_title||"Общее задание")}</span><span>${p("clock")} ${homeworkDeadline(r, now)}</span><span>${t(r.author_name)}</span>${r.completed?'<span class="badge green">Выполнено мной</span>':""}</div></div><a class="icon-btn" href="/homework/${t(r.id)}" aria-label="Открыть задание">${p("chevron")}</a></article>`;
}

function Q(i,c,e=null,n=null,a=null){i.actions[n?"editHomework":"createHomework"]=()=>{const m=n,r=m?.due_at?new Date(`${m.due_at.replace(" ","T")}Z`):null,d=r?new Date(r.getTime()+108e5).toISOString().slice(0,16):"";i.modal(m?"Изменить задание":"Новое домашнее задание",`<form data-form="homeworkEdit" class="form-grid"><label class="field">Название<input name="title" value="${t(m?.title||"")}" maxlength="180" required placeholder="Что нужно сделать?"></label>${a||m?.ruz_lesson_id?"":`<label class="field">Предмет<select name="subjectId">${te(c,m?.subject_id||e)}</select></label>`}${!m&&i.state.user.group?'<label class="field">Доступ<select name="visibility"><option value="group">Группе</option><option value="private">Только мне</option></select></label>':""}<label class="field">Описание<textarea name="description" rows="5" maxlength="20000" placeholder="Условия, страницы, рекомендации…">${t(m?.description||"")}</textarea></label><label class="field">Сдать до · московское время<input type="datetime-local" name="dueAt" value="${d}"></label><button class="btn primary" type="submit">${p("check")}Сохранить</button></form>`),i.actions["form:homeworkEdit"]=async h=>{const k={title:h.get("title"),description:h.get("description"),subjectId:h.get("subjectId")||null,dueAt:h.get("dueAt")?`${h.get("dueAt")}:00+03:00`:null,...a||{},...!m&&h.has("visibility")?{visibility:h.get("visibility")}:{},...m?{revision:Number(m.revision)}:{}},y=await i.api(m?`/homework/${m.id}`:"/homework",{method:m?"PATCH":"POST",body:k});i.closeModal(),i.toast("Задание сохранено"),await i.navigate(`/homework/${y.id}`)}}}const R={examples:"Примеры / ДЗ",materials:"Материалы",lectures:"Лекции"},H='<a class="btn primary" href="/settings#integrations">Подключить Google Drive</a>',Y='<a class="btn" href="/settings#library-group">Настройки подгрупп</a>';function O(i){return Object.entries(R).map(([c,e])=>`<option value="${c}" ${i===c?"selected":""}>${e}</option>`).join("")}function z(i){return i.getAll("file").filter(c=>c.name)}const A=new WeakMap;async function K(i,c,e,n,a=null){const m=n.elements.namedItem("file").files;let r=A.get(n);for(r?.selection!==m&&(r={selection:m,offset:0,key:crypto.randomUUID()},A.set(n,r));r.offset<e.length;){const d=e.slice(r.offset,r.offset+20),h=new FormData;for(const y of d)h.append("files[]",y);a&&h.set("replaces",a);const k=await i.api(`/materials/${c}/files`,{method:"POST",body:h,idempotencyKey:r.key});await G(i,c,k.drive,k.files.map(y=>y.id)),r.offset+=d.length,r.key=crypto.randomUUID()}A.delete(n)}function F(i,c){i.actions["form:material"]=async(e,n)=>{const a=z(e);let m=n.dataset.createdId;m||(m=(await i.api("/materials",{method:"POST",body:{title:e.get("title"),description:e.get("description"),category:e.get("category"),...c(e)}})).id,n.dataset.createdId=m),a.length&&await K(i,m,a,n),i.closeModal(),await i.navigate(`/materials/${m}`)}}export async function openLessonMaterials(i,c){if(!c)return void i.modal("Материалы занятия",'<p>Обновите расписание, чтобы получить ссылку на материалы этой пары.</p><a class="btn" href="/library">Открыть библиотеку</a>');let e;try{e=await i.api(`/library/lesson?ref=${encodeURIComponent(c)}`)}catch(r){if(!["DRIVE_LIBRARY_REQUIRED","LESSON_SUBGROUP","GROUP_UNVERIFIED"].includes(r.code))throw r;return void i.modal("Материалы занятия",`<p>${t(r.message)}</p>${r.code==="DRIVE_LIBRARY_REQUIRED"?H:""}`)}const{lesson:n,items:a,canPublish:m}=e;i.actions.attachLessonMaterial=()=>i.modal("Прикрепить материал",`
    <p class="muted">${t(n.subject_title)} · ${t(I(n.start_at))}</p>
    <form data-form="material" class="form-grid">
      <label class="field">Название<input name="title" required maxlength="180"></label>
      <label class="field">Описание<textarea name="description" rows="4" maxlength="50000"></textarea></label>
      <label class="field">Категория<select name="category">${O("lectures")}</select></label>
      <label class="field">Файлы<input name="file" type="file" multiple required></label>
      <button class="btn primary" type="submit">Сохранить</button>
    </form>`),F(i,()=>({visibility:"group",lessonRef:c})),i.modal(n.subject_title,`<p class="muted">${t(I(n.start_at,{hour:"2-digit",minute:"2-digit"}))}</p>
    <div class="card">${a.map(r=>`<a class="list-item" href="/materials/${t(r.id)}"><div class="list-item-main"><h3>${t(r.title)}</h3><p>${t([R[r.category],r.author_name,I(r.created_at)].filter(Boolean).join(" · "))}</p></div>${p("chevron")}</a>`).join("")||j("Материалов к паре пока нет","","folder")}</div>
    <div class="modal-actions">${m?_("Прикрепить материал","attachLessonMaterial","plus","primary"):Y}</div>`)}function L(i,c){return`<a class="folder-tile" href="/library?${t(new URLSearchParams(c))}">${p("folder")}<span>${t(i)}</span>${p("chevron")}</a>`}async function Z(i,c=null){const e=V(c);e.delete("visibility");const n=!!(c||["subject","course","category","teacher","unfiled","all","legacy"].some(l=>e.has(l))),a=await i.api(n?"/library/subjects":"/library/subjects?tree=1");if(!n&&a.tree)return(async function(l,s,u){const b=s.get("directory")||u.id,w=new URLSearchParams({directory:b});for(const v of["q","cursor"])s.has(v)&&w.set(v,s.get(v));let D;try{D=await l.api(`/library?${w}`)}catch(v){if(v.code!=="DRIVE_FOLDER_MISSING")throw v;return`<div class="card">${j("Папка недоступна",v.message,"folder",'<a class="btn" href="/library">К общей папке</a>')}</div>`}const{path:P,items:S}=D.directory,J=v=>"/library?"+new URLSearchParams({directory:v}),X=P.map((v,ee)=>ee===P.length-1?`<strong aria-current="page">${t(v.name)}</strong>`:`<a class="text-link" href="${t(J(v.id))}">${t(v.name)}</a>`).join('<span aria-hidden="true">/</span>');return l.actions.createMaterial=()=>{l.modal("Добавить материал",`<form data-form="material" class="form-grid">
      <p class="muted library-path">${t(P.map(v=>v.name).join(" / "))}</p>
      <label class="field">Название<input name="title" maxlength="180" required></label>
      <label class="field">Текст<textarea name="description" maxlength="50000" rows="4"></textarea></label>
      <label class="field">Файлы<input name="file" type="file" multiple required></label>
      <button class="btn primary" type="submit">Загрузить</button></form>`)},F(l,()=>({visibility:"group",directory:b})),q(l),`<div class="between mb"><nav class="row library-path" aria-label="Путь папки">${X}</nav>${_("Добавить","createMaterial","plus","primary")}</div>
    ${u.ready?"":'<p class="notice neutral mb">Папки появятся после первого обхода Google Drive.</p>'}
    <div class="row mb"><a class="btn" href="/library?legacy=1">По предметам</a><a class="btn" href="/library?all=1">Все материалы</a></div>
    <form data-form="filter" class="row mb"><label class="grow"><span class="sr-only">Поиск</span><input name="q" type="search" placeholder="Найти в папке…" value="${t(s.get("q")||"")}"></label><button class="icon-btn" type="submit" aria-label="Найти">${p("search")}</button></form>
    ${S.length?`<div class="folder-grid mb">${S.map(v=>L(v.name,{directory:v.id})).join("")}</div>`:""}
    ${D.items.length?`<div class="card">${D.items.map(v=>`<a class="list-item" href="/materials/${t(v.id)}">
      <div class="icon-box">${p("file")}</div><div class="list-item-main"><h3>${t(v.title)}</h3><p>${t(v.author_name)}</p></div>${p("chevron")}</a>`).join("")}</div>`:S.length?"":`<div class="card">${j("В папке пока нет материалов","","folder")}</div>`}${U(D)}`})(i,e,a.tree);if(!a.groupAvailable)return`<div class="card">${j("Подключите Google Drive","Подключите Google Drive, чтобы открыть групповые материалы.","cloud",H)}</div>`;const m=a.groupItems,r=e.get("subject")||e.get("course")||"",d=Object.hasOwn(R,e.get("category"))?e.get("category"):null,h=m.find(l=>(l.id||l.title)===r),k=e.get("subject")?{subject:e.get("subject")}:r?{course:r}:{},y=r?(a.teacherFolders||[]).filter(l=>(l.subject_id||l.course_title)===r):[],x=y.find(l=>l.library_variant===e.get("teacher")),E=l=>l.teacher||"Материалы подгруппы",M=a.selectedGroupId?_("Добавить","createMaterial","plus","primary"):Y;q(i),i.actions.createMaterial=()=>{const l=a.publishItems.map(u=>`<option value="${t(u.id?`id:${u.id}`:`course:${u.title}`)}" ${(u.id||u.title)===r?"selected":""}>${t(u.title)}</option>`).join(""),s=O(d||"materials");i.modal("Добавить материал",`<form data-form="material" class="form-grid">
      <label class="field">Название<input name="title" maxlength="180" required></label>
      <label class="field">Предмет<select name="folder"><option value="">Указать название вручную</option>${l}</select></label>
      <label class="field">Название, если предмета нет в списке<input name="courseTitle" maxlength="240" value="${t(e.get("course")||"")}"></label>
      <label class="field">Папка<select name="category">${s}</select></label>
      <label class="field">Текст<textarea name="description" maxlength="50000" rows="5"></textarea></label>
      <label class="field">Файлы<input name="file" type="file" multiple></label>
      <button class="btn primary" type="submit">Сохранить</button>
    </form>`)},F(i,l=>{const s=l.get("folder"),u=s.startsWith("course:")?s.slice(7):s?null:l.get("courseTitle"),b=s.startsWith("id:")?s.slice(3):null;return{visibility:"group",subjectId:b,courseTitle:u,libraryVariant:x&&(b||u)===r?x.library_variant:null}});const o='<a class="text-link" href="/library">Все предметы</a>';if(!(r||e.has("all")||e.has("unfiled")||e.has("q")))return`<div class="between mb"><h2>Предметы</h2>${M}</div><div class="folder-grid">
      ${m.map(l=>L(!a.selectedGroupId&&l.id&&l.group_code?`${l.title} · ${l.group_code}`:l.title,l.id?{subject:l.id}:{course:l.title})).join("")}
      ${L("Без предмета",{unfiled:"1"})}${L("Все материалы",{all:"1"})}
    </div>`;e.set("visibility","group");const f=await i.api(`/library?${e}`),$=f.items.map(l=>`<a class="list-item" href="/materials/${t(l.id)}">
    <div class="icon-box">${p(l.file_count>0?"file":"notes")}</div>
    <div class="list-item-main"><h3>${t(l.title)}</h3><p>${t([l.subject_title,l.library_teacher,R[l.category],l.author_name,I(l.created_at),l.lesson_start?`Пара ${I(l.lesson_start)}`:""].filter(Boolean).join(" · "))}</p></div>${p("chevron")}
  </a>`).join(""),g=d?R[d]:e.has("unfiled")?"Без предмета":"Все материалы";return`<div class="between mb"><div>${r?`<a class="text-link" href="/library?${t(new URLSearchParams({...k,...x?{teacher:x.library_variant}:{}}))}">${t(x?E(x):h?.title||r)}</a>`:o}<h2>${g}</h2></div>${M}</div>
    ${r&&!x&&y.length?`<div class="folder-grid mb">${y.map(l=>L(E(l),{...k,teacher:l.library_variant})).join("")}</div>`:""}
    <form data-form="filter" class="row mb"><label class="grow"><span class="sr-only">Поиск</span><input name="q" type="search" placeholder="Найти материал…" value="${t(e.get("q")||"")}"></label><button class="icon-btn" type="submit" aria-label="Найти">${p("search")}</button></form>
    <div class="card">${$||j("Папка пуста","","folder")}</div>${U(f)}`}async function G(i,c,e,n=[]){const a=await ne(i,`/materials/${c}/drive`,e,{files:n});return!a?.failed&&!a?.interrupted||(i.toast(`Изменения сохранены в StudPulse. Часть операций в Google Drive нужно повторить${a.errorCode?" · "+a.errorCode:""}.`),!1)}
function homeworkDeadline(task, now, detail = false) {
    if (!task.due_at) return detail ? "Без срока сдачи" : "Без срока";
    const deadline = re(task.due_at);
    const label = t(I(task.due_at, { hour: "2-digit", minute: "2-digit" }));
    if (!Number.isFinite(deadline?.getTime())) return label;
    const remaining = task.completed ? null : timeUntilDeadline(task.due_at, now);
    return `<time datetime="${deadline.toISOString()}">${detail ? "Сдать до " : ""}${label}</time>${remaining
        ? ` <span class="homework-remaining${remaining.tone ? " " + remaining.tone : ""}">${t(remaining.text)}</span>`
        : ""}`;
}

function homeworkHeading(task, actions) {
    return `<div class="page-heading">
        <div><h1>${t(task.title)}</h1><p>${homeworkDeadline(task, Date.now(), true)} · Версия ${t(task.revision)}</p></div>
        ${actions ? `<div class="page-actions">${actions}</div>` : ""}
    </div>`;
}

const sizeFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
const sizeUnits = ["Б", "КБ", "МБ", "ГБ"];
function materialSize(rawBytes) {
    if (rawBytes == null || rawBytes === "") return "";
    let size = Number(rawBytes);
    if (!Number.isFinite(size) || size < 0) return "";
    let unit = 0;
    while (size >= 1024 && unit < sizeUnits.length - 1) {
        size /= 1024;
        unit++;
    }
    return ` <span class="material-file-size">· ${sizeFormat.format(size)} ${sizeUnits[unit]}</span>`;
}

const copyMaterialLinkButton = `<button class="icon-btn" type="button" data-action="copyMaterialLink"
    aria-label="Скопировать ссылку на материал" title="Скопировать ссылку"><svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m10 13 4-4m-5 7-1.5 1.5a3.5 3.5 0 0 1-5-5L7 8a3.5 3.5 0 0 1 5 0m0 8a3.5 3.5 0 0 0 5 0l4.5-4.5a3.5 3.5 0 0 0-5-5L15 8"/>
    </svg></button>`;

function materialDownload(context, files, signal) {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
        || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
    const standalone = ios && (navigator.standalone === true || matchMedia("(display-mode: standalone)").matches);
    const shareAvailable = standalone && typeof navigator.share === "function" && typeof navigator.canShare === "function";
    // File sharing requires a Blob. The ordinary download streams files of any size.
    const maxShareBytes = 16 * 1024 * 1024;
    let prepared, preparing = false;

    function useBrowser(link) {
        prepared = null;
        delete link.dataset.action;
        link.innerHTML = `${p("download")}Скачать`;
        if (navigator.userActivation?.isActive) link.click();
        else context.toast("Нажмите «Скачать», чтобы сохранить файл.");
    }

    async function share(link) {
        const file = prepared.file;
        try {
            await navigator.share({ files: [file] });
            prepared = null;
            link.innerHTML = `${p("download")}Скачать`;
        } catch (error) {
            if (error.name === "AbortError") return;
            if (error.name === "NotAllowedError" && navigator.userActivation?.isActive === false && !prepared.waited) {
                prepared.waited = true;
                link.innerHTML = `${p("download")}Сохранить в «Файлы»`;
                return;
            }
            useBrowser(link);
        }
    }

    if (shareAvailable) {
        context.actions.downloadMaterial = async link => {
            if (preparing) return;
            preparing = true;
            link.setAttribute("aria-busy", "true");
            try {
                if (prepared?.link === link) return await share(link);
                if (prepared?.link.isConnected) prepared.link.innerHTML = `${p("download")}Скачать`;
                prepared = null;
                const entry = files.get(link.dataset.file);
                const url = new URL(link.href);
                url.searchParams.set("share", "1");
                const response = await fetch(url, { signal, credentials: "same-origin", cache: "no-store" });
                if (!response.ok || response.redirected) {
                    response.body?.cancel().catch(() => {});
                    throw new Error("Не удалось скачать файл.");
                }
                const length = response.headers.get("Content-Length");
                if (!/^\d+$/.test(length ?? "") || Number(length) > maxShareBytes || Number(length) !== Number(entry.size_bytes)) {
                    response.body?.cancel().catch(() => {});
                    return useBrowser(link);
                }
                const blob = await response.blob();
                const file = new File([blob], entry.original_name, { type: blob.type || entry.mime_type || "" });
                if (signal.aborted) return;
                if (!navigator.canShare({ files: [file] })) return useBrowser(link);
                prepared = { link, file, waited: false };
                if (!navigator.userActivation?.isActive) {
                    prepared.waited = true;
                    link.innerHTML = `${p("download")}Сохранить в «Файлы»`;
                } else {
                    await share(link);
                }
            } catch (error) {
                if (!signal.aborted) throw error;
            } finally {
                preparing = false;
                link.removeAttribute("aria-busy");
            }
        };
        signal.addEventListener("abort", () => { prepared = null; }, { once: true });
    }
    return entry => {
        const size = Number(entry.size_bytes);
        const share = shareAvailable && entry.size_bytes != null && size >= 0 && size <= maxShareBytes;
        return `<a class="btn" href="${t(T(`/files/${entry.id}`))}" download="${t(entry.original_name)}"${
            standalone ? ' target="_blank" rel="noopener"' : ""}${
            share ? ` data-action="downloadMaterial" data-file="${t(entry.id)}"` : ""
        }>${p("download")}Скачать</a>`;
    };
}

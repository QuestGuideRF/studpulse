import{icon as h}from"./icons.js?v=114";import{esc as r,heading as ee,btn as w}from"./ui.js?v=113";import{formatDate as z}from"./time.js?v=110";import{lessonColor as te,lessonColors as G}from"./lesson-colors.js?v=110";import{subgroupFields as ae}from"./subgroup-picker.js?v=113";import{bindDriveSync as ne,finishDriveCopies as se}from"./drive-sync.js?v=124";import{mountWidgets as oe}from"./widgets.js?v=9";const re={indigo:"Индиго",teal:"Бирюзовый",blue:"Синий",violet:"Фиолетовый",rose:"Розовый",amber:"Янтарный",sky:"Голубой"};export async function renderPage(t){const q=ne(t),E=(/iPhone|iPad|iPod/.test(navigator.userAgent)||navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1)&&!navigator.standalone&&!matchMedia("(display-mode: standalone)").matches,R=!E&&"serviceWorker"in navigator&&"Notification"in window,[u,N,M,$]=await Promise.all([t.initialSettings??t.api("/settings"),t.api("/sessions"),t.api("/tokens"),t.api("/integrations/google")]);t.state.settings=u.preferences,t.state.settingsRevision=u.revision;let o=structuredClone(u.preferences);o.lessonColors=Object.fromEntries(Object.keys(G).map(e=>[e,te(e,o.lessonColors)]));const U=t.state.user.journal?.role,P=U==="headman"?"Староста":U==="deputy"?"Заместитель старосты":"",j=new Set(["schedule","settings","notifications","mail"]);P&&j.add("headman"),o.menu.includes("schedule")||o.menu.unshift("schedule"),o.menu.includes("bars")||o.menu.push("bars"),(!o.menu.includes("mail")||o.menu.indexOf("mail")>o.menu.indexOf("settings"))&&(o.menu=o.menu.filter(e=>e!=="mail"),o.menu.splice(Math.max(0,o.menu.indexOf("settings")),0,"mail")),P&&!o.menu.includes("headman")&&o.menu.push("headman");let S,A,H=null,m={},p=null;const Q=(e,a)=>JSON.stringify(e)===JSON.stringify(a),x=()=>t.state.user?.id===l.id,C=()=>{const e=document.querySelector('form[data-form="preferences"]');if(!e)return o;const a=new FormData(e);return{...o,theme:a.get("theme"),accent:a.get("accent")??o.accent,neon:a.has("neon"),lessonColors:Object.fromEntries(Object.keys(G).map(n=>[n,a.get(`lesson-color-${n}`)])),hiddenMenu:o.menu.filter(n=>!j.has(n)&&!a.has(`menu-${n}`)),subgroups:H?.group?{...o.subgroups,...Object.fromEntries([...a].filter(([n])=>n.startsWith("subgroup-")).map(([n,s])=>[n.slice(9),s]))}:o.subgroups}},W=()=>o.menu.map((e,a,n)=>{const s=j.has(e),i=r(t.sectionNames[e]||e);return`<div class="reorder-row"><label><input type="checkbox" name="menu-${r(e)}" ${s||!o.hiddenMenu.includes(e)?"checked":""} ${s?"disabled":""}><span>${i}</span></label><span></span>
      <button class="icon-btn" type="button" data-action="reorder" data-index="${a}" data-dir="-1" aria-label="Поднять ${i}" ${a===0?"disabled":""}>${h("left")}</button>
      <button class="icon-btn" type="button" data-action="reorder" data-index="${a}" data-dir="1" aria-label="Опустить ${i}" ${a===n.length-1?"disabled":""}>${h("chevron")}</button></div>`}).join(""),L=(e,a=!1)=>{S?.isConnected&&(S.textContent=e),A?.isConnected&&(A.hidden=!a)},D=(e,a)=>{const n={...e,...a};for(const s of["notifications","subgroups","lessonColors"])a[s]&&(n[s]={...e[s],...a[s]});return n},K=()=>(p||!Object.keys(m).length||(p=(async()=>{for(;Object.keys(m).length&&x();){const e=m;m={},L("Сохраняем…");const a=()=>t.api("/settings",{method:"PATCH",body:{revision:u.revision,preferences:D(u.preferences,e)}});try{let n;try{n=await a()}catch(s){if(s.code!=="VERSION_CONFLICT")throw s;Object.assign(u,await t.api("/settings")),n=await a()}Object.assign(u,n),x()&&(t.state.settings=n.preferences,t.state.settingsRevision=n.revision,t.applyPreferences(n.preferences)),L("Сохранено")}catch(n){m=D(e,m),L(n.message||"Не удалось сохранить",!0),S?.isConnected||t.toast("Не удалось сохранить настройки",!0);break}}})().finally(()=>{p=null})),p),y=e=>{const a={};for(const[n,s]of Object.entries(e))Q(s,o[n])||(a[n]=["notifications","subgroups","lessonColors"].includes(n)?Object.fromEntries(Object.entries(s).filter(([i,d])=>d!==o[n]?.[i])):s);return o=e,m=D(m,a),t.applyPreferences(o),K()};t.actions.retryPreferences=K,t.beforeLeave=()=>p,t.actions.chooseTheme=e=>(document.querySelector("[name=theme]").value=e.dataset.value,document.querySelectorAll(".theme-option").forEach(a=>{a.classList.toggle("selected",a===e),a.setAttribute("aria-pressed",String(a===e))}),y(C())),t.actions.toggleTheme=()=>{const e=document.documentElement.dataset.theme==="dark"?"light":"dark",a=document.querySelector(`.theme-option[data-value="${e}"]`);if(a)return t.actions.chooseTheme(a)},t.actions.reorder=e=>{const a=C(),n=[...a.menu],s=Number(e.dataset.index),i=s+Number(e.dataset.dir);if(i<0||i>=n.length)return;[n[s],n[i]]=[n[i],n[s]];const d=y({...a,menu:n});return document.querySelector("#order-menu").innerHTML=W(),d},t.onChange=e=>{const a=e.target,n=a.dataset.notify;n&&a.closest("#push-categories")&&!a.closest("[hidden]")?y({...o,notifications:{...o.notifications,[n]:a.checked}}):a.closest('form[data-form="preferences"]')&&y(C())},t.actions["form:preferences"]=()=>y(C()),t.cleanup=()=>{v.abort(),q.stop(),x()&&t.applyPreferences(t.state.settings)};const v=new AbortController,l=t.state.user,Y=$.library||{},B=new URLSearchParams(location.search).get("google"),V={connected:"Google Drive подключён.",continue:"Google Drive подключён. Подготовка папок и копий продолжается.",copy_error:"Google Drive подключён. Повторите синхронизацию копий.",permissions:"Google не выдал все разрешения. Подключите Drive ещё раз и подтвердите доступ к файлам StudPulse.",cancelled:"Подключение отменено.",expired:"Время подключения истекло. Начните подключение снова.",failed:"Не удалось подключить Google Drive. Проверьте настройки и попробуйте ещё раз."}[B];t.mounted=()=>{if(oe(t,v.signal),q.mount(),B==="continue"&&Y.available){const s=new URL(location.href);s.searchParams.delete("google"),history.replaceState(history.state,"",s),t.actions.googleRetryLibrary().catch(i=>t.toast(i.message))}S=document.querySelector("#settings-status"),A=document.querySelector("[data-action=retryPreferences]");const e=document.querySelector("#profile-email");l.barsConnected&&!l.email&&t.api("/bars/section?section=profile").then(({items:s})=>{e?.isConnected&&s[0]?.email&&(e.textContent=s[0].email)}).catch(()=>{});const a=document.querySelector("#subgroup-settings");a&&t.api("/schedule/subgroups").then(s=>{if(!a.isConnected)return;H=s;const i=o.subgroups?.group===s.group?o.subgroups:{};a.innerHTML=ae(s.items,i)+`<input type="hidden" name="subgroup-group" value="${r(s.group||"")}">`}).catch(()=>{a.isConnected&&(a.textContent="Подгруппы РУЗ сейчас недоступны.")});
    if (!worker) return;
    worker.addEventListener("controllerchange", checkWorker, {signal:v.signal});
    F();
    const n=()=>{!document.hidden&&navigator.onLine&&F(true)};
    window.addEventListener("online",n,{signal:v.signal}),document.addEventListener("visibilitychange",n,{signal:v.signal})},t.actions.pushInstall=()=>t.modal("Уведомления на iPhone","<p>В Safari нажми «Поделиться» → «На экран „Домой“». Затем открой StudPulse с новой иконки, зайди в настройки и нажми «Включить».</p>");
    const J=e=>{const a=e.toJSON?.(),n=d=>{if(a?.keys?.[d])return a.keys[d];const k=e.getKey?.(d);return k?btoa(String.fromCharCode(...new Uint8Array(k))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,""):null},s=n("p256dh"),i=n("auth");if(!s||!i)throw new Error("Браузер не предоставил ключи подписки. Выключи и снова включи Web Push.");return{endpoint:e.endpoint||a?.endpoint,keys:{p256dh:s,auth:i}}};
    let registration, subscription, pushKey;
    let checkId = 0, changing = false, awaitingReady = false;
    const worker = R ? navigator.serviceWorker : null;
    const active = reg => reg?.active?.state === "activated";
    const matchesKey = () => {
        const key = subscription?.options?.applicationServerKey;
        if (!key) return true;
        const bytes = new Uint8Array(key);
        return bytes.length === pushKey.length && bytes.every((byte, i) => byte === pushKey[i]);
    };

    function showPush(message, action = "", enabled = false) {
        const panel = document.querySelector("#web-push");
        if (!panel || v.signal.aborted) return;
        const toggle = panel.querySelector("[data-push-toggle]");
        panel.querySelector("[data-action=retryPush]").hidden = !!action || changing || Notification.permission === "denied";
        toggle.disabled = !action || changing;
        toggle.setAttribute("aria-disabled", String(toggle.disabled));
        toggle.dataset.action = action || "enablePush";
        toggle.textContent = action === "disablePush" ? "Выключить" : action === "resetPush" ? "Сбросить подписку" : "Включить";
        panel.querySelector("[data-push-state]").textContent = message;
        panel.querySelector("[data-action=testPush]").hidden = !enabled;
        panel.querySelector("#push-categories").hidden = !enabled;
        if (enabled) {
            for (const item of panel.querySelectorAll("[data-notify]")) {
                item.checked = o.notifications[item.dataset.notify] === true;
            }
        }
    }

    function waitForWorker() {
        showPush("Ждём запуска службы уведомлений. Статус обновится автоматически.");
        if (awaitingReady || !worker.ready) return;
        awaitingReady = true;
        worker.ready.then(ready => {
            if (!v.signal.aborted && !active(registration)) F(false, ready);
        }).catch(() => {});
    }

    function checkWorker() {
        if (!v.signal.aborted) F();
    }

    async function F(refreshSettings = false, ready = null) {
        if (!worker || v.signal.aborted || changing) return;
        const id = ++checkId;
        const current = () => id === checkId && !v.signal.aborted && x();
        try {
            const reg = ready || await worker.getRegistration();
            if (!current()) return;
            const candidate = reg?.active || reg?.installing || reg?.waiting;
            if (candidate && candidate.state !== "redundant") {
                candidate.addEventListener("statechange", checkWorker, {once:true, signal:v.signal});
            }
            if (reg !== registration) {
                subscription = pushKey = null;
                showPush("Проверяем подписку…");
            }
            registration = reg;
            if (!active(reg)) return waitForWorker();
            if (!reg.pushManager?.getSubscription || !reg.pushManager.subscribe) {
                return showPush("Этот браузер не поддерживает Web Push.");
            }
            if (Notification.permission === "denied") return showPush("Уведомления запрещены в браузере.");
            const local = await reg.pushManager.getSubscription();
            if (!current()) return;
            if (refreshSettings) await p;
            if (!current()) return;
            const [config, settings] = await Promise.all([
                t.api("/push/config", local ? {method:"POST", body:{endpoint:local.endpoint}, signal:v.signal} : {signal:v.signal}),
                refreshSettings ? t.api("/settings") : null
            ]);
            if (!current()) return;
            if (!active(reg)) return waitForWorker();
            if (settings && !p && settings.revision >= u.revision) {
                o.notifications = {...settings.preferences.notifications, ...m.notifications};
                Object.assign(u, settings);
                t.state.settings = settings.preferences;
                t.state.settingsRevision = settings.revision;
            }
            if (!config?.publicKey) return showPush("Сервер уведомлений не настроен.");
            pushKey = Uint8Array.from(atob(config.publicKey.replace(/-/g,"+").replace(/_/g,"/")), a => a.charCodeAt(0));
            subscription = local;
            if (Notification.permission === "denied") return showPush("Уведомления запрещены в браузере.");
            if (local && !matchesKey()) return showPush("Подписка устарела. Сбрось её и включи уведомления заново.", "resetPush");
            const enabled = !!(local && config.enabled && Notification.permission === "granted");
            showPush(enabled ? "Включён на этом устройстве" : "Выключен на этом устройстве",
                enabled ? "disablePush" : "enablePush", enabled);
        } catch {
            if (current()) showPush("Не удалось проверить уведомления.");
        }
    }

    async function changePush(enable) {
        if (changing || v.signal.aborted) return;
        if (!active(registration) || !pushKey || !registration.pushManager) return F();
        changing = true;
        ++checkId;
        showPush(enable ? "Включаем уведомления…" : "Отключаем уведомления…");
        try {
            if (enable) {
                if (Notification.permission === "denied") throw new Error("Разреши уведомления для StudPulse в настройках устройства.");
                if (!subscription || Notification.permission !== "granted") {
                    subscription = await registration.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:pushKey});
                }
                if (v.signal.aborted || !x()) return;
                await t.api("/push/subscriptions", {method:"POST", body:J(subscription)});
            } else if (subscription) {
                await t.api("/push/subscriptions", {method:"DELETE", body:{endpoint:subscription.endpoint}});
                await subscription.unsubscribe();
            }
        } finally {
            changing = false;
            if (!v.signal.aborted) await F();
        }
    }
    t.actions.retryPush = checkWorker;
    t.actions.enablePush = () => changePush(true);
    t.actions.disablePush = t.actions.resetPush = () => changePush(false);
    t.actions.testPush = async () => {
        if (!active(registration) || !subscription || !matchesKey()) return F();
        try {
            const result = await t.api("/push/test", {method:"POST", body:J(subscription)});
            t.toast(result.message);
        } catch (error) {
            if (["PUSH_SUBSCRIPTION_EXPIRED","PUSH_VAPID_MISMATCH","PUSH_DISABLED"].includes(error.code)) {
                await changePush(false);
            }
            throw error;
        }
    };
    t.actions.revokeSession=async e=>{await t.api(`/sessions/${e.dataset.value}`,{method:"DELETE",body:{}}),e.dataset.current==="1"?await t.actions.logout():(t.toast("Устройство отключено"),await t.refresh())},t.actions.logoutAll=()=>t.modal("Выйти со всех устройств?",`<p>Все сессии StudPulse будут отозваны. API-токены отзываются отдельно.</p><div class="modal-actions">${w("Отмена","closeModal")}${w("Выйти везде","confirmLogoutAll","logout","danger")}</div>`),t.actions.confirmLogoutAll=async()=>{await t.api("/auth/logout-all",{method:"POST",body:{}}),t.closeModal(),location.assign("/login")};const X={"journal:read":"Журнал · просмотр и пропуски","journal:write":"Журнал · запись и удаление"};t.actions.createToken=()=>t.modal("Новый API-токен",`<form data-form="token" class="form-grid"><label class="field">Название клиента<input name="name" required maxlength="80" placeholder="Мой скрипт"></label>
      <label class="field">Срок действия<select name="days"><option value="7">7 дней</option><option value="30" selected>30 дней</option><option value="90">90 дней</option></select></label>
      <fieldset><legend>Права токена</legend>${M.availableScopes.map(e=>`<label><input name="scope" type="checkbox" value="${r(e)}">${r(X[e]||e)}${X[e]?` <code>${r(e)}</code>`:""}</label>`).join("")}</fieldset>
      <p class="form-note">Полный токен появится только один раз.</p><button class="btn primary" type="submit">Создать токен</button></form>`),t.actions["form:token"]=async e=>{const a=await t.api("/tokens",{method:"POST",body:{name:e.get("name"),days:Number(e.get("days")),scopes:e.getAll("scope")}});t.modal("Сохраните токен сейчас",`<div class="notice amber">Полный токен показывается один раз. Не публикуйте его и не вставляйте в URL.</div><div class="token-once">${r(a.token||a.message)}</div><p class="annotation">Выделите и скопируйте токен в защищённое хранилище своего клиента.</p><button class="btn primary mt" data-action="finishToken">Готово</button>`)},t.actions.finishToken=async()=>{t.closeModal(),await t.refresh()},t.actions.revokeToken=async e=>{await t.api(`/tokens/${e.dataset.value}`,{method:"DELETE",body:{}}),t.toast("Токен отозван"),await t.refresh()},t.actions.googleConnect=async()=>{if(!$.configured)return void t.modal("Подключение Google Drive","<p>На сервере ещё не заданы параметры Google OAuth. Нужны GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET и HTTPS-адрес callback.</p>");const e=await t.api("/integrations/google/connect",{method:"POST",body:{}});e.url&&location.assign(e.url)},t.actions.googleRetryLibrary=async()=>{const e="/integrations/google/library/retry",a=await se(t,e,await t.api(e,{method:"POST",body:{}}));(a.failed||a.interrupted)&&t.toast("Часть личных копий Google Drive не синхронизирована.",!0)},t.actions.googleDisconnect=async()=>{const e=await t.api("/integrations/google/disconnect",{method:"POST",body:{}}),a={trashed:"Папка StudPulse перемещена в корзину.",shared:"Общая папка группы сохранена.",unverified:"Принадлежность папки StudPulse не подтверждена.",unavailable:"Google не подтвердил доступ к папке."}[e.folderCleanup];t.toast(["Google Диск отключён.",a,e.remoteRevocationConfirmed?"":"Отзыв доступа в Google не подтверждён."].filter(Boolean).join(" ")),await t.refresh()},t.actions.exportPersonal=async()=>{
    let e;
    try{e=await t.api("/privacy/export")}catch(error){
        if(error.code!=="REAUTH_REQUIRED")throw error;
        return t.modal("Подтвердите вход",'<p>Повторите вход через БАРС, чтобы выгрузить персональные данные.</p><button class="btn primary" data-action="reconnectBars">Войти в БАРС</button>');
    }
    const a=URL.createObjectURL(new Blob([JSON.stringify(e,null,2)],{type:"application/json"})),n=document.createElement("a");n.href=a,n.download="studpulse-personal-export.json",n.click(),setTimeout(()=>URL.revokeObjectURL(a),5e3)},t.actions.deleteAccount=()=>t.modal("Удаление аккаунта",'<div class="notice amber">Доступ будет отозван, профиль обезличен, личные записи удалены. Сначала сохраните экспорт. Личные и групповые материалы, владельцем которых вы являетесь, будут удалены из StudPulse. Личная папка StudPulse и её содержимое переместятся в корзину Google Drive при наличии доступа. Общая папка сохранится, её синхронизация остановится. Студенческий кабинет БАРС останется доступен.</div><form data-form="deleteAccount" class="form-grid"><label class="field">Введите УДАЛИТЬ<input name="confirmation" required pattern="УДАЛИТЬ" autocomplete="off"></label><button class="btn danger" type="submit">Удалить мой аккаунт</button></form>'),t.actions["form:deleteAccount"]=async e=>{const a=new AbortController,n=setTimeout(()=>a.abort(),7e4);(await t.api("/privacy/delete",{method:"POST",body:{confirmation:e.get("confirmation")},signal:a.signal}).finally(()=>clearTimeout(n))).driveCleanupWarning&&window.alert("Аккаунт удалён. Общие папки и объекты, удаление которых Google не подтвердил, могут остаться на Диске."),location.assign("/login")};const Z=l.universityProfile?.group||l.group?.code||"—";return`${ee("Настройки")}<div class="settings-grid"><div class="stack">
    <section class="card card-pad"><h2 class="mb">Профиль</h2>
      <dl class="bars-profile">
        <div><dt>ФИО</dt><dd>${r(l.universityProfile?.name||l.displayName)}</dd></div>
        <div><dt>Email</dt><dd id="profile-email">${r(l.email||"—")}</dd></div>
        <div><dt>Группа</dt><dd>${r(Z)}</dd></div>
        ${P?`<div><dt>Журнал</dt><dd>${P}</dd></div>`:l.barsConnected?`<div><dt>Староста</dt><dd>${r(l.journalHeadman||"Имя пока недоступно")}</dd></div>`:""}
      </dl>
    </section>
    <section class="card card-pad" id="appearance"><h2>Оформление</h2><form data-form="preferences"><input name="theme" type="hidden" value="${o.theme}"><div class="theme-options">${[["light","Светлая"],["dark","Тёмная"],["system","Системная"]].map(([e,a])=>`<button class="theme-option ${o.theme===e?"selected":""}" type="button" data-action="chooseTheme" data-value="${e}" aria-pressed="${o.theme===e}"><span class="theme-preview ${e}"></span>${a}</button>`).join("")}</div>
    <fieldset class="accent-picker"><legend>Акцентный цвет</legend><div class="accent-options">
      ${Object.entries(re).map(([e,a])=>`<label class="accent-choice" title="${a}"><input type="radio" name="accent" value="${e}" aria-label="${a}" ${o.accent===e?"checked":""}><span class="accent-dot accent-${e}" aria-hidden="true"></span></label>`).join("")}
    </div></fieldset>
    <fieldset class="lesson-color-picker"><legend>Цвета занятий</legend>
      <label class="lesson-color-row neon-toggle"><span>Неон</span><input type="checkbox" name="neon" role="switch" ${o.neon?"checked":""}></label>
      ${Object.entries(G).map(([e,[a]])=>`<label class="lesson-color-row">
        <span>${a}</span>
        <input type="color" name="lesson-color-${e}" value="${r(o.lessonColors[e])}" aria-label="Цвет из палитры · ${a}" title="Цвет из палитры">
      </label>`).join("")}
    </fieldset><div class="rule"></div><h3>Пункты меню</h3><div id="order-menu">${W()}</div>${l.barsConnected?'<div class="rule" id="library-group"></div><h3>Подгруппы расписания и библиотеки</h3><div id="subgroup-settings" class="subgroup-settings">Загрузка…</div>':""}
    <div class="row mt"><p id="settings-status" class="save-status" aria-live="polite"></p><button class="btn" type="button" data-action="retryPreferences" hidden>Повторить</button></div></form></section>
    </div><div class="stack">
    <section class="card card-pad" id="integrations"><h2>Подключения</h2>
      <div id="drive-sync" class="mb" hidden></div>
      <div class="setting-row"><div><h3>БАРС МЭИ</h3><p>${l.barsConnected?"Подключён":"Не подключён"}</p></div></div>
      <div class="setting-row"><div><h3>Google Drive</h3><p>${$.connected?"Подключён":"Не подключён"}</p></div>
        ${$.connected?w("Отключить","googleDisconnect"):w("Подключить Google Drive","googleConnect","cloud")}
      </div>
      ${V?`<p class="annotation" role="status">${r(V)}</p>`:""}
    </section>
    <section class="card card-pad" id="web-push"><div class="setting-row"><div><h3>Web Push</h3><p data-push-state aria-live="polite">${E?"Открой с экрана «Домой»":R?"Проверяем подписку…":"Недоступен"}</p></div>
      ${E?w("Как включить","pushInstall","notifications"):R?'<button class="btn text" type="button" hidden data-action="retryPush">Проверить снова</button><button class="btn" type="button" disabled data-push-toggle data-action="enablePush">Включить</button>':""}
    </div><div class="row mt"><a class="btn" href="/notifications">Все уведомления</a><button class="btn" type="button" data-action="testPush" hidden>Проверить доставку</button></div><div id="push-categories" class="stack mt" hidden><details><summary>БАРС</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="barsThanks"> Благодарности</label><label><input type="checkbox" data-notify="barsOrders"> Приказы</label><label><input type="checkbox" data-notify="barsDiscipline"> Замечания и выговоры</label><label><input type="checkbox" data-notify="barsEvents"> Объявления и события</label><label><input type="checkbox" data-notify="barsStatus"> Статус обучения</label><label><input type="checkbox" data-notify="barsOther"> Другие события</label></div></details>
<details><summary>Оценки</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="newGrades"> Новые оценки</label><label><input type="checkbox" data-notify="retakes"> Пересдачи</label><label><input type="checkbox" data-notify="gradeChanges"> Изменения оценок</label><label><input type="checkbox" data-notify="assessments"> Аттестации</label><label><input type="checkbox" data-notify="absences"> Пропуски</label></div></details>
<details><summary>Учебная деятельность</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="homework"> Новые задания</label><label><input type="checkbox" data-notify="scheduleChanges"> Изменения расписания</label><label><input type="checkbox" data-notify="reminders"> Напоминания о сроках</label><label><input type="checkbox" data-notify="controlReminders"> Напоминания о завтрашних КМ</label></div></details>
${l.universityIdentityVerified?'<details><summary>СтудМаркет</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="marketNewTasks"> Новые задания</label></div></details>':""}<details><summary>StudPulse</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="materials"> Новые материалы</label><label><input type="checkbox" data-notify="announcements"> Объявления группы</label><label><input type="checkbox" data-notify="mail"> Почта МЭИ</label><label><input type="checkbox" data-notify="pushDetails"> Подробности в Push</label></div></details></div></section>
${l.universityIdentityVerified?'<section class="card card-pad"><div class="between"><h2>СтудМаркет</h2><a class="btn" href="/market?view=finance">Настройки и финансы</a></div></section>':""}<section class="card card-pad"><div class="between"><h2>Устройства и сессии</h2><span class="badge">${N.items.length}</span></div>${N.items.map(e=>`<div class="setting-row session-row"><div class="grow"><h3>${r(e.current&&e.device_label?.endsWith(" · Apple")&&navigator.maxTouchPoints===0?e.device_label.replace(" · Apple"," · macOS"):e.device_label||"Браузер")}</h3>${e.current?'<span class="session-current">Это устройство</span>':""}<p>Активность: ${r(z(e.last_seen_at,{hour:"2-digit",minute:"2-digit"}))}</p></div><button class="icon-btn" data-action="revokeSession" data-value="${r(e.id)}" data-current="${e.current?"1":"0"}" aria-label="Отозвать сессию">${h("logout")}</button></div>`).join("")}<div class="row mt"><button class="btn" data-action="logout">Выйти</button><button class="btn danger" data-action="logoutAll">Выйти со всех устройств</button></div></section><section class="card card-pad"><div class="between"><h2>API-токены</h2><button class="icon-btn" data-action="createToken" aria-label="Создать API-токен">${h("plus")}</button></div><p class="annotation"><a class="text-link" href="/api/openapi.json" target="_blank">OpenAPI 3.1 ${h("external")}</a></p>${M.items.map(e=>`<div class="setting-row"><div><h3>${r(e.name)}</h3><p class="mono">${r(e.token_prefix)}…</p><p>${e.revoked_at?"Отозван":e.expires_at?`До ${r(z(e.expires_at))}`:"Без срока действия"}</p></div>${e.revoked_at?'<span class="badge">Отозван</span>':`<button class="icon-btn" data-action="revokeToken" data-value="${r(e.id)}" aria-label="Отозвать токен">${h("trash")}</button>`}</div>`).join("")||'<p class="annotation">Активных токенов пока нет.</p>'}<button class="btn wide mt" data-action="createToken">${h("plus")}Создать токен</button></section><section class="card card-pad"><h2>Ваши данные</h2><button class="btn wide mt" data-action="exportPersonal">${h("download")}Экспорт личных данных</button><button class="btn danger wide mt-sm" data-action="deleteAccount">${h("trash")}Удалить аккаунт</button></section></div></div>`}

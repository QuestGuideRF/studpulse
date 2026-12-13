import { esc as e } from "./ui.js?v=113";
import { icon } from "./icons.js?v=114";
import { endpoint } from "./api.js?v=123";

const labels={
    task:"Задание",service:"Услуга",pending:"На модерации",open:"Опубликовано",closed:"Скрыто",assigned:"Исполнитель выбран",rejected:"Отклонено",
    choosing:"Ожидает выбора исполнителя",awaiting_acceptance:"Ожидает принятия",negotiating:"Согласование условий",awaiting_payment:"Ожидает оплаты",paid:"Ожидает подтверждения исполнителем",in_progress:"В работе",
    submitted:"На проверке",revision:"На доработке",disputed:"Открыт спор",completed:"Завершён",cancelled:"Отменён",refund:"Возврат средств",
    active:"Отправлен",withdrawn:"Отозван",selected:"Выбрали вас",
    owner:"Владелец",admin:"Администратор",moderator:"Модератор",student:"Студент",hidden:"Скрыто"
};
const actions={cancel:"Отменить заказ",accept:"Принять заказ",result:"Передать результат",complete:"Подтвердить выполнение",
    revision:"На доработку",dispute:"Открыть спор",extend:"Предложить продление",agree:"Принять продление",reject:"Отклонить продление",
    review:"Оставить отзыв",support:"Обратиться в поддержку",decline:"Отказаться от заказа"};
const events={result:"Результат",revision:"Доработка",dispute:"Открыт спор",support:"Обращение в поддержку",resolve:"Решение администрации",admin:"Лично от администрации",
    proposeTerms:"Условия оплаты",acceptTerms:"Условия оплаты",contact_share:"Реквизиты и контакты",sent:"Отметка о переводе",
    received:"Получение перевода",proposeRefund:"Предложение возврата",acceptRefund:"Согласование возврата",
    refundSent:"Отметка о возврате",refundReceived:"Получение возврата",startWork:"В работе",complete:"Работа завершена"};
const sections={catalog:["grid","Каталог"],mine:["book","Мои объявления"],orders:["market","Мои заказы"],messages:["inbox","Сообщения"],
    favorites:["heart","Избранное"],settings:["settings","Настройки"]};
const url=(o={},path="/market")=>path+"?"+new URLSearchParams(Object.entries(o).filter(([,v])=>v!=null&&v!==""));
const link=(href,text,cls="btn")=>`<a class="${cls}" href="${e(href)}">${text}</a>`;
const btn=(name,label,id="",cls="",more="")=>`<button type="button" class="btn ${cls}" data-action="${name}" data-id="${e(id)}" ${more}>${label}</button>`;
const submit=label=>`<button type="submit" class="btn primary">${label}</button>`;
const box=(body,cls="")=>`<section class="card card-pad stack ${cls}">${body}</section>`;
const empty=(title,note="",symbol="inbox")=>box(`${icon(symbol)}<h3>${title}</h3><p class="muted">${note}</p>`,"mk-empty");
const line=(left,right)=>`<div class="mk-line"><span>${left}</span><strong>${right}</strong></div>`;
const option=(v,text,selected)=>`<option value="${e(v)}" ${v===selected?"selected":""}>${e(text)}</option>`;
const text=(name,label,v="",attrs="required")=>`<label>${label}<input name="${name}" value="${e(v)}" ${attrs}></label>`;
const comment=(label="Комментарий",required=true,value="",name="comment")=>`<label>${label}<textarea rows="4" name="${name}" maxlength="${name==="description"?8000:4000}" ${required?"required":""}>${e(value)}</textarea></label>`;
const filesInput=`<label class="mk-upload">${icon("attachment")}<span>Прикрепить файлы</span><input type="file" aria-label="Прикрепить файлы" name="files[]" multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx,.pptx,.dwg,.dxf,.step,.stp"></label><small class="mk-progress" role="status"></small>`;
const money=n=>{const v=BigInt(n||0),a=v<0n?-v:v;return (v<0n?"−":"")+(a/100n).toLocaleString("ru-RU")+(a%100n?","+String(a%100n).padStart(2,"0"):"")+" ₽"};
const decimal=n=>`${BigInt(n)/100n}.${String(BigInt(n)%100n).padStart(2,"0")}`;
const stamp=s=>Date.parse(s?.replace(" ","T").slice(0,19)+"Z");
const date=s=>s?new Date(stamp(s)).toLocaleString("ru-RU",{timeZone:"Europe/Moscow",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"—";
const editDate=s=>s?new Date(stamp(s)+10800000).toISOString().slice(0,16):"";
const countdown=s=>{let min=Math.ceil((stamp(s)-Date.now())/60000);return min<=0?"Срок истёк":`Осталось ${min>=1440?Math.floor(min/1440)+" д. ":""}${Math.floor(min/60)%24} ч. ${min%60} мин.`};
const tag=s=>`<span class="mk-tag ${["completed","open"].includes(s)?"ok":""}">${e(labels[s]||s)}</span>`;
const person=p=>p?link(url({profile:p.id}),`${p.avatar?`<img alt="" src="${endpoint("/market/avatars/"+p.id)}">`:`<i>${e(p.name?.[0])}</i>`}<span>${e(p.name)}${p.group?`<small>${e(p.group)}</small>`:""}</span>`,"mk-person"):"";
const attachments=rows=>(rows||[]).map(f=>{
    const path=endpoint("/market/files/"+f.id),img=f.mime_type.startsWith("image/");
    return `<div class="mk-file">${img?`<a target="_blank" rel="noopener" href="${e(path)}?preview=1"><img alt="${e(f.original_name)}" loading="lazy" src="${e(path)}?preview=1"></a>`:""}
    <a href="${e(path)}" download>${icon("download")}${e(f.original_name)}</a></div>`
}).join("");
const heart=(r,kind="listing")=>btn("mkHeart",icon("heart"),r.id,`mk-heart ${r.favorite?"saved":""}`,`data-kind="${kind}" aria-pressed="${!!r.favorite}" aria-label="${r.favorite?"Убрать из избранного":"В избранное"}"`);
const totals=q=>`<div class="mk-total">${line("Стоимость заказа",money(q.price))}</div>`;
const loader=()=>{
    if(document.getElementById("market-styles"))return;
    const l=document.createElement("link"); l.id="market-styles";l.rel="stylesheet";l.href="/assets/css/market.css?v=9";
    return new Promise(resolve=>{l.onload=l.onerror=resolve;document.head.append(l)});
};

function transport(app,signal){
    const jobs=new WeakMap();
    async function retry(fn){
        for(let i=0;;i++){
            try{return await fn()} catch(err){
                if(signal.aborted||i>=3||!(err.status===0||err.status>=500||err.code==="IDEMPOTENCY_IN_PROGRESS"))throw err;
                await new Promise(r=>setTimeout(r,600*2**i));
                signal.throwIfAborted();
            }
        }
    }
    return async (path,data={},method="POST",form)=>{
        const body={...data},files=form?[...form.querySelectorAll('input[type="file"]')].flatMap(el=>[...el.files]):[];
        const signature=JSON.stringify([path,method,body,files.map(f=>[f.name,f.size,f.lastModified])]);
        let job=jobs.get(form);
        if(job?.signature!==signature)job={signature,key:crypto.randomUUID(),uploads:[]};
        if(form)jobs.set(form,job);
        const progress=form?.querySelector(".mk-progress");
        if(files.length){
            const {hashArchive,filePart}=await import("./upload-parts.js?v=2");
            if(files.length>12)throw Error("До 12 вложений за раз.");
            for(const [i,file] of files.entries()){
                if(file.size>52428800)throw Error("Размер одного файла не должен превышать 50 МиБ.");
                if(progress)progress.textContent="Проверяем "+file.name;
                const f=job.uploads[i]??={id:crypto.randomUUID()};
                f.sha256??=await hashArchive(file);
                let state=await retry(()=>app.api("/market/uploads",{method:"POST",body:{batch:job.key,id:f.id,name:file.name,size:file.size,sha256:f.sha256}}));
                let offset=state.receivedBytes,step=state.chunkBytes;
                if(!Number.isSafeInteger(offset)||offset<0||offset>file.size||!Number.isSafeInteger(step)||step<1)throw Error("Проверьте размер загрузки.");
                while(offset<file.size){
                    const end=Math.min(file.size,offset+step),part=await filePart(file,offset,end);
                    const result=await retry(()=>app.api(`/market/uploads/${job.key}/${f.id}`,{...part,method:"PUT",timeout:180000}));
                    if(!Number.isSafeInteger(result.receivedBytes)||result.receivedBytes<end||result.receivedBytes>file.size)throw Error("Не удалось подтвердить часть файла.");
                    offset=result.receivedBytes;
                    if(progress)progress.textContent=`${i+1}/${files.length} · ${Math.round(100*offset/file.size)}%`;
                }
            }
            Object.assign(body,{uploadBatch:job.key,uploadCount:files.length});
        }
        const result=await retry(()=>app.api(path,{method,body,idempotencyKey:job.key,timeout:90000}));
        if(form)jobs.delete(form);
        return result;
    }
}

const onboardingShown=new Set();

export async function renderPage(app){
    const ctl=new AbortController(),signal=ctl.signal;
    app.cleanup=()=>ctl.abort();
    const params=Object.fromEntries(new URLSearchParams(location.search));
    const {order,listing,profile,chat,operation}=params;
    if([order,listing,profile,chat,operation].some(id=>id&&!/^[a-f0-9-]{36}$/i.test(id)))throw Error("Неверная ссылка СтудМаркета.");
    const admin=location.pathname==="/market/admin",uid=app.state.user.id;
    const view=admin?"admin":operation||params.view==="finance"?"settings":chat?"messages":order?"orders":Object.hasOwn(sections,params.view)?params.view:"catalog";
    const get=p=>app.api("/market"+p,{signal}),send=transport(app,signal);
    const [,home]=await Promise.all([loader(),get("/home")]);
    const A=app.actions, nav=app.navigate;
    const done=(message,target)=>{app.closeModal();if(message)app.toast(message);return target?nav(target):app.refresh()};
    function form(name,fn){
        A["form:"+name]=(fd,el)=>{const b=Object.fromEntries(fd);delete b["files[]"];return fn(b,el)};
    }
    A.mkReauthenticate=()=>{
        app.state.marketReturn={user:uid,url:location.pathname+location.search};
        if(!home.profileReady)onboardingShown.delete(uid);
        return A.reconnectBars();
    };
    function requestReauthentication(error){
        if(error.code!=="REAUTH_REQUIRED")throw error;
        app.modal("Подтвердите вход",`<div class="stack"><p>Повторите вход через БАРС для доступа к контактам и банковским данным.</p>${btn("mkReauthenticate","Войти в БАРС","","primary")}</div>`);
        wipeMarketModal();
    }
    function modal(title,body,save,fn){
        app.modal(title,`<form class="stack mk-modal" data-form="mkDialog">${body}${submit(save)}</form>`);
        form("mkDialog",async (data,el)=>{try{return await fn(data,el)}catch(error){requestReauthentication(error)}});
    }
    const pager=(r,param="page")=>{
        const n=Number(params[param]||1),page=i=>url({...params,[param]:i},location.pathname);
        return n>1||r.nextPage?`<nav class="mk-row">${n>1?link(page(n-1),"← Назад"):""}${r.nextPage?link(page(r.nextPage),"Далее →"):""}</nav>`:"";
    };
    const categoryOptions=(value,first)=>option("",first,value)+home.categories.map(c=>option(c.id,c.name,value)).join("");
    const header=`<header class="mk-head"><div><h1>СтудМаркет</h1><small>${icon("shield")}Прямые расчёты между участниками</small></div>
        <div class="mk-row">${home.role!=="student"?link(admin?"/market":"/market/admin",icon("shield")+(admin?"Мой маркет":"Управление")):""}
        ${!admin&&!home.blocked?btn("mkCreate",icon("plus")+"Объявление","","primary"):""}</div></header>
        <nav class="mk-nav" aria-label="СтудМаркет">${Object.entries(sections).map(([k,[i,t]])=>link(k==="catalog"?"/market":url({view:k}),icon(i)+t+(k==="messages"&&home.unread?`<b>${home.unread}</b>`:""),view===k?"active":"")).join("")}</nav>
        ${home.blocked?box("Новые сделки приостановлены. Вы можете завершать текущие заказы и обращаться за возвратом."):""}`;
    A.mkHeart=async b=>{
        const save=b.getAttribute("aria-pressed")!=="true";
        await send("/market/favorites/"+b.dataset.id,{kind:b.dataset.kind,save},"PUT",b);
        b.classList.toggle("saved",save);b.setAttribute("aria-pressed",String(save));b.setAttribute("aria-label",save?"Убрать из избранного":"В избранное");
        if(view==="favorites"&&!save)return app.refresh();
    };
    A.mkReport=b=>modal("Пожаловаться",comment("Причина",true,"","reason"),"Отправить",async d=>{
        const id=b.dataset.id;
        if(b.dataset.kind==="review")await send("/market/reviews/"+id+"/report",d);
        else await send("/market/reports/"+id,{kind:b.dataset.kind||"listing",...d});
        app.closeModal();app.toast("Жалоба отправлена");
    });
    function editor(kind,l={}){
        const task=kind==="task";
        modal(l.id?"Изменение объявления":task?"Новое задание":"Новая услуга",`
            ${text("title","Название",l.title,'maxlength="180" required')}
            <div class="mk-pair"><label>Категория<select name="category" required>${categoryOptions(l.category_id,"Выберите категорию")}${option("other","Предложить новую")}</select></label>
            ${text("subject","Предмет",l.subject,'maxlength="120" required')}</div>
            <label hidden id="mk-category">Новая категория<input name="proposal" maxlength="80"></label>
            ${comment("Описание",true,l.description,"description")}
            <div class="mk-pair">${text("price","Стоимость, ₽",l.price?decimal(l.price):"",'inputmode="decimal" placeholder="1 – 100 000" required')}
            ${task?text("dueAt","Срок по Москве",editDate(l.due_at),'type="datetime-local" required'):text("durationDays","Срок, дней",l.duration_days||1,'type="number" min="1" max="365" required')}</div>
            <small id="mk-fee"></small>
            ${task?`<label>Исполнитель<select name="assignment">${option("manual","Выберу из откликов",l.assignment)}${option("first","Первый, кто примет задание",l.assignment)}</select></label>`:""}
            ${l.files?.length?'<label><input type="checkbox" name="removeFiles" value="1"> Убрать все прежние файлы</label>':""}
            ${filesInput}<small>Фото увидят студенты в каталоге. Документы доступны исполнителю после принятия заказа. До 12 файлов по 50 МиБ.</small>
            <small>Изменения проходят проверку. При правке задания прежние отклики закрываются.</small>`,"На модерацию",async (b,el)=>{
                if(b.category==="other")b.category="";
                if(b.dueAt)b.dueAt+=":00+03:00";
                const r=await send("/market/listings"+(l.id?"/"+l.id:""),{...b,kind,revision:l.revision},l.id?"PATCH":"POST",el);
                return done("Объявление на модерации",url({listing:r.id,view:"mine"}));
            });
        const select=document.querySelector('.mk-modal select[name="category"]'),price=document.querySelector('.mk-modal [name="price"]');
        select.onchange=()=>{const label=document.getElementById("mk-category");label.hidden=select.value!=="other";label.querySelector("input").required=!label.hidden};
        price.oninput=()=>{
            const m=price.value.match(/^(\d{1,6})(?:[.,](\d\d?))?$/),p=m?BigInt(m[1]+(m[2]||"").padEnd(2,"0")):0n;
            const f=(p*BigInt(home.fee)+5000n)/10000n;
            document.getElementById("mk-fee").textContent=p>=100n&&p<=10000000n?`Заказчик заплатит ${money(p+(f+1n)/2n)} · исполнитель получит ${money(p-f/2n)} до расходов оператора`:"";
        };
        price.oninput();
    }
    A.mkCreate=()=>!home.profileReady?editProfile(true).catch(requestReauthentication):app.modal("Что хотите разместить?",`<div class="stack">${btn("mkType",icon("search")+"Задание · ищу исполнителя","task")}${btn("mkType",icon("book")+"Услугу · предлагаю помощь","service")}</div>`);
    A.mkType=b=>editor(b.dataset.id);
    const card=l=>`<article class="card mk-tile ${l.kind}">${heart(l)}
        <a class="mk-card-link" href="${e(url({listing:l.id,view}))}">
        ${l.cover?`<img class="mk-cover" loading="lazy" alt="" src="${endpoint("/market/files/"+l.cover)}?preview=1">`:""}
        <div class="mk-kicker">${icon(l.kind==="task"?"flag":"book")}${labels[l.kind]}<span>${e(l.category)}</span></div>
        <h3>${e(l.title)}</h3><small>${e(l.subject)}</small>
        <div class="mk-meta"><strong>${money(l.price)}</strong><small>${icon("clock")}${l.due_at?date(l.due_at):l.duration_days+" дн."}</small></div></a>
        <footer>${l.owner_user_id===uid?tag(l.state)+(l.kind==="task"?`<small>Откликов · ${l.responses}</small>`:""):link(url({profile:l.owner_user_id}),e(l.owner_name),"mk-owner")+(l.rating?`<small>★ ${l.rating}</small>`:"")}</footer></article>`;
    const cards=(r,key)=>r.items.length?`<div class="mk-grid">${r.items.map(card).join("")}</div>${pager(r,key)}`:empty("Объявлений нет","Попробуйте другие условия поиска или создайте объявление.","search");
    async function catalog(){
        const mine=view==="mine",fav=view==="favorites";
        const toggle=mine?["listings","Объявления","Отклики"]:["listings","Объявления","Исполнители"];
        const alt=params.tab==="other";
        const tabs=mine||fav?`<div class="mk-row">${link(url({view}),toggle[1],alt?"btn":"btn primary")}${link(url({view,tab:"other"}),toggle[2],alt?"btn primary":"btn")}</div>`:"";
        if(alt&&(mine||fav)){
            const r=await get(`/${mine?"responses":"favorites"}?page=${params.page||1}`);
            A.mkWithdraw=async b=>{await send("/market/responses/"+b.dataset.id,{},"DELETE");return done("Отклик отозван")};
            return tabs+(r.items.map(x=>box(mine?line(e(x.title),tag(x.state))+e(x.comment)+(x.state==="active"?btn("mkWithdraw","Отозвать",x.id):""):line(person(x),heart({...x,favorite:true},"person")))).join("")||empty("Пока пусто"))+pager(r);
        }
        form("mkSearch",b=>nav(url({view,...b})));
        const wide=matchMedia("(min-width:621px)");
        wide.addEventListener("change",()=>{
            const filters=document.querySelector(".mk-catalog-filters");
            if(filters&&wide.matches)filters.open=true;
        },{signal});
        const q={...params,mine:mine?"1":"",favorites:fav?"1":""};
        const r=await get(url(q,"/listings"));
        const filters=`<form class="mk-filter card" data-form="mkSearch">
            <div class="mk-row mk-search"><label>${icon("search")}<input name="q" aria-label="Поиск" placeholder="Что ищете?" maxlength="120" value="${e(q.q)}"></label>
            ${submit("Найти")}</div>
            <details class="mk-catalog-filters" ${matchMedia("(min-width:621px)").matches||Object.keys(params).some(k=>["kind","category","subject","sort","min","max"].includes(k))?"open":""}><summary>Фильтры и сортировка</summary><div class="mk-fields"><select aria-label="Тип" name="kind">${option("","Все объявления",q.kind)}${option("task","Задания",q.kind)}${option("service","Услуги",q.kind)}</select>
            <select aria-label="Категория" name="category">${categoryOptions(q.category,"Все категории")}</select>
            <input name="subject" placeholder="Предмет" aria-label="Предмет" value="${e(q.subject)}">
            <select aria-label="Сортировка" name="sort">${[["new","Сначала новые"],["price-asc","Дешевле"],["price-desc","Дороже"],["due","По сроку"]].map(([v,t])=>option(v,t,q.sort)).join("")}</select>
            <input name="min" inputmode="decimal" aria-label="Минимальная цена" placeholder="От, ₽" value="${e(q.min)}">
            <input name="max" inputmode="decimal" aria-label="Максимальная цена" placeholder="До, ₽" value="${e(q.max)}"></div></details>
            ${Object.keys(params).some(k=>k!=="view")?link(url({view}),"Сбросить фильтры","text-link"):""}</form>`;
        return tabs+(mine||fav?"":filters)+cards(r);
    }

    async function listingPage(){
        const l=await get("/listings/"+listing),own=l.owner_user_id===uid,task=l.kind==="task",q=l.quote;
        const quote={revision:l.revision,quote:q.hash};
        A.mkEdit=()=>editor(l.kind,l);
        A.mkPublish=b=>{
            const action=b.dataset.id,del=action==="delete";
            modal(b.textContent,"<p>Активные отклики будут закрыты. Условия оформленных заказов сохранятся.</p>","Подтвердить",async()=>{
                await send("/market/listings/"+l.id+(del?"":"/publication"),{action},del?"DELETE":"POST");
                return done("Объявление обновлено",url({view:"mine"}));
            });
        };
        A.mkChoose=b=>modal("Выбрать исполнителя",person(l.offers.items.map(r=>({id:r.applicant_user_id,name:r.name,key:r.id})).find(r=>r.key===b.dataset.id))+totals(q),"Выбрать",async(d,el)=>{
            const r=await send("/market/responses/"+b.dataset.id+"/accept",{},"POST",el);
            return done("Исполнитель выбран",url({order:r.id}));
        });
        const call=task?(l.assignment==="first"?"Принять задание":"Откликнуться"):"Заказать";
        A.mkBuy=()=>modal(l.title,totals(q)+(task&&l.assignment==="manual"?comment("Комментарий к отклику",false):"")+
            (task?"<small>Дождитесь оплаты и подтвердите начало работы в заказе.</small>":"<small>Чат откроется, когда исполнитель примет заказ.</small>"),
            call,async(b,el)=>{
                const r=await send("/market/listings/"+l.id+(task?"/responses":"/order"),{...b,...quote},"POST",el);
                return done(r.id?"Заказ оформляется":"Отклик отправлен",url(r.id?{order:r.id}:{view:"mine",tab:"other"}));
            });
        const tools=own?!["assigned","deleted"].includes(l.state)?btn("mkEdit","Изменить")+btn("mkPublish",l.state==="open"?"Скрыть":"На модерацию",l.state==="open"?"close":"publish")+btn("mkPublish","Удалить","delete","mk-danger"):"":
            l.state==="open"?btn("mkBuy",call,"","primary")+btn("mkReport","Пожаловаться",listing):"";
        return `<div class="mk-row">${link(url({view}),icon("left")+sections[view][1])}${home.role!=="student"?link("/market/admin","К модерации"):""}</div>
        <div class="mk-split">${box(`${line(tag(l.kind),own?tag(l.state):heart(l))}
            <h2>${e(l.title)}</h2><small>${e(l.category)} · ${e(l.subject)}</small>${person(l.owner)}
            <p class="mk-body">${e(l.description)}</p><div class="mk-row">${attachments(l.files)}</div>${own&&l.reason?`<p>Модерация · ${e(l.reason)}</p>`:""}`)}
            ${box(`<h2>${money(l.price)}</h2>${line("Срок",task?date(l.due_at)+" МСК":l.duration_days+" дн.")}
            ${task?line("Назначение",l.assignment==="first"?"Первый исполнитель":"Из откликов"):""}${totals(q)}
            <div class="mk-row">${tools}</div>`)}</div>
            ${l.offers?.items.length?`<h2>Отклики</h2>${l.offers.items.map(r=>box(line(person({id:r.applicant_user_id,name:r.name}),btn("mkChoose","Выбрать",r.id,"primary"))+e(r.comment))).join("")}${pager(l.offers)}`:""}`;
    }

    async function profilePage(){
        const p=await get(url({page:params.page,services:params.services},"/profiles/"+profile));
        return box(line(person(p),profile===uid?link(url({view:"settings"}),"Настройки"):heart(p,"person")+btn("mkReport","Пожаловаться",p.id,"text",'data-kind="person"'))+
            `<div class="mk-row">${tag("★ "+(p.rating||"Нет оценок"))}${tag("Завершено работ · "+p.completed)}${tag("Отзывы · "+p.review_count)}</div><small>${p.registered_at?"В СтудМаркете с "+date(p.registered_at):""}${p.activity_at?" · Последняя активность "+date(p.activity_at):""}</small>`)+
            "<h2>Активные объявления</h2>"+(p.services.items.length?cards(p.services,"services"):empty("Пока нет объявлений"))+"<h2>Отзывы</h2>"+
            (p.reviews.items.map(r=>box(line("★".repeat(r.rating)+" · "+e(r.name),date(r.created_at))+
            `<p class="mk-body">${e(r.comment)}</p>${btn("mkReport","Пожаловаться",r.id,"text",'data-kind="review"')}`)).join("")||empty("Пока нет отзывов"))+pager(p.reviews);
    }

    async function orders(){
        const chats=view==="messages";
        const r=await get(url({chats:chats?"1":"",role:params.role,page:params.page,status:params.status},"/orders"));
        const roles=[["","Все"],["customer","Я заказчик"],["performer","Я исполнитель"]];
        const tabs=`<div class="mk-row">${roles.map(([role,t])=>link(url({view,role}),t,"btn "+((params.role||"")===role?"primary":""))).join("")}</div>`;
        return tabs+(r.items.map(o=>{
            const peer=uid===o.customer_user_id?o.seller:o.buyer;
            const href=o.status==="choosing"?url({listing:o.listing_id,view:"mine"}):url(chats?{chat:o.id}:{order:o.id});
            return link(href,`<div class="stack"><strong>${e(chats?peer:o.title)}</strong>
                <small>${e(chats?o.title:peer||"Нет исполнителя")} · № ${e(o.id.slice(0,8))}</small>
                ${chats?`<span>${e(o.last_message||"Вложение")}</span>`:tag(o.status)}</div>
                <div class="stack">${chats?`<small>${date(o.last_at)}</small>${o.unread?tag(String(o.unread)):""}`:`<strong>${money(o.price)}</strong><small>${date(o.due_at)}</small>`}</div>`,"card card-pad mk-order-row");
        }).join("")||empty(chats?"Пока нет сообщений":"Пока нет заказов",chats?"Здесь появятся чаты заказов.":"Найдите задание или услугу в каталоге."))+pager(r);
    }

    function chatPanel(o,staff,refreshOrder){
        const path="/orders/"+o.id,peer=o.customer_user_id===uid?o.seller:o.buyer;
        let cursor=0,first=0,wait=1600,timer,busy=false,typed=0,ack=0,ackInFlight=0,reply=null,refresh=false,archive=false;
        let version=o.version;
        const byId=id=>document.getElementById("mk-"+id);
        const seen=(typing=false)=>{
            if(staff||archive||document.hidden||signal.aborted||(!typing&&Math.max(ack,ackInFlight)>=cursor))return;
            const n=cursor;
            ackInFlight=Math.max(ackInFlight,n);
            app.api("/market"+path+"/presence",{method:"POST",body:{typing,seen:n},timeout:8000})
                .then(()=>ack=Math.max(n,ack)).catch(()=>{}).finally(()=>{if(ackInFlight===n)ackInFlight=0});

        };
        const message=m=>{
            const mine=m.actor_user_id===uid,system=!["message","admin"].includes(m.event);
            const body=m.comment.split(/(https?:\/\/[^\s<>"']+)/ig).map(s=>/^https?:\/\//i.test(s)?`<a href="${e(s)}" rel="noopener noreferrer nofollow" target="_blank">${e(s)}</a>`:e(s)).join("");
            return `<article class="mk-msg ${system?"system":mine?"mine":""}" id="mk-msg-${m.id}" data-seq="${m.seq}">
                <small>${e(events[m.event]||m.name||"СтудМаркет")}${staff&&m.recipient?" · "+(m.recipient===o.customer_user_id?"заказчику":"исполнителю"):""}</small>
                ${m.reply!=null?`<blockquote>${e(m.reply||"Вложение")}</blockquote>`:""}
                <p class="mk-body">${body}</p>${attachments(m.files)}
                <footer>${date(m.created_at)}${mine&&!system?`<span data-seen="${m.seq}">✓</span>`:""}
                ${!staff&&!m.recipient&&(!system||m.event==="result")?btn("mkReply","Ответить",m.id,"text"):""}${m.comment&&(!system||m.event==="result")?btn("mkCopy","Копировать",m.id,"text"):""}</footer>
            </article>`;
        };
        async function poll(older=false){
            clearTimeout(timer);
            if(document.hidden||signal.aborted||busy||(!older&&archive))return;
            const thread=byId("thread");
            if(!thread){timer=setTimeout(()=>poll(),120);return}
            busy=true;
            try{
                const query=older?"?before="+first:cursor?"?after="+cursor:"";
                const r=await app.api("/market"+path+"/messages"+query,{timeout:8000});
                if(signal.aborted||document.hidden)return;
                const h=thread.scrollHeight,stick=!cursor||h-thread.clientHeight-thread.scrollTop<80;
                const html=r.items.filter(m=>!byId("msg-"+m.id)).map(message).join("");
                if(older||!first){
                    first=r.items[0]?.seq||first;byId("earlier").hidden=!r.more;
                }
                thread.insertAdjacentHTML(older?"afterbegin":"beforeend",html);
                if(older){
                    archive=true;
                    byId("latest").hidden=false;
                    while(thread.childElementCount>160)thread.lastElementChild.remove();
                }else {
                    while(thread.childElementCount>160){
                        const item=thread.firstElementChild;
                        const cut=item.getBoundingClientRect().height;
                        item.remove();
                        if(!stick)thread.scrollTop=Math.max(0,thread.scrollTop-cut);
                    }
                    first=Number(thread.firstElementChild?.dataset.seq)||first;
                    if(thread.childElementCount===160)byId("earlier").hidden=false;
                }
                if(older)thread.scrollTop+=thread.scrollHeight-h;
                else if(r.items.length){
                    cursor=r.items.at(-1).seq;
                    if(stick)thread.scrollTop=thread.scrollHeight;
                }
                if(r.peer){
                    byId("presence").textContent=r.peer.typing?"Печатает…":r.peer.seen_at?"В СтудМаркете · "+date(r.peer.seen_at):"";
                    thread.querySelectorAll("[data-seen]").forEach(s=>{if(+s.dataset.seen<=r.peer.seen_seq){s.textContent="✓✓";delete s.dataset.seen}});
                }
                if(stick&&(!r.more||older))seen();
                if(version!==r.version){
                    await refreshOrder();
                    version=r.version;
                }
                wait=r.more&&!older?120:r.items.length||r.peer?.typing?1600:Math.min(10000,Math.round(wait*1.4));
            }catch(err){
                if(!signal.aborted)byId("presence").textContent="Восстанавливаем связь…";
                wait=Math.min(15000,wait*2);
            }finally{
                busy=false;
                if(!signal.aborted&&!document.hidden&&!archive)timer=setTimeout(()=>poll(),refresh?50:wait);
                refresh=false;
            }
        }
        document.addEventListener("visibilitychange",()=>{clearTimeout(timer);if(!document.hidden)poll()},{signal});
        window.addEventListener("online",()=>poll(),{signal});
        signal.addEventListener("abort",()=>clearTimeout(timer),{once:true});
        timer=setTimeout(()=>poll(),100);
        document.addEventListener("scroll",ev=>{
            const t=ev.target;
            if(t.id==="mk-thread"&&t.scrollHeight-t.scrollTop-t.clientHeight<40)seen();
        },{capture:true,signal});
        A.mkEarlier=()=>poll(true);
        A.mkLatest=()=>{
            if(busy)return;
            archive=false;cursor=0;first=0;
            byId("thread").replaceChildren();
            byId("latest").hidden=true;
            return poll();
        };
        A.mkCopy=async b=>{await navigator.clipboard.writeText(byId("msg-"+b.dataset.id).querySelector("p").textContent);app.toast("Скопировано")};
        A.mkReply=b=>{
            reply=b.dataset.id||null;
            byId("reply").hidden=!reply;
            byId("quote").textContent=reply?byId("msg-"+reply).querySelector("p").textContent.slice(0,100)||"Вложение":"";
            byId("message").focus();
        };
        app.onInput=ev=>{if(ev.target.id==="mk-message"&&Date.now()-typed>3000){typed=Date.now();seen(true)}};
        form("mkMessage",async(d,el)=>{
            await send("/market"+path+"/messages",{...d,reply},"POST",el);
            if(signal.aborted)return;
            el.reset();reply=null;byId("reply").hidden=true;el.querySelector(".mk-progress").textContent="";
            el.querySelector(".mk-upload span").textContent="Прикрепить файлы";
            byId("thread").scrollTop=byId("thread").scrollHeight;
            if(busy)refresh=true;else if(archive)await A.mkLatest();else await poll();
            byId("message")?.focus();
        });
        return box(`<div class="mk-line"><strong>${staff?"Переписка":e(peer?.name)}</strong><small id="mk-presence"></small></div>
            <div class="mk-row"><div id="mk-earlier" hidden>${btn("mkEarlier","Показать предыдущие")}</div>
            <div id="mk-latest" hidden>${btn("mkLatest","К новым сообщениям")}</div></div>
            <div class="mk-thread" id="mk-thread" role="log" aria-label="Переписка"></div>
            ${staff?"":`<form class="stack" data-form="mkMessage">
            <div id="mk-reply" hidden><span id="mk-quote"></span>${btn("mkReply","Отмена","","text")}</div>
            <textarea rows="2" name="comment" id="mk-message" maxlength="6000" aria-label="Сообщение" placeholder="Напишите сообщение…"></textarea>
            <div class="mk-row">${filesInput}${submit(icon("send")+"Отправить")}</div></form>`}`,"mk-chat");
    }

    async function orderPage(){
        let o=await get("/orders/"+(order||chat));
        const staff=![o.customer_user_id,o.performer_user_id].includes(uid),base="/market/orders/"+o.id;
        const refreshDetail=async()=>{
            const updated=await get(base.slice("/market".length));
            if (signal.aborted)return;
            if(updated.chat&&!o.chat)return app.refresh();
            const node=document.getElementById("mk-order-detail");
            if(node&&(updated.version!==o.version)){
                const open=node.querySelector("details")?.open;
                o=updated;
                node.innerHTML=renderDetail();
                if(open&&node.querySelector("details"))node.querySelector("details").open=true;
            }
        };
        A.mkOrder=b=>{
            const a=b.dataset.id;
            let content=({
                complete:"<p>Подтверждение завершает проверку работы. Отметки о расчётах остаются отдельно.</p>",
                accept:"<p>Подтвердите условия и срок заказа.</p>",cancel:"<p>Заказ будет отменён. Доступ к переданным реквизитам закроется.</p>",
                decline:comment("Причина отказа"),
                extend:text("dueAt","Предложить срок по Москве",editDate(o.due_at),'type="datetime-local" required'),
                agree:"<p>"+date(o.extension_at)+" МСК</p>",reject:"<p>Сохранится прежний срок.</p>",
                review:`<label>Оценка<select name="rating">${[5,4,3,2,1].map(v=>option(v,"★".repeat(v))).join("")}</select></label>`+comment(),
                result:comment("Что сделано")+filesInput,revision:comment("Что нужно доработать"),
                dispute:comment("Причина спора")+filesInput,support:comment("Опишите проблему")+filesInput
            })[a];
            modal(actions[a],content,actions[a],async(d,el)=>{
                if(d.dueAt)d.dueAt+=":00+03:00";
                await send(base+"/action",{...d,action:a,version:o.version},"POST",el);
                return done("Заказ обновлён",url({order:o.id}));
            });
        };
        {
            const timer=setInterval(()=>{const n=document.getElementById("mk-time");if(n)n.textContent=countdown(o.review_at||o.due_at)},30000);
            signal.addEventListener("abort",()=>clearInterval(timer));
        }

        if(!o.chat && o.status==="awaiting_acceptance"){
            const timer=setInterval(()=>{if(!document.hidden)refreshDetail().catch(()=>{});},12000);
            signal.addEventListener("abort",()=>clearInterval(timer));
        }
        function renderDetail(){
            const active=!["completed","cancelled","refund"].includes(o.status);
            const due=o.review_at||o.due_at;
            return box(`<small>Заказ № ${o.id.slice(0,8)}</small><h2>${e(o.title)}</h2>
            <div class="mk-row">${tag(o.status)}${o.mode==="direct"?"":tag("Прежний заказ")}</div>
            ${line(o.review_at?"Проверка до":"Выполнить до",date(due)+" МСК")}
            ${active?`<small id="mk-time">${countdown(due)}</small>`:""}
            ${o.extension_at?line("Предложен срок",date(o.extension_at)):""}
            ${o.warranty_until?line("Обращения в поддержку до",date(o.warranty_until)):""}
            ${line("Заказчик",person(o.buyer))}${o.seller?line("Исполнитель",person(o.seller)):""}
            <details><summary>Условия · ${money(o.price)}</summary><div class="stack"><small>${e(o.category)} · ${e(o.subject)}</small>
            <p class="mk-body">${e(o.description)}</p>${attachments(o.files)}${totals(o)}</div></details>
            ${o.status==="choosing"?link(url({listing:o.listing_id,view:"mine"}),"Открыть отклики"):""}
            ${o.kind==="service"&&!active&&!staff&&o.customer_user_id===uid?link(url({listing:o.listing_id}),"Заказать снова"):""}
            <div class="mk-row">${o.actions.map(a=>btn("mkOrder",actions[a],a,["result","complete","accept"].includes(a)?"primary":a==="dispute"?"mk-danger":"")).join("")}</div>
            ${o.review_at?'<small>Если за 24 часа не запросить доработку и не открыть спор, заказ завершится автоматически.</small>':""}
            ${o.status==="completed"?'<small>В поддержку можно обратиться в течение 48 часов. Отметки о расчётах ведутся отдельно.</small>':""}
            ${settlementCard(o,staff,base,refreshDetail)}${staff?disputeTools(o):btn("mkReport","Пожаловаться на заказ",o.id,"text",'data-kind="order"')}`);
        }
        if(chat && matchMedia("(max-width:980px)").matches){
            const show=()=>{if(!signal.aborted)document.querySelector(".mk-chat")?.scrollIntoView({block:"start"})};
            const scroll=setTimeout(show,220);
            signal.addEventListener("abort",()=>clearTimeout(scroll),{once:true});
        }
        return link(staff?"/market/admin?tab=disputes":url({view}),icon("left")+(staff?"Споры":sections[view][1]),"text-link")+
            `<div class="mk-order"><div id="mk-order-detail">${renderDetail()}</div>${o.chat?chatPanel(o,staff,refreshDetail):""}</div>`;
    }

    async function settings(){
        const s=await get("/settings");
        A.mkAvatar=()=>modal("Фото профиля",'<input name="photo" type="file" accept="image/png,image/jpeg,image/webp" required>',"Сохранить",async({photo})=>{
            if(!["image/jpeg","image/png","image/webp"].includes(photo.type))throw Error("Выберите JPG, PNG или WebP.");
            const img=new Image();
            img.src=await new Promise((resolve,reject)=>{
                const reader=new FileReader();
                reader.onload=()=>resolve(reader.result);
                reader.onerror=()=>reject(Error("Не удалось открыть изображение."));
                reader.readAsDataURL(photo);
            });
            await img.decode();
            if(img.naturalWidth*img.naturalHeight>32000000)throw Error("Слишком большое изображение.");
            const c=document.createElement("canvas");c.width=c.height=448;
            const size=Math.min(img.width,img.height);
            c.getContext("2d").drawImage(img,(img.width-size)/2,(img.height-size)/2,size,size,0,0,448,448);
            const fd=new FormData();fd.set("file",await new Promise(r=>c.toBlob(r,"image/jpeg",.86)),"avatar.jpg");
            await app.api("/profile/avatar",{method:"POST",body:fd});return done("Фото обновлено");
        });

        A.mkEditContacts=()=>editProfile(!home.profileReady).catch(requestReauthentication);
        A.mkClearContacts=()=>modal("Удалить данные","<p>Контакты удалятся, доступ к ним во всех заказах будет отозван. История заказов останется.</p>","Удалить",async(_,el)=>{
            await send("/market/settings",{},"DELETE",el);return done("Данные удалены");
        });
        return `<div class="mk-split">${box(`<h2>Профиль</h2>${person(s.person)}${btn("mkAvatar","Изменить фото")}
            ${link("/settings","Настроить уведомления","text-link")}`)}
            ${box(`<h2>Контакты и приватность</h2><p>Телефон, Telegram и данные СБП доступны в конкретном заказе только с вашего согласия.</p>
            <div class="mk-row">${btn("mkEditContacts",s.configured?"Изменить контакты":"Заполнить профиль","","primary")}
            ${s.configured?btn("mkClearContacts","Удалить контактные данные","","text"):""}</div>
            <small>StudPulse не проверяет номер по SMS. Номер карты можно передать отдельно в заказе.</small>
            ${link("/legal/terms","Правила использования","text-link")}${link("/legal/privacy","Конфиденциальность","text-link")}`)}</div>`;
    }


    const check=(name,label,selected=false)=>`<label class="mk-check"><input type="checkbox" name="${name}" ${selected?"checked":""}> <span>${label}</span></label>`;
    function wipeMarketModal(){
        const dialog=document.querySelector("#modal");
        dialog?.addEventListener("close",()=>{
            dialog.querySelectorAll(".mk-secret").forEach(node=>node.replaceChildren());
            delete A.mkCopyContact;
        },{once:true});
    }
    async function editProfile(first=false){
        const s=home.profileReady?await get("/settings?details=1"):await get("/settings"),p=s.contacts||{};
        modal(first?"Настройте профиль СтудМаркета":"Контакты и приватность",`<div class="mk-secret stack">
            ${person(s.person)}<p>ФИО и группа взяты из БАРС. Данные увидит только участник заказа, если вы сами поделитесь ими.</p>
            ${text("phone","Контактный телефон",p.phone,'type="tel" maxlength="35" placeholder="+7 900 000-00-00" autocomplete="off" required')}
            <small>Номер обязателен. StudPulse не проверяет его по SMS.</small>
            ${text("telegram","Telegram по желанию",p.telegram?"@"+p.telegram:"",'placeholder="@username" maxlength="100" autocomplete="off"')}
            <details ${p.bank||p.sbpPhone||p.useContactPhone?"open":""}><summary>СБП по желанию</summary><div class="stack">
            ${text("bank","Название банка",p.bank,'maxlength="80" autocomplete="off"')}
            ${text("sbpPhone","Отдельный телефон для СБП",p.sbpPhone,'type="tel" maxlength="35" autocomplete="off"')}
            ${check("useContactPhone","Использовать контактный телефон для СБП",!!p.useContactPhone)}
            <small>Номер карты можно передать отдельно в конкретном заказе.</small></div></details>
            ${check("allowSharing","Разрешить мне делиться данными в заказах",s.allowSharing)}
            ${check("publicActivity","Показывать последнюю активность в профиле и чате",s.publicActivity)}
            ${check("capable","Мне 18 лет либо я приобрёл полную дееспособность",s.capable)}
            <small>Подтверждение требуется для оформления заказов. Каталог доступен без него.</small></div>`,
            "Сохранить профиль",async(d,el)=>{
                for(const k of ["useContactPhone","allowSharing","publicActivity","capable"])d[k]=d[k]==="on";
                await send("/market/settings",d,"PUT",el);return done("Профиль сохранён");
            });
        wipeMarketModal();
        document.querySelectorAll("#modal input[type=tel]").forEach(input=>{
            const format=()=>{
                const raw=input.value.trim(),digits=raw.replace(/[^0-9]/g,"");
                if(!/^(?:[+]7|[78])[0-9 ().-]*$/.test(raw)||digits.length!==11)return;
                input.value="+7 "+digits.slice(1,4)+" "+digits.slice(4,7)+"-"+digits.slice(7,9)+"-"+digits.slice(9);
            };
            input.addEventListener("blur",format);
            format();
        });
    }
    const patterns={prepay:"Полная предоплата",after:"Оплата после выполнения",partial:"Частичная предоплата",cash:"Наличными при встрече",custom:"Индивидуальный порядок"};
    const methods={sbp:"СБП",card:"Перевод по номеру карты",cash:"Наличные",other:"По договорённости"};
    const paymentStates={unagreed:"Условия не согласованы",awaiting:"Ожидается перевод",sent:"Заказчик сообщил о переводе",
        partial:"Частичная оплата подтверждена исполнителем",confirmed:"Получение полной суммы подтверждено исполнителем",
        contested:"Получение денег оспаривается",refund_agreed:"Возврат согласован",returned:"Получение возврата подтверждено заказчиком"};
    const phases={advance:"Предоплата",final:"Расчёт",refund:"Возврат"};
    const paymentActions={proposeTerms:"Предложить условия",acceptTerms:"Согласовать условия",startWork:"Начать работу",
        sent:"Я перевёл деньги",received:"Подтвердить получение",paymentProblem:"Сообщить о проблеме",
        proposeRefund:"Предложить возврат",acceptRefund:"Согласовать возврат",refundSent:"Я отправил возврат",refundReceived:"Подтвердить возврат"};

    function settlementCard(o,staff,base,refresh){
        const s=o.settlement,t=s?.terms,p=t?.proposal;
        if(!s||(!o.chat&&!staff))return "";
        A.mkCopyAmount=async()=>{
            const phase=s.actions.sent,amount=phase==="advance"?t.advance:phase==="final"?s.remaining:t?.refund_agreed?t.refund_amount:o.price;
            await navigator.clipboard.writeText(decimal(amount));app.toast("Сумма скопирована");
        };
        A.mkReveal=async()=>{
            let r;
            try{r=await get("/orders/"+o.id+"/contacts")}catch(error){return requestReauthentication(error)}
            const names={phone:"Телефон",telegram:"Telegram",sbpPhone:"Телефон для СБП",bank:"Банк",card:"Номер карты"};
            const rows=Object.entries(r.contacts).map(([k,v])=>[names[k],k==="telegram"?"@"+v:v]);
            app.modal("Реквизиты и контакты",`<div class="mk-secret stack"><p>Проверьте имя получателя и сумму в приложении банка.</p>
                ${rows.length?rows.map(([k,v],i)=>`<dl class="mk-contact"><dt>${e(k)}</dt><dd>${e(v)}</dd></dl>${btn("mkCopyContact","Скопировать",i,"text")}`).join("")+btn("mkCopyContact","Скопировать реквизиты","all"):"<p>Доступ отозван или ещё не предоставлен.</p>"}</div>`);
            A.mkCopyContact=async b=>{
                await navigator.clipboard.writeText(b.dataset.id==="all"?rows.map(p=>p.join(" · ")).join("\n"):rows[+b.dataset.id]?.[1]||"");
                app.toast("Скопировано");
            };
            wipeMarketModal();
        };
        A.mkShare=()=>{
            modal("Поделиться данными",`<div class="mk-secret stack"><p>Сведения сможет открыть только другой участник заказа. Передачу можно отключить в настройках.</p>
                ${check("phone","Контактный телефон")}${check("telegram","Telegram")}${check("sbpPhone","Телефон для СБП")}${check("bank","Название банка")}
                ${text("card","Номер карты по желанию","","inputmode=numeric maxlength=28 autocomplete=off")}
                <small>Укажите только номер карты. CVV, срок действия, PIN и коды банка передавать нельзя.</small></div>`,
                "Предоставить доступ",async(d,el)=>{
                    for(const k of ["phone","telegram","sbpPhone","bank"])d[k]=d[k]==="on";
                    await send(base+"/contacts",d,"PUT",el);app.closeModal();return refresh();
                });
            wipeMarketModal();
        };
        A.mkRevoke=()=>modal("Отозвать доступ","<p>Реквизиты перестанут открываться в этом заказе.</p>","Отозвать",async(_,el)=>{
            await send(base+"/contacts",{revoke:true},"PUT",el);app.closeModal();return refresh();
        });
        A.mkSettlement=b=>{
            const a=b.dataset.id;
            let content="<p>Подтвердите действие.</p>";
            if(a==="proposeTerms")content=`<label>Порядок оплаты<select name="pattern">${Object.entries(patterns).map(([k,v])=>option(k,v,p?.pattern||t?.pattern||"after")).join("")}</select></label>
                <label>Способ расчёта<select name="method">${Object.entries(methods).map(([k,v])=>option(k,v,p?.method||t?.method||"sbp")).join("")}</select></label>
                ${text("advance","Предоплата в рублях для частичной оплаты",p?.advance||t?.advance?decimal(p?.advance||t.advance):"","inputmode=decimal")}
                ${comment("Дополнительные условия",false,p?.note||t?.note||"","note")}<small>Реквизиты передавайте отдельно через «Поделиться данными».</small>`;
            if(a==="proposeRefund")content=text("amount","Сумма возврата в рублях",decimal(s.received),"inputmode=decimal required");
            if(a==="paymentProblem")content=comment("Что произошло")+filesInput;
            if(["sent","refundSent","received","refundReceived"].includes(a))content=`<p>Проверьте перевод в банковском приложении. Скриншот не подтверждает поступление денег. Перед загрузкой скройте лишние реквизиты.</p>${["sent","refundSent"].includes(a)?filesInput:""}`;
            modal(paymentActions[a],content,paymentActions[a],async(d,el)=>{
                await send(base+"/settlement",{...d,action:a,version:o.version},"POST",el);app.closeModal();return refresh();
            });
        };
        const history=s.transfers||[];
        return `<section class="mk-settlement stack"><div class="mk-line"><h3>Условия оплаты</h3><strong>${money(o.price)}</strong></div>
            <span class="mk-tag">${e(paymentStates[s.state])}</span>${line("Получатель",e((t?.refund_agreed?o.buyer:o.seller)?.name||"—"))}
            ${t?.pattern?line(t.agreed_at?"Согласовано":"Предложено",e(patterns[t.pattern]+" · "+methods[t.method])):""}
            ${p?line("Новое предложение",e(patterns[p.pattern]+" · "+methods[p.method])):""}
            ${p?.advance?line("Предложенная предоплата",money(p.advance)):""}
            ${p?.note?`<p class="mk-body">${e(p.note)}</p>`:""}
            ${t?.note?`<p class="mk-body">${e(t.note)}</p>`:""}
            ${t?.advance?line("Предоплата",money(t.advance)):""}${t?.agreed_at?line("Остаток",money(s.remaining)):""}
            ${t?.refund_amount?line(t.refund_agreed?"Согласован возврат":"Предложен возврат",money(t.refund_amount)):""}
            ${history.length?`<details><summary>История отметок</summary><div class="stack">${history.map(x=>line(e(phases[x.phase])+" · "+date(x.confirmed_at||x.sent_at),money(x.amount)+(x.state==="confirmed"?" · Получено":" · Отметка об отправке"))).join("")}</div></details>`:""}
            ${staff?"":`<small>StudPulse не хранит деньги. Проверьте получателя и сумму в банке. Берегите банковские пароли и коды, избегайте подозрительных ссылок.</small>
            <div class="mk-row">${btn("mkCopyAmount","Скопировать сумму","","text")}${s.canReveal?btn("mkReveal","Показать реквизиты"):""}
            ${o.status!=="cancelled"?btn("mkShare","Поделиться данными"):""}${s.canRevoke?btn("mkRevoke","Отозвать доступ","","text"):""}</div>
            <div class="mk-row">${Object.keys(s.actions).map(k=>btn("mkSettlement",paymentActions[k],k,["sent","received","acceptTerms","startWork"].includes(k)?"primary":"")).join("")}</div>`}
        </section>`;
    }
    const adminButton=(title,action,id="",value="",extra={})=>btn("mkAdmin",e(title),id,"",`data-command="${action}" data-value="${e(value)}" data-revision="${extra.revision||0}" data-version="${extra.version||0}"`);
    A.mkAdmin=b=>{
        const {id,command:action,value,revision,version}=b.dataset;
        const needsReason=["reject","hide","resolve","supportClose","message","block","settlementNote","closeReport"].includes(action);
        let content=needsReason?comment(action==="message"?"Личное сообщение":"Причина",true,"","reason"):"";
        if(["rename","category"].includes(action))content=text("value","Категория",value,'maxlength="80" required');
        if(action==="merge")content=`<label>Перенести объявления в<select name="value">${home.categories.filter(c=>c.id!==id).map(c=>option(c.id,c.name)).join("")}</select></label>`;
        if(action==="role")content=`<label>Полномочия<select name="value">${["student","moderator","admin"].map(k=>option(k,labels[k],value)).join("")}</select></label>`;
        modal(b.textContent,content||"<p>Подтвердите изменение.</p>","Подтвердить",async(d,el)=>{
            await send("/market/admin",{id,action,value,revision:+revision,version:+version,...d},"POST",el);
            return done("Изменения сохранены",["resolve","supportClose"].includes(action)?"/market/admin?tab=disputes":null);
        });
    };
    function disputeTools(o){
        const tools=o.status==="disputed"?[["Работа завершена","completed"],["На доработку","revision"],["Вернуть к согласованию","negotiating"],
            ["Отменить заказ","cancelled"]].map(([t,v])=>adminButton(t,"resolve",o.id,v,o)).join(""):o.support?adminButton("Закрыть обращение","supportClose",o.id):"";
        return `<h3>Рассмотрение обращения</h3><div class="mk-row">${tools}
            ${adminButton("Предложить решение","settlementNote",o.id)}
            ${adminButton("Написать заказчику","message",o.id,o.customer_user_id)}${adminButton("Написать исполнителю","message",o.id,o.performer_user_id)}</div>
            <details><summary>История действий</summary>${o.events.map(t=>`<p>${date(t.created_at)} · ${e(labels[t.status]||t.status)} · ${e(t.comment)}</p>`).join("")}</details>`;
    }
    async function panel(){
        if(home.role==="student")throw Error("Нет доступа к управлению.");
        const owner=home.role==="owner",moderator=home.role==="moderator";
        const tabs={queue:"На проверке",listings:"Объявления",categories:"Категории",reviews:"Отзывы",reports:"Жалобы"};
        if(!moderator)Object.assign(tabs,{stats:"Статистика",users:"Пользователи и роли",orders:"Заказы",disputes:"Споры",audit:"Аудит"});
        const tab=Object.hasOwn(tabs,params.tab)?params.tab:"queue",href=o=>url(o,"/market/admin");
        const r=await get(url({...params,tab},"/admin"));
        const head=`<div class="mk-line"><h2>Управление</h2>${tag(home.role)}</div><div class="mk-row">${Object.entries(tabs).map(([k,t])=>link(href({tab:k}),t,"btn "+(tab===k?"primary":""))).join("")}</div>`;
        if(tab==="stats"){
            form("mkPeriod",d=>nav(href({tab,period:"custom",...d})));
            const fields={orders_count:"Заказы",active_count:"Активные",completed:"Завершено",cancelled:"Отменено",disputes:"Споры",
                unconfirmed:"Отправлено без подтверждения",users_active:"Активные пользователи",declared:"Заявленная стоимость заказов",
                marked:"Сумма получения по отметкам участников"};
            return head+box(`<div class="mk-row">${[["day","Сегодня"],["week","7 дней"],["month","30 дней"],["all","Всё время"]].map(([period,t])=>link(href({tab,period}),t,"btn "+(period===(params.period||"all")?"primary":""))).join("")}</div>
                <form class="mk-row" data-form="mkPeriod">${text("from","С",params.from,'type="date" required')}${text("to","По",params.to,'type="date" required')}${submit("Показать")}</form>`)+
                `<div class="mk-grid">${Object.entries(fields).map(([k,t])=>box(`<small>${t}</small><h2>${["declared","marked"].includes(k)?money(r[k]):e(r[k])}</h2>`)).join("")}</div>`+
                box("<h3>Популярные категории</h3>"+r.categories.map(x=>line(e(x.category),e(x.orders_count))).join(""));
        }
        form("mkUser",d=>nav(href({tab,...d})));
        const tools=tab==="categories"&&!moderator?adminButton("Добавить категорию","category"):tab==="users"?`<form class="mk-row" data-form="mkUser">${text("q","ФИО или ID",params.q,"")}${submit("Найти")}</form>`:"";
        const rows=r.items.map(x=>{
            const {id,state}=x;
            switch(tab){
                case "queue":case "listings":
                    return line(link(url({listing:id}),e(x.title),"text-link"),tag(state))+line(e(x.category),money(x.price))+
                        `<div class="mk-row">${state==="pending"?(x.category_state==="open"?adminButton("Опубликовать","publish",id,"",x):"Нужно утвердить категорию")+adminButton("Отклонить","reject",id,"",x):state==="open"?adminButton("Скрыть","hide",id,"",x):""}</div>`;
                case "categories":
                    return line(e(x.name),tag(state))+(moderator?"":`<div class="mk-row">${adminButton(state==="open"?"Скрыть":"Утвердить","categoryState",id,state==="open"?"hidden":"open")}${adminButton("Переименовать","rename",id,x.name)}${adminButton("Объединить","merge",id)}</div>`);
                case "users":
                    return line(e(x.display_name),tag(x.role))+`<small>${e(id)} · ${x.blocked?"Заблокирован":"Активен"}</small><div class="mk-row">
                        ${x.role!=="owner"?adminButton(x.blocked?"Разблокировать":"Заблокировать","block",id,x.blocked?"0":"1")+(owner?adminButton("Изменить роль","role",id,x.role):""):""}
                        </div>`;
                case "reports":
                    return line(x.reports_count>=3?"Повторные жалобы · "+x.reports_count:"Жалоба",date(x.created_at))+e(x.reason)+`<p>${x.kind==="review"?e(x.comment):x.kind==="listing"?link(url({listing:x.target}),e(x.title),"text-link"):x.kind==="person"?link(url({profile:x.target}),"Профиль","text-link"):"Заказ № "+e(x.target)}</p>`+
                        (x.kind==="review"&&x.published?adminButton("Скрыть отзыв","review",x.target,"0"):"")+adminButton("Закрыть жалобу","closeReport",id);
                case "reviews":
                    return line(e(x.name),"★".repeat(x.rating))+e(x.comment)+adminButton(x.published?"Скрыть":"Опубликовать","review",id,x.published?"0":"1");
                case "orders":case "disputes":
                    return line(e(x.title),money(x.price))+`<small>№ ${id}</small>${tag(x.status)}`+
                        (x.support||x.status==="disputed"?link(url({order:id}),"Рассмотреть обращение"):"");
                case "audit":
                    return (x.verified?"":'<strong class="mk-danger">Проверьте подпись записи</strong>')+line(e(x.action),date(x.created_at))+`<small>${e(x.actor_user_id||"Система")} · ${e(x.target)}</small><p>${e(x.detail)}</p>`;
                default:return "";
            }
        });
        const integrity=r.intact===false?box('<strong role="alert">Обнаружено нарушение непрерывности журнала аудита.</strong>'):"";
        return head+tools+integrity+(rows.length?rows.map(x=>box(x)).join(""):empty("Нет записей"))+pager(r);
    }
    app.onChange=({target})=>{
        const label=target.closest(".mk-upload");
        if(label&&target.files)label.querySelector("span").textContent=target.files.length?"Выбрано файлов · "+target.files.length:"Прикрепить файлы";
    };
    if(!home.profileReady&&!admin&&!onboardingShown.has(uid))app.mounted=()=>{
        onboardingShown.add(uid);
        return editProfile(true).catch(err=>app.toast(err.message,true));
    };
    const body=await (admin?panel():listing?listingPage():order||chat?orderPage():profile?profilePage():view==="settings"?settings():["orders","messages"].includes(view)?orders():catalog());
    return `<div class="mk">${header}${body}</div>`;
}

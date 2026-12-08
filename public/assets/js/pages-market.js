import { empty, esc, heading } from "./ui.js?v=111";
import { dateValue } from "./time.js?v=110";

const states = {
    open:"Опубликовано", closed:"Скрыто", assigned:"Исполнитель выбран", deleted:"Удалено", moderated:"Скрыто оператором",
    pending:"Ожидает принятия", in_progress:"В работе", submitted:"Работа готова", revision:"На доработке",
    awaiting_payment:"Ожидает оплаты", payment_sent:"Заказчик сообщил о переводе", completed:"Завершён", cancelled:"Отменён",
    active:"Активен", withdrawn:"Отозван", selected:"Принят",
};
const events = {
    request:"Заказ оформлен", accept:"Заказ принят", decline:"Заказ отклонён", withdraw:"Заказ отменён",
    submit:"Результат отправлен", revision:"Запрошена доработка", receive:"Работа принята", pay:"Заказчик сообщил о переводе",
    confirm_payment:"Исполнитель подтвердил получение оплаты", cancel_request:"Запрошена отмена", cancel_accept:"Отмена согласована", cancel_decline:"Отмена отклонена",
};
const views = { task:"Задания", service:"Услуги", orders:"Мои заказы" };
const roles = { customer:"Я заказчик", performer:"Я исполнитель", listings:"Мои объявления", responses:"Мои отклики" };
const orderStates = ["pending","in_progress","submitted","revision","awaiting_payment","payment_sent","completed","cancelled"];
const priceText = new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:2});
const dateText = new Intl.DateTimeFormat("ru-RU",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Moscow"});
const when = value => {
    const date=dateValue(value);
    return date && Number.isFinite(+date) ? dateText.format(date) : "";
};
const money = value => esc(priceText.format(Number(value)));
const moscowInput = new Intl.DateTimeFormat("en-CA",{
    timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
});
const inputDate = value => {
    const date=dateValue(value);
    if (!date || !Number.isFinite(+date)) return "";
    const parts=Object.fromEntries(moscowInput.formatToParts(date).map(({type,value})=>[type,value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};
const iso = value => {
    if (!value) return "";
    const moscowTime=new Date(`${value}Z`);
    const shifted=+new Date(`${inputDate(moscowTime.toISOString())}Z`)-+moscowTime;
    const instant=new Date(+moscowTime-shifted);
    if (inputDate(instant.toISOString())!==value) throw new Error("Укажите действительные дату и время по Москве.");
    return instant.toISOString().replace(".000Z","Z");
};
const retryable = error => error.code==="IDEMPOTENCY_IN_PROGRESS" || error.code==="RATE_LIMITED" ||
    error.code==="INVALID_RESPONSE" || [0,408,500,502,503,504].includes(error.status);
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));

async function retryMarket(send,onRetry,attempts=7) {
    for (let attempt=0;;attempt++) {
        try { return await send(); }
        catch (error) {
            if (!retryable(error) || attempt===attempts-1) throw error;
            onRetry();
            await pause(Math.max(error.details?.retryAfterMs||0,Math.min(12000,750*2**attempt)));
        }
    }
}

const attr = value => esc(value??"");
const option = (value,label,selected) => `<option value="${attr(value)}" ${value===selected?"selected":""}>${esc(label)}</option>`;
const action = (name,label,value="",style="") => `<button type="button" class="btn ${style}" data-action="${name}" data-value="${attr(value)}">${esc(label)}</button>`;
const form = (name,fields,label) => `<form data-form="${name}" class="stack market-form">${fields}<button type="submit" class="btn primary">${esc(label)}</button><output class="muted market-progress" role="status"></output></form>`;
const text = (name,label,value="",max=180) => `<label>${esc(label)}<input name="${name}" maxlength="${max}" required value="${attr(value)}"></label>`;
const textarea = (name,label,value="",max=12000,required=true) => `<label>${esc(label)}<textarea name="${name}" rows="4" maxlength="${max}" ${required?"required":""}>${esc(value)}</textarea></label>`;
const amount = (name,label,value="",min="0.01") => `<label>${esc(label)}<input name="${name}" type="number" inputmode="decimal" step="0.01" min="${min}" max="99999999.99" value="${attr(value)}" ${min==="0.01"?"required":""}></label>`;
const due = (label,value="") => `<label>${esc(label)} (МСК)<input type="datetime-local" name="dueAt" value="${attr(inputDate(value))}" required></label>`;
const files = sample => `<label>${sample?"Фотографии работ":"Вложения"}<input type="file" name="files[]" multiple accept="${sample?".jpg,.jpeg,.png,.webp":".jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx,.pptx,.zip,.dwg,.dxf,.step,.stp"}"></label>`;
const contactNote = "Телефон и Telegram будут доступны второй стороне принятого заказа. Номер телефона не подтверждён сервисом.";
const details = value => `<p class="market-description">${esc(value)}</p>`;
const fileUrl = file => `/api/v1/market/files/${encodeURIComponent(file.id)}`;

function nextAction(order,viewer) {
    const asCustomer={pending:"Ожидает принятия исполнителем",in_progress:"Ожидается результат",revision:"Ожидается исправленный результат",
        submitted:"Проверь результат",awaiting_payment:"Переведи согласованную сумму",payment_sent:"Ожидается подтверждение исполнителя"};
    const asPerformer={pending:"Прими или отклони заказ",in_progress:"Выполни работу и отправь результат",revision:"Внеси правки и отправь результат",
        submitted:"Заказчик проверяет результат",awaiting_payment:"Ожидается перевод",payment_sent:"Проверь поступление и подтверди получение"};
    return (order.customer_user_id===viewer?asCustomer:asPerformer)[order.status]||"";
}

function link(query={}) {
    const params=new URLSearchParams(Object.entries(query).filter(([,value])=>value!==null && value!==undefined && value!==""));
    return `/market${params.size?`?${params}`:""}`;
}

function tab(query,label,active) {
    return `<a class="tab${active?" active":""}" href="${attr(link(query))}" ${active?'aria-current="page"':""}>${esc(label)}</a>`;
}

function person(profile) {
    const avatar=profile.avatar?`<img class="market-avatar" alt="" loading="lazy" src="/api/v1/market/avatars/${encodeURIComponent(profile.id)}">`:"";
    return `<span class="market-person">${avatar}<span>${esc(profile.name||"Студент")}${profile.group?` <span class="muted">· ${esc(profile.group)}</span>`:""}</span></span>`;
}

function owner(item) {
    return person({id:item.owner_user_id,name:item.owner_name,group:item.owner_group,avatar:item.owner_avatar});
}

function fileList(items,{samples=false,manage=false}={}) {
    if (!items.length) return "";
    return `<ul class="market-files">${items.map(file=>{
        const url=fileUrl(file);
        const image=samples&&file.mime_type.startsWith("image/")?`<img src="${url}?preview=1" alt="" loading="lazy">`:"";
        return `<li>${image}<a class="text-link" href="${url}" download>${esc(file.original_name)}</a>${manage?action("market-remove-file","Убрать",file.id,"text"):""}</li>`;
    }).join("")}</ul>`;
}

function badge(value) {
    return `<span class="badge market-status" data-state="${attr(value)}">${esc(states[value]||value)}</span>`;
}

function stylesheet() {
    if (document.getElementById("market-styles")) return;
    const css=document.createElement("link");
    css.id="market-styles";css.rel="stylesheet";css.href="/assets/css/market.css?v=2";
    return new Promise(resolve=>{css.onload=css.onerror=resolve;document.head.append(css);});
}

export async function renderPage(ctx) {
    await stylesheet();
    const query=new URLSearchParams(location.search);
    const listingId=query.get("listing"),orderId=query.get("order");
    const view=orderId?"orders":Object.hasOwn(views,query.get("view"))?query.get("view"):"task";
    const role=Object.hasOwn(roles,query.get("role"))?query.get("role"):"customer";
    const uid=ctx.state.user?.id;
    const controller=new AbortController();
    ctx.cleanup=()=>controller.abort();
    const get=path=>ctx.api(path,{signal:controller.signal});
    const requests=new WeakMap();
    const mutate=(path,body,method="POST",element)=>{
        const signature=JSON.stringify([path,method,body instanceof FormData?[...body].map(([key,value])=>
            [key,value instanceof File?[value.name,value.size,value.lastModified]:value]):body]);
        const previous=element&&requests.get(element);
        const operation=previous?.signature===signature?previous:{signature,key:crypto.randomUUID(),uploads:[]};
        if (element) requests.set(element,operation);
        const status=message=>{const output=element?.querySelector?.(".market-progress");if(output)output.textContent=message;};
        const submit=async ()=>{
            if (body instanceof FormData) {
                const metadata=Object.fromEntries(body);
                const selected=body.getAll("files[]").filter(file=>file instanceof File&&file.name);
                delete metadata["files[]"];
                if (selected.length) {
                    const {hashArchive}=await import("../draw/js/export/files.js?v=128");
                    for (const [index,file] of selected.entries()) {
                        const progress=message=>status(`${message} · ${index+1}/${selected.length}`);
                        progress("Проверяем вложение");
                        const upload=operation.uploads[index]??={id:crypto.randomUUID()};
                        upload.sha256??=await hashArchive(file);
                        const beginBody={batch:operation.key,id:upload.id,name:file.name,size:file.size,sha256:upload.sha256};
                        // The upload session returns the current offset on every call.
                        const session=await retryMarket(()=>ctx.api("/market/uploads",{method:"POST",body:beginBody,timeout:180000}),()=>progress("Возобновляем загрузку"));
                        let offset=session.receivedBytes;
                        while (offset<file.size) {
                            const end=Math.min(file.size,offset+session.chunkBytes);
                            const chunk=file.slice(offset,end);
                            const sha=new Uint8Array(await crypto.subtle.digest("SHA-256",await chunk.arrayBuffer()));
                            const hex=Array.from(sha,byte=>byte.toString(16).padStart(2,"0")).join("");
                            progress(`Загрузка ${Math.floor(100*offset/file.size)}%`);
                            const reply=await retryMarket(()=>ctx.api(`/market/uploads/${operation.key}/${upload.id}`,{
                                method:"PUT",body:chunk,timeout:180000,headers:{"Content-Type":"application/octet-stream",
                                    "Content-Range":`bytes ${offset}-${end-1}/${file.size}`,"X-Chunk-SHA256":hex}
                            }),()=>progress("Возобновляем загрузку"));
                            if (!Number.isSafeInteger(reply.receivedBytes) || reply.receivedBytes<end || reply.receivedBytes>file.size) {
                                throw new Error("Не удалось подтвердить часть загрузки.");
                            }
                            offset=reply.receivedBytes;
                        }
                    }
                    metadata.uploadBatch=operation.key;
                    metadata.uploadCount=selected.length;
                }
                body=metadata;
            }
            status("Отправляем…");
            const orderSubmission=/^\/market\/listings\/[^/]+\/order$/.test(path);
            if (orderSubmission) return sendOrder({path,body,key:operation.key},status);
            return retryMarket(()=>ctx.api(path,{method,body,idempotencyKey:operation.key,timeout:180000}),()=>status("Подтверждаем отправку…"),4);
        };
        return submit();
    };
    let orderSubmitting=false,unconfirmedOrder=null;
    const orderKey=()=>`studpulse-market-order:${uid}:${listing.id}`;
    const pendingOrder=()=>{
        try { return unconfirmedOrder??JSON.parse(sessionStorage.getItem(orderKey())); } catch { return unconfirmedOrder; }
    };
    async function sendOrder(operation,status) {
        unconfirmedOrder=operation;
        try { sessionStorage.setItem(orderKey(),JSON.stringify(operation)); } catch {}
        try {
            const result=await retryMarket(()=>ctx.api(operation.path,{method:"POST",body:operation.body,idempotencyKey:operation.key,timeout:180000}),
                ()=>status("Ожидаем подтверждение заказа…"));
            unconfirmedOrder=null;
            try { sessionStorage.removeItem(orderKey()); } catch {}
            return result;
        } catch (error) {
            if (!retryable(error)) {
                unconfirmedOrder=null;
                try { sessionStorage.removeItem(orderKey()); } catch {}
                throw error;
            }
            throw new Error("Ожидается подтверждение заказа. Проверьте отправку, когда соединение восстановится.");
        }
    }
    const open=(title,body)=>ctx.modal(title,body);
    const finish=async (message,target)=>{
        ctx.closeModal();ctx.toast(message);
        void Promise.resolve().then(()=>ctx.refreshUnread?.()).catch(()=>{});
        return target?ctx.navigate(target):ctx.refresh();
    };
    const on=(key,fn)=>{ctx.actions[key]=fn;};
    const sending=new WeakSet();
    const submit=(key,fn)=>on(`form:${key}`,async (data,element)=>{
        const isOrder=key==="market-order"||key==="market-confirm-order";
        if (sending.has(element)||isOrder&&orderSubmitting) return;
        if (isOrder) orderSubmitting=true;
        const button=element.querySelector('button[type="submit"]');
        const status=element.querySelector(".market-progress");
        sending.add(element);
        element.setAttribute("aria-busy","true");
        if (button) button.disabled=true;
        try { return await fn(data,element); }
        finally {
            sending.delete(element);
            if (isOrder) orderSubmitting=false;
            element.removeAttribute("aria-busy");
            if (button) button.disabled=false;
            if (status) status.textContent="";
        }
    });
    let listing,order,categories={},resume=null,responseById=new Map();

    function contacts(next) {
        resume=next;
        open("Укажи контактные данные",form("market-contact",
            `<p class="muted">${contactNote}</p><label>Номер телефона<input type="tel" name="phone" autocomplete="tel" maxlength="32" placeholder="+7 900 000-00-00" required></label>
            <label>Telegram<input name="telegram" maxlength="33" autocomplete="off" placeholder="@username"></label>`,"Сохранить"));
    }
    async function withContact(next) {
        const data=await get("/market/contacts");
        return data.contact?next():contacts(next);
    }
    submit("market-contact",async (data,element)=>{
        await mutate("/market/contacts",Object.fromEntries(data),"PUT",element);
        const next=resume;resume=null;
        if (next) await next();
    });
    on("market-create",()=>open("Создать",`<div class="stack">${action("market-create-kind","Создать задание","task","primary")}${action("market-create-kind","Предложить услугу","service")}</div>`));
    async function listingForm(kind,item=null) {
        if (!Object.keys(categories).length) ({categories}=await get(`/market/listings?kind=${kind}`));
        const controls=`${text("title",kind==="task"?"Название задания":"Название услуги",item?.title)}
            <label>Категория<select name="category" required>${option("","Выберите категорию",item?.category||"")}${Object.entries(categories).map(([id,label])=>option(id,label,item?.category)).join("")}</select></label>
            ${textarea("description","Описание",item?.description)}
            <div class="market-fields">${amount("price",kind==="task"?"Бюджет, ₽":"Цена, ₽",item?.price)}
            ${kind==="task"?due("Срок выполнения",item?.due_at):`<label>Срок, дней<input type="number" inputmode="numeric" name="durationDays" min="1" max="365" value="${attr(item?.duration_days??2)}" required></label>`}</div>
            ${item?"":files(kind==="service")}`;
        submit("market-listing",async (data,element)=>{
            if (kind==="task") data.set("dueAt",iso(data.get("dueAt")));
            if ([...data.getAll("files[]")].every(file=>file instanceof File&&!file.size&&!file.name)) data.delete("files[]");
            if (!item) data.set("kind",kind);
            const result=await mutate(item?`/market/listings/${item.id}`:"/market/listings",item?Object.fromEntries(data):data,item?"PATCH":"POST",element);
            return finish(item?"Объявление сохранено":"Объявление опубликовано",link({view:kind,listing:result.id}));
        });
        open(item?"Редактировать объявление":kind==="task"?"Создать задание":"Предложить услугу",form("market-listing",controls,item?"Сохранить":"Опубликовать"));
    }
    on("market-create-kind",button=>withContact(()=>listingForm(button.dataset.value)));
    on("market-edit",()=>listingForm(listing.kind,listing));
    on("market-add-files",()=>open("Добавить вложения",form("market-files",files(listing.kind==="service"),"Загрузить")));
    submit("market-files",async (data,element)=>{
        if (data.getAll("files[]").every(file=>!file.name)) throw new Error("Выберите файлы.");
        await mutate(`/market/listings/${listing.id}/files`,data,"POST",element);
        return finish("Вложения добавлены");
    });
    on("market-remove-file",button=>{
        const id=button.dataset.value;
        open("Убрать вложение",form("market-remove-file",'<p>Вложение исчезнет из объявления.</p>',"Убрать"));
        submit("market-remove-file",async (_,element)=>{
            await mutate(`/market/files/${id}`,undefined,"DELETE",element);return finish("Вложение убрано");
        });
    });
    on("market-publication",async button=>{
        const change=button.dataset.value;
        const send=async element=>{
            await mutate(`/market/listings/${listing.id}${change==="delete"?"":"/publication"}`,change==="delete"?undefined:{action:change},change==="delete"?"DELETE":"POST",element);
            return finish(change==="delete"?"Объявление удалено":change==="close"?"Объявление закрыто":"Объявление опубликовано",
                change==="delete"?link({view:"orders",role:"listings"}):null);
        };
        if (change==="delete") {
            open("Удалить объявление",form("market-delete",'<p>Объявление исчезнет из каталога. История существующих заказов по услуге сохранится.</p>',"Удалить"));
            submit("market-delete",(_,element)=>send(element));
        } else if (change==="publish") return withContact(()=>send(button));
        else return send(button);
    });
    on("market-respond",()=>withContact(()=>open("Откликнуться",form("market-respond",`${textarea("comment","Комментарий","",3000)}
        <div class="market-fields">${amount("price","Предлагаемая стоимость, ₽",listing.price)}${due("Предлагаемый срок",listing.due_at)}</div>`,"Отправить отклик"))));
    submit("market-respond",async (data,element)=>{
        const body=Object.fromEntries(data);body.dueAt=iso(body.dueAt);
        await mutate(`/market/listings/${listing.id}/responses`,body,"POST",element);return finish("Отклик отправлен");
    });
    on("market-withdraw",async button=>{
        await mutate(`/market/responses/${button.dataset.value}`,undefined,"DELETE",button);return finish("Отклик отозван");
    });
    on("market-choose",button=>{
        const reply=responseById.get(button.dataset.value);
        if (!reply) return;
        open("Выбрать исполнителя",form("market-choose",`${person(reply.applicant)}<p>${money(reply.price)} · до ${esc(when(reply.due_at))}</p><p class="muted">После выбора исполнитель получит доступ к исходным вложениям и контактам.</p>`,"Выбрать исполнителя"));
        submit("market-choose",async (_,element)=>{
            const saved=await mutate(`/market/responses/${reply.id}/accept`,undefined,"POST",element);
            return finish("Исполнитель выбран",link({order:saved.id}));
        });
    });
    on("market-order",()=>{
        if (orderSubmitting) return;
        if (pendingOrder()) return open("Заказать услугу",form("market-confirm-order","","Проверить отправку"));
        return withContact(()=>open("Заказать услугу",form("market-order",`<p>${money(listing.price)}</p>
            ${textarea("description","Что нужно сделать?")}${due("Желаемый срок")}${files(false)}`,"Отправить заказ")));
    });
    submit("market-confirm-order",async (_,element)=>{
        const pending=pendingOrder();
        if (!pending) return ctx.refresh();
        const status=message=>{element.querySelector(".market-progress").textContent=message;};
        status("Ожидаем подтверждение заказа…");
        const saved=await sendOrder(pending,status);
        return finish("Заказ отправлен",link({order:saved.id}));
    });
    submit("market-order",async (data,element)=>{
        const pending=pendingOrder();
        if (pending) {
            const saved=await sendOrder(pending,message=>{element.querySelector(".market-progress").textContent=message;});
            return finish("Заказ отправлен",link({order:saved.id}));
        }
        data.set("expectedPrice",listing.price);data.set("dueAt",iso(data.get("dueAt")));
        if (data.getAll("files[]").every(file=>!file.name)) data.delete("files[]");
        const saved=await mutate(`/market/listings/${listing.id}/order`,data,"POST",element);
        return finish("Заказ отправлен",link({order:saved.id}));
    });
    on("market-report",()=>open("Пожаловаться на объявление",form("market-report",textarea("reason","Причина жалобы","",500),"Отправить")));
    submit("market-report",async (data,element)=>{
        const saved=await mutate("/reports",{targetType:"market",targetId:listing.id,reason:data.get("reason")},"POST",element);
        ctx.closeModal();ctx.toast(saved.message);
    });

    async function orderAction(name,element,body={}) {
        await mutate(`/market/orders/${order.id}/action`,{action:name,...body},"POST",element);
        if (name==="receive") {
            order=await get(`/market/orders/${order.id}`);
            await ctx.refreshUnread?.();payment();
        } else return finish("Заказ обновлён");
    }
    const orderActions={accept:"Принять заказ",decline:"Отклонить заказ",withdraw:"Отменить заказ",receive:"Получил работу",
        revision:"На доработку",confirm_payment:"Получил оплату",cancel_request:"Запросить отмену",cancel_accept:"Согласиться на отмену",cancel_decline:"Продолжить заказ"};
    function payment() {
        const contact=order.contact;
        open("Оплата заказа",`<div class="stack market-payment"><strong class="market-price">${money(order.price)}</strong>${person(order.performer)}
            ${contact?`<div class="row"><strong>${esc(contact.phone)}</strong>${action("market-copy","Копировать номер","phone","text")}</div>
            ${contact.telegram?`<a class="text-link" href="https://t.me/${encodeURIComponent(contact.telegram)}" target="_blank" rel="noopener noreferrer">@${esc(contact.telegram)}</a>`:""}`:'<p class="muted">Контакт исполнителя сейчас недоступен.</p>'}
            ${action("market-copy","Копировать сумму","price","text")}
            <p class="muted">Переведи согласованную сумму исполнителю напрямую. StudPulse не принимает и не проверяет платежи. Перед переводом проверь имя получателя в банковском приложении.</p>
            ${order.status==="awaiting_payment"&&contact?action("market-pay","Я перевёл деньги","","primary"):""}</div>`);
    }
    on("market-payment",payment);
    on("market-pay",button=>orderAction("pay",button));
    on("market-copy",async button=>{
        await navigator.clipboard.writeText(button.dataset.value==="phone"?order.contact.phone:order.price);ctx.toast("Скопировано");
    });
    ctx.onModalClose=()=>{
        if (order?.status==="awaiting_payment" && query.get("order") && document.querySelector('[data-action="market-order-action"][data-value="receive"]')) void ctx.refresh();
    };
    on("market-order-action",button=>{
        const name=button.dataset.value;
        if (name==="accept") return withContact(()=>orderAction(name,button));
        if (name==="receive") return orderAction(name,button);
        const note=["withdraw","revision","cancel_request"].includes(name);
        const prompt=name==="confirm_payment"?"Подтверди, что деньги поступили на твой счёт.":name==="cancel_accept"?"После согласования заказ будет отменён. Материалы и история сохранятся.":"Подтверди действие.";
        open(orderActions[name],form("market-action",note?textarea("comment",name==="revision"?"Что нужно доработать?":"Причина отмены","",3000):`<p>${prompt}</p>`,orderActions[name]));
        submit("market-action",(data,element)=>orderAction(name,element,note?{comment:data.get("comment")}:{}));
    });
    on("market-result",()=>open("Отправить результат",form("market-result",`${textarea("comment","Комментарий к работе","",5000,false)}${files(false)}`,"Работа выполнена")));
    submit("market-result",async (data,element)=>{
        if (data.getAll("files[]").every(file=>!file.name)) data.delete("files[]");
        await mutate(`/market/orders/${order.id}/result`,data,"POST",element);return finish("Результат отправлен");
    });

    function renderOrder() {
        const customer=order.customer_user_id===uid,status=order.status;
        const canCancel=["in_progress","revision","submitted"].includes(status);
        const act=(name,primary=false)=>action("market-order-action",orderActions[name],name,primary?"primary":"");
        const controls=(status==="pending"?(customer?act("withdraw"):act("accept",true)+act("decline")):"")
            +(customer&&status==="submitted"?act("receive",true)+act("revision"):"")
            +(!customer&&["in_progress","revision"].includes(status)?action("market-result","Отправить результат","","primary"):"")
            +(customer&&["awaiting_payment","payment_sent"].includes(status)?action("market-payment","Оплата заказа","","primary"):"")
            +(!customer&&status==="payment_sent"?act("confirm_payment",true):"")
            +(canCancel?(order.cancel_requested_by?(order.cancel_requested_by===uid?'<span class="muted">Ожидается согласование отмены</span>':act("cancel_accept")+act("cancel_decline")):act("cancel_request")):"");
        const source=order.files.filter(file=>file.kind==="source");
        const contact=order.contact?`<section class="card card-pad stack"><h2>Контакты</h2>${person(customer?order.performer:order.customer)}<div class="row">
            <a class="text-link" href="tel:${attr(order.contact.phone)}">${esc(order.contact.phone)}</a>${order.contact.telegram?`<a class="text-link" href="https://t.me/${encodeURIComponent(order.contact.telegram)}" target="_blank" rel="noopener noreferrer">@${esc(order.contact.telegram)}</a>`:""}</div></section>`:"";
        return `<a class="text-link" href="${link({view:"orders",role:customer?"customer":"performer"})}">← Мои заказы</a>
            <article class="card card-pad stack"><div class="market-card-head"><h2>${esc(order.title)}</h2>${badge(status)}</div>
            <div class="market-meta"><strong>${money(order.price)}</strong><span>До ${esc(when(order.due_at))} МСК</span></div>
            ${details(order.description)}${source.length?`<h3>Исходные материалы</h3>${fileList(source)}`:""}
            <div class="market-controls">${controls}</div></article>${contact}
            <section class="card card-pad stack"><h2>История заказа</h2>${order.events.map(event=>`<div class="market-event">
                <strong>${esc(events[event.event]||event.event)}</strong><time class="muted">${esc(when(event.created_at))} МСК</time>
                ${event.comment?details(event.comment):""}${fileList(order.files.filter(file=>file.event_id===event.id))}</div>`).join("")}</section>`;
    }
    function renderListing(replies) {
        const mine=listing.owner_user_id===uid;
        const editable=mine&&["open","closed"].includes(listing.state);
        const task=listing.kind==="task";
        const termsLocked=editable&&listing.termsLocked;
        const available=listing.state==="open"&&(!task||dateValue(listing.due_at)>new Date());
        const openReply=listing.myResponse?.state==="active";
        const dest=listing.myOrderId?`<a class="btn primary" href="${link({order:listing.myOrderId})}">Открыть заказ</a>`:"";
        const controls=editable?(termsLocked?"":action("market-edit","Редактировать")+action("market-add-files","Добавить вложения"))
            +action("market-publication",listing.state==="open"?(task?"Закрыть отклики":"Скрыть"):"Опубликовать",listing.state==="open"?"close":"publish")
            +action("market-publication","Удалить","delete","text"):!mine&&available?
            (task?(openReply?action("market-withdraw","Отозвать отклик",listing.myResponse.id):action("market-respond","Откликнуться","","primary")):action("market-order","Заказать","","primary"))
            +action("market-report","Пожаловаться","","text"):"";
        return `<a class="text-link" href="${link({view:listing.kind})}">← ${views[listing.kind]}</a>
            <article class="card card-pad stack"><div class="market-card-head"><h2>${esc(listing.title)}</h2>${badge(listing.state)}</div>
            <div class="market-meta"><strong class="market-price">${money(listing.price)}</strong><span>${esc(task?`До ${when(listing.due_at)} МСК`:`${listing.duration_days} дн.`)}</span><span>${esc(categories[listing.category]||listing.category)}</span></div>
            ${owner(listing)}${details(listing.description)}${listing.file_count?`<h3>Вложения <span class="muted">${listing.file_count}</span></h3>`:""}
            ${fileList(listing.files,{samples:!task,manage:editable&&!termsLocked})}${listing.file_count&&!listing.files.length?'<p class="muted">Исходные файлы открываются после выбора исполнителя.</p>':""}
            ${termsLocked?'<p class="muted">Условия и вложения закреплены на время активных откликов.</p>':""}
            <div class="market-controls">${dest}${controls}</div></article>
            ${mine&&task?`<section class="card card-pad stack"><h2>Отклики</h2>${replies.items.length?replies.items.map(reply=>`<div class="market-event">
                <div class="market-card-head">${person(reply.applicant)}${badge(reply.state)}</div><p>${money(reply.price)} · до ${esc(when(reply.due_at))} МСК</p>${details(reply.comment)}
                ${reply.state==="active"&&["open","closed"].includes(listing.state)?action("market-choose","Выбрать исполнителя",reply.id,"primary"):""}</div>`).join(""):'<p class="muted">Откликов пока нет.</p>'}
                ${pager(replies,query)}</section>`:""}`;
    }
    function pager(data,params) {
        const page=Number(params.get("page")||1);
        if (page===1&&!data.nextPage) return "";
        const to=page=>attr(link({...Object.fromEntries(params),page}));
        return `<nav class="market-controls" aria-label="Страницы">${page>1?`<a class="btn" href="${to(page-1)}">Назад</a>`:""}${data.nextPage?`<a class="btn" href="${to(data.nextPage)}">Дальше</a>`:""}</nav>`;
    }
    function catalogCard(item) {
        const href=link({view:item.kind,listing:item.id});
        const task=item.kind==="task";
        return `<article class="card card-pad market-card"><div class="market-card-head"><span class="muted">${esc(categories[item.category]||item.category)}</span>${badge(item.state)}</div>
            <h2><a href="${href}">${esc(item.title)}</a></h2>${details(item.description)}
            <div class="market-meta"><strong class="market-price">${money(item.price)}</strong><span>${esc(task?`До ${when(item.due_at)} МСК`:`${item.duration_days} дн.`)}</span></div>
            ${owner(item)}<footer class="market-card-foot"><span class="muted">Вложений ${item.file_count}${task?` · Откликов ${item.response_count}`:""}</span>
            <a class="btn" href="${href}">${item.owner_user_id===uid||item.state!=="open"?"Открыть":task?"Откликнуться":"Заказать"}</a></footer></article>`;
    }

    const tabs=(selected)=>`<nav class="tabs market-tabs" aria-label="СтудМаркет">${Object.entries(views).map(([value,label])=>tab({view:value},label,value===selected)).join("")}</nav>`;
    const shell=(body,selected=view)=>`<div class="market-page stack">${heading("СтудМаркет","",action("market-create","Создать","","primary"))}${tabs(selected)}${body}</div>`;
    if (!navigator.onLine) return shell(`<div class="card">${empty("СтудМаркет требует подключения","Подключитесь к интернету и откройте раздел снова.","wifi")}</div>`);
    try {
        if (orderId) {
            order=await get(`/market/orders/${encodeURIComponent(orderId)}`);
            return shell(renderOrder());
        }
        if (listingId) {
            listing=await get(`/market/listings/${encodeURIComponent(listingId)}`);
            categories=listing.categories||{};
            let replies={items:[]};
            if (listing.owner_user_id===uid&&listing.kind==="task") {
                replies=await get(`/market/listings/${listing.id}/responses?page=${encodeURIComponent(query.get("page")||1)}`);
                responseById=new Map(replies.items.map(reply=>[reply.id,reply]));
            }
            return shell(renderListing(replies),listing.kind);
        }
        if (view==="orders") {
            const page=query.get("page")||1,status=query.get("status")||"";
            const opts=new URLSearchParams({page,role,status});
            const data=await get(role==="listings"?`/market/listings?mine=1&page=${encodeURIComponent(page)}`:role==="responses"?`/market/responses?page=${encodeURIComponent(page)}`:`/market/orders?${opts}`);
            categories=data.categories||{};
            const subtabs=`<nav class="tabs market-tabs" aria-label="Мои заказы">${Object.entries(roles).map(([value,label])=>tab({view,role:value},label,role===value)).join("")}</nav>`;
            submit("market-orders-filter",data=>ctx.navigate(link({view,role,status:data.get("status")})));
            const filter=["customer","performer"].includes(role)?form("market-orders-filter",`<label>Статус<select name="status">${option("","Все статусы",status)}${orderStates.map(key=>option(key,states[key],status)).join("")}</select></label>`,"Показать"):"";
            const items=data.items.map(row=>{
                if (role==="listings") return catalogCard(row);
                const response=role==="responses";
                const href=response?link({view:"task",listing:row.listing_id}):link({order:row.id});
                const unavailable=response&&["deleted","moderated"].includes(row.listing_state);
                const hint=response?row.comment:nextAction(row,uid);
                return `<article class="card card-pad stack"><div class="market-card-head">
                    <h2>${unavailable?esc(row.title):`<a href="${href}">${esc(row.title)}</a>`}</h2>${badge(row.status||row.state)}</div>
                    <div class="market-meta"><strong>${money(row.price)}</strong><span>До ${esc(when(row.due_at))} МСК</span></div>${hint?details(hint):""}
                    ${response&&row.state==="active"?action("market-withdraw","Отозвать отклик",row.id,"text"):""}</article>`;
            }).join("");
            return shell(`${subtabs}${filter}${items?`<div class="market-grid">${items}</div>`:`<div class="card">${empty("Пока ничего нет","","library")}</div>`}${pager(data,query)}`);
        }
        const filters=Object.fromEntries(["q","category","min","max","before","sort","page"].map(name=>[name,query.get(name)||""]));
        const apiFilters=new URLSearchParams({...Object.fromEntries(Object.entries(filters).filter(([,v])=>v)),kind:view});
        if (filters.before) apiFilters.set("before",iso(`${filters.before}T23:59:59+03:00`));
        const data=await get(`/market/listings?${apiFilters}`);
        categories=data.categories;
        submit("market-filter",data=>ctx.navigate(link({view,...Object.fromEntries(data)})));
        const filter=`<form data-form="market-filter" class="card card-pad market-filter">
            <label>Поиск<input type="search" name="q" maxlength="120" value="${attr(filters.q)}" placeholder="Название или описание"></label>
            <label>Категория<select name="category">${option("","Все категории",filters.category)}${Object.entries(categories).map(([id,label])=>option(id,label,filters.category)).join("")}</select></label>
            <label>Сортировка<select name="sort">${option("new","Сначала новые",filters.sort||"new")}${option("price-asc","Сначала дешевле",filters.sort)}${option("price-desc","Сначала дороже",filters.sort)}</select></label>
            <details ${filters.min||filters.max||filters.before?"open":""}><summary>Цена и срок</summary><div class="market-fields">
            ${amount("min","От, ₽",filters.min,"0")}${amount("max","До, ₽",filters.max,"0")}
            <label>Готовность до<input type="date" name="before" value="${attr(filters.before)}"></label></div></details><div class="row"><button type="submit" class="btn primary">Найти</button>
            ${Object.entries(filters).some(([key,value])=>value&&key!=="page"&&value!=="new")?`<a class="btn text" href="${link({view})}">Сбросить</a>`:""}</div></form>`;
        return shell(`${filter}${data.items.length?`<div class="market-grid">${data.items.map(catalogCard).join("")}</div>`:`<div class="card">${empty("Объявления не найдены","","library")}</div>`}${pager(data,query)}`);
    } catch (error) {
        if (controller.signal.aborted) return "";
        if (!navigator.onLine || error.status===0) return shell(`<div class="card">${empty("СтудМаркет требует подключения","Попробуйте снова, когда появится интернет.","wifi")}</div>`);
        throw error;
    }
}

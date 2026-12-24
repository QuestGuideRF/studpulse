import {base,stamp,link,conflicts,fetchAppointments,saveAppointments} from "./appointment-events.js?v=1";
import {esc} from "./ui.js?v=116";
import {dayKey,weekDays,formatDate} from "./time.js?v=112";
import {savedAppointments} from "./appointment-events.js?v=1";

const btn=(action,text,value="",style="")=>`<button type="button" class="btn ${style}" data-action="${action}" data-value="${esc(value)}">${esc(text)}</button>`;
const message=text=>`<p class="notice" role="status">${esc(text)}</p>`;
const text=value=>String(value||"").trim().toLocaleLowerCase("ru").replace(/\s+/g," ").replaceAll("ё","е");
const modeKey=ctx=>"studpulse:appointment-view:"+ctx.state.user.id;

// Consume the list already verified after a write once, within the same signed-in view.
const receipts=new WeakMap();
export async function renderAppointments(ctx){
  const owner=ctx.state.cacheOwner;
  let data,problem="";
  try{
    const recent=receipts.get(ctx.state.user);
    receipts.delete(ctx.state.user);
    if(navigator.onLine&&recent?.until>performance.now())data=recent.list;
    else if(navigator.onLine)data=await fetchAppointments(ctx);
    else throw new Error("Нет соединения");
  }catch(e){
    if(e.code==="AUTH_REQUIRED")throw e;
    problem=e.message;
    if(navigator.onLine&&e.status!==403){
      try{data=await fetchAppointments(ctx,false)}catch{}
    }
    if(!data&&e.status!==403)data=await savedAppointments(owner);
  }
  if(!ctx.isCurrent())return "";
  const requested=new URLSearchParams(location.search).get("appointment");
  const items=data?.items||[],now=Date.now();
  const live=!!data?.verifiedAt&&!problem&&!data.pending;
  const byId=id=>items.find(row=>row.id===id);
  const ahead=items.filter(i=>Date.parse(i.start)>now);
  const past=items.filter(i=>Date.parse(i.start)<=now).reverse();
  const controls=item=>!live||Date.parse(item.start)<=now?"":`<div class="row mt">${item.actions?.includes("move")?btn("moveAppointment","Перенести",item.id):""}${item.actions?.includes("cancel")?btn("cancelAppointment","Отменить",item.id,"danger"):""}</div>`;
  const details=item=>`<strong>${esc(stamp(item.start))}</strong><p>${esc(item.unit)}</p>${item.room?`<p>Аудитория ${esc(item.room)}</p>`:""}${item.condition?`<p class="mt"><strong>Условия при записи</strong> ${esc(item.condition)}</p>`:""}${item.info?`<p class="muted mt">${esc(item.info)}</p>`:""}`;
  function card(item){
    return `<article class="card card-pad appointment-card"><h3><a class="text-link" href="${link(item.id)}">${esc(item.schedule)}</a></h3>${details(item)}${controls(item)}</article>`;
  }
  let busy=false,version=0,timer,request,modalOpen=false;
  const reset=()=>{
    ++version;clearTimeout(timer);request?.abort();modalOpen=false;
  };
  ctx.cleanup=reset;
  ctx.onModalClose=reset;
  const show=(title,body)=>{
    if(!ctx.isCurrent())return;
    modalOpen=true;ctx.modal(title,`<div class="stack appointment-modal">${body}</div>`);
  };
  ctx.mounted=()=>{
    if(!requested)return;
    const item=byId(requested);
    if(item)show(item.schedule,details(item)+controls(item));
    else ctx.toast("Запись недоступна или уже отменена",true);
  };
  ctx.actions.refreshAppointments=()=>ctx.refresh();
  const canWrite=()=>{
    if(live&&navigator.onLine&&!busy)return true;
    if(!busy)ctx.toast("Подключитесь к сети и обновите записи",true);
    return false;
  };
  async function submit(action,item,params={}){
    if(!canWrite())return;
    busy=true;
    const payload={action,owner:ctx.state.user.id,id:item?.id,version:item?.version,confirmed:true,...params};
    show("Записи на приём",'<p role="status">Проверяем данные в БАРС…</p>');
    let result,error;
    try{result=await ctx.api(base,{method:"POST",body:payload,idempotencyKey:crypto.randomUUID(),timeout:55000})}
    catch(e){error=e}
    finally{busy=false}
    if(!ctx.isCurrent())return;
    if(modalOpen)ctx.closeModal();
    if(result?.list){
      receipts.set(ctx.state.user,{list:result.list,until:performance.now()+5000});
      await saveAppointments(ctx,owner,result.list);
      if(!ctx.isCurrent())return;
    }
    const success={create:"БАРС подтвердил запись",move:"Запись перенесена",cancel:"Запись отменена"};
    ctx.toast(result?.confirmed?success[action]:error?.message||"БАРС ещё не подтвердил действие. Проверьте список, прежде чем повторять.",!result?.confirmed);
    if(error?.status===429)return;
    if(requested)await ctx.navigate("/bars?section=appointments",true);
    else await ctx.refresh();
  }
  ctx.actions.cancelAppointment=b=>{
    if(!canWrite())return;
    const item=byId(b.dataset.value);
    ctx.actions.confirmCancel=()=>submit("cancel",item);
    show("Отменить запись?",`<h3>${esc(item.schedule)}</h3>${details(item)}<div class="row">${btn("closeModal","Оставить")}${btn("confirmCancel","Отменить запись","","danger")}</div>`);
  };

  let current,unit,schedule,info,day,slot,mode="calendar",month,options=[],subjects=[],units=[],week;
  try{if(localStorage.getItem(modeKey(ctx))==="list")mode="list"}catch{}
  const title=()=>current?"Перенести запись":"Записаться";
  const active=token=>token===version&&ctx.isCurrent()&&modalOpen;
  function lookup(type,params={},signal){
    const q=new URLSearchParams({type,...params});
    function add(name,v){for(const k of ["id","text","proof"])q.set(name+"["+k+"]",v[k])}
    if(type!=="units")add("unit",unit);
    if(type==="info"||type==="times")add("schedule",schedule);
    return ctx.api(base+"/options?"+q,{signal,revalidate:true});
  }
  const back=(action,label)=>btn(action,label,"","soft");
  async function load(work,done,retry){
    request?.abort();request=new AbortController();
    const token=++version;
    try{
      const data=await work(request.signal);
      if(active(token))done(data);
    }catch(e){
      if(active(token))show(title(),message(e.message)+back(retry,"Назад"));
    }
  }
  function searchPanel(type){
    const isUnit=type==="units";
    const caption=isUnit?"Найти подразделение":"Найти график";
    const subjectSelect=isUnit?'<div id="appointment-subjects"></div>':"";
    show(title(),`${isUnit?"":back("appointmentUnits",unit.text)}${subjectSelect}
      <label>${caption}<input type="search" id="appointment-search" autocomplete="off" maxlength="100" placeholder="${caption}"></label>
      <div class="stack appointment-options" id="appointment-options" aria-live="polite"></div>`);
    const input=document.getElementById("appointment-search"),list=document.getElementById("appointment-options");
    function draw(rows){
      options=rows;
      if(isUnit&&!input.value)units=rows;
      list.innerHTML=rows.map((entry,i)=>entry.disabled?`<button class="btn" disabled>${esc(entry.text)} · Неактивно</button>`:
        btn(isUnit?"appointmentUnit":"appointmentSchedule",entry.text,i)).join("")||"<p>Ничего не найдено</p>";
    }
    function search(){
      const q=input.value.trim();
      if(isUnit&&!q&&units.length){draw(units);return}
      list.textContent="Загружаем варианты…";
      load(signal=>lookup(type,{q},signal),d=>draw(d.items),isUnit?"appointmentUnits":"appointmentSchedules");
    }
    input.oninput=()=>{
      ++version;clearTimeout(timer);request?.abort();list.textContent="Ищем…";timer=setTimeout(search,300);
    };
    search();
    if(isUnit){
      const host=document.getElementById("appointment-subjects");
      const fill=()=>{
        if(!host.isConnected||!subjects.length)return;
        host.innerHTML=`<label>Предмет<select id="appointment-subject"><option value="">Выбрать подразделение вручную</option>${subjects.map((s,i)=>`<option value="${i}">${esc(s.title)}</option>`).join("")}</select></label><p class="muted" role="status"></p>`;
        host.querySelector("select").onchange=event=>{
          const subject=subjects[event.target.value],hint=host.querySelector("p");
          const found=subject?.units.size===1?units.filter(u=>!u.disabled&&subject.units.has(text(u.text))):[];
          if(found.length===1){pickUnit(found[0]);return}
          hint.textContent=subject?"Кафедра не определена однозначно. Выберите подразделение вручную.":"";
        };
      };
      if(subjects.length)fill();
      else{
        const days=weekDays(dayKey());
        week??=Promise.allSettled([ctx.api("/subjects"),ctx.api(`/schedule?from=${days[0]}&to=${days[6]}`)]);
        week.then(results=>{
          if(!host.isConnected)return;
          const map=new Map();
          for(const result of results)for(const r of result.value?.items||[]){
            const title=r.subject_title||r.title;
            if(!title)continue;
            const key=text(title);
            if(!map.has(key))map.set(key,{title,units:new Set()});
            if(r.department)map.get(key).units.add(text(r.department));
          }
          subjects=[...map.values()].sort((a,b)=>a.title.localeCompare(b.title,"ru"));fill();
        });
      }
    }
  }
  function begin(old){
    if(!canWrite())return;
    current=old;units=[];ctx.actions.appointmentUnits();
  }
  ctx.actions.newAppointment=()=>begin(null);
  ctx.actions.moveAppointment=b=>begin(byId(b.dataset.value));
  ctx.actions.appointmentUnits=()=>{
    reset();unit=schedule=info=day=slot=null;searchPanel("units");
  };
  function pickUnit(entry){
    unit=entry;ctx.actions.appointmentSchedules();
  }
  ctx.actions.appointmentUnit=b=>pickUnit(options[b.dataset.value]);
  ctx.actions.appointmentSchedules=()=>{
    reset();schedule=info=day=slot=null;searchPanel("schedules");
  };
  ctx.actions.appointmentSchedule=b=>{
    schedule=options[b.dataset.value];
    show(title(),"<p>Проверяем доступные даты…</p>");
    return load(signal=>lookup("info",{},signal),data=>{
      info=data;
      info.days=info.days.filter(d=>d>=dayKey());
      month=info.days[0]?.slice(0,7);day=null;
      dates();
    },"appointmentSchedules");
  };
  function calendar(){
    if(!month)return "";
    const months=Array.from(new Set(info.days.map(d=>d.slice(0,7)))),at=months.indexOf(month);
    const start=new Date(month+"-01T00:00:00Z");
    const count=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
    let cells="<span></span>".repeat((start.getUTCDay()+6)%7);
    for(let i=1;i<=count;i++){
      const d=month+"-"+String(i).padStart(2,"0");
      cells+=info.days.includes(d)?btn("appointmentDay",i,d,d===day?"primary":"soft"):`<span>${i}</span>`;
    }
    const header=start.toLocaleString("ru",{timeZone:"UTC",month:"long",year:"numeric"});
    return `<div class="between">${at?btn("appointmentMonth","←",months[at-1]):"<span></span>"}<strong>${esc(header)}</strong>${months[at+1]?btn("appointmentMonth","→",months[at+1]):"<span></span>"}</div><div class="appointment-calendar">${["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map(x=>"<b>"+x+"</b>").join("")}${cells}</div>`;
  }
  function dates(){
    clearTimeout(timer);request?.abort();++version;
    slot=null;
    const list=mode==="list";
    if(list&&!day)day=info.days[0]||null;
    const slots='<div class="row appointment-slots" id="appointment-slots" aria-live="polite"></div>';
    const datesList=()=>info.days.map(d=>btn("appointmentDay",formatDate(d,{weekday:"short"}),d,d===day?"primary":"soft")+(day===d?slots:"")).join("");
    show(title(),`${back("appointmentSchedules",schedule.text)}
      <div class="row">${btn("appointmentMode","Календарь","calendar",list?"":"primary")}${btn("appointmentMode","Список","list",list?"primary":"")}</div>
      ${!info.days.length?message("Свободных мест нет"):list?datesList():calendar()+slots}
      <small class="muted">Московское время · Доступность проверится ещё раз перед отправкой</small>`);
    if(day){
      const host=document.getElementById("appointment-slots");
      host.textContent="Проверяем свободное время…";
      load(signal=>lookup("times",{day},signal),data=>{
        host.innerHTML=data.items.map(value=>btn("appointmentTime",value,value,"soft")).join("")||"На эту дату свободных мест нет";
      },"appointmentDates");
    }
  }
  ctx.actions.appointmentDates=dates;
  ctx.actions.appointmentMode=b=>{
    mode=b.dataset.value;try{localStorage.setItem(modeKey(ctx),mode)}catch{}dates();
  };
  ctx.actions.appointmentMonth=b=>{day=null;month=b.dataset.value;dates()};
  ctx.actions.appointmentDay=b=>{day=b.dataset.value;month=day.slice(0,7);dates()};
  ctx.actions.appointmentTime=async b=>{
    slot=b.dataset.value;
    const instant=day+"T"+slot+":00+03:00",token=++version;
    show(title(),"<p>Проверяем пересечения с расписанием…</p>");
    const days=weekDays(day);
    let scheduleRows=[],warning="";
    try{
      const data=await ctx.api(`/schedule?from=${days[0]}&to=${days[6]}`);
      scheduleRows=data.items;
      if(data.details?.stale||ctx.offlineData)warning=message("Проверили по сохранённому расписанию.");
    }catch{warning=message("Не удалось проверить пересечения с занятиями.")}
    if(!active(token))return;
    const hits=conflicts(scheduleRows,items,instant,current?.id);
    show(title(),`${back("appointmentDates","Изменить дату или время")}
      <h3>${esc(schedule.text)}</h3><p>${esc(unit.text)}</p>
      ${current?`<p>Было · ${esc(stamp(current.start))}</p>`:""}<strong>${esc(stamp(instant))}</strong>
      ${info.condition?`<div><h3>Условия приёма</h3><p>${esc(info.condition)}</p></div>`:""}
      ${info.info?`<div><h3>Дополнительная информация</h3><p>${esc(info.info)}</p></div>`:""}
      ${warning}${hits.length?message("Пересечение в расписании. "+hits.join(" · ")+". Вы можете продолжить."):""}
      ${btn("submitAppointment",current?"Подтвердить перенос":"Подтвердить запись","","primary")}`);
  };
  ctx.actions.submitAppointment=()=>submit(current?"move":"create",current,{unit,schedule,day,time:slot,revision:info.revision});

  return `<section class="stack appointment-list">
    <div class="row">${live&&data.create?btn("newAppointment","Записаться","","primary"):""}${btn("refreshAppointments","Обновить")}</div>
    ${problem?message(problem+" Доступен только просмотр."):""}
    ${data?.pending?message("БАРС ещё не подтвердил действие. Обновите записи через несколько минут. Повторно отправлять запрос не нужно."):""}
    ${data?.verifiedAt?`<small class="muted">Последняя проверка · ${esc(stamp(data.verifiedAt))}</small>`:""}
    ${ahead.map(card).join("")||(data?.verifiedAt?'<p class="muted">Нет предстоящих записей</p>':"")}
    ${past.length?`<details><summary>Прошедшие записи · ${past.length}</summary><div class="stack mt">${past.map(card).join("")}</div></details>`:""}
  </section>`;
}

import {dialog} from "./dom.js?v=114";

const STATUS_ID="draw-sync-status";

function formatTime(value){
  if(!value)return "Ещё не синхронизировалось";
  const date=new Date(value);
  return Number.isNaN(date.getTime())?"Время неизвестно":new Intl.DateTimeFormat("ru-RU",{dateStyle:"medium",timeStyle:"short"}).format(date);
}

export class SyncIndicator{
  constructor(app,store){
    this.app=app;
    this.store=store;
    this.button=document.querySelector("#library-sync");
    this.label=document.querySelector("#draw-sync-label");
    this.rendering=null;
    this.refreshPending=false;
    this.record=null;
    this.button?.addEventListener("click",event=>{
      event.stopPropagation();
      this.open();
    });
    addEventListener("online",()=>this.refresh());
    addEventListener("offline",()=>this.refresh());
    void this.refresh();
  }

  refresh(){
    if(this.rendering){this.refreshPending=true;return this.rendering;}
    this.rendering=(async()=>{
      do{
        this.refreshPending=false;
        await this.render();
      }while(this.refreshPending);
    })().catch(()=>{}).finally(()=>{
      this.rendering=null;
      if(this.refreshPending){this.refreshPending=false;this.refresh();}
    });
    return this.rendering;
  }

  async render(){
    if(!this.button?.isConnected)return;
    const sync=this.app.sync;
    if(!sync)return;
    const [pending,record]=await Promise.all([
      sync.pending().catch(()=>({server:false,drive:false,catalog:false,pens:false})),
      sync.syncStatusRecord().catch(()=>({id:STATUS_ID}))
    ]);
    this.record=record;
    const progress=sync.progress;
    const busy=Boolean(sync.running||sync.activeRun);
    const scheduled=Boolean(sync.timer||Object.values(sync.requests??{}).some(Boolean));
    const drivePending=pending.drive&&this.app.settings.autoSync&&record.driveConnected===true;
    const hasPending=pending.server||pending.catalog||pending.pens||drivePending;
    let state,label;
    if(!navigator.onLine){state="offline";label="Офлайн";}
    else if(busy){
      state="syncing";
      const count=progress?.total>0?` ${progress.completed} / ${progress.total}`:"";
      label=`Синхронизация…${count}`;
    }else if(sync.lastError){state="error";label="Ошибка синхронизации";}
    else if(hasPending||scheduled||!record.serverAt){state="waiting";label="Ожидание синхронизации";}
    else{state="synced";label="Синхронизировано";}
    this.button.dataset.syncState=state;
    this.button.setAttribute("aria-busy",String(state==="syncing"));
    this.label.textContent=label;
    this.button.title=label;
    this.button.setAttribute("aria-label",`${label}. Нажмите, чтобы посмотреть состояние StudPulse и Google Диска.`);
    this.renderDialog({state,label,pending,record,progress});
  }

  statusFor(target,{state,pending,record,progress}){
    const sync=this.app.sync;
    if(state==="offline")return "Офлайн";
    if(state==="error"&&sync.lastErrorPhase===target)return "Ошибка синхронизации";
    if(sync.running&&progress?.phase===target)return "Синхронизация…";
    if(target==="drive"){
      if(record.driveConnected===false)return "Google Диск не подключён";
      if(record.driveConnected!==true)return "Статус уточняется при синхронизации";
      if(pending.drive&&this.app.settings.autoSync)return "Ожидание синхронизации";
      return record.driveAt?"Синхронизировано":"Ожидание синхронизации";
    }
    if(pending.server||pending.catalog||pending.pens)return "Ожидание синхронизации";
    return record.serverAt?"Синхронизировано":"Ожидание синхронизации";
  }

  renderDialog(context){
    const modal=document.querySelector("#dialog");
    if(!modal?.open||modal.dataset.drawSyncDetails!=="true")return;
    const server=modal.querySelector("[data-sync-server]");
    const drive=modal.querySelector("[data-sync-drive]");
    const serverTime=modal.querySelector("[data-sync-server-time]");
    const driveTime=modal.querySelector("[data-sync-drive-time]");
    const summary=modal.querySelector("[data-sync-summary]");
    if(server)server.textContent=this.statusFor("server",context);
    if(drive)drive.textContent=this.statusFor("drive",context);
    if(serverTime)serverTime.textContent=`Последняя успешная синхронизация: ${formatTime(context.record.serverAt)}`;
    if(driveTime)driveTime.textContent=`Последняя успешная синхронизация: ${formatTime(context.record.driveAt)}`;
    if(summary){
      const detail=this.app.sync.lastError?.message;
      summary.textContent=context.state==="error"&&detail?`${context.label}: ${detail}`:context.label;
    }
  }

  open(){
    const body='<p class="draw-sync-summary" data-sync-summary>Проверяем состояние…</p><div class="draw-sync-details"><section><strong>StudPulse</strong><span data-sync-server>Проверяем…</span><small data-sync-server-time>Последняя успешная синхронизация: —</small></section><section><strong>Google Диск</strong><span data-sync-drive>Проверяем…</span><small data-sync-drive-time>Последняя успешная синхронизация: —</small></section></div><p class="draw-sync-note">Статус обновляется вместе с обычной синхронизацией. Открытие окна не отправляет сетевые запросы.</p>';
    const modal=dialog("Синхронизация блокнотов",body,async()=>{
      try{await this.app.sync.syncNow();}
      finally{await this.refresh();}
      return false;
    },"Синхронизировать");
    modal.dataset.drawSyncDetails="true";
    void this.refresh();
  }
}

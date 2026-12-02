import{notebookJobs}from"./jobs.js?v=115";import{api}from"../../../js/api.js?v=111";import{CATEGORIES,now,stableId}from"../core/model.js?v=114";import{canvasBlob,exportFiles,forkBundle,fromArchive,fromPDF,Media,partCanvas,toArchive}from"../export/files.js?v=115";import{esc,icon,toast}from"../ui/dom.js?v=114";import{dailyHistory,entryPages,snapshotParts}from"./journal.js?v=114";import{mergeBundles}from"./merge.js?v=114";const base=new URL("/api/v1/draw/",location.origin),retryable=new Set([409,429,500,502,503,504]),jsonBlob=t=>new Blob([JSON.stringify(t,null,2)],{type:"application/json"}),md=t=>String(t??"").replace(/[\r\n]+/g," ").replace(/[\\`*_{}\[\]()#+.!|<>]/g,"\\$&");export class DriveSync{constructor(app){
  this.app=app;
  this.store=app.store;
  this.pdfCache=new Map();
  this.requests={};
  this.retryDelay=2000;
  this.statusRecord=null;
}
start(){
  addEventListener("online",()=>{
    this.retryDelay=2000;
    this.schedule(0,{pull:true,drive:true,reconnect:true});
  });
  addEventListener("offline",()=>{
    this.waiting=true;
    this.app.editor?.status();
    this.app.syncIndicator?.refresh();
    this.schedule(0,{});
  });
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden&&Date.now()-(this.lastPull??0)>60000)this.schedule(250,{pull:true,drive:true,reconnect:true});
  });
  navigator.serviceWorker?.addEventListener("message",event=>{
    if(event.data?.type==="draw-sync")this.schedule(0,{pull:true,reconnect:true});
  });
  this.schedule(0,{pull:true,drive:true});
}
schedule(delay=1500,options=null){
  this.app.syncIndicator?.refresh();
  if(!options){
    clearTimeout(this.driveTimer);
    this.driveTimer=null;
  }
  for(const [name,value] of Object.entries(options??{}))if(value)this.requests[name]=true;
  clearTimeout(this.timer);
  this.timer=null;
  if(!navigator.onLine){
    this.waiting=true;
    this.app.editor?.status();
    void this.pending().then(pending=>{
      if(this.hasWork(pending))return navigator.serviceWorker?.ready.then(registration=>registration.sync?.register("draw-sync"));
    }).catch(()=>{});
    return;
  }
  this.timer=setTimeout(()=>{
    this.timer=null;
    const request=this.requests;
    this.requests={};
    this.run(request).catch(()=>{});
  },delay);
}
async pending(){
  const [queue,records,catalog]=await Promise.all([this.store.all("queue"),this.store.all("sync"),this.store.catalogRecords()]);
  return {
    server:queue.some(entry=>!entry.serverStamp)||records.some(entry=>entry.purged&&!entry.serverPurged&&!entry.serverPurgeBlocked),
    drive:queue.length>0||records.some(entry=>entry.purged&&entry.version&&entry.cloudPurged!==entry.version),
    catalog:catalog.some(entry=>!entry.stamp||entry.stamp!==entry.base),
    pens:Object.keys(this.app.settings.pendingPens??{}).length>0
  };
}
hasWork(pending){
  return pending.server||pending.catalog||pending.pens||pending.drive&&this.app.settings.autoSync&&this.status?.connected!==false;
}
async syncStatusRecord(){
  if(!this.statusRecord)this.statusRecord=await this.store.get("settings","draw-sync-status")??{id:"draw-sync-status"};
  return this.statusRecord;
}
async recordSyncStatus(patch){
  const previous=await this.syncStatusRecord();
  this.statusRecord={...previous,...patch,id:"draw-sync-status"};
  await this.store.put("settings",this.statusRecord);
  this.app.syncIndicator?.refresh();
  return this.statusRecord;
}
deferDrive(){
  if(this.driveTimer)return;
  this.driveTimer=setTimeout(()=>{
    this.driveTimer=null;
    this.schedule(0,{drive:true});
  },60000);
}
async updateEditor(editor=this.app.editor){
  if(!editor)return;
  const {id,revision,stamp}=editor.book;
  const [queued,saved]=await Promise.all([this.store.get("queue",id),this.store.get("settings","server-book:"+id)]);
  if(editor!==this.app.editor||editor.pending||editor.book.revision!==revision)return;
  editor.syncRecord={queued:!!queued,confirmed:!!stamp&&saved?.stamp===stamp};
  editor.status();
}
bookStatus(editor){
  const record=editor.syncRecord;
  if(record?.confirmed&&(!record.queued||!this.app.settings.autoSync||this.status?.connected===false))return "Все изменения сохранены";
  if(this.running&&record?.queued)return "Синхронизация…";
  if(record?.queued&&(!navigator.onLine||this.waiting))return "Ожидание подключения";
  if(record?.queued&&this.lastError)return "Ошибка синхронизации";
  return "Сохранено на устройстве";
}
async exclusive(run){
  if(navigator.locks){
    return navigator.locks.request("studpulse:draw:"+this.app.owner,{ifAvailable:true},lock=>lock?run():false);
  }
  const token=crypto.randomUUID();
  const renew=()=>this.store.claimSync(token,Date.now()+90000);
  if(!await renew())return false;
  const lease=setInterval(()=>renew().catch(()=>{}),30000);
  try{return await run()}finally{
    clearInterval(lease);
    await this.store.releaseSync(token);
  }
}
async fetch(t,{method:e="GET",data:s,params:i={},signal:a}={}){const o=new URL(t,base);for(const[t,e]of Object.entries(i))null!=e&&o.searchParams.set(t,e);if("drive/content"===t){const t=await fetch(o,{credentials:"same-origin",cache:"no-store",signal:a??AbortSignal.timeout(18e4)});if(t.ok)return t.blob();const e=await t.json().catch(()=>null),s=new Error(e?.error?.message??"Сервер Draw недоступен.");throw s.status=t.status,s}if(s instanceof Blob){const e=new FormData;for(const[t,s]of o.searchParams)e.append(t,s);return e.append("file",s,"draw-data"),api("/draw/"+t,{method:"POST",body:e,signal:a,timeout:18e4})}return"GET"!==e?api("/draw/"+t,{method:e,body:i,signal:a??AbortSignal.timeout(18e4)}):api("/draw/"+t+o.search,{signal:a})}async showStatus({cached=false}={}){if(!navigator.onLine)return {configured:!!this.status?.configured,connected:false,offline:true};if(cached&&Date.now()-(this.statusAt??0)<300000)return this.status;this.status=await this.fetch("status",{signal:AbortSignal.timeout(8000)});this.statusAt=Date.now();void this.recordSyncStatus({driveConnected:typeof this.status?.connected==="boolean"?this.status.connected:null,driveCheckedAt:new Date().toISOString()}).catch(()=>{});return this.status}async populateSettings(t){const e=t.querySelector("#drive-settings-status"),s=t.querySelector("#drive-settings-actions");if(!e||!s)return;const i=await this.showStatus();if(e.isConnected&&(this.panelNode=e,e.textContent=i.offline?"Подключитесь к интернету для синхронизации.":i.connected?"Google Диск подключён через StudPulse.":"Тетради сохраняются в StudPulse. Google Диск можно подключить в настройках аккаунта.",s.innerHTML='<button class="primary" id="sync-now">Синхронизировать</button><a class="secondary" href="/settings#integrations">Настройки StudPulse</a>',s.querySelector("#sync-now").onclick=()=>this.syncNow().catch(t=>toast(t.message,!0)),i.connected&&!i.discovery)){const t=document.createElement("button");t.type="button",t.className="secondary",t.textContent="Разрешить импорт файлов с Диска",t.onclick=async()=>{t.disabled=!0;try{const t=await api("/integrations/google/connect",{method:"POST",body:{drawAccess:!0}});location.assign(t.url)}catch(e){toast(e.message,!0),t.disabled=!1}},s.append(t)}}async syncNow(){
  const editor=this.app.editor;
  if(editor){
    await editor.queue;
    if(editor.failed)throw new Error("Сначала устраните ошибку локального сохранения блокнота.");
  }
  clearTimeout(this.timer);
  this.timer=null;
  clearTimeout(this.driveTimer);
  this.driveTimer=null;
  if(this.activeRun)await this.activeRun.catch(()=>{});
  this.requests={};
  await this.run({manual:true,pull:true,drive:true,reconnect:true});
}
run(options={}){
  if(this.activeRun){
    for(const [name,value] of Object.entries(options))if(value)this.requests[name]=true;
    this.queuedRun=true;
    return this.activeRun;
  }
  const active=this.exclusive(()=>this.synchronize(options)).then(result=>{
    if(result===false)this.schedule(5000,options);
  }).finally(()=>{
    if(this.activeRun===active)this.activeRun=null;
    this.app.syncIndicator?.refresh();
    if(this.queuedRun){
      this.queuedRun=false;
      if(!this.timer)this.schedule(0,{});
    }
  });
  return this.activeRun=active;
}
async synchronize(options){
  const before=await this.pending();
  const {manual=false,pull=false,drive=false,reconnect=false}=options;
  if(!pull&&!this.hasWork(before))return;
  if(!pull&&!drive&&!before.server&&!before.catalog&&!before.pens){this.deferDrive();return;}
  if(!navigator.onLine){
    this.waiting=true;
    this.app.editor?.status();
    if(manual)throw new Error("Нет подключения. Изменения сохранены на устройстве.");
    return;
  }
  this.running=true;
  this.lastError=null;
  this.lastErrorPhase=null;
  this.app.editor?.status();
  this.app.syncIndicator?.refresh();
  try{
    if(reconnect||!this.app.online||Date.now()-(this.app.sessionCheckedAt??0)>10000){
      if(!await this.app.verifySession())throw Object.assign(new Error("Сервер временно недоступен."),{status:0});
    }
    this.waiting=false;
    const useDrive=manual||this.app.settings.autoSync;
    const hasBooks=pull||before.server||before.drive||before.catalog;
    let driveStatus=this.status;
    let driveError=null;
    if(useDrive&&hasBooks){
      try{driveStatus=await this.showStatus({cached:!manual})}catch(error){driveError=error}
    }
    const keepForDrive=useDrive&&driveStatus?.connected!==false;
    this.stage="server";
    const result=await this.app.server.run(this.app.editor,{pull,keepForDrive,fresh:reconnect||manual,onProgress:progress=>{this.progress=progress;this.app.syncIndicator?.refresh();}});
    this.deferred=result.deferred;
    if(before.pens)await this.app.syncPens().catch(error=>result.errors.push(error));
    if(pull)this.lastPull=Date.now();
    if(!result.errors.length&&(pull||before.server||before.catalog))await this.recordSyncStatus({serverAt:new Date().toISOString()});
    if(!this.app.editor)await this.app.library.refresh();

    const updateDrive=useDrive&&drive&&driveStatus?.connected;
    if(updateDrive){
      this.stage="drive";
      this.progress={phase:"drive",completed:0,total:0};
      this.app.syncIndicator?.refresh();
      const completed=await this.syncDrive(driveStatus,manual||reconnect,progress=>{this.progress=progress;this.app.syncIndicator?.refresh();});
      if(completed!==false){const syncedAt=new Date().toISOString();await this.recordSyncStatus({driveAt:syncedAt,driveConnected:true,driveCheckedAt:syncedAt});}
    }
    if(driveError&&drive){this.stage="drive";throw driveError}
    if(result.errors.length){this.stage="server";this.lastErrorPhase="server";throw result.errors[0]}
    this.retryDelay=2000;
    const after=await this.pending();
    if(!updateDrive&&keepForDrive&&after.drive)this.deferDrive();
    if(this.deferred&&after.server&&!this.app.editor?.failed)this.schedule(8000,{});
    else if(!this.deferred&&after.server&&!this.queuedRun&&!this.timer)this.schedule(1500,{});
    if(manual)toast(this.deferred?"Локальные изменения сохранены. Проверка удалённой версии продолжится после редактирования.":"Синхронизация завершена.");
  }catch(error){
    this.lastError=error;
    this.lastErrorPhase=this.lastErrorPhase??this.stage;
    this.waiting=!navigator.onLine||error.status===0||error.name==="TimeoutError";
    if(retryable.has(error.status)||error.status===0||error.code==="INVALID_RESPONSE"||error.name==="TypeError"||error.name==="TimeoutError"){
      const pending=await this.pending();
      if(pull||this.hasWork(pending)){
        this.retryDelay=Math.min(this.retryDelay*2,120000);
        this.schedule(Math.max(this.retryDelay,Math.min(error.details?.retryAfterMs??0,3600000)),{pull,drive,reconnect});
      }
    }
    if(this.panelNode?.isConnected)this.panelNode.textContent=error.message;
    if(manual)throw error;
  }finally{
    this.running=false;
    this.progress=null;
    this.stage=null;
    await this.updateEditor().catch(()=>{});
    this.app.syncIndicator?.refresh();
  }
}
async syncDrive(i,fresh,onProgress=()=>{}){
  let e=0;
  const s=[];
this.panelNode?.isConnected&&(this.panelNode.textContent="Синхронизация…");const a=await this.store.get("settings","glyph-profile"),o="drive-profile:"+i.account;a?.stamp&&a.stamp===a.base&&(await this.store.get("settings",o))?.stamp!==a.stamp&&(await this.fetch("drive/profile",{method:"POST",params:{stamp:a.stamp}}),await this.store.put("settings",{id:o,stamp:a.stamp}));const r="drive-index:"+i.account,n=await this.store.get("settings",r);if(!fresh&&Date.now()-(n?.checkedAt??0)<60000&&!(await this.pending()).drive)return false;const d=i.discovery?await this.fetch("drive/index",{params:{changes:1,cursor:n?.cursor}}):{items:await this.fetch("drive/index")},c=d.unchanged?n?.items:d.items;if(!Array.isArray(c))throw new Error("Google Диск вернул неполный индекс блокнотов.");await this.store.put("settings",{id:r,cursor:d.cursor,items:c,checkedAt:Date.now()});const l=new Map(c.filter(t=>t.id).map(t=>[t.id,t])),h=await this.importSources(c.filter(t=>t.kind),i.account);e+=h.changed;const u=await this.store.all("notebooks"),p=new Map((await this.store.all("sync")).filter(t=>t.purged||t.account===i.account).map(t=>[t.id,t])),m=new Map((await this.store.all("queue")).map(t=>[t.id,t])),f=new Map(u.map(t=>[t.id,l.get(t.id)]));for(const t of u)l.delete(t.id);const b=async t=>{let s=f.get(t.id);const a=p.get(t.id),queued=m.get(t.id),o=queued||a&&(a.stamp?a.stamp!==t.stamp:a.revision!==t.revision),r=t.subjectId?await this.store.get("subjects",t.subjectId):null,n=r&&!r.deleted?r.title:null,d=a&&void 0!==a.subjectName&&n!==("none"===a.subjectId?null:a.subjectName),c=s&&(s.trashed!==a?.trashed||s.title!==a?.title||s.subjectFolder!==a?.subjectFolder||s.subjectName!==a?.subjectName),l=s&&(s.version!==a?.version||c);if(this.app.openingId===t.id)return;if(this.app.editor?.book.id===t.id&&(this.app.editor.pending||this.app.editor.failed||l&&!(s?.stamp===t.stamp&&s.version===s.registeredVersion))){if(l)this.deferred=true;return}if(queued&&!queued.serverStamp)return;if(!s&&!a&&(t.deleted||!o&&t.stamp===t.id))return;let h=!a||o||l||d||!s&&a&&!t.deleted?await this.store.bundle(t.id):null;if(!h)return;h.subject?.deleted&&(h={...h,subject:null});let u=h.journal.at(-1)?.id??h.book.id;const b=s&&s.version===s.registeredVersion;if(s?.stamp===u&&b&&!c&&!d&&!s.trashed&&!t.deleted&&!o)return void await this.store.markSynced(t.id,h.book.revision,this.state(s,i.account,h.book.revision));if(s?.missing){if(!o||t.deleted||!a?.trashed){const a=await this.applyRemoteMetadata(h.book,s,i.account);return await this.store.markSynced(t.id,a.revision,this.state(s,i.account,a.revision)),void e++}s=null}if(s&&l){const r=s.checksum&&s.checksum===a?.checksum||b&&s.stamp===u;if(!o&&r){const a=await this.applyRemoteMetadata(h.book,s,i.account);return await this.store.markSynced(t.id,a.revision,this.state(s,i.account,a.revision)),void e++}if(s.trashed&&!t.deleted&&o&&a?.trashed)s={...s,...await this.fetch("drive/state",{method:"POST",params:{book:t.id,expected:s.version,trashed:!1}})};else if(r&&a&&o){(await this.applyRemoteMetadata(h.book,s,i.account,a,{skipTrash:Boolean(t.deleted)!==Boolean(a.trashed)})).revision!==h.book.revision&&(h=await this.store.bundle(t.id),u=h.journal.at(-1).id)}else{let r=await this.download(s);if(this.app.editor?.book.id===t.id||this.app.openingId===t.id)return;if(r.book.id!==t.id)throw new Error("Идентификатор файла Google Диска не совпадает с тетрадью.");if(!o){(r.journal.at(-1)?.id??r.book.id)===u&&(r=mergeBundles(h,r)??r),await this.store.replaceRemote(r,h.book.revision,{server:!0});const a=await this.applyRemoteMetadata(r.book,s,i.account);return await this.store.markSynced(t.id,a.revision,this.state(s,i.account,a.revision)),void e++}const n=mergeBundles(h,r);if(n){await this.store.replaceRemote(n,h.book.revision,{server:!0});const e=await this.applyRemoteMetadata(n.book,s,i.account,a);h=await this.store.bundle(t.id),u=h.journal.at(-1)?.id??e.id}else{const t=forkBundle(r,r.book.title.slice(0,101)+" · конфликт Диска",{keepHistory:!0});(await this.store.all("sync")).some(t=>t.forkFor===s.fileId+":"+s.version)||(await this.store.insert(t,{queue:!1,preserveRevision:!0}),await this.store.put("sync",{id:t.book.id,account:i.account,forkFor:s.fileId+":"+s.version}),toast("Удалённая версия сохранена отдельной тетрадью."))}}}if(a?.forkFor&&!o)return;s?.trashed&&!h.book.deleted&&(s={...s,...await this.fetch("drive/state",{method:"POST",params:{book:t.id,expected:s.version,trashed:!1}})});const current=s?.stamp===u&&s.version===s.registeredVersion&&!c&&!d&&Boolean(s.deleted)===Boolean(h.book.deleted)?s:null;const w=s?.trashed&&h.book.deleted?s:await this.upload(h,s?.version??"",u,a?.revision??0,current),v={...h.book.deleted&&!w.trashed?{...w,...await this.fetch("drive/state",{method:"POST",params:{book:t.id,expected:w.version,trashed:!0}})}:w,title:h.book.title,subjectId:h.subject?.id??"none",subjectName:h.subject?.title??null};await this.store.markSynced(t.id,h.book.revision,this.state(v,i.account,h.book.revision)),e++},w=async([t,s])=>{const a=p.get(t);if(a?.purged)return void((s.deleted||a.account===i.account&&a.version===s.version)&&a.cloudPurged!==s.version&&(await this.fetch("drive/book",{method:"DELETE",params:{book:t,expected:s.version}}),await this.store.put("sync",{...a,cloudPurged:s.version})));if(s.missing||t===this.app.editor?.book.id||t===this.app.openingId||await this.store.get("notebooks",t))return;const o=await this.download(s);if(t===this.app.editor?.book.id||t===this.app.openingId)return;if(o.book.id!==t)throw new Error("Идентификатор файла Google Диска не совпадает с тетрадью.");await this.store.insert(o,{preserveRevision:!0});const r=await this.applyRemoteMetadata(o.book,s,i.account);await this.store.markSynced(t,r.revision,this.state(s,i.account,r.revision)),e++},v=[...u.toSorted((t,e)=>t.pageIds.length-e.pageIds.length).map(t=>()=>b(t)),...Array.from(l,t=>()=>w(t))];s.push(...await notebookJobs(v,t=>t(),2,progress=>onProgress({phase:"drive",...progress})));if(e){const result=await this.app.server.run(this.app.editor,{keepForDrive:true,onProgress:progress=>onProgress({phase:"server",...progress})});s.push(...result.errors);this.deferred||=result.deferred;if(!this.app.editor)await this.app.library.refresh()}if(s.length)throw s[0];await this.acknowledgeSources(h.records);if(this.panelNode?.isConnected)this.panelNode.textContent="Google Диск подключён · синхронизация завершена.";return true}
async download(t){return fromArchive(await this.fetch("drive/content",{params:{book:t.id,version:t.version}}))}state(t,e,s){const{version:i,fileId:a,checksum:o,trashed:r,title:n,subjectFolder:d,subjectId:c,subjectName:l,stamp}=t;return{account:e,stamp,version:i,remote:a,revision:s,checksum:o,trashed:Boolean(r),title:n,subjectFolder:d,subjectId:c,subjectName:l}}async applyRemoteMetadata(t,e,s,i,a={}){const o={};if(a.skipTrash||Boolean(t.deleted)===Boolean(e.deleted)||(o.deleted=e.deleted?now():null),e.title&&(!i||i.title!==e.title&&t.title===i.title)&&(o.title=e.title.slice(0,120)),e.title&&(!i||i.subjectFolder!==e.subjectFolder&&t.subjectId===i.subjectId||e.subjectName!==i.subjectName)){let t="none"===e.subjectId?null:e.subjectId;if(!t&&e.subjectFolder&&(t=await stableId(s+":folder:"+e.subjectFolder)),t&&e.subjectName){const s=await this.store.get("subjects",t);s?s.deleted?t=null:i?.subjectName===s.title&&s.title!==e.subjectName&&await this.store.saveSubject({...s,title:e.subjectName.slice(0,120)}):await this.store.saveSubject({id:t,title:e.subjectName.slice(0,120),color:"#dfb875"})}o.subjectId=t??null}const r=Object.entries(o).filter(([e,s])=>(t[e]??null)!==s).map(([e,s])=>({store:"book",id:e,before:t[e]??null,after:s}));return r.length?this.store.apply(t.id,t.revision,"Изменение на Google Диске",r):t}async importSources(t,e){let s=0;const i=[];for(const a of t){const t="drive-source:"+e+":"+a.fileId;try{let e=await this.store.get("settings",t);if(!e||e.version!==a.version){const i=await this.fetch("drive/content",{params:{fileId:a.fileId,version:a.version}});let o;if("pdf"===a.kind){o=await fromPDF(new File([i],a.name,{type:"application/pdf"}));const e=await stableId(t);o.book.id=e,o.attachments[0].bookId=e,o.attachments[0].id=await stableId(t+":pdf");for(const s of o.pages)s.bookId=e,s.id=await stableId(t+":"+s.pdf.index),s.pdf.attachment=o.attachments[0].id;o.book.pageIds=o.pages.map(t=>t.id)}else o=await fromArchive(i);const r=await this.store.get("notebooks",o.book.id);if((await this.store.get("sync",o.book.id))?.purged)continue;if(r){if("draw"===a.kind&&(!e||a.checksum!==e.checksum)){if(this.app.editor?.book.id===r.id)continue;const t=await this.store.bundle(r.id),e=t.journal.at(-1)?.id??t.book.id;if(e!==(o.journal.at(-1)?.id??o.book.id)||a.mappedBook){const e=mergeBundles(t,o);e?(await this.store.replaceRemote(e,r.revision,{server:!0}),o=e):(o=forkBundle(o,o.book.title.slice(0,91)+" · с Google Диска",{keepHistory:!0}),await this.store.insert(o,{preserveRevision:!0})),s++}}}else await this.store.insert(o,{preserveRevision:o.journal.length>0,initialStamp:o.book.id}),s++;e={id:t,book:o.book.id,version:a.version,fileId:a.fileId,checksum:a.checksum},await this.store.put("settings",e)}i.push(e)}catch(t){retryable.has(t.status)||toast("Не удалось импортировать «"+a.name+"»: "+t.message,!0)}}return {changed:s,records:i}}
async acknowledgeSources(records){for(const source of records){if(source.acknowledged||!(await this.store.get("settings","server-book:"+source.book))?.stamp)continue;try{await this.fetch("drive/source",{method:"POST",params:{book:source.book,version:source.version,fileId:source.fileId}});await this.store.put("settings",{...source,acknowledged:true})}catch(error){if(error.status===409)await this.store.remove("settings",source.id)}}}async upload(t,e,s,i,current=null){const{book:a,subject:o}=t,r={book:a.id,title:a.title,subjectId:o?.id,subject:o?.title,expected:e,stamp:s},n=(t,e,s={})=>this.fetch("drive/file",{method:"POST",data:e,params:{...r,kind:t,...s}}),d=current?null:await toArchive(t);if(a.deleted)return current??n("archive",d,{deleted:1});const c=current??await n("archive",d);r.expected=c.version;const l=this.app.settings.flags,h=new Media(t.attachments),u=new Map;try{for(const{day:e,part:s}of snapshotParts(t,i)){const t=s.page.id,i=await n("png",await canvasBlob(await partCanvas(s,h,l)),{page:t,day:e,number:s.index+1});u.set(e+":"+t,i.fileId)}}finally{h.destroy()}const p=await this.fetch("drive/snapshots",{params:{book:a.id}}),m=new Map(p.map(t=>[t.day+":"+t.page,t.fileId]));for(const[t,e]of u)m.set(t,e);const f=dailyHistory(t,m);await n("json",jsonBlob({format:"draw-changes",version:2,bookId:a.id,entries:f}));const b=["# "+md(a.title),"",...f.flatMap(t=>["## "+t.day,"","Предмет — "+md(t.subject),"Разделы — "+(t.sections.map(t=>md(CATEGORIES[t]?.label??t)).join(", ")||"—"),"Страницы — "+(t.pageIds.join(", ")||"—"),"Новые страницы — "+(t.newPages.join(", ")||"—"),"Добавлено "+t.added+", изменено "+t.changed+", удалено "+t.removed,...t.operations.map(t=>"- "+md(t)),...t.images.map(({pageId:t,url:e})=>"- [Страница "+t+"]("+e+")"),""])].join("\n");await n("md",new Blob([b],{type:"text/markdown"}));if(i&&t.journal[0]?.revision<=i&&!t.journal.some(entry=>entry.revision>i&&entry.changes.some(change=>change.store!=="book"||change.id==="pageIds")))return c;const w=new Map,v=JSON.stringify(l);for(const e of t.journal)for(const t of entryPages(e,a.pageIds))w.set(t,e.id);const g=await exportFiles(t,"pdf","all",null,l,{cache:this.pdfCache,key:t=>a.id+":"+t.id+":"+(w.get(t.id)??a.stamp??a.id)+":"+v});return await n("pdf",g.blob),c}}
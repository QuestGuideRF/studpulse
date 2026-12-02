import{notebookJobs}from"./jobs.js?v=115";import{api}from"../../../js/api.js?v=111";import{applyDelta,forkBundle,fromArchive,fromDelta,toArchive,toDelta}from"../export/files.js?v=115";import{toast}from"../ui/dom.js?v=114";import{mergeBundles}from"./merge.js?v=114";import{compactCheckpoint}from"./journal.js?v=114";export class ServerSync{constructor(store,{isOpen=()=>false,replace=(bundle,revision,options)=>store.replaceRemote(bundle,revision,options).then(()=>true)}={}){this.store=store;this.isOpen=isOpen;this.replace=replace}async books({cached=false}={}){if(cached&&this.bookList?.until>Date.now())return this.bookList.items;const {items}=await api("/draw/books",{timeout:6e3});this.bookList={items,until:Date.now()+12000};return items}async readCatalog(t){const{items:e}=await api("/draw/catalog",t);this.catalogPrefetch={items:e,until:Date.now()+4e3};const a=new Map((await this.store.catalogRecords()).map(t=>[t.kind+":"+t.id,t]));for(const t of e){const e=a.get(t.kind+":"+t.id);(!e||"string"==typeof e.stamp&&e.stamp===e.base)&&await this.store.writeCatalog({...t,base:t.stamp},e?.stamp??null)}}async beforeOpen(t,e){const a=this.store,[{items:s},i,o]=await Promise.all([Promise.race([this.books({cached:true}).then(items=>({items})),new Promise((t,a)=>{e.addEventListener("abort",()=>a(e.reason),{once:!0})})]),a.get("notebooks",t),a.get("settings","server-book:"+t)]),r=s.find(e=>e.id===t);if(!r||r.purged||r.stamp===i?.stamp||r.stamp===o?.stamp)return;const n=i?await a.bundle(t):null,p=n?.journal.at(-1)?.id??n?.book.id,d=n&&p===o?.stamp,m=await this.download(r,d?n:null,e);if(e.throwIfAborted(),!i)return await a.insert(m,{queue:!1,preserveRevision:!0}),void await this.remember(t,r.stamp,m);const l=d?m:mergeBundles(n,m);if(l){await a.replaceRemote(l,i.revision,{server:!0,queue:!d});if(d)await this.remember(t,r.stamp,m);else await a.confirmServer(t,r.stamp,null,m.attachments.map(attachment=>attachment.id),true)}}async catalog(){const t=t=>t.kind+":"+t.id,e=this.catalogPrefetch;this.catalogPrefetch=null;const{items:a}=e&&Date.now()<e.until?e:await api("/draw/catalog"),s=new Map(a.map(e=>[t(e),e]));for(const e of await this.store.catalogRecords()){const a=s.get(t(e));s.delete(t(e));const i=e.base??"";if(a&&e.stamp===a.stamp){i!==a.stamp&&await this.store.writeCatalog({...a,base:a.stamp},e.stamp);continue}if(a&&e.stamp&&e.stamp===i){await this.store.writeCatalog({...a,base:a.stamp},e.stamp??null);continue}if(!a||a.stamp===i){const t=e.stamp??crypto.randomUUID();let a={kind:e.kind,stamp:t,expected:i,data:e.data};if("handwriting"===e.kind){a=new FormData;for(const[s,o]of Object.entries({kind:e.kind,stamp:t,expected:i,profile:JSON.stringify(e.data)}))a.append(s,o)}await api("/draw/catalog/"+e.id,{method:"POST",body:a}),await this.store.writeCatalog({...e,stamp:t,base:t},e.stamp??null);continue}let o=e.data;if("handwriting"===e.kind){const t=Object.entries(o.glyphs).filter(([t,a])=>JSON.stringify(a)!==JSON.stringify(e.baseData?.glyphs?.[t]));o={title:o.title===e.baseData?.title?a.data.title:o.title,glyphs:{...a.data.glyphs,...Object.fromEntries(t)}}}await this.store.writeCatalog({...e,data:o,stamp:crypto.randomUUID(),base:a.stamp,baseData:a.data},e.stamp),this.catalogPending=!0}for(const t of s.values())await this.store.writeCatalog({...t,base:t.stamp},null);this.catalogPending&&(this.catalogPending=!1,await this.catalog())}async download(book,bundle,signal=AbortSignal.timeout(18e4)){
  const path="/draw/books/"+encodeURIComponent(book.id);
  const stamp=encodeURIComponent(book.stamp);
  const archive=async deltaStamp=>{
    const url="/api/v1"+path+"?stamp="+stamp+(deltaStamp?"&delta="+encodeURIComponent(deltaStamp):"");
    let response;
    try{
      response=await fetch(url,{cache:"no-store",signal});
    }catch(error){
      const timedOut=error?.name==="TimeoutError"||error?.name==="AbortError";
      throw Object.assign(new Error(timedOut?"Истекло время ожидания загрузки архива тетради.":"Не удалось связаться с сервером StudPulse при загрузке архива тетради."),{status:0,code:"DRAW_ARCHIVE_NETWORK",cause:error});
    }
    if(!response.ok){
      const body=await response.clone().json().catch(()=>null);
      const detail=body?.error;
      const fallback={401:"Сессия StudPulse истекла. Войдите снова.",403:"У аккаунта нет доступа к этой копии тетради.",404:"Архив тетради не найден ни в файловом хранилище, ни в старых данных MySQL.",409:"Версия тетради изменилась во время загрузки. Повторите синхронизацию.",429:"Сервер временно ограничил загрузку. Повторите позже."}[response.status]??`Сервер не смог отдать архив тетради (HTTP ${response.status}).`;
      throw Object.assign(new Error(typeof detail?.message==="string"&&detail.message?detail.message:fallback),{status:response.status,code:detail?.code??"DRAW_ARCHIVE_DOWNLOAD"});
    }
    const file=await response.blob();
    if(!file.size)throw Object.assign(new Error("Сервер вернул пустой архив тетради."),{status:502,code:"DRAW_ARCHIVE_EMPTY"});
    return file;
  };
  const {items:deltas}=Number(book.delta_count)?await api(path+"/deltas?stamp="+stamp,{signal}):{items:[]};
  const current=bundle?.journal.at(-1)?.id??bundle?.book.id;
  const first=deltas.findIndex(delta=>delta.previous_stamp===current);
  let restored;
  try{restored=first<0?await fromArchive(await archive(null)):bundle;}catch(error){
    if(error?.status)throw error;
    throw Object.assign(new Error(`Архив получен, но не читается как тетрадь Draw: ${error?.message||"содержимое повреждено"}`),{status:502,code:"DRAW_ARCHIVE_INVALID",cause:error});
  }
  if(restored.book.id!==book.id)throw Object.assign(new Error("Сервер вернул архив другой тетради. Локальные данные не изменены."),{status:502,code:"DRAW_ARCHIVE_WRONG_BOOK"});
  try{
    for(const delta of deltas.slice(first<0?0:first))restored=applyDelta(restored,await fromDelta(await archive(delta.stamp)),delta.stamp);
  }catch(error){
    throw Object.assign(new Error(`Не удалось восстановить дельту тетради: ${error?.message||"данные дельты повреждены"}`),{status:error?.status??502,code:error?.code??"DRAW_DELTA_INVALID",cause:error});
  }
  return restored;
}remember(id,stamp,bundle,keepForDrive=false){return this.store.confirmServer(id,stamp,bundle.book.revision,bundle.attachments.map(attachment=>attachment.id),keepForDrive)}
async run(editor,{pull=false,keepForDrive=false,fresh=false,onProgress=()=>{}}={}) {
  const errors=[];
  let deferred=false;
  if(pull||(await this.store.catalogRecords()).some(record=>!record.stamp||record.stamp!==record.base)){
    try{await this.catalog()}catch(error){errors.push(error)}
  }
  const store=this.store;
  const [queue,states]=await Promise.all([store.all("queue"),store.all("sync")]);
  const queuedBooks=new Map(queue.map(entry=>[entry.id,entry]));
  const pending=queue.filter(entry=>!entry.serverStamp);
  const purged=states.filter(state=>state.purged&&!state.serverPurged&&(pull||!state.serverPurgeBlocked));
  if(!pull&&!pending.length&&!purged.length)return {errors,deferred};

  const remote=new Map((await this.books({cached:!fresh&&!pending.length&&!purged.length})).map(book=>[book.id,book]));
  const local=pull?(await store.all("notebooks")):(await Promise.all(pending.map(entry=>store.get("notebooks",entry.id)))).filter(Boolean);
  const work=[];
  const acknowledge=async(id,stamp,bundle)=>{
    await this.remember(id,stamp,bundle,keepForDrive);
    if(!bundle.book.deleted)return;
    const state=await store.get("sync",id);
    if(state?.pendingPurge===bundle.book.deleted)await store.purge(id,bundle.book.deleted,{confirmedStamp:stamp});
  };
  const postpone=()=>{deferred=true};
  for(const book of local){
    const other=remote.get(book.id);
    remote.delete(book.id);
    work.push({weight:book.pageIds.length,run:async()=>{
      const queued=queuedBooks.get(book.id);
      if(!other&&!queued)return;
      const saved=await store.get("settings","server-book:"+book.id);
      if(editor?.book.id===book.id&&(editor.pending||editor.failed))return postpone();
      if(other?.stamp===book.stamp&&saved?.stamp===book.stamp&&saved.assets){
        const state=states.find(state=>state.id===book.id);
        if(book.deleted&&state?.pendingPurge===book.deleted)return store.purge(book.id,book.deleted,{confirmedStamp:book.stamp});
        if(queued&&(!queued.serverStamp||!keepForDrive))await store.confirmServer(book.id,book.stamp,book.revision,saved.assets,keepForDrive);
        return;
      }
      let bundle=await store.bundle(book.id);
      let stamp=bundle.journal.at(-1)?.id??book.id;
      if(other?.stamp===stamp)return acknowledge(book.id,stamp,bundle);
      if(!other&&!saved?.stamp&&book.deleted&&states.find(state=>state.id===book.id)?.pendingPurge===book.deleted){
        await store.purge(book.id,book.deleted,{confirmedStamp:stamp});
        return;
      }
      if(!other&&stamp===book.id&&bundle.subject?.seeded&&bundle.journal.length===1&&!bundle.objects.length&&!bundle.attachments.length){
        return store.clearQueue(book.id,book.revision);
      }
      if(other&&other.stamp!==saved?.stamp){
        if(other.purged){
          if(this.isOpen(book.id))return postpone();
          if(stamp!==book.id&&stamp!==saved?.stamp&&!book.deleted){
            await store.insert(forkBundle(bundle,book.title.slice(0,95)+" · восстановленная копия",{keepHistory:true}),{preserveRevision:true});
          }
          const removed=book.deleted|| (await store.apply(book.id,book.revision,"Перемещено в корзину на другом устройстве",[{store:"book",id:"deleted",before:null,after:new Date().toISOString()}])).deleted;
          await store.purge(book.id,removed);
          await store.put("settings",{id:"server-book:"+book.id,stamp:other.stamp});
          const state=await store.get("sync",book.id);
          await store.put("sync",{...state,id:book.id,serverPurged:true,serverStamp:other.stamp});
          return;
        }
        const changedLocally=stamp!==saved?.stamp&&(!!queued||stamp!==book.id);
        const downloaded=await this.download(other,changedLocally?null:bundle);
        const combined=changedLocally?mergeBundles(bundle,downloaded):downloaded;
        if(combined){
          if(!await this.replace(combined,bundle.book.revision,{server:true,queue:changedLocally}))return postpone();
          if(!changedLocally)return acknowledge(book.id,other.stamp,combined);
          await store.confirmServer(book.id,other.stamp,null,downloaded.attachments.map(attachment=>attachment.id),true);
          bundle=combined;
          stamp=combined.journal.at(-1)?.id??book.id;
        }else{
          const key="server-conflict:"+other.stamp;
          if(!await store.get("settings",key)){
            await store.insert(forkBundle(downloaded,downloaded.book.title.slice(0,95)+" · копия с сервера",{keepHistory:true}),{preserveRevision:true});
            await store.put("settings",{id:key});
            toast("Версия с другого устройства сохранена отдельным блокнотом.");
          }
        }
      }
      const base=await store.get("settings","server-book:"+book.id);
      const useDelta=other&&other.stamp===base?.stamp&&base.assets&&Number(other.delta_count)<24&&bundle.journal.some(entry=>entry.id===other.stamp);
      const payload=new FormData();
      for(const [name,value] of Object.entries({stamp,expected:other?.stamp??"",title:bundle.book.title,subject:bundle.book.subjectId??"",deleted:bundle.book.deleted?"1":"0"})){
        payload.append(name,value);
      }
      if(useDelta)payload.append("delta","1");
      const snapshot=useDelta?bundle:compactCheckpoint(bundle,(await store.get("sync",book.id))?.revision);
      const bytes=useDelta?await toDelta({bundle,base:other.stamp,known:base.assets}):await toArchive(snapshot);
      payload.append("file",bytes,"notebook.draw");
      await api("/draw/books/"+book.id,{method:"POST",body:payload,timeout:18e4});
      await acknowledge(book.id,stamp,bundle);
      if(snapshot!==bundle)await store.compactHistory(snapshot.book,snapshot.journal[0].revision);
    }});
  }
  const deleted=new Map(purged.map(book=>[book.id,book]));
  for(const [id,other] of remote){
    if(!pull&&!deleted.has(id))continue;
    work.push({weight:Number(other.archive_bytes??0)/65536,run:async()=>{
      const state=await store.get("sync",id);
      if(other.purged){
        if(!state?.serverPurged)await store.put("sync",{...state,id,purged:true,serverPurged:true,serverStamp:other.stamp,purgedAt:state?.purgedAt??other.deleted_at});
        return;
      }
      if(state?.purged){
        if(!other.deleted_at){
          if(!state.serverPurgeBlocked)await store.put("sync",{...state,serverPurgeBlocked:true});
          return;
        }
        if(state.serverPurged)return;
        const stamp=state.serverStamp??crypto.randomUUID();
        if(!state.serverStamp)await store.put("sync",{...state,serverStamp:stamp});
        const payload=new FormData();
        for(const [name,value] of Object.entries({stamp,expected:other.stamp,title:other.title,purged:"1"}))payload.append(name,value);
        await api("/draw/books/"+id,{method:"POST",body:payload});
        const latest=await store.get("sync",id);
        if(latest?.purged)await store.put("sync",{...latest,serverPurged:true});
        return;
      }
      if(this.isOpen(id)||await store.get("notebooks",id))return;
      const downloaded=await this.download(other);
      if(this.isOpen(id)||await store.get("notebooks",id))return;
      await store.insert(downloaded,{queue:false,preserveRevision:true});
      await acknowledge(id,other.stamp,downloaded);
    }});
  }
  for(const [id,state] of deleted){
    if(!remote.has(id)){
      const latest=await store.get("sync",id);
      if(latest?.purged&&!latest.serverPurged)await store.put("sync",{...latest,serverPurged:true});
    }
  }
  work.sort((a,b)=>a.weight-b.weight);
  errors.push(...await notebookJobs(work,job=>job.run(),2,progress=>onProgress({phase:"server",...progress})));
  return {errors,deferred};
}
}

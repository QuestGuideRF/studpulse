import { notebookJobs } from './jobs.js?v=114';
import { api } from '../../../js/api.js?v=111';
import { applyDelta, forkBundle, fromArchive, fromDelta, toArchive, toDelta } from '../export/files.js?v=115';
import { toast } from '../ui/dom.js?v=114';
import { mergeBundles } from './merge.js?v=114';
import { compactCheckpoint } from './journal.js?v=114';

export class ServerSync {
  constructor(store,isOpen=()=>false) { this.store=store; this.isOpen=isOpen; }

  async readCatalog(options){
    const {items}=await api('/draw/catalog',options);
    this.catalogPrefetch={items,until:Date.now()+4000};
    const locals=new Map((await this.store.catalogRecords()).map(row=>[row.kind+':'+row.id,row]));
    for(const row of items){
      const existing=locals.get(row.kind+':'+row.id);
      if(!existing||typeof existing.stamp==="string"&&existing.stamp===existing.base){
        await this.store.writeCatalog({...row,base:row.stamp},existing?.stamp??null);
      }
    }
  }

  async beforeOpen(id,signal){
    const store=this.store;
    const [{items},local,last]=await Promise.all([
      Promise.race([api('/draw/books',{timeout:6000}),new Promise((_,reject)=>{
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      })]),store.get('notebooks',id),store.get('settings','server-book:'+id)
    ]);
    const row=items.find(item=>item.id===id);
    if(!row||row.purged||row.stamp===local?.stamp||row.stamp===last?.stamp)return;
    const bundle=local?await store.bundle(id):null;
    const stamp=bundle?.journal.at(-1)?.id??bundle?.book.id;
    const clean=bundle&&stamp===last?.stamp;
    const version=await this.download(row,clean?bundle:null,signal);
    signal.throwIfAborted();
    if(!local){
      await store.insert(version,{queue:false,preserveRevision:true});
      await this.remember(id,row.stamp,version);
      return;
    }
    const merged=clean?version:mergeBundles(bundle,version);
    if(merged){
      await store.replaceRemote(merged,local.revision,{server:true});
      if(clean)await this.remember(id,row.stamp,version);
    }
  }

  async catalog(){
    const key=row=>row.kind+':'+row.id;
    const prepared=this.catalogPrefetch;
    this.catalogPrefetch=null;
    const {items}=prepared&&Date.now()<prepared.until?prepared:await api('/draw/catalog');
    const remote=new Map(items.map(row=>[key(row),row]));
    for(const local of await this.store.catalogRecords()){
      const other=remote.get(key(local));
      remote.delete(key(local));
      const expected=local.base??'';
      if(other&&local.stamp===other.stamp){
        if(expected!==other.stamp)await this.store.writeCatalog({...other,base:other.stamp},local.stamp);
        continue;
      }
      if(other&&local.stamp&&local.stamp===expected){
        await this.store.writeCatalog({...other,base:other.stamp},local.stamp??null);
        continue;
      }
      if(!other||other.stamp===expected){
        const stamp=local.stamp??crypto.randomUUID();
        const data={kind:local.kind,stamp,expected,data:local.data};
        let body=data;
        if(local.kind==='handwriting'){
          body=new FormData();
          for(const [name,value] of Object.entries({kind:local.kind,stamp,expected,profile:JSON.stringify(local.data)}))body.append(name,value);
        }
        await api('/draw/catalog/'+local.id,{method:'POST',body});
        await this.store.writeCatalog({...local,stamp,base:stamp},local.stamp??null);
        continue;
      }
      let data=local.data;
      if(local.kind==='handwriting'){
        const changed=Object.entries(data.glyphs).filter(([key,g])=>JSON.stringify(g)!==JSON.stringify(local.baseData?.glyphs?.[key]));
        data={title:data.title===local.baseData?.title?other.data.title:data.title,
          glyphs:{...other.data.glyphs,...Object.fromEntries(changed)}};
      }
      await this.store.writeCatalog({...local,data,stamp:crypto.randomUUID(),base:other.stamp,baseData:other.data},local.stamp);
      this.catalogPending=true;
    }
    for(const row of remote.values())await this.store.writeCatalog({...row,base:row.stamp},null);
    if(this.catalogPending){
      this.catalogPending=false;
      await this.catalog();
    }
  }

  async download(row,local,signal=AbortSignal.timeout(180000)) {
    const path='/draw/books/'+encodeURIComponent(row.id),stamp=encodeURIComponent(row.stamp);
    const get=async delta=>{
      const response=await fetch('/api/v1'+path+'?stamp='+stamp+(delta?'&delta='+encodeURIComponent(delta):''),{cache:'no-store',signal});
      if(!response.ok)throw Object.assign(new Error('Серверная копия блокнота недоступна.'),{status:response.status});
      return response.blob();
    };
    const {items}=Number(row.delta_count)?await api(path+'/deltas?stamp='+stamp,{signal}):{items:[]};
    const localStamp=local?.journal.at(-1)?.id??local?.book.id;
    const start=items.findIndex(item=>item.previous_stamp===localStamp);
    let bundle=start<0?await fromArchive(await get()):local;
    if(bundle.book.id!==row.id)throw new Error('Сервер вернул копию другого блокнота.');
    for(const delta of items.slice(Math.max(0,start))){
      bundle=applyDelta(bundle,await fromDelta(await get(delta.stamp)),delta.stamp);
    }
    return bundle;
  }

  remember(id,stamp,bundle){
    return this.store.put('settings',{id:'server-book:'+id,stamp,assets:bundle.attachments.map(item=>item.id)});
  }

  async run(editor) {
    const errors=[];
    try{await this.catalog();}catch(error){errors.push(error);}
    const remote=new Map((await api('/draw/books',{timeout:6000})).items.map(row=>[row.id,row]));
    const store=this.store;
    const local=await store.all('notebooks');
    const rows=new Map(local.map(book=>[book.id,remote.get(book.id)]));
    for(const book of local)remote.delete(book.id);
    const runLocal=async book=>{
      const other=rows.get(book.id);
      const key='server-book:'+book.id;
      const last=await store.get('settings',key);
      const chainAge=other?.delta_since?Date.now()-Date.parse(other.delta_since.replace(' ','T')+'Z'):0;
      const stale=chainAge>=30*86_400_000;
      if(editor?.book.id===book.id&&(editor.pending||editor.failed||other?.stamp!==last?.stamp)) return;
      if(book.stamp&&book.stamp===other?.stamp&&last?.stamp===book.stamp&&last.assets&&!stale)return;
      let bundle=await store.bundle(book.id);
      let stamp=bundle.journal.at(-1)?.id??bundle.book.id;
      if(other?.stamp===stamp) {
        if(last?.stamp!==stamp||!last?.assets)await this.remember(book.id,stamp,bundle);
        if(!stale)return;
      }
      if(other?.stamp!==last?.stamp&&other&&other.stamp!==stamp) {
        if(this.isOpen(book.id))return;
        if(other.purged) {
          if(stamp!==book.id&&stamp!==last?.stamp&&!book.deleted) await store.insert(forkBundle(bundle,book.title.slice(0,95)+' · восстановленная копия',{keepHistory:true}),{preserveRevision:true});
          if (!book.deleted) await store.apply(book.id,book.revision,'Перемещено в корзину на другом устройстве',[{store:'book',id:'deleted',before:null,after:new Date().toISOString()}]);
          await store.put('settings',{id:key,stamp:other.stamp});
          await store.purge(book.id,(await store.get('notebooks',book.id)).deleted);
          return;
        }
        const version=await this.download(other,stamp===last?.stamp?bundle:null);
        if(this.isOpen(book.id))return;
        if(stamp===last?.stamp) {
          await store.replaceRemote(version,book.revision,{server:true});
          await this.remember(book.id,other.stamp,version);
          return;
        }
        const merge=mergeBundles(bundle,version);
        if(merge){
          await store.replaceRemote(merge,bundle.book.revision,{server:true});
          bundle=merge;
          stamp=merge.journal.at(-1).id;
        }else{
          const conflictKey='server-conflict:'+other.stamp;
          if(!await store.get('settings',conflictKey)) {
          const fork=forkBundle(version,version.book.title.slice(0,95)+' · копия с сервера',{keepHistory:true});
          await store.insert(fork,{preserveRevision:true});
          await store.put('settings',{id:conflictKey});
          toast('Версия с другого устройства сохранена отдельным блокнотом.');
          }
        }
      }
      const data=new FormData();
      const fields={stamp,expected:other?.stamp??'',title:bundle.book.title,subject:bundle.book.subjectId??'',deleted:bundle.book.deleted?'1':'0'};
      for(const [name,value] of Object.entries(fields)) data.append(name,value);
      const incremental=other&&other.stamp===last?.stamp&&last.assets&&Number(other.delta_count)<24&&!stale
        &&bundle.journal.some(entry=>entry.id===other.stamp);
      if(incremental)data.append('delta','1');
      if(stale&&other.stamp===stamp)data.append('compact','1');
      const checkpoint=incremental?bundle:compactCheckpoint(bundle,(await store.get('sync',book.id))?.revision);
      data.append('file',incremental?await toDelta({bundle,base:other.stamp,known:last.assets}):await toArchive(checkpoint),'notebook.draw');
      await api('/draw/books/'+book.id,{method:'POST',body:data,signal:AbortSignal.timeout(180000)});
      if(checkpoint!==bundle)await store.compactHistory(checkpoint.book,checkpoint.journal[0].revision);
      await this.remember(book.id,stamp,bundle);
    };
    const runRemote=async ([id,row])=>{
      const purge=await store.get('sync',id);
      if(row.purged){
        if(!purge?.purged)await store.put('sync',{...purge,id,purged:true,purgedAt:row.deleted_at});
        return;
      }
      if(purge?.purged) {
        if(!row.deleted_at) return;
        const data=new FormData();
        for(const [name,value] of Object.entries({stamp:purge.serverStamp??crypto.randomUUID(),expected:row.stamp,title:row.title,purged:'1'})) data.append(name,value);
        if(!purge.serverStamp) await store.put('sync',{...purge,serverStamp:data.get('stamp')});
        await api('/draw/books/'+id,{method:'POST',body:data});
        return;
      }
      const bundle=await this.download(row);
      if(!this.isOpen(id)&&!await store.get('notebooks',id)) await store.insert(bundle,{queue:false,preserveRevision:true});
      await this.remember(id,row.stamp,bundle);
    };
    const jobs=[
      ...local.map(book=>({weight:book.pageIds.length,run:()=>runLocal(book)})),
      ...Array.from(remote,row=>({weight:Number(row[1].archive_bytes??0)/65536,run:()=>runRemote(row)}))
    ];
    jobs.sort((a,b)=>a.weight-b.weight);
    errors.push(...await notebookJobs(jobs,item=>item.run()));
    return errors;
  }
}

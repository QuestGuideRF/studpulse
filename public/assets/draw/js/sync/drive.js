import { notebookJobs } from './jobs.js?v=114';
import { api } from '../../../js/api.js?v=111';
import { CATEGORIES, now, stableId } from '../core/model.js?v=114';
import { canvasBlob, exportFiles, forkBundle, fromArchive, fromPDF, Media, partCanvas, toArchive } from '../export/files.js?v=115';
import { esc, icon, toast } from '../ui/dom.js?v=114';
import { dailyHistory, entryPages, snapshotParts } from './journal.js?v=114';
import { mergeBundles } from './merge.js?v=114';

const base=new URL('/api/v1/draw/',location.origin);
const retryable=new Set([409,429,500,502,503,504]);
const jsonBlob=data=>new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
const md=value=>String(value??'').replace(/[\r\n]+/g,' ').replace(/[\\`*_{}\[\]()#+.!|<>]/g,'\\$&');

export class DriveSync {
  constructor(app){this.app=app;this.store=app.store;this.delay=30000;this.running=false;this.pdfCache=new Map();}
  start(){
    addEventListener('online',()=>this.schedule(50));
    addEventListener('offline',()=>this.app.editor?.status());
    addEventListener('focus',()=>this.schedule(1700));
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)this.schedule(250);});
    navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type==='draw-sync')this.schedule(200);});
    this.schedule(0);
  }
  schedule(wait=this.delay){
    if(!navigator.onLine){
      navigator.serviceWorker?.ready.then(registration=>registration.sync?.register('draw-sync').catch(()=>{})).catch(()=>{});
      return;
    }
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>this.run(false).catch(error=>{if(!this.reported){this.reported=true;toast(error.message,true);}}),wait);
  }
  async fetch(path,{method='GET',data,params={},signal}={}){
    const url=new URL(path,base);
    for(const [key,value] of Object.entries(params))if(value!==undefined&&value!==null)url.searchParams.set(key,value);
    if(path==='drive/content'){
      const res=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:signal??AbortSignal.timeout(180000)});
      if(res.ok)return res.blob();
      const msg=await res.json().catch(()=>null);
      const error=new Error(msg?.error?.message??'Сервер Draw недоступен.');
      error.status=res.status;
      throw error;
    }
    if(data instanceof Blob){
      const form=new FormData();
      for(const [key,value] of url.searchParams)form.append(key,value);
      form.append('file',data,'draw-data');
      return api('/draw/'+path,{method:'POST',body:form,signal:signal??AbortSignal.timeout(180000)});
    }
    if(method!=='GET')return api('/draw/'+path,{method,body:params,signal:signal??AbortSignal.timeout(180000)});
    return api('/draw/'+path+url.search,{signal});
  }
  async showStatus(){
    if(!navigator.onLine)return {configured:!!this.status?.configured,connected:false,offline:true};
    this.status=await this.fetch('status',{signal:AbortSignal.timeout(8000)});
    return this.status;
  }
  async populateSettings(root){
    const node=root.querySelector('#drive-settings-status'), actions=root.querySelector('#drive-settings-actions');
    if(!node||!actions)return;
    const status=await this.showStatus();if(!node.isConnected)return;
    this.panelNode=node;
    node.textContent=status.offline?'Подключитесь к интернету для синхронизации.':status.connected?'Google Диск подключён через StudPulse.':'Тетради сохраняются в StudPulse. Google Диск можно подключить в настройках аккаунта.';
    actions.innerHTML='<button class="primary" id="sync-now">Синхронизировать</button><a class="secondary" href="/settings#integrations">Настройки StudPulse</a>';
    actions.querySelector('#sync-now').onclick=()=>this.syncNow().catch(error=>toast(error.message,true));
    if(status.connected&&!status.discovery){
      const button=document.createElement('button');button.type='button';button.className='secondary';
      button.textContent='Разрешить импорт файлов с Диска';
      button.onclick=async()=>{
        button.disabled=true;
        try{
          const result=await api('/integrations/google/connect',{method:'POST',body:{drawAccess:true}});
          location.assign(result.url);
        }catch(error){toast(error.message,true);button.disabled=false;}
      };
      actions.append(button);
    }
  }
  async syncNow(){
    if(!navigator.onLine){
      this.schedule();
      toast('Блокноты доступны офлайн. Синхронизация продолжится при подключении.');
      return;
    }
    const editor=this.app.editor;
    if(editor){
      await editor.queue;
      if(editor.failed)throw new Error('Сначала устраните ошибку локального сохранения блокнота.');
    }
    await this.run(true);
  }
  async run(manual){
    if(!navigator.onLine){if(manual)throw new Error('Нет подключения к интернету.');return;}
    if(this.running){this.rerun=manual?'manual':(this.rerun??'auto');return;}
    this.running=true;this.lastError=null;this.app.editor?.status();
    let changed=0;
    try{
      if(!await this.app.verifySession()){
        if(manual)toast('Сервер недоступен. Правки сохранены на устройстве.');
        return;
      }
      const failures=await this.app.server.run(this.app.editor);
      await this.app.syncPens().catch(error=>failures.push(error));
      this.reported=false;
      if(!this.app.editor)await this.app.library.refresh();
      if(!manual&&!this.app.settings.autoSync){if(failures.length)throw failures[0];return;}
      const status=await this.showStatus();
      if(!status.connected){if(failures.length)throw failures[0];if(manual)toast('Блокноты сохранены в StudPulse.');return;}
      if(this.panelNode?.isConnected)this.panelNode.textContent='Синхронизация…';
      const profile=await this.store.get('settings','glyph-profile'),profileKey='drive-profile:'+status.account;
      if(profile?.stamp&&profile.stamp===profile.base&&(await this.store.get('settings',profileKey))?.stamp!==profile.stamp){
        await this.fetch('drive/profile',{method:'POST',params:{stamp:profile.stamp}});
        await this.store.put('settings',{id:profileKey,stamp:profile.stamp});
      }
      const key='drive-index:'+status.account;
      const cached=await this.store.get('settings',key);
      const latest=status.discovery
        ? await this.fetch('drive/index',{params:{changes:1,cursor:cached?.cursor}})
        : {items:await this.fetch('drive/index')};
      const index=latest.unchanged?cached?.items:latest.items;
      if(!Array.isArray(index))throw new Error('Google Диск вернул неполный индекс блокнотов.');
      if(latest.cursor)await this.store.put('settings',{id:key,cursor:latest.cursor,items:index});

      const remote=new Map(index.filter(item=>item.id).map(item=>[item.id,item]));
      const imported=await this.importSources(index.filter(item=>item.kind),status.account);
      changed+=imported;
      const local=await this.store.all('notebooks');
      const states=new Map((await this.store.all('sync')).filter(s=>s.purged||s.account===status.account).map(s=>[s.id,s]));
      const queued=new Map((await this.store.all('queue')).map(s=>[s.id,s]));
      const rows=new Map(local.map(book=>[book.id,remote.get(book.id)]));
      for(const book of local)remote.delete(book.id);
      const runLocal=async book=>{
        let other=rows.get(book.id);
        const prior=states.get(book.id),pending=queued.get(book.id);
        const subject=book.subjectId?await this.store.get('subjects',book.subjectId):null;
        const subjectName=subject&&!subject.deleted?subject.title:null;
        const localFolderChanged=prior&&prior.subjectName!==undefined&&subjectName!==(prior.subjectId==='none'?null:prior.subjectName);
        const metadataChanged=other&&(other.trashed!==prior?.trashed||other.title!==prior?.title||other.subjectFolder!==prior?.subjectFolder||other.subjectName!==prior?.subjectName);
        const cloudChanged=other&&(other.version!==prior?.version||metadataChanged);
        if(this.app.openingId===book.id||this.app.editor?.book.id===book.id&&(this.app.editor.pending||this.app.editor.failed||cloudChanged))return;
        if(!other&&book.deleted&&!prior)return;
        let bundle=(!prior||pending||cloudChanged||localFolderChanged||!other&&prior&&!book.deleted)?await this.store.bundle(book.id):null;
        if(!bundle)return;
        if(bundle.subject?.deleted)bundle={...bundle,subject:null};
        let stamp=bundle.journal.at(-1)?.id??bundle.book.id;
        const carried=other&&other.version===other.registeredVersion;
        if(other?.stamp===stamp&&carried&&!metadataChanged&&!localFolderChanged&&!other.trashed&&!book.deleted&&!pending){
          await this.store.markSynced(book.id,bundle.book.revision,this.state(other,status.account,bundle.book.revision));
          return;
        }
        if(other?.missing){
          if(pending&&!book.deleted&&prior?.trashed)other=null;
          else{
            const next=await this.applyRemoteMetadata(bundle.book,other,status.account);
            await this.store.markSynced(book.id,next.revision,this.state(other,status.account,next.revision));
            changed++;return;
          }
        }
        if(other&&cloudChanged){
          const sameContent=other.checksum&&other.checksum===prior?.checksum||carried&&other.stamp===stamp;
          if(!pending&&sameContent){
            const next=await this.applyRemoteMetadata(bundle.book,other,status.account);
            await this.store.markSynced(book.id,next.revision,this.state(other,status.account,next.revision));
            changed++;
            return;
          }
          if(other.trashed&&!book.deleted&&pending&&prior?.trashed){
            other={...other,...await this.fetch('drive/state',{method:'POST',params:{book:book.id,expected:other.version,trashed:false}})};
          }else if(sameContent&&prior&&pending){
            // Keep a pending local change and adopt independent cloud folder edits.
            const next=await this.applyRemoteMetadata(bundle.book,other,status.account,prior,{
              skipTrash:Boolean(book.deleted)!==Boolean(prior.trashed)
            });
            if(next.revision!==bundle.book.revision){
              bundle=await this.store.bundle(book.id);stamp=bundle.journal.at(-1).id;
            }
          }else{
          let downloaded=await this.download(other);
          if(this.app.editor?.book.id===book.id||this.app.openingId===book.id)return;
          if(downloaded.book.id!==book.id)throw new Error('Идентификатор файла Google Диска не совпадает с тетрадью.');
          if(!pending){
            const downloadedStamp=downloaded.journal.at(-1)?.id??downloaded.book.id;
            if(downloadedStamp===stamp)downloaded=mergeBundles(bundle,downloaded)??downloaded;
            await this.store.replaceRemote(downloaded,bundle.book.revision,{server:true});
            const next=await this.applyRemoteMetadata(downloaded.book,other,status.account);
            await this.store.markSynced(book.id,next.revision,this.state(other,status.account,next.revision));
            changed++;return;
          }
          const merged=mergeBundles(bundle,downloaded);
          if(merged){
            await this.store.replaceRemote(merged,bundle.book.revision,{server:true});
            const next=await this.applyRemoteMetadata(merged.book,other,status.account,prior);
            bundle=await this.store.bundle(book.id);stamp=bundle.journal.at(-1)?.id??next.id;
          }else{
            const fork=forkBundle(downloaded,downloaded.book.title.slice(0,101)+' · конфликт Диска',{keepHistory:true});
            const known=(await this.store.all('sync')).some(s=>s.forkFor===other.fileId+':'+other.version);
            if(!known){
              await this.store.insert(fork,{queue:false,preserveRevision:true});
              await this.store.put('sync',{id:fork.book.id,account:status.account,forkFor:other.fileId+':'+other.version});
              toast('Удалённая версия сохранена отдельной тетрадью.');
            }
          }
          }
        }
        if(prior?.forkFor&&!pending)return;
        if(other?.trashed&&!bundle.book.deleted)other={...other,...await this.fetch('drive/state',{method:'POST',params:{book:book.id,expected:other.version,trashed:false}})};
        const upload=other?.trashed&&bundle.book.deleted?other:await this.upload(bundle,other?.version??'',stamp,prior?.revision??0);
        const uploaded=bundle.book.deleted&&!upload.trashed?{...upload,...await this.fetch('drive/state',{method:'POST',params:{book:book.id,expected:upload.version,trashed:true}})}:upload;
        const info={...uploaded,title:bundle.book.title,subjectId:bundle.subject?.id??'none',subjectName:bundle.subject?.title??null};
        await this.store.markSynced(book.id,bundle.book.revision,this.state(info,status.account,bundle.book.revision));
        changed++;
      };
      const runRemote=async ([id,other])=>{
        const prior=states.get(id);
        if(prior?.purged){
          if((other.deleted||prior.account===status.account&&prior.version===other.version)&&prior.cloudPurged!==other.version){
            await this.fetch('drive/book',{method:'DELETE',params:{book:id,expected:other.version}});
            await this.store.put('sync',{...prior,cloudPurged:other.version});
          }
          return;
        }
        if(other.missing||(id===this.app.editor?.book.id||id===this.app.openingId)||await this.store.get('notebooks',id))return;
        const bundle=await this.download(other);
        if(id===this.app.editor?.book.id||id===this.app.openingId)return;
        if(bundle.book.id!==id)throw new Error('Идентификатор файла Google Диска не совпадает с тетрадью.');
        await this.store.insert(bundle,{queue:false,preserveRevision:true});
        const next=await this.applyRemoteMetadata(bundle.book,other,status.account);
        await this.store.markSynced(id,next.revision,this.state(other,status.account,next.revision));
        changed++;
      };
      const jobs=[
        ...local.toSorted((a,b)=>a.pageIds.length-b.pageIds.length).map(book=>()=>runLocal(book)),
        ...Array.from(remote,row=>()=>runRemote(row))
      ];
      failures.push(...await notebookJobs(jobs,run=>run()));
      if(changed)failures.push(...await this.app.server.run(this.app.editor));
      if(changed&&!this.app.editor)await this.app.library.refresh();
      if(failures.length)throw failures[0];
      this.delay=30000;
      if(manual)toast(changed?'Синхронизация завершена.':'Все тетради уже синхронизированы.');
      if(this.panelNode?.isConnected)this.panelNode.textContent='Google Диск подключён · синхронизация завершена.';
    }catch(error){
      this.lastError=error;
      if(this.panelNode?.isConnected)this.panelNode.textContent=error.message;
      if(retryable.has(error.status)||error.name==='TypeError'||error.name==='TimeoutError'){
        this.delay=Math.min(this.delay*2,120000);this.schedule(Math.max(this.delay,Math.min(error.details?.retryAfterMs??0,3600000))+Math.round(Math.random()*4000));
      }
      throw error;
    }finally{
      this.running=false;this.app.editor?.status();
      if(this.rerun){
        const manual=this.rerun==='manual';
        this.rerun=false;
        if(manual)this.run(true).catch(error=>toast(error.message,true));
        else if(!this.lastError)this.schedule(0);
      }
    }
  }
  async download(item){
    return fromArchive(await this.fetch('drive/content',{params:{book:item.id,version:item.version}}));
  }
  state(item,account,revision){
    const {version,fileId,checksum,trashed,title,subjectFolder,subjectId,subjectName}=item;
    return {account,version,remote:fileId,revision,checksum,trashed:Boolean(trashed),title,subjectFolder,subjectId,subjectName};
  }
  async applyRemoteMetadata(book,item,account,prior,options={}){
    const next={};
    if(!options.skipTrash&&Boolean(book.deleted)!==Boolean(item.deleted))next.deleted=item.deleted?now():null;
    if(item.title&&(!prior||prior.title!==item.title&&book.title===prior.title))next.title=item.title.slice(0,120);
    if(item.title&&(!prior||prior.subjectFolder!==item.subjectFolder&&book.subjectId===prior.subjectId||item.subjectName!==prior.subjectName)){
      let id=item.subjectId==='none'?null:item.subjectId;
      if(!id&&item.subjectFolder)id=await stableId(account+':folder:'+item.subjectFolder);
      if(id&&item.subjectName){
        const current=await this.store.get('subjects',id);
        if(!current)await this.store.saveSubject({id,title:item.subjectName.slice(0,120),color:'#dfb875'});
        else if(current.deleted)id=null;
        else if(prior?.subjectName===current.title&&current.title!==item.subjectName)await this.store.saveSubject({...current,title:item.subjectName.slice(0,120)});
      }
      next.subjectId=id??null;
    }
    const changes=Object.entries(next).filter(([key,value])=>(book[key]??null)!==value)
      .map(([id,after])=>({store:'book',id,before:book[id]??null,after}));
    return changes.length?this.store.apply(book.id,book.revision,'Изменение на Google Диске',changes):book;
  }
  async importSources(items,account){
    let imported=0;
    const sourceKeys=[];
    for(const item of items){
      const id='drive-source:'+account+':'+item.fileId;
      try{
        let prior=await this.store.get('settings',id);
        if(!prior||prior.version!==item.version){
          const blob=await this.fetch('drive/content',{params:{fileId:item.fileId,version:item.version}});
          let bundle;
          if(item.kind==='pdf'){
            bundle=await fromPDF(new File([blob],item.name,{type:'application/pdf'}));
            const bookId=await stableId(id);
            bundle.book.id=bookId;
            bundle.attachments[0].bookId=bookId;
            bundle.attachments[0].id=await stableId(id+':pdf');
            for(const page of bundle.pages){
              page.bookId=bookId;
              page.id=await stableId(id+':'+page.pdf.index);
              page.pdf.attachment=bundle.attachments[0].id;
            }
            bundle.book.pageIds=bundle.pages.map(page=>page.id);
          }else bundle=await fromArchive(blob);
          const existing=await this.store.get('notebooks',bundle.book.id);
          if((await this.store.get('sync',bundle.book.id))?.purged)continue;
          if(!existing){
            await this.store.insert(bundle,{preserveRevision:bundle.journal.length>0,initialStamp:bundle.book.id});
            imported++;
          }else if(item.kind==='draw'&&(!prior||item.checksum!==prior.checksum)){
            if(this.app.editor?.book.id===existing.id)continue;
            const local=await this.store.bundle(existing.id);
            const left=local.journal.at(-1)?.id??local.book.id,right=bundle.journal.at(-1)?.id??bundle.book.id;
            if(left!==right||item.mappedBook){
              const merged=mergeBundles(local,bundle);
              if(merged){
                await this.store.replaceRemote(merged,existing.revision,{server:true});
                bundle=merged;
              }else{
                bundle=forkBundle(bundle,bundle.book.title.slice(0,91)+' · с Google Диска',{keepHistory:true});
                await this.store.insert(bundle,{preserveRevision:true});
              }
              imported++;
            }
          }
          prior={id,book:bundle.book.id,version:item.version,fileId:item.fileId,checksum:item.checksum};
          await this.store.put('settings',prior);
        }
        sourceKeys.push(prior);
      }catch(error){if(!retryable.has(error.status))toast('Не удалось импортировать «'+item.name+'»: '+error.message,true);}
    }
    if(imported)await this.app.server.run(this.app.editor);
    for(const {id,book,version,fileId} of sourceKeys){
      if((await this.store.get('settings','server-book:'+book))?.stamp){
        await this.fetch('drive/source',{method:'POST',params:{book,version,fileId}}).catch(error=>{
          if(error.status===409)return this.store.remove('settings',id);
        });
      }
    }
    return imported;
  }
  async upload(bundle,expected,stamp,previousRevision){
    const {book,subject}=bundle;
    const params={book:book.id,title:book.title,subjectId:subject?.id,subject:subject?.title,expected,stamp};
    const put=(kind,data,extra={})=>this.fetch('drive/file',{method:'POST',data,params:{...params,kind,...extra}});
    const archive=await toArchive(bundle);
    if(book.deleted)return put('archive',archive,{deleted:1});
    const uploaded=await put('archive',archive);
    params.expected=uploaded.version;
    const flags=this.app.settings.flags;
    const media=new Media(bundle.attachments),snapshots=new Map();
    try{
      for(const {day,part} of snapshotParts(bundle,previousRevision)){
        const id=part.page.id;
        const result=await put('png',await canvasBlob(await partCanvas(part,media,flags)),{page:id,day,number:part.index+1});
        snapshots.set(day+':'+id,result.fileId);
      }
    }finally{media.destroy();}
    const oldImages=await this.fetch('drive/snapshots',{params:{book:book.id}});
    const byDate=new Map(oldImages.map(img=>[img.day+':'+img.page,img.fileId]));
    for(const [key,fileId] of snapshots)byDate.set(key,fileId);
    const entries=dailyHistory(bundle,byDate);
    await put('json',jsonBlob({format:'draw-changes',version:2,bookId:book.id,entries}));
    const markdown=['# '+md(book.title),'',...entries.flatMap(item=>[
      '## '+item.day,'','Предмет — '+md(item.subject),'Разделы — '+(item.sections.map(key=>md(CATEGORIES[key]?.label??key)).join(', ')||'—'),
      'Страницы — '+(item.pageIds.join(', ')||'—'),'Новые страницы — '+(item.newPages.join(', ')||'—'),
      'Добавлено '+item.added+', изменено '+item.changed+', удалено '+item.removed,
      ...item.operations.map(label=>'- '+md(label)),
      ...item.images.map(({pageId,url})=>'- [Страница '+pageId+']('+url+')'),''
    ])].join('\n');
    await put('md',new Blob([markdown],{type:'text/markdown'}));
    const keys=new Map(),palette=JSON.stringify(flags);
    for(const entry of bundle.journal)for(const page of entryPages(entry,book.pageIds))keys.set(page,entry.id);
    const key=page=>book.id+':'+page.id+':'+(keys.get(page.id)??book.stamp??book.id)+':'+palette;
    const pdf=await exportFiles(bundle,'pdf','all',null,flags,{cache:this.pdfCache,key});
    await put('pdf',pdf.blob);
    return uploaded;
  }
}

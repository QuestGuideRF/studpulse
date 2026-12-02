import { defaults, makeNotebook, makePage, localDay, stableId, uuid } from './core/model.js?v=114';
import { Store } from './storage/db.js?v=114';
import { DriveSync } from './sync/drive.js?v=115';
import { ServerSync } from './sync/server.js?v=115';
import { Library } from './ui/library.js?v=115';
import { dialog, esc, toast } from './ui/dom.js?v=114';
import { forkBundle, fromArchive } from './export/files.js?v=115';
import { api, setCsrf } from '../../js/api.js?v=111';
import { applyAppearance, bindDrawOfflineOwner, drawOfflineOwner } from '../../js/offline.js?v=113';

const ownerKey='sp-draw-owner';
const params=new URLSearchParams(location.search);
const uid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const back=()=>{
  const value=params.get('back')??'';
  return /^\/(?:schedule|homework|subjects\/[a-f0-9-]{36})(?:[?][^#]*)?$/i.test(value)?value:'/schedule';
};


class App {
  media=matchMedia('(prefers-color-scheme: dark)');

  async identify(){
    const cached=drawOfflineOwner();
    const offline=()=>{
      const owner=drawOfflineOwner();
      if(owner)return {owner,online:false};
      throw new Error('Срок офлайн-доступа истёк или устройство ещё не подключалось. Войдите в StudPulse с интернетом.');
    };
    if(!navigator.onLine)return offline();
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),cached?4500:15000);
    try{
      const session=await api('/session',{signal:controller.signal});
      if(!session.user||!uid.test(session.user.id))throw Object.assign(new Error('Войдите в StudPulse, чтобы открыть блокноты.'),{status:401});
      setCsrf(session.csrf);
      bindDrawOfflineOwner(session.user);
      const owner={id:session.user.id,until:session.user.offlineUntil};
      return {owner, online:true};
    }catch(error){
      if(error.status===401||error.status===403){bindDrawOfflineOwner(null);throw error;}
      if(!navigator.onLine||[0,502,503,504].includes(error.status))return offline();
      throw error;
    }finally{
      clearTimeout(timeout);
    }
  }

  async start(){
    const {owner,online}=await this.identify();
    this.online=online;
    this.owner=owner.id;
    this.store=await new Store().open(this.owner);
    const savedSettings=await this.store.get('settings','app');
    this.settings=defaults(savedSettings?.value);
    if(savedSettings&&JSON.stringify(savedSettings.value)!==JSON.stringify(this.settings))await this.store.put('settings',{...savedSettings,value:this.settings});
    const savedAppearance=await this.store.get('settings','studpulse-appearance');
    this.appearance=savedAppearance?.value;
    if(this.appearance){
      const {theme,accent,neon,lessonColors,menu,hiddenMenu}=this.appearance;
      this.appearance={theme,accent,neon,lessonColors,menu,hiddenMenu};
      if(JSON.stringify(savedAppearance.value)!==JSON.stringify(this.appearance))await this.store.put('settings',{...savedAppearance,value:this.appearance});
    }
    const appearancePromise=online?api('/settings',{timeout:2200}).then(async state=>{
      this.appearance=state.preferences;
      await Promise.all([
        this.pullPens(state.preferences.drawPens),
        this.store.put('settings',{id:'studpulse-appearance',value:this.appearance})
      ]);
      applyAppearance(this.appearance);
    }).catch(()=>{}):null;
    applyAppearance(this.appearance);
    this.media.addEventListener('change',()=>applyAppearance(this.appearance));
    if('BroadcastChannel' in window){
      const channel=new BroadcastChannel('studpulse-auth');
      channel.addEventListener('message',event=>{
        if(event.data?.type==='logout'){bindDrawOfflineOwner(null);this.lock();}
        else this.verifySession().catch(()=>{});
      });
    }
    addEventListener('storage',({key})=>{
      if(key!==ownerKey||drawOfflineOwner()?.id===this.owner)return;
      this.lock();
    });
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)this.verifySession().catch(()=>{});});
    this.server=new ServerSync(this.store,id=>id===this.editor?.book.id||id===this.openingId);
    this.sync=new DriveSync(this);
    this.library=new Library(this);
    await Promise.all([
      this.store.purgeExpired(),
      online?this.server.readCatalog({timeout:1600}).catch(()=>{}):null,
      appearancePromise
    ]);
    await this.library.refresh();
    for(const link of document.querySelectorAll('.draw-return'))link.href=back();
    document.querySelector('#draw-loading').hidden=true;
    this.library.root.hidden=false;
    this.sync.start();
    if('serviceWorker' in navigator)navigator.serviceWorker.register('/service-worker.js',{updateViaCache:'none'}).catch(()=>{});
    const book=params.get('book');
    if(uid.test(book??''))await this.open(book).catch(error=>toast(error.message,true));
    else this.context();
    if(online)this.seedSubjects().then(()=>{if(!this.editor)return this.library.refresh();}).catch(()=>{});
  }

  lock(){
    document.querySelector('#library').hidden=true;
    document.querySelector('#editor').hidden=true;
    location.replace('/login');
  }

  async verifySession(){
    try{
      const {owner,online}=await this.identify();
      if(owner.id!==this.owner){this.lock();throw new Error('Аккаунт StudPulse изменился.');}
      this.online=online;
      return online;
    }catch(error){
      if(error.status===401||error.status===403||!navigator.onLine)this.lock();
      throw error;
    }
  }

  async seedSubjects(){
    const {items}=await api('/subjects');
    for(const subject of items){
      if(!uid.test(subject.id))continue;
      const bookId=await stableId(this.owner+':'+(subject.term_id??'')+':'+subject.id);
      const marker='seed:'+bookId;
      const entry=await this.store.get('subjects',subject.id);
      if(entry?.deleted||entry?.seeded)continue;
      const current=await this.store.get('notebooks',bookId);
      const catalog={id:subject.id,title:entry?.title??subject.title.slice(0,120),color:entry?.color??'#dfb875',seeded:true};
      if(await this.store.get('settings',marker)||current||(await this.store.get('sync',bookId))?.purged){
        await this.store.saveSubject(catalog);
        continue;
      }
      const book=makeNotebook(subject.title.slice(0,120),subject.id,'#dfb875');
      book.id=bookId;
      const page=makePage(book.id,{});
      page.id=await stableId(book.id+':first-page');
      try{await this.store.insert({book:{...book,pageIds:[page.id]},subject:catalog,pages:[page]},{initialStamp:book.id});}
      catch(error){if(error.name!=='ConstraintError')throw error;}
      if(entry)await this.store.saveSubject(catalog);
      await this.store.put('settings',{id:marker});
    }
  }

  context(){
    const explicit=params.get('subject');
    const matches=this.library.subjects.filter(item=>item.title===(params.get('subjectTitle')||''));
    const subject=explicit||(matches.length===1?matches[0].id:null);
    const lesson=params.get('lesson')||params.get('homework');
    if(!lesson)return;
    const books=this.library.books.filter(book=>!book.deleted&&(!subject||book.subjectId===subject));
    const label=(params.get('title')||'Учебная запись').slice(0,120);
    const row=document.createElement('section');
    row.className='draw-context';row.innerHTML='<strong>'+esc(label)+'</strong>';
    if(!books.length){
      const info=document.createElement('p');
      info.textContent='Создайте блокнот, затем выберите его для записи.';
      row.append(info);
    }else{
      const select=document.createElement('select');select.setAttribute('aria-label','Блокнот');
      for(const book of books)select.add(new Option(book.title,book.id));
      const button=document.createElement('button');button.type='button';button.className='primary';button.textContent='Добавить страницу';
      button.onclick=async()=>{
        button.disabled=true;
        try{await this.appendContext(select.value,label);}catch(error){toast(error.message,true);}finally{button.disabled=false;}
      };
      row.append(select,button);
    }
    document.querySelector('.draw-context')?.remove();
    this.library.view.before(row);
  }

  async appendContext(bookId,label){
    const book=await this.store.get('notebooks',bookId);
    if(!book||book.deleted)throw new Error('Этот блокнот недоступен.');
    const previous=await this.store.get('pages',book.pageIds.at(-1));
    const page=makePage(book.id,previous);
    page.studpulse=params.has('homework')?{homeworkId:params.get('homework')}:{lessonRef:params.get('lesson'),date:params.get('date'),teacher:params.get('teacher'),type:params.get('type'),number:params.get('number')};
    const info=[label,params.get('type'),params.get('teacher'),params.get('number')?'пара '+params.get('number'):null].filter(Boolean).join(' · ').slice(0,120);
    const day=params.get('date');
    const date=/^\d{4}-\d{2}-\d{2}$/.test(day??'')&&Number.isFinite(Date.parse(day))?day:localDay();
    const type=(params.get('type')||'').toLocaleLowerCase('ru');
    const category=params.has('homework')?'homework':type.includes('лаборатор')?'lab':type.includes('лекц')?'lecture':'practice';
    const flag={id:uuid(),bookId:book.id,pageId:page.id,type:'flag',created:new Date().toISOString(),order:Date.now(),category,title:info,date:date+'T12:00:00.000Z',x:24,y:24,w:144,h:34};
    await this.store.apply(book.id,book.revision,params.has('homework')?'Домашнее задание: '+label:'Занятие: '+label,[
      {store:'pages',id:page.id,before:null,after:page},
      {store:'book',id:'pageIds',before:book.pageIds,after:[...book.pageIds,page.id]},
      {store:'objects',id:flag.id,before:null,after:flag}
    ],{pageId:page.id});
    this.sync.schedule();
    await this.open(book.id,page.id);
  }

  async pullPens(remote){
    const pending=this.settings.pendingPens??{};
    const pens={...this.settings.pens,...remote,...pending};
    this.settings={...this.settings,pens,pen:pens[this.settings.pen.kind]};
    await this.store.put('settings',{id:'app',value:this.settings});
    if(this.editor?.optionsOpen)this.editor.paintOptions();
  }

  async syncPens(){
    let state=await api('/settings',{timeout:4500});
    for(let attempt=0;attempt<2;attempt++){
      const pending=this.settings.pendingPens??{};
      if(!Object.keys(pending).length){await this.pullPens(state.preferences.drawPens);return;}
      try{
        const saved=await api('/settings',{method:'PATCH',body:{revision:state.revision,
          preferences:{...state.preferences,drawPens:{...state.preferences.drawPens,...pending}}}});
        const remaining={...this.settings.pendingPens};
        for(const [kind,profile] of Object.entries(pending))if(remaining[kind]===profile)delete remaining[kind];
        this.settings={...this.settings,pendingPens:remaining};
        await this.pullPens(saved.preferences.drawPens);
        return;
      }catch(error){
        if(error.code!=='VERSION_CONFLICT'||attempt===1)throw error;
        state=await api('/settings',{timeout:4500});
      }
    }
  }

  async set(patch){
    const previous=this.settings;
    const pendingPens={...previous.pendingPens};
    for(const [kind,profile] of Object.entries(patch.pens??{}))if(previous.pens[kind]!==profile)pendingPens[kind]=profile;
    const value={...previous,...patch,pendingPens};
    this.settings=value;
    try{await this.store.put('settings',{id:'app',value});}
    catch(error){if(this.settings===value)this.settings=previous;throw error;}
    if(patch.pens)this.sync?.schedule();
  }
  async open(id,pageId=null){
    if(this.editor||this.opening)return;
    this.opening=true;
    this.openingId=id;
    try{
      if(this.online&&navigator.onLine)await this.server.beforeOpen(id,AbortSignal.timeout(1500)).catch(()=>{});
      const [book,attachments,{Editor}]=await Promise.all([this.store.get('notebooks',id),this.store.by('attachments','bookId',id),import('./ui/editor.js?v=115')]);
      if(!book||book.deleted)throw new Error('Тетрадь недоступна.');
      await this.store.opened(id);
      const editor=new Editor(this,book,attachments);
      this.editor=editor;this.library.root.hidden=true;
      try{await editor.mount();if(pageId)await editor.show(pageId);}
      catch(error){await this.close();throw error;}
    }finally{this.opening=false;this.openingId=null;}
  }
  async close(settings=false){
    this.editor?.thumbnailObserver?.disconnect();
    this.editor?.destroy();this.editor=null;
    this.library.root.hidden=false;
    if(settings)this.library.go('settings');
    await this.library.refresh();this.context();this.sync.schedule();
  }
}

new App().start().catch(error=>{
  const place=document.querySelector('#draw-loading');
  place.textContent=error.message||'Не удалось открыть блокноты.';
  const link=document.createElement('a');link.href='/login';link.textContent='Войти в StudPulse';
  place.append(' ',link);
});

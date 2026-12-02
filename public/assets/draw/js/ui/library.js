import { CATEGORIES, DEFAULTS, PAPER, TOOLS, makeNotebook, makePage, now, uuid } from '../core/model.js?v=114';
import { api } from '../../../js/api.js?v=111';
import { checkFile, decodeImage, exportFiles, fileName, forkBundle, fromArchive, fromPDF, saveFile, toArchive, pageParts, partCanvas, Media, canvasBlob } from '../export/files.js?v=115';
import { actions, check, color, field, input, num, readColor, row, select } from './fields.js?v=114';
import { confirmAction, date, dialog, esc, icon, icons, time, toast } from './dom.js?v=114';

export class Library {
  books=[];
  subjects=[];
  covers=new Map();
  route='home';
  filter='';
  constructor(app) {
    this.app=app;
    this.store=app.store;
    this.root=document.querySelector('#library');
    this.view=this.root.querySelector('#view');
    this.sidebar=this.root.querySelector('#sidebar');
    this.menu=this.root.querySelector('#mobile-menu');
    this.backdrop=this.root.querySelector('#sidebar-backdrop');
    this.options=this.root.querySelector('#library-options');
    icons();
    this.root.addEventListener('click',event=>this.click(event).catch(error=>toast(error.message,true)));
    this.root.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&this.sidebar.classList.contains('open')){
        this.setMenu(false);
        this.menu.focus();
      }
    });
    const importInput=document.querySelector('#file-import');
    importInput.onchange=async()=>{
      const file=importInput.files[0];importInput.value='';
      if(file)try {await this.import(file);} catch(error){toast(error.message,true);}
    };
  }
  async refresh() {
    [this.books,this.subjects]=await Promise.all([this.store.all('notebooks'),this.store.all('subjects')]);
    this.subjects=this.subjects.filter(subject=>!subject.deleted);
    if(this.filter&&!this.subject(this.filter))this.filter='';
    this.subjects.sort((a,b)=>a.title.localeCompare(b.title,'ru'));
    this.render();
  }
  go(route,filter='') {
    this.route=route;this.filter=filter;this.setMenu(false);this.render();
  }
  setMenu(open) {
    this.sidebar.classList.toggle('open',open);
    this.menu.setAttribute('aria-expanded',String(open));
    this.backdrop.hidden=!open;
  }
  subject(id){return this.subjects.find(s=>s.id===id);}
  subjectLabel(id){return this.subject(id)?.title??'Без предмета';}
  render() {
    const headings={home:this.subject(this.filter)?.title??'Мои блокноты',history:'История',trash:'Корзина',settings:'Настройки'};
    this.root.querySelector('#library-title').textContent=headings[this.route];
    this.options.replaceChildren();
    this.root.querySelector('#create-book').hidden=this.route!=='home';
    this.root.querySelector('#import-top').hidden=this.route!=='home';
    this.root.querySelectorAll('[data-route]').forEach(el=>{
      const active=el.dataset.route===this.route&&!(this.route==='home'&&this.filter);
      el.classList.toggle('active',active);
      if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
    });
    const count=this.books.filter(book=>book.deleted).length, badge=this.root.querySelector('#trash-count');
    badge.hidden=!count;badge.textContent=count;
    this.root.querySelector('#subject-list').innerHTML=this.subjects.map(s=>`<button class="subject ${s.id===this.filter?'active':''}" data-subject="${esc(s.id)}"${s.id===this.filter?' aria-current="page"':''}><span class="subject-dot" style="--subject:${esc(s.color)}"></span><span>${esc(s.title)}</span></button>`).join('');
    if(this.route==='home')this.home();
    if(this.route==='history')this.history();
    if(this.route==='trash')this.trash();
    if(this.route==='settings')this.settings();
    this.paintCovers();
  }
  home() {
    const {layout,sort}=this.app.settings;
    const books=this.books.filter(book=>!book.deleted&&(!this.filter||book.subjectId===this.filter));
    books.sort((a,b)=>sort==='title'?a.title.localeCompare(b.title,'ru'):sort==='created'?b.created.localeCompare(a.created):b.updated.localeCompare(a.updated));
    if(books.length){
      const view=layout==='grid'?{key:'list',label:'Показать списком'}:{key:'grid',label:'Показать плиткой'};
      this.options.innerHTML=`${books.length>1?`<button class="icon-button" data-sort title="Сортировка" aria-label="Сортировка">${icon('sort')}</button>`:''}<button class="icon-button" data-layout="${view.key}" title="${view.label}" aria-label="${view.label}">${icon(view.key)}</button>`;
    }
    if(this.filter)this.options.insertAdjacentHTML('beforeend','<button type="button" class="icon-button" data-subject-settings aria-label="Настройки предмета">'+icon('settings')+'</button>');
    this.view.innerHTML=books.length?this.cards(books):'<p class="empty-library">Нет тетрадей</p>';
  }
  cards(books,variant='home') {
    return `<div class="notebook-grid ${esc(this.app.settings.layout)}">${books.map(book=>{
      const sub=variant==='trash'?'Удалено '+date(book.deleted):variant==='history'?date(book.opened??book.updated):this.subjectLabel(book.subjectId)+' · '+book.pageIds.length+' стр.';
      return `<article class="notebook-card"><button class="notebook-open" ${variant==='trash'?'data-book-menu':'data-book'}="${esc(book.id)}"><span class="cover" style="--cover:${esc(book.color)}" ${book.cover?`data-cover="${esc(book.cover)}"`:''} aria-hidden="true"></span><span class="card-meta"><strong>${esc(book.title)}</strong><small>${esc(sub)}</small></span></button><button class="icon-button card-menu" data-book-menu="${esc(book.id)}" title="Действия с тетрадью" aria-label="Действия с тетрадью">${icon('more')}</button></article>`;
    }).join('')}</div>`;
  }
  paintCovers() {
    const visible=new Set([...this.view.querySelectorAll('[data-cover]')].map(el=>el.dataset.cover));
    for(const [id,url] of this.covers)if(!visible.has(id)){URL.revokeObjectURL(url);this.covers.delete(id);}
    for(const el of this.view.querySelectorAll('[data-cover]')){
      (async()=>{
        const id=el.dataset.cover;
        if(!this.covers.has(id)){
          const item=await this.store.get('attachments',id);
          if(!el.isConnected||!item?.blob.type.startsWith('image/')||item.blob.type==='image/svg+xml')return;
          if(!this.covers.has(id))this.covers.set(id,URL.createObjectURL(item.blob));
        }
        const image=new Image();image.alt='';image.src=this.covers.get(id);el.append(image);
      })().catch(()=>{});
    }
  }
  history() {
    const books=this.books.filter(b=>!b.deleted).sort((a,b)=>(b.opened??b.updated).localeCompare(a.opened??a.updated));
    this.view.innerHTML=books.length?this.cards(books,'history'):'<p class="empty-library">История пуста</p>';
  }
  trash() {
    const books=this.books.filter(b=>b.deleted).sort((a,b)=>b.deleted.localeCompare(a.deleted));
    this.view.innerHTML=books.length?this.cards(books,'trash'):'<p class="empty-library">Корзина пуста</p>';
  }
  settings() {
    const s=this.app.settings;
    const layout=(title,symbol,html)=>`<section class="setting-card"><h2><span class="setting-icon">${icon(symbol)}</span>${title}</h2>${html}</section>`;
    const flagColors=Object.entries(CATEGORIES).map(([key,c])=>row(color(c.label,'flag_'+key,s.flags[key]),input('HEX или RGB','hex_'+key,s.flags[key],'maxlength="32"'))).join('');
    const tools=s.toolOrder.map((key,i)=>`<div class="tool-order">${icon(key)}<span>${esc(TOOLS[key])}</span><button type="button" class="icon-button" data-order="${key}" data-delta="-1" ${i===0?'disabled':''} aria-label="Выше">↑</button><button type="button" class="icon-button" data-order="${key}" data-delta="1" ${i===s.toolOrder.length-1?'disabled':''} aria-label="Ниже">↓</button></div>`).join('');
    this.view.innerHTML=`<div class="setting-grid">
      ${layout('Стилус и жесты','pen',check('Рисование пальцем','finger',s.finger)+check('Учитывать нажим стилуса','pressure',s.pressure)+check('Учитывать наклон стилуса','tilt',s.tilt)+check('Привязка к клеткам','snap',s.snap)+check('Зачеркнуть, чтобы стереть','scratch',s.scratch)+check('Возврат к инструменту после ластика','autoPen',s.autoPen))}
      ${layout('Документ','paper',select('Положение панели','toolbar',{top:'Сверху',bottom:'Снизу',left:'Слева',right:'Справа'},s.toolbar)+select('Режим просмотра','view',{continuous:'Непрерывная прокрутка',paged:'Перелистывание страниц'},s.view)+(s.view==='paged'?select('Перелистывание','direction',{vertical:'Вертикальное',horizontal:'Горизонтальное'},s.direction):'')+select('Полноэкранный режим','fullscreen',{workspace:'Рабочая область',browser:'Полноэкранный режим браузера'},s.fullscreen))}
      ${layout('Цвета флажков','flag',flagColors+`<button class="secondary" data-reset-flags>Сбросить цвета</button>`)}
      ${layout('Google Диск','cloud',`<p id="drive-settings-status">Проверяем доступность Google Диска…</p>`+check('Синхронизировать автоматически','autoSync',s.autoSync)+`<div class="form-row" id="drive-settings-actions"></div>`)}
      ${layout('Хранилище','lock',`<p id="storage-estimate">Данные сохраняются в браузере.</p><button class="secondary" data-persist>Запросить постоянное хранение</button><button class="secondary" data-import>Импортировать .draw или PDF</button>`)}
      ${layout('Порядок инструментов','move',tools)}
      </div>`;
    this.view.querySelectorAll('input,select').forEach(el=>el.onchange=async()=>{
      try{
        const {name}=el,value=el.type==='checkbox'?el.checked:el.value;
        if(name.startsWith('flag_')||name.startsWith('hex_')){
          const key=name.slice(name.indexOf('_')+1);
          await this.app.set({flags:{...s.flags,[key]:name.startsWith('flag_')?value:readColor(value,s.flags[key])}});
        }else await this.app.set({[name]:value});
        this.render();
      }catch(error){toast(error.message,true);}
    });
    navigator.storage?.estimate?.().then(({usage,quota})=>{
      const node=this.view.querySelector('#storage-estimate');
      if(node&&Number.isFinite(usage)&&Number.isFinite(quota))node.textContent=`Использовано ${(usage/1048576).toFixed(1)} МБ из ${(quota/1048576).toFixed(0)} МБ доступного пространства.`;
    }).catch(()=>{});
    this.app.sync?.populateSettings(this.view).catch(error=>{const node=this.view.querySelector('#drive-settings-status');if(node)node.textContent=error.message;});
  }
  async click(event) {
    const b=event.target.closest('button,a.wordmark');
    if(!b)return;
    if(b.classList.contains('wordmark')){event.preventDefault();this.go('home');return;}
    const d=b.dataset;
    if(d.route){this.go(d.route);return;}
    if(Object.hasOwn(d,'subject')){this.go('home',d.subject);return;}
    if(b.id==='mobile-menu'){this.setMenu(!this.sidebar.classList.contains('open'));return;}
    if(b.id==='sidebar-backdrop'){this.setMenu(false);this.menu.focus();return;}
    if(b.id==='library-sync'){await this.app.sync.syncNow();return;}
    if(b.id==='add-subject'){this.addSubject();return;}
    if(Object.hasOwn(d,'subjectSettings')){this.addSubject(this.subject(this.filter));return;}
    if(b.id==='create-book'){this.notebookForm();return;}
    if(b.id==='import-top'||Object.hasOwn(d,'import')){document.querySelector('#file-import').click();return;}
    if(d.book){await this.app.open(d.book);return;}
    if(d.bookMenu){this.bookMenu(this.books.find(item=>item.id===d.bookMenu));return;}
    if(d.layout){await this.app.set({layout:d.layout});this.render();return;}
    if(Object.hasOwn(d,'sort')){
      dialog('Сортировка',select('Сортировать по','sort',{updated:'Последнему изменению',created:'Дате создания',title:'Названию'},this.app.settings.sort),async data=>{await this.app.set({sort:data.get('sort')});this.render();},'Применить');
    }
    if(Object.hasOwn(d,'resetFlags')){await this.app.set({flags:structuredClone(DEFAULTS.flags)});this.render();}
    if(Object.hasOwn(d,'persist')){
      const ok=await navigator.storage?.persist?.();
      toast(ok?'Постоянное хранение включено.':'Браузер оставил стандартный режим хранения.',!ok);
    }
    if(d.order){
      const toolOrder=[...this.app.settings.toolOrder],i=toolOrder.indexOf(d.order),j=i+Number(d.delta);
      [toolOrder[i],toolOrder[j]]=[toolOrder[j],toolOrder[i]];await this.app.set({toolOrder});this.render();
    }
  }
  addSubject(existing) {
    const d=dialog(existing?'Настройки предмета':'Новый предмет',input('Название','title',existing?.title??'','required maxlength="120" autofocus')+color('Цвет','color',existing?.color??'#8fb2a5'),async data=>{
      const title=String(data.get('title')).trim();
      if(!title)throw new Error('Введите название предмета.');
      if(this.subjects.some(s=>s.id!==existing?.id&&s.title.toLocaleLowerCase('ru')===title.toLocaleLowerCase('ru')))throw new Error('Предмет с таким названием уже есть.');
      const subject={...existing,id:existing?.id??uuid(),title,color:data.get('color')};
      await this.store.saveSubject(subject);
      this.app.sync.schedule();
      await this.refresh();this.go('home',subject.id);
    },existing?'Сохранить':'Добавить',existing?'<button type="button" class="danger" data-delete-subject>Удалить предмет</button>':'');
    if(existing)d.querySelector('[data-delete-subject]').onclick=()=>{
      d.close();
      confirmAction('Удалить предмет?','Тетради останутся в общей библиотеке.',async()=>{
        await this.store.saveSubject({...existing,deleted:true});
        await this.refresh();
        this.app.sync.schedule();
      });
    };
  }
  notebookForm(book) {
    const subjectOptions={'':'Без предмета',...Object.fromEntries(this.subjects.map(s=>[s.id,s.title])),new:'Создать предмет…'};
    const d=dialog(book?'Настройки тетради':'Новая тетрадь',
      input('Название','title',book?.title??'','required maxlength="120" autofocus placeholder="Например, конспект лекций"')+
      row(select('Предмет','subject',subjectOptions,book?.subjectId??this.filter),color('Цвет обложки','color',book?.color??'#8fb2a5'))+
      `<div id="new-subject-field" hidden>${input('Название нового предмета','newSubject','','maxlength="120"')}</div>`+
      field('Изображение обложки', '<input name="cover" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif">')+
      (book?.cover?check('Убрать изображение с обложки','removeCover',false):'')+
      select('Тип бумаги','paper',PAPER,book?.paper??'grid'),
      async data=>{
        const title=String(data.get('title')).trim();
        if(!title)throw new Error('Введите название тетради.');
        let subjectId=data.get('subject')||null, subject;
        if(subjectId==='new'){
          const name=String(data.get('newSubject')).trim();
          if(!name)throw new Error('Введите название нового предмета.');
          subject=this.subjects.find(s=>s.title.toLocaleLowerCase('ru')===name.toLocaleLowerCase('ru'))??{id:uuid(),title:name,color:data.get('color')};
          subjectId=subject.id;
        }
        const current=book??makeNotebook(title,subjectId,data.get('color')),file=data.get('cover');
        let attachment=null;
        if(file?.size){
          checkFile(file);await decodeImage(file);
          attachment={id:uuid(),bookId:current.id,name:file.name,blob:file};
        }
        const cover=attachment?.id??(data.get('removeCover')?null:current.cover??null);
        if(book){
          if(subject&&!this.subject(subject.id))await this.store.saveSubject(subject);
          if(attachment)await this.store.put('attachments',attachment);
          const next={title,subjectId,color:data.get('color'),cover,paper:data.get('paper')};
          const changes=Object.entries(next).filter(([key,value])=>(book[key]??null)!==value).map(([id,after])=>({store:'book',id,before:book[id]??null,after}));
          if(book.paper!==next.paper)for(const page of await this.store.by('pages','bookId',book.id))if(!page.pdf&&page.paper!==next.paper)changes.push({store:'pages',id:page.id,before:page,after:{...page,paper:next.paper}});
          if(changes.length)await this.store.apply(book.id,book.revision,'Настройки тетради',changes);
        }else{
          const page=makePage(current.id,{paper:data.get('paper')});
          current.paper=page.paper;
          await this.store.insert({book:{...current,cover,pageIds:[page.id]},subject,pages:[page],attachments:attachment?[attachment]:[]});
          document.querySelector('#dialog').close();await this.app.open(current.id);
        }
        await this.refresh();this.app.sync?.schedule();
      },book?'Сохранить':'Создать');
    d.querySelector('[name=subject]').onchange=e=>{d.querySelector('#new-subject-field').hidden=e.target.value!=='new';};
  }
  async import(file) {
    toast('Открываем файл…');
    let bundle=/\.pdf$/i.test(file.name)?await fromPDF(file,this.filter||null):await fromArchive(file);
    const existing=await this.store.get('notebooks',bundle.book.id);
    const prior=await this.store.get('sync',bundle.book.id);
    if(existing||prior?.purged)bundle=forkBundle(bundle,bundle.book.title.slice(0,109)+' · импорт',{keepHistory:true});
    bundle.book.deleted=null;
    await this.store.insert(bundle,{preserveRevision:bundle.journal.length>0});
    await this.refresh();this.app.sync?.schedule();await this.app.open(bundle.book.id);
  }
  bookMenu(book) {
    if(!book)return;
    const list=book.deleted?[
      ['restore','Восстановить','history'],['purge','Удалить окончательно','trash','remove']
    ]:[
      ['edit','Название, предмет и обложка','settings'],['duplicate','Дублировать','copy'],['versions','Версии и изменения','history'],
      ['export','Экспорт','download'],['delete','В корзину','trash','remove']
    ];
    const d=dialog(book.title,actions(list.map(([name,label,key,cls])=>[name,label,icon(key),cls])));
    d.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>{
      d.close();
      const run=async()=>{
        const operation=b.dataset.action;
        if(operation==='edit'){this.notebookForm(book);return;}
        if(operation==='versions'){await this.versions(book.id);return;}
        if(operation==='export'){this.exportDialog(book);return;}
        if(operation==='duplicate'){
          await this.store.insert(forkBundle(await this.store.bundle(book.id),book.title.slice(0,109)+' · копия'));
          await this.refresh();this.app.sync?.schedule();toast('Тетрадь продублирована.');
          return;
        }
        if(operation==='purge'){
          confirmAction('Удалить тетрадь?',`«${book.title}» будет окончательно удалена из этой библиотеки.`,async()=>{
            if(!await this.store.purge(book.id,book.deleted))throw new Error('Состояние тетради изменилось. Откройте корзину снова.');
            await this.refresh();this.app.sync?.schedule();
          });
          return;
        }
        await this.store.apply(book.id,book.revision,operation==='restore'?'Восстановление из корзины':'Перемещение в корзину',[{store:'book',id:'deleted',before:book.deleted,after:operation==='restore'?null:now()}]);
        await this.refresh();this.app.sync?.schedule();
      };
      run().catch(error=>toast(error.message,true));
    });
  }
  async versions(id,onRestore) {
    const {book,journal}=await this.store.bundle(id);
    const rows=journal.slice().reverse().map(j=>`<button type="button" class="result-item" data-version="${j.revision}" ${j.revision===book.revision?'disabled':''}><span>${esc(j.operation)}<br><small>${esc(time(j.at))} · версия ${j.revision}${j.revision===book.revision?' · текущая':''}</small></span></button>`).join('');
    const d=dialog('История · '+book.title,rows||'<p>Пока нет сохранённых изменений.</p>');
    d.querySelectorAll('[data-version]').forEach(b=>b.onclick=()=>{
      confirmAction('Восстановить версию?',`Текущее состояние останется в истории. Активной станет версия ${b.dataset.version}.`,async()=>{
        await this.store.restore(id,+b.dataset.version);this.app.sync?.schedule();
        if(onRestore)await onRestore();else await this.refresh();
      },'Восстановить');
    });
  }
  exportDialog(book,pageId,flags=[],suppliedBundle,selected=new Set()) {
    const scopes={all:'Вся тетрадь',...(pageId?{page:'Текущая страница'}:{}),range:'Диапазон страниц',...(selected.size?{selected:'Выбранные в миниатюрах страницы'}:{}),...Object.fromEntries(flags.map(flag=>[flag.id,flag.title||CATEGORIES[flag.category].label]))};
    const form=dialog('Экспорт тетради',select('Формат','format',{draw:'Draw · редактируемая тетрадь',pdf:'PDF',png:'PNG · ZIP при нескольких страницах'},'draw')+
      select('Диапазон','scope',scopes,'all')+'<div data-page-range hidden>'+row(num('С','from',1,1,book.pageIds.length),num('По','through',book.pageIds.length,1,book.pageIds.length))+'</div>',async data=>{
        const scope=data.get('scope'),format=data.get('format');
        const bundle=suppliedBundle?await suppliedBundle():await this.store.bundle(book.id);
        const from=Number(data.get('from')),through=Number(data.get('through'));
        if(scope==='range'&&(!Number.isInteger(from)||!Number.isInteger(through)||from<1||from>through||through>book.pageIds.length))throw new Error('Проверьте диапазон страниц.');
        const pages=scope==='range'?new Set(book.pageIds.slice(from-1,through)):selected;
        const mode=['all','page'].includes(scope)?scope:['range','selected'].includes(scope)?'selected':'section';
        const result=await exportFiles(bundle,format,mode,mode==='selected'?pages:scope==='page'?pageId:scope,this.app.settings.flags);
        saveFile(result.blob,fileName(book.title)+'.'+result.ext);toast('Экспорт готов.');
      },'Экспортировать');
    form.querySelector('[name=scope]').onchange=event=>{form.querySelector('[data-page-range]').hidden=event.target.value!=='range';};
  }
}

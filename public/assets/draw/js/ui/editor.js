import { CATEGORIES, PAPER, TOOLS, diff, inverse, localDay, makePage, now, orderedFlags, stableId, uuid } from '../core/model.js?v=114';
import { bounds, box, distance } from '../engine/geometry.js?v=114';
import { GLYPH_ASSET_TYPE } from '../engine/handwriting.js?v=115';
import { Surface } from '../engine/surface.js?v=115';
import { PageStack } from '../engine/pages.js?v=115';
import { canvasPage } from '../engine/render.js?v=115';
import { Media, fileName, fromPDF, saveFile, toArchive } from '../export/files.js?v=115';
import { confirmAction, dialog, esc, icon, pickFile, toast } from './dom.js?v=114';
import { actions, check, color, num, row, select } from './fields.js?v=114';
import { ObjectTools } from './objects.js?v=115';

const penKinds={ball:'Шариковая',fountain:'Перьевая',dashed:'Пунктирная',dashdot:'Штрихпунктирная'};
const shapes={
  line:['Линия','M3 12h18'],arrow:['Стрелка','M3 12h18m-6-5 6 5-6 5'],doubleArrow:['Двойная стрелка','M21 12H3m6-5-6 5 6 5m6-10 6 5-6 5'],
  circle:['Круг','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0'],ellipse:['Эллипс','M22 12a10 6 0 1 1-20 0 10 6 0 1 1 20 0'],
  square:['Квадрат','M4 4h16v16H4z'],rectangle:['Прямоугольник','M2 6h20v12H2z'],triangle:['Треугольник','M12 3l10 17H2z'],
  rhombus:['Ромб','M12 2l10 10-10 10L2 12z'],pentagon:['Пятиугольник','M12 2l10 7-4 12H6L2 9z'],hexagon:['Шестиугольник','M7 3h10l5 9-5 9H7l-5-9z'],
  star:['Звезда','M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z'],
  semicircle:['Полукруг','M2 17a10 10 0 0 1 20 0z'],trapezoid:['Трапеция','M7 5h10l5 14H2z']
};
const filterNames={pen:'Ручка',marker:'Маркер',shape:'Фигура',image:'Изображение',text:'Текст',table:'Таблица',flag:'Флажок'};
const contextualTools=new Set(['pen','marker','eraser','lasso','shape','ruler']);
const handles=(id,label,name,extra='')=>`<button type="button" class="icon-button" data-command="${id}" title="${label}" aria-label="${label}" ${extra}>${icon(name)}</button>`;
const sorted=objects=>objects.sort((a,b)=>a.order-b.order);

export class Editor {
  queue=Promise.resolve();
  drafts=new Map();
  paperDrafts=new Map();
  undoStack=[];
  redoStack=[];
  pending=0;
  selection={mode:'rect',filters:new Set(Object.keys(filterNames))};
  tool='pen';
  previous='pen';
  exportPages=new Set();
  optionsOpen=false;
  constructor(app,book,attachments){
    this.app=app;this.store=app.store;this.book=book;this.media=new Media(attachments);
    this.root=document.querySelector('#editor');
    this.objects=new ObjectTools(this);
  }
  get settings(){return this.app.settings;}
  get surfaceTool(){return this.tool==='ruler'?'pen':this.tool;}
  async mount(){
    this.root.hidden=false;
    this.root.innerHTML=`<header class="editor-head"><div class="editor-title">
      ${handles('back','Библиотека','left')}<div><h1>${esc(this.book.title)}</h1><p>${esc(this.app.library.subjectLabel(this.book.subjectId))} <span>·</span> <span id="save-status">Сохранено</span></p></div></div>
      <div class="head-buttons">${handles('pages','Страницы','grid')}${handles('sync','Синхронизировать','cloud')}${handles('versions','Версии','history')}${handles('lecture-date','Дата и номер лекции','flag')}${handles('export','Экспорт','download')}${handles('full','Полноэкранный режим','expand')}${handles('editor-settings','Настройки','settings')}</div></header>
      <div class="editor-body">
        <aside class="page-sidebar" hidden></aside>
        <div class="toolbelt"><div class="tools-main" role="toolbar" aria-label="Инструменты"></div><div id="tool-options" class="tool-options" hidden></div></div>
        <div class="page-scroll"><div class="stage-wrap"><div class="page-stage"><canvas class="canvas-paper" aria-hidden="true"></canvas><canvas class="canvas-input" aria-label="Рукописная страница"></canvas></div></div></div>
        <div class="page-status"><div class="page-navigation">${handles('prev','Предыдущая страница','left')}<span id="page-number"></span>${handles('next','Следующая страница','chevron')}${handles('new-page','Добавить страницу','plus')}</div>
        <div class="page-navigation">${handles('zoom-out','Уменьшить масштаб','square')}<button data-command="zoom-reset" id="zoom-label" title="Сбросить масштаб">100%</button>${handles('zoom-in','Увеличить масштаб','plus')}${handles('paper','Свойства страницы','paper')}</div></div>
        <div id="editor-hint" class="editor-hint" hidden></div>
      </div>`;
    this.root.className='editor';
    this.root.classList.add('toolbar-'+this.settings.toolbar);
    this.scroller=this.root.querySelector('.page-scroll');
    this.panel=this.root.querySelector('.page-sidebar');
    this.engine=new Surface(this.scroller,{
      settings:()=>this.settings,blocked:()=>this.loading||this.closing||this.replaying,
      add:(object,operation)=>this.add(object,operation),change:(objects,operation)=>this.change(objects,operation),
      turn:(delta,manual)=>this.turn(delta,manual).catch(error=>toast(error.message,true)),
      zoom:zoom=>{this.root.querySelector('#zoom-label').textContent=Math.round(zoom*100)+'%';this.rememberPosition();},
      undo:()=>this.undo(),redo:()=>this.redo(),previousTool:()=>this.choose(this.previous),
      selection:()=>this.selection,selectionChanged:()=>this.paintOptions(),edit:o=>this.objects.edit(o),
      place:p=>this.finishPlace(p),
      activate:canvas=>this.stack?.activate(canvas),
      rulerAngle:angle=>{
        const label=this.root.querySelector('[data-ruler-angle]');
        if(label)label.textContent=Math.round(angle)+'°';
      }
    });
    if(this.settings.view==='continuous'){
      this.engine.callbacks.pages=this.stack=new PageStack(this);
      await this.stack.prepare();
    }
    this.onScroll=()=>this.rememberPosition();
    this.scroller.addEventListener('scroll',this.onScroll,{passive:true});
    this.onClick=event=>{
      const button=event.target.closest('button');
      if(button)this.command(button).catch(error=>toast(error.message,true));
    };
    this.onChange=event=>{
      const input=event.target;
      if(input.dataset.exportPage){this.exportPages[input.checked?'add':'delete'](input.dataset.exportPage);return;}
      this.option(input).catch(error=>toast(error.message,true));
    };
    this.onOutside=event=>{
      if(!this.optionsOpen||event.target.closest('.tool-options,[data-tool]'))return;
      this.optionsOpen=false;this.paintOptions();
    };
    this.onKey=event=>this.key(event);
    this.onPaste=event=>{
      if(document.querySelector('#dialog').open)return;
      const files=[...(event.clipboardData?.files??[])].filter(file=>file.type.startsWith('image/'));
      if(files.length){event.preventDefault();this.objects.insertImages(files).catch(error=>toast(error.message,true));}
    };
    this.onDragOver=event=>{if(event.dataTransfer?.types.includes('Files'))event.preventDefault();};
    this.onDrop=event=>{
      const files=[...(event.dataTransfer?.files??[])];
      if(files.length){event.preventDefault();this.objects.insertImages(files).catch(error=>toast(error.message,true));}
    };
    this.root.addEventListener('dragover',this.onDragOver);
    this.root.addEventListener('drop',this.onDrop);
    this.onUnload=event=>{if(this.pending||this.failed){event.preventDefault();event.returnValue='';}};
    this.root.addEventListener('click',this.onClick);
    this.root.addEventListener('input',this.onChange);
    document.addEventListener('pointerdown',this.onOutside,true);
    document.addEventListener('keydown',this.onKey);
    document.addEventListener('paste',this.onPaste);
    window.addEventListener('beforeunload',this.onUnload);
    const saved=(await this.store.get('settings','draw-position:'+this.book.id))?.value;
    if(Object.hasOwn(TOOLS,saved?.tool))this.tool=saved.tool;
    this.paintTools();
    this.engine.zoom=saved?.zoom??1;
    await this.show(this.book.pageIds.includes(saved?.id)?saved.id:this.book.pageIds[0]);
    this.scroller.scrollBy(saved?.x??0,saved?.y??0);
    this.pagePositionReady=true;
    this.status();
  }
  destroy(){
    this.rememberPosition(true);
    this.stack?.destroy();
    this.scroller?.removeEventListener('scroll',this.onScroll);
    this.engine?.destroy();this.media.destroy();
    clearTimeout(this.thumbnailTimer);
    this.root.removeEventListener('click',this.onClick);
    this.root.removeEventListener('input',this.onChange);
    this.root.removeEventListener('dragover',this.onDragOver);
    this.root.removeEventListener('drop',this.onDrop);
    document.removeEventListener('pointerdown',this.onOutside,true);
    this.audio?.close().catch(()=>{});
    document.removeEventListener('keydown',this.onKey);
    document.removeEventListener('paste',this.onPaste);
    window.removeEventListener('beforeunload',this.onUnload);
    this.root.hidden=true;this.root.innerHTML='';
  }
  async show(id,focus){
    if(this.loading||this.closing||!id)return;
    this.loading=true;this.hint('');this.placement=null;this.engine.tool=this.surfaceTool;this.optionsOpen=false;
    try{
      if(this.stack){
        await this.stack.show(id,focus,true);
        this.root.querySelector('#zoom-label').textContent=Math.round(this.engine.zoom*100)+'%';
        this.paintOptions();
        if(!this.panel.hidden)this.paintPages();
        this.rememberPosition();
        return;
      }
      const page=this.paperDrafts.get(id)??await this.store.get('pages',id);
      if(!page)throw new Error('Страница не найдена.');
      const objects=this.drafts.get(id)??sorted(await this.store.by('objects','pageId',id));
      this.page=page;
      this.engine.set(page,objects,{images:new Map(),flags:this.settings.flags});
      this.root.querySelector('#zoom-label').textContent=Math.round(this.engine.zoom*100)+'%';
      this.updatePageStatus();
      if(focus){this.engine.highlight(focus.x,focus.y);this.engine.selected.add(focus.id);}
      const options=await this.media.page(page,objects);
      this.engine.options={...options,flags:this.settings.flags};this.engine.redraw();
      this.paintOptions();
      if(!this.panel.hidden)this.paintPages();
      this.rememberPosition();
    }finally{this.loading=false;}
  }
  report(error){toast(error.message,true);}
  viewport(){
    const viewport=this.stack?.viewEntry();
    return {id:viewport?.page.id??this.page.id,zoom:this.engine.zoom,x:this.scroller.scrollLeft,y:this.scroller.scrollTop-(viewport?.top??0),tool:this.tool};
  }
  rememberPosition(immediately=false){
    if(!this.pagePositionReady||!this.page)return;
    clearTimeout(this.positionTimer);
    const value=this.viewport();
    const save=()=>this.store.put('settings',{id:'draw-position:'+this.book.id,value}).catch(()=>{});
    if(immediately)return save();else this.positionTimer=setTimeout(save,220);
  }
  status(){
    const el=this.root.querySelector('#save-status');
    if(!el)return;
    el.textContent=this.failed?'Ошибка сохранения':this.pending?'Сохранение…':(!navigator.onLine||this.app.online===false)?'Офлайн':
      this.app.sync?.running?'Синхронизация…':this.app.sync?.lastError?'Ошибка синхронизации':'Сохранено';
    el.classList.toggle('failed',Boolean(this.failed));
    this.root.querySelectorAll('[data-online-only]').forEach(button=>{button.hidden=!navigator.onLine||!this.app.online;});
  }
  updatePageStatus(){
    const i=this.book.pageIds.indexOf(this.page.id);
    this.root.querySelector('#page-number').textContent=`Страница ${i+1} / ${this.book.pageIds.length}`;
    this.root.querySelector('[data-command=prev]').disabled=i<=0;
    this.root.querySelector('[data-command=next]').disabled=i>=this.book.pageIds.length-1;
  }
  transaction(operation,changes,pageId,track=true){
    if(!changes.length)return;
    if(track){this.undoStack.push({operation,changes,pageId});this.redoStack.length=0;}
    if(this.undoStack.length>140)this.undoStack.shift();
    const revision=this.book.revision;
    const patch=Object.fromEntries(changes.filter(c=>c.store==='book').map(c=>[c.id,c.after]));
    this.book={...this.book,...patch,revision:revision+1,updated:now()};
    this.pending++;this.status();
    const revisions=new Map();
    const affected=[pageId,...changes.flatMap(c=>c.store==='pages'?[c.id]:c.store==='objects'?[(c.after??c.before)?.pageId]:[])];
    for(const id of new Set(affected.filter(Boolean)))revisions.set(id,[this.drafts.get(id),this.paperDrafts.get(id)]);
    this.queue=this.queue.then(async()=>{
      if(this.failed)return;
      try{
        await this.store.apply(this.book.id,revision,operation,changes,{pageId:pageId??null});
        for(const [id,[objects,page]] of revisions){
          if(this.drafts.get(id)===objects)this.drafts.delete(id);
          if(this.paperDrafts.get(id)===page)this.paperDrafts.delete(id);
        }
        this.app.sync?.schedule();
      }catch(error){
        this.failed=error;
        toast(error.message,true);
        this.hint('Сохранение прервано. Экспортируйте рабочую копию.', 'rescue','Скачать .draw');
      }
    }).finally(()=>{this.pending--;this.status();});
  }
  async bundle(){
    await this.queue;
    const bundle=await this.store.bundle(this.book.id);
    if(!this.failed)return bundle;
    const pages=new Map(bundle.pages.map(page=>[page.id,page]));
    for(const [id,page] of this.paperDrafts)pages.set(id,page);
    const allowed=new Set(this.book.pageIds);
    const objects=bundle.objects.filter(o=>allowed.has(o.pageId)&&!this.drafts.has(o.pageId));
    for(const [id,list] of this.drafts)if(allowed.has(id))objects.push(...list);
    return {...bundle,book:this.book,pages:this.book.pageIds.map(id=>pages.get(id)),objects,journal:[]};
  }
  add(object,operation){
    if(!this.page)return;
    const full=this.engine.attach(object), list=[...this.engine.objects, full];
    this.change(list,operation,[full]);
  }
  async addSpanning(object,chunks){
    this.loading=true;
    try{
      const lists=new Map(),changes=[],linked=uuid();
      for(const {entry,points} of chunks){
        const id=entry.page.id;
        if(!lists.has(id))lists.set(id,[...(id===this.page.id?this.engine.objects:this.drafts.get(id)??entry.objects??await this.store.by('objects','pageId',id))]);
        const list=lists.get(id),order=Math.max(Date.now(),(list.at(-1)?.order??0)+1);
        const part={...object,id:uuid(),bookId:this.book.id,pageId:id,linked,points,order};
        list.push(part);
        changes.push({store:'objects',id:part.id,before:null,after:part});
      }
      for(const [id,list] of lists){
        this.drafts.set(id,list);
        const entry=this.stack.entries.get(id);
        entry.objects=list;
        if(id===this.page.id)this.engine.setObjects(list);
        else this.stack.paint(entry,true);
      }
      this.transaction(object.type==='shape'?'Фигура':object.tool==='marker'?'Выделение маркером':'Рукописный штрих',changes,this.page.id);
      this.paintOptions(true);
    }finally{this.loading=false;}
  }
  replace(object,operation){this.change(this.engine.objects.map(current=>current.id===object.id?object:current),operation);}
  change(objects,operation,incremental){
    const changes=incremental?incremental.map(o=>({store:'objects',id:o.id,before:null,after:o})):diff('objects',this.engine.objects,objects);
    if(!changes.length)return;
    this.drafts.set(this.page.id,objects);
    this.engine.setObjects(objects,incremental);
    if(this.stack?.active)this.stack.active.objects=objects;
    this.transaction(operation,changes,this.page.id);
    this.paintOptions(true);
    if(!this.panel.hidden){
      clearTimeout(this.thumbnailTimer);
      this.thumbnailTimer=setTimeout(()=>{
        const active=this.panel.querySelector('.thumb.active');
        if(active)this.thumbnail(active).catch(()=>{});
      },200);
    }
  }
  async replay(event,changes,label){
    await this.queue;
    if(this.failed)return;
    const byPage=new Map();
    for(const c of changes){
      if(c.store==='pages'&&c.after)this.paperDrafts.set(c.id,c.after);
      if(c.store==='objects'){
        const id=(c.after??c.before).pageId;
        if(!byPage.has(id))byPage.set(id,new Map((id===this.page.id?this.engine.objects:await this.store.by('objects','pageId',id)).map(o=>[o.id,o])));
        if(c.after)byPage.get(id).set(c.id,c.after);else byPage.get(id).delete(c.id);
      }
    }
    for(const [id,list] of byPage)this.drafts.set(id,sorted([...list.values()]));
    if(this.stack)for(const [id] of byPage){
      const entry=this.stack.entries.get(id);
      if(entry){entry.objects=this.drafts.get(id);this.stack.paint(entry,true);}
    }
    this.transaction(label+event.operation,changes,event.pageId,false);
    const position=this.viewport();
    const target=this.book.pageIds.includes(position.id)?position.id:this.book.pageIds[0];
    if(changes.some(c=>c.store!=='objects')){
      await this.show(target);
      this.scroller.scrollBy(position.x,position.y);
    }else{
      if(byPage.has(this.page.id)){
        const objects=this.drafts.get(this.page.id);
        this.engine.options={...await this.media.page(this.page,objects),flags:this.settings.flags};
        this.engine.setObjects(objects);
      }
      if(this.stack)for(const [id] of byPage){
        const entry=this.stack.entries.get(id);
        if(entry?.stage)await this.stack.load(entry,true);
      }
    }
    this.updatePageStatus();this.paintOptions(true);
  }
  undo(){
    if(this.replaying||!this.undoStack.length)return;
    const event=this.undoStack.pop();this.redoStack.push(event);
    this.replaying=true;this.undoButtons();
    this.replay(event,inverse(event.changes),'Отмена: ').catch(error=>toast(error.message,true)).finally(()=>{this.replaying=false;this.undoButtons();});
  }
  redo(){
    if(this.replaying||!this.redoStack.length)return;
    const event=this.redoStack.pop();this.undoStack.push(event);
    this.replaying=true;this.undoButtons();
    this.replay(event,event.changes,'Повтор: ').catch(error=>toast(error.message,true)).finally(()=>{this.replaying=false;this.undoButtons();});
  }
  async asset(blob,name) {
    const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
    const sha256=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
    const id=blob.type===GLYPH_ASSET_TYPE?await stableId(this.book.id+':glyphs:'+sha256):uuid();
    const match=[...this.media.attachments.values()].find(item=>(item.id===id||item.sha256===sha256)&&item.blob.size===blob.size&&item.blob.type===blob.type);
    if(match)return match;
    const item={id,bookId:this.book.id,blob,name:name.slice(0,255),sha256};
    await this.store.put('attachments',item);this.media.attachments.set(item.id,item);return item;
  }
  async turn(delta,manual=true){
    if(this.loading||!this.page)return;
    const i=this.book.pageIds.indexOf(this.page.id),next=this.book.pageIds[i+delta];
    if(next){this.edgeIntent=null;await this.show(next);return;}
    if(delta>0&&!manual&&performance.now()-(this.addedAt??-5000)>1400){this.addedAt=performance.now();await this.newPage();}
  }
  async newPage(show=true){
    const prev=this.page;
    const page=makePage(this.book.id,{paper:this.book.paper??prev.paper});
    this.paperDrafts.set(page.id,page);
    const order=[...this.book.pageIds,page.id];
    this.transaction('Добавление страницы',[{store:'pages',id:page.id,before:null,after:page},{store:'book',id:'pageIds',before:this.book.pageIds,after:order}],page.id);
    if(this.stack){await this.stack.get(page.id);this.stack.layout(this.engine.zoom);this.updatePageStatus();}
    if(show)await this.show(page.id);
  }
  async pageMenu(){
    const page=this.page;
    const d=dialog('Страница '+(this.book.pageIds.indexOf(page.id)+1),actions([
      ['props','Тип бумаги',icon('paper')],['duplicate','Копировать страницу',icon('copy')],
      ['move','Переместить страницу',icon('move')],['pdf','Добавить страницы из PDF',icon('upload')],
      ['delete','Удалить страницу',icon('trash'),'remove']
    ]));
    d.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>{
      d.close();this.pageAction(b.dataset.action,page).catch(error=>toast(error.message,true));
    });
  }
  async pageAction(action,page){
    if(action==='props'){
      dialog('Свойства бумаги',`<p>${page.width} × ${page.height} пкс${page.pdf?' · оригинальная страница PDF':''}</p>`+
        select('Тип бумаги','paper',PAPER,page.paper),data=>{
        if(page.pdf)throw new Error('Фон этой страницы — оригинальный PDF.');
        const after={...page,paper:data.get('paper')};
        this.paperDrafts.set(page.id,after);this.page=after;this.engine.page=after;this.engine.redraw();
        if(this.stack?.active)this.stack.active.page=after;
        this.transaction('Настройки бумаги',[{store:'pages',id:page.id,before:page,after}],page.id);
      });
    }else if(action==='pdf'){
      pickFile('.pdf,application/pdf',async file=>{
        const bundle=await fromPDF(file),indices=this.book.pageIds;
        for(const item of bundle.attachments){
          const attachment={...item,bookId:this.book.id};
          await this.store.put('attachments',attachment);this.media.attachments.set(attachment.id,attachment);
        }
        const pages=bundle.pages.map(item=>({...item,bookId:this.book.id}));
        const changes=pages.map(item=>{this.paperDrafts.set(item.id,item);return {store:'pages',id:item.id,before:null,after:item};});
        changes.push({store:'book',id:'pageIds',before:indices,after:[...indices,...pages.map(p=>p.id)]});
        this.transaction('Импорт страниц PDF',changes,pages[0].id);await this.show(pages[0].id);
      });
    }else if(action==='duplicate'){
      const copy={...page,id:uuid()},objects=this.engine.objects.map(o=>({...o,id:uuid(),pageId:copy.id}));
      const ids=[...this.book.pageIds],idx=ids.indexOf(page.id);ids.splice(idx+1,0,copy.id);
      this.drafts.set(copy.id,objects);this.paperDrafts.set(copy.id,copy);
      this.transaction('Копирование страницы',[{store:'pages',id:copy.id,before:null,after:copy},...diff('objects',[],objects),{store:'book',id:'pageIds',before:this.book.pageIds,after:ids}],copy.id);
      await this.show(copy.id);
    }else if(action==='move'){
      dialog('Переместить страницу',num('Новый номер','index',this.book.pageIds.indexOf(page.id)+1,1,this.book.pageIds.length),data=>{
        const ids=this.book.pageIds.filter(id=>id!==page.id);
        ids.splice(+data.get('index')-1,0,page.id);
        this.transaction('Перемещение страницы',[{store:'book',id:'pageIds',before:this.book.pageIds,after:ids}],page.id);
        this.updatePageStatus();if(!this.panel.hidden)this.paintPages();
        this.stack?.layout(this.engine.zoom);
      },'Переместить');
    }else if(action==='delete'){
      if(this.book.pageIds.length===1)throw new Error('В тетради должна остаться хотя бы одна страница.');
      confirmAction('Удалить страницу?','Страницу можно вернуть через отмену или историю.',async()=>{
        const ids=this.book.pageIds.filter(id=>id!==page.id),index=this.book.pageIds.indexOf(page.id);
        this.transaction('Удаление страницы',[...diff('objects',this.engine.objects,[]),{store:'pages',id:page.id,before:page,after:null},{store:'book',id:'pageIds',before:this.book.pageIds,after:ids}],page.id);
        await this.show(ids[Math.min(index,ids.length-1)]);
      });
    }
  }
  paintPages(){
    this.thumbnailObserver?.disconnect();
    this.panel.innerHTML=`<div class="pages-head"><strong>Страницы</strong>${handles('new-page','Добавить страницу','plus')}</div><div class="page-thumbs">${this.book.pageIds.map((id,i)=>`<div class="thumb-selection"><button type="button" data-jump="${id}" class="thumb ${this.page.id===id?'active':''}"><span class="thumb-preview" aria-hidden="true"></span><span>${i+1}</span></button><label><input type="checkbox" data-export-page="${id}" ${this.exportPages.has(id)?"checked":""}> В экспорт</label></div>`).join('')}</div>`;
    const active=this.panel.querySelector('.thumb.active');active?.scrollIntoView({block:'nearest'});
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const el=entry.target;el.dataset.visible=String(entry.isIntersecting);
        if(entry.isIntersecting)this.thumbnail(el).catch(()=>{});
        else el.querySelector('canvas')?.remove();
      }
    },{root:this.panel.querySelector('.page-thumbs'),rootMargin:'60px'});
    this.thumbnailObserver=observer;
    this.panel.querySelectorAll('.thumb').forEach(el=>observer.observe(el));
  }
  async thumbnail(el){
    const id=el.dataset.jump, page=this.paperDrafts.get(id)??await this.store.get('pages',id);
    if(!page||!el.isConnected||el.dataset.visible!=='true')return;
    const objects=id===this.page.id?this.engine.objects:this.drafts.get(id)??sorted(await this.store.by('objects','pageId',id));
    if(el.dataset.visible!=='true')return;
    const c=el.querySelector('canvas')??el.querySelector('.thumb-preview').appendChild(document.createElement('canvas'));
    const ratio=Math.min(96/page.width,102/page.height);
    c.width=Math.round(page.width*ratio);c.height=Math.round(page.height*ratio);
    const ctx=c.getContext('2d');ctx.scale(ratio,ratio);
    const opts=id===this.page.id?this.engine.options:{
      ...await this.media.page(page,objects,220),flags:this.settings.flags,
    };
    if(el.dataset.visible==='true')canvasPage(ctx,page,objects,opts);
  }
  async flags(){
    await this.queue;
    if(this.failed)return orderedFlags(this.book.pageIds,(await this.bundle()).objects.filter(o=>o.type==='flag'));
    return orderedFlags(this.book.pageIds,await this.store.by('objects','bookType',[this.book.id,'flag']));
  }
  paintTools(){
    const w=this.root.querySelector('.tools-main');
    const focused=w.contains(document.activeElement)?document.activeElement.dataset.tool:null;
    w.innerHTML=this.settings.toolOrder.map(key=>{
      const active=this.tool===key;
      const popup=contextualTools.has(key)?`aria-controls="tool-options" aria-expanded="${active&&this.optionsOpen}"`:'aria-haspopup="dialog"';
      const title=TOOLS[key]+(active?' · настройки':'');
      return `<button type="button" class="tool ${active?'active':''}" data-tool="${key}" title="${esc(title)}" aria-label="${esc(TOOLS[key])}" aria-pressed="${active}" ${popup}>${icon(key)}</button>`;
    }).join('')+
      `<span class="tool-separator"></span>${handles('undo','Отменить','undo')}${handles('redo','Повторить','redo')}`;
    if(focused)w.querySelector(`[data-tool="${focused}"]`)?.focus({preventScroll:true});
    this.paintOptions();
  }
  undoButtons(){
    for(const [key,stack] of [['undo',this.undoStack],['redo',this.redoStack]]){
      const b=this.root.querySelector('[data-command='+key+']');
      if(b)b.disabled=!stack.length||this.replaying||Boolean(this.failed);
    }
  }
  paintOptions(onlyState=false){
    this.undoButtons();
    if(onlyState&&this.tool!=='lasso')return;
    const container=this.root.querySelector('.tool-options');if(!container)return;
    const s=this.settings,t=this.tool;
    if(contextualTools.has(t))this.root.querySelector(`[data-tool="${t}"]`)?.setAttribute('aria-expanded',String(this.optionsOpen));
    if(!this.optionsOpen){container.hidden=true;container.replaceChildren();return;}
    let html='';
    if(['pen','marker','shape'].includes(t))html=this.inkSettings();
    else if(t==='eraser'){
      html=select('Режим','eraser.kind',{object:'Объектный',partial:'Частичный'},s.eraser.kind)+
        `<label class="quick-setting">Размер <input aria-label="Размер ластика" type="range" name="eraser.width" min="4" max="150" value="${s.eraser.width}"></label>`;
    }else if(t==='lasso'){
      const n=this.engine.selected.size;
      html=select('Выделение','lasso-mode',{rect:'Прямоугольное',free:'Произвольное'},this.selection.mode)+
        `<button type="button" class="secondary compact" data-command="filters">Фильтры</button>${n?`<span class="ribbon-label">Выбрано: ${n}</span>`:''}`+
        handles('copy','Копировать','copy',n?'':'disabled')+handles('paste','Вставить','paper',this.app.clipboard?'':'disabled')+
        handles('transform','Размер и поворот','move',n?'':'disabled')+handles('delete-selection','Удалить выделенное','trash',n?'':'disabled');
      const selected=this.engine.objects.filter(o=>this.engine.selected.has(o.id));
      if(selected.length===1&&!['stroke','shape'].includes(selected[0].type))html+=handles('edit-selection','Редактировать объект','settings');
    }else if(t==='ruler'){
      html=`<label class="quick-setting">Угол <input type="range" min="0" max="360" value="${this.engine.ruler.angle}" name="ruler-angle"></label><span class="ribbon-label" data-ruler-angle>${Math.round(this.engine.ruler.angle)}°</span>
        <button class="secondary compact" type="button" data-command="toggle-ruler">${this.engine.ruler.visible?'Скрыть':'Показать'} линейку</button>`;
    }
    container.innerHTML=html;
    container.hidden=!html;
  }
  choose(tool){
    this.placement=null;this.optionsOpen=false;this.hint('');
    if(this.tool!==tool){this.previous=this.tool;this.tool=tool;try{navigator.vibrate?.(8);}catch{}}
    this.engine.tool=this.surfaceTool;
    this.engine.selected.clear();this.engine.invalidate();this.paintTools();this.rememberPosition(true);
  }
  hint(text,action,label){
    const el=this.root.querySelector('#editor-hint');
    if(!el)return;
    el.hidden=!text;
    el.innerHTML=text?`<span>${esc(text)}</span>${action?`<button type="button" class="secondary compact" data-command="${action}">${esc(label)}</button>`:''}`:'';
  }
  placeNext(callback,message='Коснитесь страницы, чтобы расположить объект'){
    this.placement=callback;this.engine.tool='place';this.hint(message,'cancel-place','Отмена');
  }
  finishPlace(p){
    const callback=this.placement;
    this.placement=null;this.engine.tool=this.surfaceTool;
    this.hint('');
    if(callback)Promise.resolve(callback(p)).catch(error=>toast(error.message,true));
  }
  inkSettings(){
    const t=this.tool,s=this.settings[t];
    const type=t==='pen'?select('Тип пера','pen.kind',penKinds,s.kind):
      t==='marker'?select('Режим','marker.kind',{vector:'Векторный',realistic:'Реалистичный'},s.kind):'';
    const palette=t==='shape'?'<div class="shape-palette" role="group" aria-label="Фигуры">'+Object.entries(shapes).map(([key,[label,path]])=>
      `<button type="button" class="icon-button" data-shape="${key}" title="${label}" aria-label="${label}" aria-pressed="${key===s.kind}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="${path}"/></svg></button>`).join('')+'</div>':'';
    const recent=this.settings.recentColors.map(value=>'<button type="button" class="color-swatch" data-ink-color="'+value+'" aria-label="Цвет '+value+'" style="--sample:'+value+'"></button>').join('');
    const colors=recent?'<div class="recent-ink" role="group" aria-label="Недавние цвета">'+recent+'</div>':'';
    return palette+`<div class="ink-fields">${type}${color('Цвет',t+'.color',s.color)}
      ${num('Толщина',t+'.width',s.width,1,t==='marker'?100:40)}
      ${num('Непрозрачность, %',t+'.opacity',Math.round(s.opacity*100),5,100)}
      ${select('Стабилизация',t+'.stabilize',{0:'Базовая',1:'Мягкая',2:'Средняя',3:'Высокая'},s.stabilize)}</div>`+colors;
  }
  async option(el){
    if(!el.name||this.loading)return;
    if(el.name==='lasso-mode'){this.selection.mode=el.value;return;}
    if(el.name==='ruler-angle'){this.engine.rotateRuler(+el.value);return;}
    const [key,attr]=el.name.split('.');
    if(!attr)return;
    if(!el.validity.valid)return;
    const value=attr==='opacity'?+el.value/100:['width','stabilize'].includes(attr)?+el.value:el.value;
    const patch={[key]:{...this.settings[key],[attr]:value}};
    if(key==='pen'){
      if(attr==='kind'){
        if(!Object.hasOwn(penKinds,value))return;
        patch.pen={...this.settings.pens[value]};
      }
      patch.pens={...this.settings.pens,[patch.pen.kind]:patch.pen};
    }
    if(attr==='color'&&/^#[0-9a-f]{6}$/i.test(value)){
      patch.recentColors=[...new Set([value.toLowerCase(),...this.settings.recentColors])].slice(0,8);
    }
    const saving=this.app.set(patch);
    if(attr==='kind'||attr==='color'&&el.type!=='color')this.paintOptions();
    await saving;
  }
  copy(){
    const list=this.engine.objects.filter(o=>this.engine.selected.has(o.id));
    if(!list.length)return;
    const ids=new Set(list.flatMap(o=>[o.attachment,o.fontAttachment]).filter(Boolean));
    this.app.clipboard={objects:structuredClone(list),assets:[...ids].map(id=>this.media.attachments.get(id)).filter(Boolean),bookId:this.book.id};
    this.paintOptions();toast('Выделение скопировано.');
  }
  paste(){
    const data=this.app.clipboard;
    if(!data)return;
    this.placeNext(async p=>{
      const target=this.page.id, assets=new Map();
      for(const asset of data.assets){
        const item=data.bookId===this.book.id?asset:await this.asset(asset.blob,asset.name);
        assets.set(asset.id,item.id);
      }
      if(this.page?.id!==target)return;
      const b=box(data.objects.flatMap(o=>{const a=bounds(o);return [[a.minX,a.minY],[a.maxX,a.maxY]];})),dx=p[0]-b.minX,dy=p[1]-b.minY;
      const order=Math.max(Date.now(),(this.engine.objects.at(-1)?.order??0)+1);
      const list=data.objects.map((o,i)=>{
        const object={...o,id:uuid(),bookId:this.book.id,pageId:target,order:order+i};
        if(o.attachment)object.attachment=assets.get(o.attachment)??o.attachment;
        if(o.fontAttachment)object.fontAttachment=assets.get(o.fontAttachment)??o.fontAttachment;
        if(o.type==='flag'){object.x+=dx;object.y+=dy;}
        else {object.matrix=[...(o.matrix??[1,0,0,1,0,0])];object.matrix[4]+=dx;object.matrix[5]+=dy;}
        return object;
      });
      const options=await this.media.page(this.page,[...this.engine.objects,...list]);
      this.engine.options={...options,flags:this.settings.flags};
      this.change([...this.engine.objects,...list],'Вставка выделения',list);
    },'Выберите место для вставки');
  }
  deleteSelection(){
    if(!this.engine.selected.size)return;
    const filtered=this.engine.objects.filter(o=>!this.engine.selected.has(o.id));
    this.engine.selected.clear();this.change(filtered,'Удаление выделения');
  }
  filters(){
    dialog('Фильтры выделения',Object.entries(filterNames).map(([key,label])=>check(label,key,this.selection.filters.has(key))).join(''),data=>{
      this.selection.filters=new Set([...data.keys()]);
    },'Применить');
  }
  async command(button){
    if(this.closing)return;
    if(button.dataset.jump){await this.show(button.dataset.jump);return;}
    if((this.loading||this.replaying)&&button.dataset.command!=='back')return;
    const d=button.dataset;
    if(d.inkColor){await this.option({name:this.tool+'.color',value:d.inkColor,validity:{valid:true}});return;}
    if(d.shape){
      await this.app.set({shape:{...this.settings.shape,kind:d.shape}});
      this.paintOptions();
      return;
    }
    if(d.tool){
      const t=d.tool;
      if(t==='flag'){
        if(t!==this.tool){this.choose(t);return;}
        const palette=dialog('Флажки',`<p>Перетащите флажок на страницу или выберите категорию.</p><div class="action-list">${Object.entries(CATEGORIES).map(([key,cat])=>`<button type="button" data-flag-choice="${key}"><span style="color:${this.settings.flags[key]}">${icon('flag')}</span>${cat.label}</button>`).join('')}</div><button type="button" class="secondary" id="custom-flag">Флажок с названием и датой</button>`);
        palette.querySelector('#custom-flag').onclick=()=>this.objects.flag();
        palette.querySelectorAll('[data-flag-choice]').forEach(b=>{
          const add=p=>this.add({type:'flag',category:b.dataset.flagChoice,title:'',date:localDay()+'T12:00:00.000Z',x:p[0],y:p[1],w:144,h:34},'Новый раздел');
          b.onclick=()=>{palette.close();this.placeNext(add);};
          b.onpointerdown=e=>{
            const origin=[e.clientX,e.clientY];b.setPointerCapture(e.pointerId);
            b.onpointerup=u=>{
              b.onpointerup=null;
              const r=this.engine.overlay.getBoundingClientRect();
              if(distance(origin,[u.clientX,u.clientY])>9&&u.clientX>=r.left&&u.clientX<=r.right&&u.clientY>=r.top&&u.clientY<=r.bottom){palette.close();add(this.engine.point(u));}
            };
          };
        });
        return;
      }
      if(t==='image'||t==='text'){
        if(t!==this.tool){this.choose(t);return;}
        if(t==='image')await this.objects.image();
        else{
          const menu=dialog('Вставить',actions([['text','Рукописный текст',icon('text')],['table','Таблица',icon('table')]]));
          menu.querySelectorAll('[data-action]').forEach(item=>item.onclick=()=>{
            menu.close();this.objects[item.dataset.action]().catch(error=>toast(error.message,true));
          });
        }
        return;
      }
      if(t===this.tool){
        this.optionsOpen=!this.optionsOpen;this.paintOptions();
        return;
      }
      this.choose(t);
      if(t==='ruler'){this.engine.ruler.visible=true;this.engine.invalidate();this.paintOptions();}
      return;
    }
    const key=d.command;
    if(key==='sync'){await this.app.sync.syncNow();return;}
    if(!key)return;
    if(key==='back'||key==='editor-settings'){await this.leave(key==='editor-settings');return;}
    if(key==='prev'||key==='next'){await this.turn(key==='next'?1:-1);return;}
    if(key==='new-page'){await this.newPage();return;}
    if(key==='pages'){this.panel.hidden=!this.panel.hidden;if(!this.panel.hidden)this.paintPages();else this.thumbnailObserver?.disconnect();return;}
    if(key==='paper'){await this.pageMenu();return;}
    if(key==='lecture-date'){await this.objects.lectureDate();return;}
    if(key==='export'){this.app.library.exportDialog(this.book,this.page.id,await this.flags(),()=>this.bundle(),this.exportPages);return;}
    if(key==='rescue'){saveFile(await toArchive(await this.bundle()),fileName(this.book.title)+'-копия.draw');return;}
    if(key==='versions'){
      await this.queue;
      await this.app.library.versions(this.book.id,async()=>{
        this.book=await this.store.get('notebooks',this.book.id);this.undoStack=[];this.redoStack=[];this.drafts.clear();this.paperDrafts.clear();
        await this.show(this.book.pageIds.includes(this.page.id)?this.page.id:this.book.pageIds[0]);this.updatePageStatus();
      });
      return;
    }
    if(key==='undo'||key==='redo'||key==='copy'||key==='paste'||key==='filters'){this[key]();return;}
    if(key==='delete-selection'){this.deleteSelection();return;}
    if(key==='edit-selection'){const object=this.engine.objects.find(o=>this.engine.selected.has(o.id));if(object)this.objects.edit(object);return;}
    if(key==='transform'){
      dialog('Преобразование',row(num('Масштаб, %','zoom',100,10,400),num('Поворот, °','rotation',0,-360,360),num('По X, пкс','x',0,-4000,4000),num('По Y, пкс','y',0,-4000,4000)),data=>{
        this.engine.transformSelection(+data.get('zoom')/100,+data.get('rotation'),+data.get('x'),+data.get('y'));
      },'Применить');
      return;
    }
    if(key==='toggle-ruler'){this.engine.ruler.visible=!this.engine.ruler.visible;this.engine.invalidate();this.paintOptions();return;}
    if(key==='cancel-place'){this.placement=null;this.engine.tool=this.surfaceTool;this.hint('');return;}
    if(key.startsWith('zoom-')){
      const r=this.scroller.getBoundingClientRect(), factor=key==='zoom-reset'?1/this.engine.zoom:key==='zoom-in'?1.2:1/1.2;
      this.engine.zoomAt(factor,r.left+r.width/2,r.top+r.height/2);return;
    }
    if(key==='full'){
      if(document.fullscreenElement){await document.exitFullscreen();return;}
      if(this.settings.fullscreen==='browser'&&this.root.requestFullscreen){
        try {await this.root.requestFullscreen();return;}catch{}
      }
      this.root.classList.toggle('focus-mode');
    }
  }
  async leave(settings){
    if(this.closing)return;
    this.closing=true;
    await this.queue;
    if(this.failed){
      this.closing=false;
      confirmAction('Закрыть рабочую копию?','В хранилище осталась последняя сохранённая версия. Текущие изменения можно сохранить кнопкой «Скачать .draw».',()=>this.app.close(settings),'Закрыть без сохранения');
      return;
    }
    if(settings&&navigator.onLine&&this.app.online){
      await this.rememberPosition(true);
      location.assign('/settings?drawReturn='+encodeURIComponent(this.book.id));
      return;
    }
    await this.app.close(settings);
  }
  key(event){
    if(document.querySelector('#dialog').open||event.target.closest?.('input,textarea,select'))return;
    if(event.key==='Escape'&&this.placement){this.placement=null;this.engine.tool=this.surfaceTool;this.hint('');return;}
    if(event.key==='Escape'&&this.optionsOpen){this.optionsOpen=false;this.paintOptions();return;}
    const ctrl=event.ctrlKey||event.metaKey,key=event.key.toLowerCase();
    if(ctrl&&key==='z'){event.preventDefault();if(event.shiftKey)this.redo();else this.undo();}
    if(ctrl&&key==='y'){event.preventDefault();this.redo();}
    if(ctrl&&key==='c'&&this.engine.selected.size){event.preventDefault();this.copy();}
    if(ctrl&&key==='v'&&this.app.clipboard){event.preventDefault();this.paste();}
    if(key==='delete')this.deleteSelection();
    if(key==='pageup'||key==='pagedown'){event.preventDefault();this.turn(key==='pagedown'?1:-1).catch(error=>toast(error.message,true));}
  }
}

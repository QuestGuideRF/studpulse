import {api} from '../../../js/api.js?v=111';
import { CATEGORIES, localDay } from '../core/model.js?v=114';
import { about, multiply } from '../engine/geometry.js?v=114';
import { HANDWRITING_FONTS } from '../engine/handwriting.js?v=115';
import { checkWritingGlyphs, placeWriting } from '../engine/writing.js?v=115';
import { readWritingDocument } from '../export/files.js?v=115';
import { dialog, esc, pickFile, toast } from './dom.js?v=114';
import { check, color, field, input, num, row, select, textarea } from './fields.js?v=114';
import { handwriting } from './handwriting.js?v=115';

function editedRuns(source,value,lines=[]){
  if(!source||!lines.length)return [{text:value}];
  const runs=[];
  let offset=0;
  for(const line of lines)for(const run of line){
    const index=source.indexOf(run.text,offset);
    if(index<0)continue;
    if(index>offset)runs.push({offset,text:source.slice(offset,index)});
    runs.push({...run,offset:index});
    offset=index+run.text.length;
  }
  if(offset<source.length)runs.push({offset,text:source.slice(offset)});
  let prefix=0,suffix=0;
  while(prefix<source.length&&prefix<value.length&&source[prefix]===value[prefix])prefix++;
  while(suffix<source.length-prefix&&suffix<value.length-prefix&&source.at(-suffix-1)===value.at(-suffix-1))suffix++;
  const range=(from,to)=>runs.flatMap(({offset,text,bold,underline})=>{
    const start=Math.max(0,from-offset),end=Math.min(text.length,to-offset);
    return end>start?[{text:text.slice(start,end),bold,underline}]:[];
  });
  const changed=value.slice(prefix,value.length-suffix);
  const inherit=runs.find(run=>run.offset+run.text.length>prefix)??runs.at(-1);
  return [...range(0,prefix),...(changed?[{text:changed,bold:inherit?.bold,underline:inherit?.underline}]:[]),
    ...range(source.length-suffix,source.length)];
}

export class ObjectTools {
  constructor(editor){this.e=editor;}
  place(object,operation,existing){
    if(existing){this.e.replace({...existing,...object},operation);return;}
    this.e.placeNext(p=>this.e.add({...object,x:p[0],y:p[1]},operation));
  }
  flag(existing) {
    const e=this.e;
    const d=dialog(existing?'Настройки флажка':'Новый флажок',
      select('Категория','category',Object.fromEntries(Object.entries(CATEGORIES).map(([key,v])=>[key,v.label])),existing?.category??'lecture')+
      input('Название раздела','title',existing?.title??'','maxlength="120" placeholder="Название категории по умолчанию"')+
      input('Дата','date',existing?.date.slice(0,10)??localDay(),'type="date" required'),
      values=>{
        const data={type:'flag',category:values.get('category'),title:String(values.get('title')).trim(),
          date:new Date(values.get('date')+'T12:00:00Z').toISOString(),w:215,h:34};
        if(existing)e.replace({...existing,...data},'Изменение флажка');
        else this.place(data,'Новый раздел');
      },existing?'Сохранить':'Выбрать место',existing?'<button type="button" class="danger" id="delete-flag">Удалить</button>':'');
    const remove=d.querySelector('#delete-flag');
    if(remove)remove.onclick=()=>{e.change(e.engine.objects.filter(o=>o.id!==existing.id),'Удаление флажка');d.close();};
  }
  image(existing) {
    if(!existing){pickFile('image/*,.heic,.heif,.tif,.tiff',files=>this.insertImages(files),true);return;}
    const [left,top,wide,tall]=existing.crop??[0,0,1,1];
    dialog('Изображение',row(num('Ширина','w',Math.round(existing.w),20,4000),num('Высота','h',Math.round(existing.h),20,4000),num('Поворот, °','angle',0,-360,360))+
      row(num('Слева, %','left',Math.round(left*100),0,90),num('Сверху, %','top',Math.round(top*100),0,90),
        num('Ширина фрагмента, %','wide',Math.round(wide*100),5,100),num('Высота фрагмента, %','tall',Math.round(tall*100),5,100)),data=>{
      const crop=['left','top','wide','tall'].map(key=>+data.get(key)/100);
      if(crop[0]+crop[2]>1.00001||crop[1]+crop[3]>1.00001)throw new Error('Обрезка выходит за границы изображения.');
      const w=+data.get('w'),h=+data.get('h');
      const matrix=multiply(existing.matrix??[1,0,0,1,0,0],about(existing.x+w/2,existing.y+h/2,1,+data.get('angle')));
      this.e.replace({...existing,w,h,crop,matrix},'Настройки изображения');
    });
  }
  async insertImages(files,point){
    const images=Array.from(files);
    if(!images.length)return;
    await this.placeDocument(images.map(file=>({type:'image',file})),{color:this.e.settings.pen.color},{point});
  }
  async placeDocument(blocks,style,options){
    const e=this.e;
    if(e.loading||e.closing||e.replaying)throw new Error('Дождитесь окончания текущей операции.');
    e.loading=true;
    let pageId;
    try{
      const {groups,newPages,ids,errors}=await placeWriting(e,blocks,style,options);
      pageId=[...groups.values()].find(group=>group.added.length)?.page.id;
      if(!pageId)throw new Error(errors[0]??'В документе нет содержимого для вставки.');
      const changes=newPages.map(page=>({store:'pages',id:page.id,before:null,after:page}));
      if(newPages.length)changes.push({store:'book',id:'pageIds',before:e.book.pageIds,after:ids});
      if(options.existing)changes.push({store:'objects',id:options.existing.id,before:options.existing,after:null});
      for(const {page,objects,added} of groups.values()){
        if(!added.length&&page.id!==options.existing?.pageId)continue;
        e.drafts.set(page.id,[...objects,...added].sort((a,b)=>a.order-b.order));
        for(const object of added)changes.push({store:'objects',id:object.id,before:null,after:object});
      }
      for(const page of newPages)e.paperDrafts.set(page.id,page);
      e.transaction(options.existing?'Правка рукописного блока':'Вставка рукописного документа',changes,pageId);
      if(e.stack){
        for(const {page,added} of groups.values()){
          if(added.length||page.id===options.existing?.pageId){
            const entry=await e.stack.get(page.id);
            entry.objects=e.drafts.get(page.id)??await e.store.by('objects','pageId',page.id);
            if(entry.stage)await e.stack.load(entry,true);
          }
        }
      }
      for(const message of [...new Set(errors)])toast(message,true);
    }finally{e.loading=false;}
    await e.show(pageId);
  }
  async lectureDate(){
    const e=this.e,day=localDay().split('-').reverse().join('.');
    let known=e.page.studpulse?.lectureNumber;
    const lesson=e.page.studpulse?.lessonRef;
    if(!known&&lesson&&e.app.online&&navigator.onLine){
      try{
        const data=await api('/schedule/lecture-number?'+new URLSearchParams({lesson}),{timeout:3500});
        known=data.number;
      }catch{}
    }
    const insert=async number=>{
      if(!Number.isSafeInteger(number)||number<1)throw new Error('Введите целый положительный номер лекции.');
      const text=day+'\nЛекция № '+number;
      await this.placeDocument([{type:'paragraph',runs:[{text}]}],{color:e.settings.pen.color},{});
    };
    if(Number.isSafeInteger(known)&&known>0){await insert(known);return;}
    dialog('Дата и номер лекции',input('Номер лекции','lecture','',
      'type="number" min="1" step="1" required autofocus'),data=>insert(Number(data.get('lecture'))),'Вставить');
  }
  async writingStyle(existing){
    if(existing?.layout===1&&existing.font==='custom'){
      return {...await this.e.media.glyphProfile(existing.fontAttachment),fontAttachment:existing.fontAttachment};
    }
    if(existing?.glyphs)return {title:'Почерк этой записи',glyphs:existing.glyphs};
    return {font:HANDWRITING_FONTS.includes(existing?.font)?existing.font:'Caveat'};
  }
  async text(existing,initial={}){
    const e=this.e,profile=await e.store.get('settings','glyph-profile');
    const saved=await this.writingStyle(existing);
    let imported=initial.imported??null;
    const fonts=Object.fromEntries(HANDWRITING_FONTS.map(font=>[font,font]));
    if(profile)fonts.glyphs=profile.title??'Мой почерк';
    if(saved.glyphs)fonts.saved=saved.title+' · из тетради';
    const d=dialog('Рукописный текст',
      textarea('Текст','text',initial.text??existing?.text??'','rows="6"')+
      field('Документ Word или TXT','<input name="document" type="file" accept=".docx,.txt"><small data-document-status></small>')+
      row(select('Почерк','font',fonts,initial.font??(saved.glyphs?'saved':saved.font)),color('Цвет','color',initial.color??existing?.color??e.settings.pen.color))+
      check('Варианты букв своего почерка','variation',initial.variation??existing?.variation??false)+
      select('Размещение','placement',{fit:'Автоматически',point:'Выбрать место'},initial.placement??'fit'),
      async values=>{
        const value=String(values.get('text')).replace(/\r\n?/g,'\n');
        const runs=editedRuns(existing?.text,value,existing?.lines);
        const blocks=[...(value.trim()?[{type:'paragraph',runs}]:[]),...(imported?.blocks??[])];
        if(!blocks.length)throw new Error('Введите текст или выберите документ.');
        const choice=values.get('font');
        const style={...(choice==='glyphs'?profile:choice==='saved'?saved:{font:choice}),
          color:values.get('color'),variation:values.has('variation')};
        if(values.get('placement')==='point'){
          // Validate before closing the dialog to preserve the draft if glyphs are missing.
          checkWritingGlyphs(blocks,style.glyphs);
          e.placeNext(point=>this.placeDocument(blocks,style,{point,existing}));
        }else{
          await this.placeDocument(blocks,style,{point:existing?[existing.x,existing.y]:undefined,existing});
        }
      },existing?'Сохранить':'Вставить','<button type="button" class="secondary" data-handwriting>'+ (profile?'Настроить свой почерк':'Создать свой почерк')+'</button>');
    const status=d.querySelector('[data-document-status]'),fileInput=d.querySelector('[name=document]');
    const describe=()=>{status.textContent=imported?[imported.name,...imported.warnings].join(' · '):'';};
    describe();
    fileInput.onchange=async()=>{
      const file=fileInput.files[0],submit=d.querySelector('[type=submit]');
      if(!file){imported=null;describe();return;}
      submit.disabled=true;status.textContent='Читаем документ…';
      try{imported={...await readWritingDocument(file),name:file.name};describe();}
      catch(error){imported=null;status.textContent=error.message;}
      finally{submit.disabled=false;}
    };
    d.querySelector('[data-handwriting]').onclick=()=>{
      const values=new FormData(d.querySelector('form')),draft={imported,text:values.get('text'),font:values.get('font'),
        color:values.get('color'),variation:values.has('variation'),placement:values.get('placement')};
      handwriting(e,profile,()=>this.text(existing,draft));
    };
    const updateVariation=()=>{d.querySelector('[name=variation]').disabled=!['glyphs','saved'].includes(d.querySelector('[name=font]').value);};
    d.querySelector('[name=font]').onchange=updateVariation;
    updateVariation();
  }
  async table(existing){
    const baseStyle=await this.writingStyle(existing);
    let cells=structuredClone(existing?.cells??[['','',''],['','',''],['','','']]);
    const d=dialog(existing?'Таблица':'Новая таблица',
      '<div class="table-controls"><button type="button" class="secondary" data-grow="row">+ Строка</button><button type="button" class="secondary" data-shrink="row">− Строка</button><button type="button" class="secondary" data-grow="col">+ Столбец</button><button type="button" class="secondary" data-shrink="col">− Столбец</button></div><div id="table-editor" class="table-editor"></div>'+
      check('Повторять первую строку на новых страницах','header',true),
      values=>{
        update();
        const blocks=[{type:'table',rows:cells.map((row,r)=>row.map((text,c)=>editedRuns(existing?.cells[r]?.[c],text,existing?.rows?.[r]?.lines[c]))),repeatHeader:values.has('header')}];
        const style={...baseStyle,color:existing?.color??this.e.settings.pen.color,variation:existing?.variation??false};
        if(existing)return this.placeDocument(blocks,style,{point:[existing.x,existing.y],existing});
        this.e.placeNext(point=>this.placeDocument(blocks,style,{point}));
      },existing?'Применить':'Выбрать место');
    const grid=d.querySelector('#table-editor');
    const update=()=>grid.querySelectorAll('[data-cell]').forEach(el=>{const [r,c]=el.dataset.cell.split(',').map(Number);cells[r][c]=el.value;});
    const paint=()=>{
      grid.style.setProperty('--columns',cells[0].length);
      grid.innerHTML=cells.flatMap((row,r)=>row.map((cell,c)=>`<textarea rows="2" aria-label="Ячейка ${r+1}, ${c+1}" data-cell="${r},${c}">${esc(cell)}</textarea>`)).join('');
    };
    d.querySelectorAll('[data-grow],[data-shrink]').forEach(button=>button.onclick=()=>{
      update();
      if(button.dataset.grow==='row')cells.push(Array(cells[0].length).fill(''));
      if(button.dataset.shrink==='row'&&cells.length>1)cells.pop();
      if(button.dataset.grow==='col')cells.forEach(row=>row.push(''));
      if(button.dataset.shrink==='col'&&cells[0].length>1)cells.forEach(row=>row.pop());
      paint();
    });
    paint();
  }
  edit(object){
    if(object.type==='flag')this.flag(object);
    else if(object.type==='image')this.image(object);
    else if(object.type==='table')this.table(object).catch(error=>toast(error.message,true));
    else if(object.type==='text')this.text(object).catch(error=>toast(error.message,true));
  }
}

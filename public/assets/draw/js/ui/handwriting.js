import { clamp } from '../core/model.js?v=114';
import { distance } from '../engine/geometry.js?v=114';
import { paintLine, requiredGlyphs } from '../engine/handwriting.js?v=115';
import { handwritingId } from '../storage/db.js?v=114';
import { dialog, esc, toast } from './dom.js?v=114';
import { input } from './fields.js?v=114';

export function handwriting(editor,saved,back){
  let profile={title:saved?.title??'Мой почерк',glyphs:{...saved?.glyphs}};
  const chars=[...new Set([...requiredGlyphs,...Object.keys(profile.glyphs)])];
  let index=Math.max(0,chars.findIndex(char=>!Object.hasOwn(profile.glyphs,char)));
  const d=dialog('Мой почерк',
    input('Название','title',profile.title,'required maxlength="120"')+
    '<div class="glyph-heading"><strong data-symbol></strong><span data-progress aria-live="polite"></span></div>'+
    '<canvas width="320" height="160" class="glyph-pad" aria-label="Поле для образца"></canvas>'+
    '<div class="form-row glyph-steps"><button type="button" class="secondary" data-step="-1">Назад</button><button type="button" class="secondary" data-clear>Очистить</button><button type="button" class="primary" data-step="1">Далее</button></div>'+
    '<button type="button" class="secondary" data-variant>Добавить вариант символа</button>'+
    '<div class="glyph-characters" data-characters aria-label="Символы"></div>'+
    input('Дополнительный символ','extra','','maxlength="2"')+
    '<button type="button" class="secondary" data-extra>Добавить символ</button>'+
    '<canvas width="320" height="74" class="glyph-preview" aria-label="Предпросмотр почерка"></canvas>',
    async()=>{
      await save();
      queueMicrotask(()=>back()?.catch(error=>toast(error.message,true)));
      return false;
    },'Сохранить и вернуться');
  const pad=d.querySelector('.glyph-pad'),preview=d.querySelector('.glyph-preview'),ctx=pad.getContext('2d'),out=preview.getContext('2d');
  const charList=d.querySelector('[data-characters]');
  let paths=[],pointer=null,dirty=false,busy=false,addingVariant=false;
  const save=async()=>{
    const title=d.querySelector('[name=title]').value.trim();
    if(!title)throw new Error('Укажите название почерка.');
    const char=chars[index];
    if(dirty&&paths.length){
      const xs=paths.flat().map(p=>p[0]),origin=Math.min(...xs),width=Math.max(8,Math.max(...xs)-origin);
      const scale=Math.min(1/84,2.8/width),round=n=>Math.round(n*1000)/1000;
      const sample={advance:round(clamp(width*scale+.16,.18,3.1)),
        paths:paths.map(path=>path.map(([x,y])=>[round((x-origin)*scale+.05),round((y-103)*scale+.94)]))};
      const previous=profile.glyphs[char];
      const next=addingVariant&&previous?{...previous,variants:[...(previous.variants??[]),sample]}:{...sample,variants:previous?.variants};
      profile.glyphs={...profile.glyphs,[char]:next};
    }
    if(title!==profile.title||dirty||!saved){
      profile.title=title;
      await editor.store.writeCatalog({kind:'handwriting',id:handwritingId,data:profile});
      editor.app.sync.schedule();
    }
  };
  const paint=()=>{
    const char=chars[index],glyph=profile.glyphs[char];
    ctx.fillStyle='#fff';ctx.fillRect(0,0,320,160);ctx.lineWidth=1;ctx.strokeStyle='#cbd9e6';
    for(const y of [20,62,103,130]){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(320,y);ctx.stroke();}
    ctx.fillStyle='#bdd0e1';ctx.textAlign='center';ctx.textBaseline='alphabetic';ctx.font='84px Caveat, cursive';ctx.fillText(char,160,103);
    ctx.strokeStyle='#2c3644';ctx.lineWidth=3;ctx.lineCap=ctx.lineJoin='round';
    if(!dirty&&glyph&&!addingVariant){
      paintLine(ctx,[{text:char}],160-glyph.advance*42,103,{size:84,glyphs:profile.glyphs,color:'#2c3644'},0);
    }
    for(const path of paths){
      ctx.beginPath();path.forEach(([x,y])=>ctx.lineTo(x,y));
      if(path.length===1)ctx.lineTo(path[0][0]+.01,path[0][1]);
      ctx.stroke();
    }
    d.querySelector('[data-symbol]').textContent=char;
    const variant=d.querySelector('[data-variant]');
    variant.disabled=!glyph||addingVariant||(glyph.variants?.length??0)>=6;
    variant.textContent=addingVariant?'Напишите вариант':(glyph?.variants?.length??0)?'Добавить вариант ('+(1+glyph.variants.length)+')':'Добавить вариант символа';
    const done=requiredGlyphs.filter(ch=>Object.hasOwn(profile.glyphs,ch)).length;
    d.querySelector('[data-progress]').textContent=`${Math.round(done*100/requiredGlyphs.length)}% · ${done} из ${requiredGlyphs.length}`;
    out.fillStyle='#fff';out.fillRect(0,0,320,74);
    const sample=Object.keys(profile.glyphs).slice(-14).join(' ');
    if(sample)paintLine(out,[{text:sample}],10,48,{size:23,glyphs:profile.glyphs,color:'#2c3644',variation:true},0);
  };
  const list=()=>{
    charList.innerHTML=chars.map((char,i)=>`<button type="button" data-glyph="${i}" aria-pressed="${i===index}" aria-label="${esc(char)} — ${Object.hasOwn(profile.glyphs,char)?'готов':'ожидает образец'}" class="${Object.hasOwn(profile.glyphs,char)?'ready':''}">${esc(char)}</button>`).join('');
  };
  const move=async target=>{
    if(busy)return;
    busy=true;
    try{
      await save();
      index=clamp(target,0,chars.length-1);paths=[];dirty=false;addingVariant=false;
      paint();list();
    }catch(error){toast(error.message,true);}
    finally{busy=false;}
  };
  const point=event=>{
    const rect=pad.getBoundingClientRect();
    return [clamp((event.clientX-rect.left)*320/rect.width,0,320),clamp((event.clientY-rect.top)*160/rect.height,0,160)];
  };
  pad.onpointerdown=event=>{
    if(pointer!==null||event.button!==0||paths.length>=36)return;
    pointer=event.pointerId;dirty=true;paths.push([point(event)]);pad.setPointerCapture(pointer);paint();
  };
  pad.onpointermove=event=>{
    if(pointer!==event.pointerId)return;
    const path=paths.at(-1),p=point(event);
    if(path.length<420&&distance(p,path.at(-1))>=1.15){path.push(p);paint();}
  };
  pad.onpointerup=pad.onpointercancel=event=>{if(pointer===event.pointerId)pointer=null;};
  d.querySelector('[data-clear]').onclick=()=>{paths=[];dirty=true;paint();};
  d.querySelector('[data-variant]').onclick=async()=>{
    try{await save();addingVariant=true;paths=[];dirty=false;paint();}
    catch(error){toast(error.message,true);}
  };
  d.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>move(index+Number(b.dataset.step)));
  charList.onclick=event=>{
    const button=event.target.closest('[data-glyph]');
    if(button)move(Number(button.dataset.glyph));
  };
  d.querySelector('[data-extra]').onclick=()=>{
    const el=d.querySelector('[name=extra]'),char=el.value.normalize('NFC');
    if([...char].length!==1||/\s/u.test(char)){toast('Введите один символ.',true);return;}
    if(!chars.includes(char)){
      if(chars.length>=300){toast('Поле почерка содержит 300 символов.',true);return;}
      chars.push(char);
    }
    el.value='';move(chars.indexOf(char));
  };
  d.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>save().then(back).catch(error=>toast(error.message,true)));
  d.oncancel=event=>{event.preventDefault();save().then(back).catch(error=>toast(error.message,true));};
  d.addEventListener('close',()=>{d.oncancel=null;},{once:true});
  paint();list();
}

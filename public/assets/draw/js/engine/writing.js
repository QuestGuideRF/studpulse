import { makePage, now, uuid } from '../core/model.js?v=114';
import { bounds, SpatialIndex } from './geometry.js?v=114';
import { GLYPH_ASSET_TYPE, lettering, lineMeasurer, loadHandwritingFont, writingLine, writingWords } from './handwriting.js?v=115';
import { prepareImage } from '../export/files.js?v=115';

const startOfText=()=>({index:0,offset:0});
const roundUp=(value,step)=>Math.ceil((value-.0001)/step)*step;

export function checkWritingGlyphs(blocks,glyphs){
  if(!glyphs)return;
  const missing=new Set();
  for(const block of blocks){
    const runs=block.type==='paragraph'?block.runs:block.type==='table'?block.rows.flat(2):[];
    for(const run of runs)for(const char of run.text.normalize('NFC')){
      if(!/^\s$/u.test(char)&&(!Object.hasOwn(glyphs,char)||!glyphs[char]?.paths?.some(path=>path.length)))missing.add(char);
    }
  }
  if(missing.size)throw new Error('В выбранном почерке отсутствуют символы: '+[...missing].join(' '));
}

export async function placeWriting(editor,blocks,style,{point,existing}={}){
  const {store,book}=editor,origin=editor.page.id;
  const ctx=document.createElement('canvas').getContext('2d');
  style={...style,font:style.font??'Caveat'};
  checkWritingGlyphs(blocks,style.glyphs);
  if(!style.glyphs)await loadHandwritingFont(style.font);
  const ids=[...book.pageIds],groups=new Map(),newPages=[],attachmentCache=new Map(),errors=[];
  let index=ids.indexOf(origin),cursor=point?.[1]??0,nextBaseline=0,current=null;

  const column=async()=>{
    if(index>=ids.length){
      const page=makePage(book.id,{paper:book.paper??editor.page.paper});
      page.spacing=groups.get(ids.at(-1))?.page.spacing??editor.page.spacing;
      ids.push(page.id);newPages.push(page);
      groups.set(page.id,{page,objects:[],added:[],spatial:new SpatialIndex([])});
    }
    const id=ids[index];
    if(!groups.has(id)){
      const page=editor.paperDrafts.get(id)??(origin===id?editor.page:await store.get('pages',id));
      const objects=(origin===id?editor.engine.objects:editor.drafts.get(id)??await store.by('objects','pageId',id)).filter(o=>o.id!==existing?.id);
      groups.set(id,{page,objects,added:[],spatial:new SpatialIndex(objects)});
    }
    const group=groups.get(id),{page}=group,step=page.spacing,margin=step*2;
    const right=page.width-margin,limit=page.height-margin;
    const left=(id===origin&&point)?Math.max(margin,Math.min(roundUp(point[0],step),right-step)):margin;
    return {group,step,margin,left,right,limit,blank:newPages.includes(page)};
  };
  const nextPage=()=>{index++;cursor=0;nextBaseline=0;current=null;};
  const add=(col,object)=>{
    const {group}=col;
    const order=Math.max(Date.now(),(group.added.at(-1)?.order??0)+1,(group.objects.at(-1)?.order??0)+1);
    const full={...object,id:uuid(),bookId:book.id,pageId:group.page.id,created:now(),order};
    group.added.push(full);group.spatial.add(full);
    cursor=full.y+full.h;
    return full;
  };
  const occupied=(col,left,right,top,bottom)=>col.group.spatial.query({
    minX:left+.005,minY:top+.005,maxX:right-.005,maxY:bottom-.005,
  });
  const findBlock=(col,w,h)=>{
    if(col.group.page.pdf||w<=0||h<=0)return null;
    for(let y=roundUp(Math.max(col.margin,cursor),col.step);y+h<=col.limit+.001;y+=col.step){
      if(!occupied(col,col.left,col.left+w,y,y+h).length)return y;
    }
    return null;
  };
  const fontFields=(font,extra)=>({
    layout:1,font:style.glyphs?'custom':font.font,size:font.size,capSize:font.capSize,
    color:font.color,variation:font.variation,...extra,
  });
  const finishLine=(col,line,font,x,y,baseline)=>{
    const width=Math.max(.05,line.width);
    const height=baseline-y+Math.max(.1,line.descent);
    const contiguous=current?.type==='text'&&current.pageId===col.group.page.id&&current.x===x&&current.size===font.size
      &&Math.abs(baseline-(current.y+current.baseline+current.lines.length*current.step))<.001
      &&current.text.length+line.raw.length<=10000;
    const right=x+Math.max(current?.w??0,width),bottom=y+height;
    if(contiguous&&!occupied(col,x,right,current.y,bottom).some(o=>o!==current)){
      col.group.spatial.remove(current);
      current.lines.push(line.runs);current.text+=line.raw;
      current.w=right-x;current.h=bottom-current.y;cursor=bottom;
      col.group.spatial.add(current);
    }else{
      current=add(col,{type:'text',text:line.raw,lines:[line.runs],x,y,w:width,h:height,
        ...fontFields(font,{step:col.step*2,baseline:baseline-y})});
    }
    nextBaseline=baseline+2*col.step;
  };

  for(const [blockIndex,block] of blocks.entries()){
    if(block.type==='image'){
      current=null;
      try{
        if(!attachmentCache.has(block.file)){
          const {blob,name,width,height}=await prepareImage(block.file);
          attachmentCache.set(block.file,{width,height,attachment:await editor.asset(blob,name)});
        }
        const {width,height,attachment}=attachmentCache.get(block.file);
        while(true){
          const col=await column(),ratio=Math.min(1,(col.right-col.left)/width,(col.limit-col.margin)/height);
          const w=width*ratio,h=height*ratio,y=findBlock(col,w,h);
          if(y!==null){add(col,{type:'image',attachment:attachment.id,x:col.left,y,w,h});nextBaseline=0;break;}
          nextPage();
        }
      }catch(error){errors.push('Вставьте «'+block.file.name+'» отдельно. '+error.message);}
      continue;
    }

    if(block.type==='table'){
      current=null;
      const columns=block.rows[0].length;
      if(columns>100)throw new Error('В таблице слишком много столбцов для размещения на листе.');
      const tokens=block.rows.map(row=>row.map(writingWords));
      const chars=new Map();
      for(const row of block.rows)for(const cell of row)for(const run of cell)for(const char of run.text.normalize('NFC')){
        const bold=Boolean(run.bold);
        chars.set(String(bold)+char,{char,bold});
      }
      let rowIndex=0,starts=Array.from({length:columns},startOfText),headerPage=null;
      const layouts=new Map();
      while(rowIndex<tokens.length){
        const col=await column(),width=col.right-col.left,cw=width/columns;
        if(width<=0||col.group.page.pdf){nextPage();continue;}
        const layoutKey=col.step+':'+cw;
        if(!layouts.has(layoutKey)){
          const pad=Math.min(4,cw*.14),cellWidth=cw-2*pad;
          let font=lettering(ctx,Math.min(col.step,cw*.26),style);
          let measure=lineMeasurer(ctx,font);
          let maxAdvance=0;
          for(const {char,bold} of chars.values())if(!/^\s$/u.test(char))maxAdvance=Math.max(maxAdvance,measure(char,bold).advance);
          if(maxAdvance>cellWidth){
            const scale=cellWidth/maxAdvance;
            font={...font,size:font.size*scale,capSize:font.capSize*scale};
            measure=lineMeasurer(ctx,font);
          }
          let ascent=font.size*.42,descent=font.size*.19;
          for(const {char,bold} of chars.values()){
            const glyph=measure(char,bold);
            ascent=Math.max(ascent,glyph.ascent);descent=Math.max(descent,glyph.descent);
          }
          const lineStep=ascent+descent+pad;
          layouts.set(layoutKey,{font,measure,pad,cellWidth,ascent,descent,lineStep});
        }
        const {font,measure,pad,cellWidth,ascent,descent,lineStep}=layouts.get(layoutKey);
        const height=count=>pad*2+ascent+descent+(count-1)*lineStep;
        const plan=(row,positions,maxLines)=>{
          const lines=[],cells=[],ends=[];
          let count=1,complete=true;
          row.forEach((tokens,i)=>{
            let position=positions[i],raw='';
            const cell=[];
            while(position.index<tokens.length&&cell.length<maxLines){
              const line=writingLine(tokens,position,cellWidth,measure,font.size);
              if(!line)throw new Error('Символ не помещается в ячейку таблицы.');
              cell.push(line.runs);raw+=line.raw;position=line.next;
            }
            complete&&=position.index>=tokens.length;
            count=Math.max(count,cell.length);
            lines.push(cell);cells.push(raw);ends.push(position);
          });
          return {row:{lines,height:height(count)},cells,ends,complete};
        };
        const room=col.limit-col.margin;
        let maxLines=Math.floor((room-height(1))/lineStep)+1;
        if(!Number.isFinite(maxLines)||maxLines<1){
          if(col.blank)throw new Error('На листе недостаточно места для строки таблицы.');
          nextPage();continue;
        }
        let header=null;
        if(block.repeatHeader&&rowIndex>0&&headerPage!==col.group.page.id&&maxLines>1){
          const candidate=plan(tokens[0],Array.from({length:columns},startOfText),maxLines-1);
          if(candidate.complete&&candidate.row.height+height(1)<=room){
            header=candidate;
            maxLines=Math.floor((room-candidate.row.height-height(1))/lineStep)+1;
          }
        }
        const part=plan(tokens[rowIndex],starts,maxLines);
        const required=part.row.height+(header?.row.height??0);
        const adjoining=!header&&current?.type==='table'&&current.pageId===col.group.page.id&&current.x===col.left&&current.w===width;
        const y=adjoining&&cursor+required<=col.limit&&!occupied(col,col.left,col.right,cursor,cursor+required).length
          ?cursor:findBlock(col,width,required);
        if(y===null&&col.blank&&!col.group.added.length&&cursor===0){
          // A blank continuation page has at least one complete line by construction.
          throw new Error('Строка таблицы не помещается на листе.');
        }
        if(y===null){nextPage();continue;}
        if(adjoining&&Math.abs(current.y+current.h-y)<.001){
          col.group.spatial.remove(current);
          current.rows.push(part.row);current.cells.push(part.cells);current.h+=required;cursor=y+required;
          col.group.spatial.add(current);
        }else{
          current=add(col,{type:'table',x:col.left,y,w:width,h:required,rows:header?[header.row,part.row]:[part.row],
            cells:header?[header.cells,part.cells]:[part.cells],...fontFields(font,{step:lineStep,baseline:pad+ascent,cellPad:pad})});
        }
        headerPage=col.group.page.id;
        nextBaseline=0;
        if(part.complete){rowIndex++;starts=Array.from({length:columns},startOfText);}
        else{starts=part.ends;nextPage();}
      }
      current=null;
      continue;
    }

    const tokens=writingWords(block.runs);
    if(!tokens.length){
      const col=await column();
      if(nextBaseline)nextBaseline+=2*col.step;
      else cursor+=2*col.step;
      continue;
    }
    let position=startOfText();
    while(position.index<tokens.length){
      const col=await column(),{step,left,right,margin,limit}=col;
      if(right<=left||col.group.page.pdf){nextPage();continue;}
      const font=lettering(ctx,step,style),measure=lineMeasurer(ctx,font);
      let placed=null;
      const start=roundUp(Math.max(nextBaseline,margin+step,cursor+step),step);
      const narrow=left>margin&&!writingLine(tokens,position,right-left,measure,font.size,false);
      for(let baseline=start;baseline<limit&&!placed;baseline+=step){
        const rowLeft=narrow&&baseline>start?margin:left;
        for(let x=rowLeft;x<right&&!placed;){
          const fullWidth=right-x;
          const full=writingLine(tokens,position,fullWidth,measure,font.size,rowLeft===margin&&x===rowLeft);
          if(!full)break;
          const top=baseline-Math.max(step,full.ascent),bottom=baseline+Math.max(.1,full.descent);
          if(top<Math.max(cursor,margin)-.001||bottom>limit+.001)break;
          const obstacles=occupied(col,x,right,top,bottom).map(bounds).sort((a,b)=>a.minX-b.minX);
          const free=obstacles[0];
          if(!free){
            placed={line:full,x,y:top,baseline};break;
          }
          if(free.minX>x+.01){
            const line=writingLine(tokens,position,free.minX-x,measure,font.size,false);
            if(line){placed={line,x,y:baseline-Math.max(step,line.ascent),baseline};break;}
          }
          x=Math.max(x+step,roundUp(free.maxX+.01,step));
        }
      }
      if(!placed){
        if(col.blank&&!col.group.added.length&&cursor===0)throw new Error('На выбранной бумаге символ не помещается с сохранением размера клетки.');
        nextPage();continue;
      }
      if(placed.line.next.index===tokens.length&&blocks[blockIndex+1]?.type==='paragraph'&&!placed.line.raw.endsWith('\n')){
        placed.line.raw+='\n';
      }
      finishLine(col,placed.line,font,placed.x,placed.y,placed.baseline);
      position=placed.line.next;
    }
  }

  if(style.glyphs){
    const written=[...groups.values()].flatMap(({added})=>added.filter(o=>o.layout===1));
    if(written.length){
      const fontAttachment=style.fontAttachment??(await editor.asset(new Blob([JSON.stringify({
        title:style.title??'Мой почерк',glyphs:Object.fromEntries(Object.entries(style.glyphs).sort(([a],[b])=>a<b?-1:a>b?1:0)),
      })],{type:GLYPH_ASSET_TYPE}),'Почерк.draw-font.json')).id;
      written.forEach(object=>{object.fontAttachment=fontAttachment;});
    }
  }
  return {groups,newPages,ids,errors};
}

export const requiredGlyphs=[
  ...Array.from('АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ').flatMap(char=>[char,char.toLocaleLowerCase('ru')]),
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ').flatMap(char=>[char,char.toLowerCase()]),
  ...'0123456789.,:;!?…-–—/\\()[]{}«»"\'+=−×÷%№@#&*<>'
];

const font=(style,bold)=>`${bold?'700 ':''}${style.size}px Caveat, cursive`;
const advance=(ctx,char,style)=>{
  if(char===' '||char==='\t')return style.size*(char===' '? .29:1.16);
  return style.glyphs?(style.glyphs[char]?.advance??.6)*style.size:ctx.measureText(char).width;
};

export function paintLine(ctx,runs,x,baseline,style,index){
  const {size,glyphs,variation,color}=style;
  ctx.textBaseline='alphabetic';ctx.fillStyle=ctx.strokeStyle=color;
  let px=x,column=0;
  for(const run of runs){
    ctx.font=font(style,run.bold);
    const start=px;
    for(const char of run.text){
      const width=advance(ctx,char,style);
      const seed=(char.codePointAt(0)*31+index*19+column++*13)%19-9;
      const dy=variation?seed*size*.004:0;
      if(!/\s/u.test(char)){
        const base=glyphs?.[char];
        const variants=variation&&base?.variants?.length?[base,...base.variants]:null;
        const glyph=variants?variants[Math.abs(seed)%variants.length]:base;
        ctx.save();ctx.translate(px,baseline+dy);
        if(variation)ctx.rotate(seed*.003);
        if(glyph){
          ctx.lineWidth=Math.max(1,size*(run.bold?.071:.043));ctx.lineCap=ctx.lineJoin='round';
          for(const path of glyph.paths){
            ctx.beginPath();
            const factor=size*(base.advance/glyph.advance);
            for(const [gx,gy] of path)ctx.lineTo(gx*factor,(gy-.94)*size);
            if(path.length===1){const [gx,gy]=path[0];ctx.lineTo(gx*factor+.01,(gy-.94)*size);}
            ctx.stroke();
          }
        }else if(!glyphs)ctx.fillText(char,0,0);
        ctx.restore();
      }
      px+=width;
    }
    if(run.underline){
      ctx.lineWidth=Math.max(.7,size*.04);ctx.beginPath();
      ctx.moveTo(start,baseline+size*.12);ctx.lineTo(px,baseline+size*.12);ctx.stroke();
    }
  }
}

export const HANDWRITING_FONTS=['Caveat','Marck Script'];
export const GLYPH_ASSET_TYPE='application/vnd.studpulse.draw.glyphs+json';

export async function loadHandwritingFont(family){
  if(!HANDWRITING_FONTS.includes(family))return;
  const sample='Рукопись Aa 123';
  await Promise.all([document.fonts?.load(`100px "${family}"`,sample),document.fonts?.load(`700 100px "${family}"`,sample)]);
}

const capitals=/^[\p{Lu}\p{Lt}\p{Nd}]$/u;
const descenders=/[ДЦЩдруфцщfgjpqy]/u;
const fontFor=(family,bold)=>`${bold?'700 ':''}100px "${family}", cursive`;

function glyphBounds(glyph,char){
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const path of glyph.paths)for(const [x,y] of path){
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  if(!Number.isFinite(left))return {left:0,right:0,top:0,bottom:0,anchor:.94};
  const anchor=/\p{L}|\p{Nd}/u.test(char)&&!descenders.test(char)?bottom:.94;
  return {left,right,top:top-anchor,bottom:bottom-anchor,anchor};
}

function median(values){
  const valid=values.filter(value=>value>.12).sort((a,b)=>a-b);
  return valid.length?valid[Math.floor(valid.length/2)]:null;
}

export function lettering(ctx,grid,style){
  const {font:family='Caveat',glyphs}=style;
  ctx.font=fontFor(family,false);
  ctx.textAlign='left';ctx.textBaseline='alphabetic';
  const reference=(sample,fallback)=>{
    if(!glyphs)return median([...sample].map(char=>ctx.measureText(char).actualBoundingBoxAscent/100))??fallback;
    return median([...sample].flatMap(char=>glyphs[char]?[-glyphBounds(glyphs[char],char).top]:[]))??fallback;
  };
  const lower=reference('о',null)??reference('аенхaxoe',.46);
  const upper=reference('О',null)??reference('АНЕХAHOEX',.66);
  return {...style,font:family,size:grid/lower,capSize:grid*1.5/upper,variation:Boolean(style.variation)};
}

function letteringGlyph(ctx,char,bold,style){
  const {size,capSize,glyphs,font:family,variation}=style;
  const scale=capitals.test(char)?capSize:size;
  if(/^\s$/u.test(char)){
    ctx.font=fontFor(family,bold);
    const width=glyphs?.[' ']?.advance??(glyphs?.['а']?.advance?glyphs['а'].advance*.65:ctx.measureText(' ').width/100);
    return {advance:(width||.28)*size*(char==='\t'?4:1),ascent:0,descent:0};
  }
  if(glyphs){
    const base=glyphs[char];
    if(!base)return {advance:0,ascent:0,descent:0};
    const list=variation?[base,...(base.variants??[])]:[base];
    const stroke=scale*(bold?.071:.043);
    const shapes=list.map(glyph=>({glyph,...glyphBounds(glyph,char)}));
    const inset=Math.max(stroke/2,...shapes.map(shape=>stroke/2-shape.left*scale));
    return {
      advance:Math.max(base.advance*scale,inset+stroke/2+Math.max(...shapes.map(shape=>shape.right*scale))+size*.025),
      ascent:Math.max(0,...shapes.map(shape=>-shape.top*scale+stroke/2)),
      descent:Math.max(0,...shapes.map(shape=>shape.bottom*scale+stroke/2)),
      shapes,stroke,scale,inset,
    };
  }
  ctx.font=fontFor(family,bold);
  const m=ctx.measureText(char),unit=scale/100;
  const left=Math.max(0,(m.actualBoundingBoxLeft??0)*unit);
  return {
    advance:left+Math.max(m.width,m.actualBoundingBoxRight??0)*unit,
    ascent:Math.max(0,(m.actualBoundingBoxAscent??80)*unit),
    descent:Math.max(0,(m.actualBoundingBoxDescent??20)*unit),
    scale,inset:left,
  };
}

export function lineMeasurer(ctx,style){
  const cache=[new Map(),new Map()];
  return (char,bold)=>{
    const map=cache[Number(Boolean(bold))];
    if(!map.has(char))map.set(char,letteringGlyph(ctx,char,bold,style));
    return map.get(char);
  };
}

function appendRun(runs,text,bold=false,underline=false){
  if(!text)return;
  const last=runs.at(-1);
  if(last?.bold===bold&&last?.underline===underline)last.text+=text;
  else runs.push({text,bold,underline});
}

export function writingWords(runs){
  const tokens=[];
  for(const run of runs){
    for(const text of run.text.normalize('NFC').replace(/\r\n?/g,'\n').match(/\n|[^\S\n]+|\S+/gu)??[]){
      const kind=text==='\n'?'break':/^\s/u.test(text)?'space':'word';
      const past=tokens.at(-1);
      if(past?.kind===kind&&kind!=='break')appendRun(past.runs,text,run.bold,run.underline);
      else tokens.push({kind,runs:[{text,bold:Boolean(run.bold),underline:Boolean(run.underline)}]});
    }
  }
  return tokens;
}

export function writingLine(tokens,start,width,measure,size,allowSplit=true){
  let {index,offset}=start;
  const runs=[];
  let raw='',ascent=0,descent=0,advance=0,spaces=[];
  const add=(parts)=>{
    for(const {text,bold,underline,width,up,down} of parts){
      appendRun(runs,text,bold,underline);
      raw+=text;advance+=width;
      ascent=Math.max(ascent,up);
      descent=Math.max(descent,down,underline?size*.19:0);
    }
  };
  const prefix=(token,limit)=>{
    let consumed=0,total=0,skip=offset,complete=true;
    const parts=[];
    for(const {text,bold,underline} of token.runs){
      if(skip>=text.length){skip-=text.length;continue;}
      let line='',width=0,up=0,down=0;
      for(const char of text.slice(skip)){
        const glyph=measure(char,bold);
        if(total+width+glyph.advance>limit+.001){complete=false;break;}
        line+=char;width+=glyph.advance;up=Math.max(up,glyph.ascent);down=Math.max(down,glyph.descent);
      }
      if(line){parts.push({text:line,bold,underline,width,up,down});consumed+=line.length;total+=width;}
      if(!complete)break;
      skip=0;
    }
    return {parts,total,consumed,complete};
  };
  while(index<tokens.length){
    const token=tokens[index];
    if(token.kind==='break'){
      raw+=spaces.map(part=>part.text).join('')+'\n';spaces=[];
      index++;offset=0;break;
    }
    if(token.kind==='space'){
      const spacesFit=prefix(token,Math.max(0,width-advance));
      spaces=spacesFit.parts;
      index++;offset=0;
      if(!spacesFit.complete){raw+=token.runs.map(run=>run.text).join('');spaces=[];}
      continue;
    }
    let part=prefix(token,width-advance-spaces.reduce((sum,part)=>sum+part.width,0));
    if(!part.complete){
      if(runs.length)break;
      part=prefix(token,width);
      if((!part.complete&&!allowSplit)||!part.consumed)return null;
      raw+=spaces.map(item=>item.text).join('');spaces=[];
    }
    add(spaces);spaces=[];add(part.parts);
    if(!part.complete){offset+=part.consumed;break;}
    index++;offset=0;
  }
  raw+=spaces.map(part=>part.text).join('');
  return {runs,raw,width:advance,ascent,descent,next:{index,offset}};
}

export function paintWritingLine(ctx,runs,x,baseline,style,index,measure=lineMeasurer(ctx,style)){
  ctx.textAlign='left';ctx.textBaseline='alphabetic';
  ctx.fillStyle=ctx.strokeStyle=style.color;
  let px=x,column=0;
  for(const {text,bold,underline} of runs){
    const start=px;
    for(const char of text){
      const glyph=measure(char,bold);
      if(!/^\s$/u.test(char)&&glyph.advance){
        if(glyph.shapes){
          const {shapes,stroke,scale,inset}=glyph;
          const seed=char.codePointAt(0)*31+index*19+column*13;
          const {glyph:shape,anchor}=shapes[seed%shapes.length];
          ctx.lineWidth=stroke;ctx.lineCap=ctx.lineJoin='round';
          for(const path of shape.paths){
            ctx.beginPath();
            for(const [gx,gy] of path)ctx.lineTo(px+inset+gx*scale,baseline+(gy-anchor)*scale);
            if(path.length===1)ctx.lineTo(px+inset+path[0][0]*scale+.01,baseline+(path[0][1]-anchor)*scale);
            ctx.stroke();
          }
        }else{
          ctx.font=`${bold?'700 ':''}${glyph.scale}px "${style.font}", cursive`;
          ctx.fillText(char,px+glyph.inset,baseline);
        }
      }
      column++;px+=glyph.advance;
    }
    if(underline&&px>start){
      ctx.lineWidth=style.size*.045;
      ctx.beginPath();ctx.moveTo(start,baseline+style.size*.14);ctx.lineTo(px,baseline+style.size*.14);ctx.stroke();
    }
  }
}

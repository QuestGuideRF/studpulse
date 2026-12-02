import { box, shapeOutline, spline } from './geometry.js?v=114';
import { CATEGORIES } from '../core/model.js?v=114';
import { lineMeasurer, paintLine, paintWritingLine } from './handwriting.js?v=115';

export function paper(ctx,page) {
  const {width,height,spacing,paper:kind}=page;
  ctx.fillStyle='#ffffff';
  ctx.fillRect(0,0,width,height);
  if(kind==='blank'||page.pdf) return;
  ctx.beginPath();
  ctx.lineWidth=.7;
  ctx.strokeStyle=kind==='grid'?'#dce7f1':'#d3e0ec';
  for(let y=spacing;y<height;y+=spacing){ctx.moveTo(0,y);ctx.lineTo(width,y);}
  if(kind==='grid') for(let x=spacing;x<width;x+=spacing){ctx.moveTo(x,0);ctx.lineTo(x,height);}
  ctx.stroke();
}

export function curvePath(ctx,points) {
  ctx.beginPath();
  ctx.moveTo(points[0][0],points[0][1]);
  spline(points,(p,end)=>ctx.quadraticCurveTo(p[0],p[1],end[0],end[1]));
  ctx.lineTo(points.at(-1)[0],points.at(-1)[1]);
}
function nibWidth(p,style) {
  const force=p[2]??.5,tilt=Math.hypot(p[3]??0,p[4]??0);
  const pressure=.48+force*.93;
  if(style.kind==='fountain') return style.width*(.27+force*.83+tilt/180);
  if(style.kind==='pencil') return style.width*(.45+force*.45+tilt/100);
  if(style.kind==='brush') return style.width*(.3+force*1.56);
  return style.width*pressure;
}
export function stroke(ctx,points,style,tool='pen') {
  if(!points.length) return;
  ctx.globalAlpha=style.opacity;
  ctx.lineCap='round';
  ctx.lineJoin='round';
  ctx.strokeStyle=ctx.fillStyle=style.color;
  if(tool==='marker') ctx.globalCompositeOperation='multiply';
  if(points.length===1) {
    ctx.beginPath();
    ctx.arc(points[0][0],points[0][1],Math.max(.2,(tool==='marker'?style.width:nibWidth(points[0],style))/2),0,Math.PI*2);
    ctx.fill();
    return;
  }
  if(tool==='marker'||['dashed','dashdot','straight'].includes(style.kind)) {
    if(style.kind==='dashed') ctx.setLineDash([style.width*2.2,style.width*2]);
    if(style.kind==='dashdot')ctx.setLineDash([style.width*3,style.width*1.6,style.width*.25,style.width*1.6]);
    if(style.kind==='realistic') {
      ctx.globalAlpha=style.opacity*.7;
      ctx.lineWidth=style.width;
      curvePath(ctx,points);
      ctx.stroke();
      ctx.globalAlpha=style.opacity*.49;
    }
    ctx.lineWidth=style.width*(style.kind==='realistic'?.66:1);
    curvePath(ctx,points);
    ctx.stroke();
    return;
  }
  const a=[],b=[];
  for(let i=0;i<points.length;i++){
    const p=points[i],prev=points[Math.max(0,i-1)],next=points[Math.min(points.length-1,i+1)];
    const length=Math.hypot(next[0]-prev[0],next[1]-prev[1])||1,w=nibWidth(p,style)/2;
    const nx=(prev[1]-next[1])*w/length,ny=(next[0]-prev[0])*w/length;
    a.push([p[0]+nx,p[1]+ny]);
    b.push([p[0]-nx,p[1]-ny]);
  }
  if(style.kind==='pencil') ctx.globalAlpha*=.72;
  ctx.beginPath();
  ctx.moveTo(...a[0]);
  for(let i=1;i<a.length;i++) ctx.lineTo(...a[i]);
  for(let i=b.length-1;i>=0;i--) ctx.lineTo(...b[i]);
  ctx.closePath();
  for(const p of [points[0],points.at(-1)]){
    ctx.moveTo(p[0]+nibWidth(p,style)/2,p[1]);
    ctx.arc(p[0],p[1],nibWidth(p,style)/2,0,Math.PI*2);
  }
  ctx.fill();
}
function shape(ctx,object) {
  const {style,kind,points}=object,[a,b]=points;
  const {minX,minY,maxX,maxY}=box(points);
  ctx.strokeStyle=style.color;
  ctx.globalAlpha=style.opacity;
  ctx.lineWidth=style.width;
  ctx.lineCap=ctx.lineJoin='round';
  ctx.beginPath();
  if(kind==='rectangle') ctx.rect(minX,minY,maxX-minX,maxY-minY);
  else if(kind==='ellipse') ctx.ellipse((minX+maxX)/2,(minY+maxY)/2,Math.max(.1,(maxX-minX)/2),Math.max(.1,(maxY-minY)/2),0,0,2*Math.PI);
  else if(kind==='curve'&&object.bend===undefined)curvePath(ctx,points);
  else if(kind==='curve'){
    const dx=b[0]-a[0],dy=b[1]-a[1],bend=object.bend??.35;
    ctx.moveTo(...a.slice(0,2));ctx.quadraticCurveTo((a[0]+b[0])/2-dy*bend,(a[1]+b[1])/2+dx*bend,b[0],b[1]);
  } else {
    const outline=shapeOutline(object);
    ctx.moveTo(outline[0][0],outline[0][1]);
    for(const p of outline.slice(1))ctx.lineTo(p[0],p[1]);
  }
  ctx.stroke();
}
function writingStyle(object,options) {
  return object.font==='custom'?{...object,glyphs:options.glyphs?.get(object.fontAttachment)?.glyphs??{}}:object;
}
function drawText(ctx,object,options) {
  if(object.lines){
    const {x,y,step,baseline=step/2}=object;
    if(object.layout===1){
      const style=writingStyle(object,options),measure=lineMeasurer(ctx,style);
      object.lines.forEach((line,i)=>paintWritingLine(ctx,line,x,y+baseline+i*step,style,i,measure));
    }else object.lines.forEach((line,i)=>paintLine(ctx,line,x,y+baseline+i*step,object,i));
    return;
  }
  const {x,y,w,text,size,lineHeight,spacing,color,font,glyphs}=object;
  ctx.font=object.systemFont?`${size}px cursive`:`${size}px "${font??'Caveat'}", Caveat, cursive`;
  ctx.textBaseline='top';
  ctx.fillStyle=ctx.strokeStyle=color;
  let px=x,py=y;
  for(const char of Array.from(text)){
    if(char==='\n'){px=x;py+=size*lineHeight;continue;}
    const glyph=glyphs?.[char], advance=(glyph?.advance??(ctx.measureText(char).width/size))*size+spacing;
    if(px>x&&px+advance>x+w){px=x;py+=size*lineHeight;}
    if(glyph){
      ctx.lineWidth=Math.max(1,size*.038);
      ctx.lineCap=ctx.lineJoin='round';
      for(const path of glyph.paths){
        ctx.beginPath();
        for(const [gx,gy] of path) ctx.lineTo(px+gx*size,py+gy*size);
        ctx.stroke();
      }
    } else {
      ctx.save();
      if(object.variation){const seed=(char.codePointAt(0)*31+Math.floor(px)*13)%11;ctx.translate(0,(seed-5)*size*.006);}
      ctx.fillText(char,px,py);
      ctx.restore();
    }
    px+=advance;
  }
}
function drawTable(ctx,object,options) {
  if(object.rows){
    const {x,y,w,h,step,cells}=object,cw=w/cells[0].length;
    ctx.fillStyle='#fff';ctx.fillRect(x,y,w,h);
    ctx.strokeStyle='#364357';ctx.lineWidth=.9;
    ctx.beginPath();ctx.rect(x,y,w,h);
    for(let c=1;c<cells[0].length;c++){ctx.moveTo(x+c*cw,y);ctx.lineTo(x+c*cw,y+h);}
    let top=y;
    for(const row of object.rows){
      top+=row.height;ctx.moveTo(x,top);ctx.lineTo(x+w,top);
    }
    ctx.stroke();
    top=y;
    const style=object.layout===1?writingStyle(object,options):null;
    const measure=style?lineMeasurer(ctx,style):null;
    for(const row of object.rows){
      row.lines.forEach((lines,c)=>lines.forEach((line,i)=>{
        if(style)paintWritingLine(ctx,line,x+c*cw+style.cellPad,top+style.baseline+i*step,style,i,measure);
        else paintLine(ctx,line,x+c*cw+4,top+(i+1)*step,object,i);
      }));
      top+=row.height;
    }
    return;
  }
  const {x,y,w,h,cells}=object, cw=w/cells[0].length,ch=h/cells.length;
  ctx.fillStyle='#fff';ctx.fillRect(x,y,w,h);
  ctx.strokeStyle=ctx.fillStyle='#364357';ctx.lineWidth=1;
  ctx.beginPath();ctx.rect(x,y,w,h);
  for(let r=1;r<cells.length;r++){ctx.moveTo(x,y+ch*r);ctx.lineTo(x+w,y+ch*r);}
  for(let c=1;c<cells[0].length;c++){ctx.moveTo(x+cw*c,y);ctx.lineTo(x+cw*c,y+h);}
  ctx.stroke();
  ctx.font=`${Math.min(20,ch*.62)}px Manrope, sans-serif`;ctx.textBaseline='middle';
  cells.forEach((row,r)=>row.forEach((value,c)=>{
    if(value) ctx.fillText(value,x+c*cw+5,y+r*ch+ch/2,Math.max(1,cw-10));
  }));
}
export function drawObject(ctx,object,options={}) {
  ctx.save();
  if(object.matrix) ctx.transform(...object.matrix);
  const {x,y,w,h}=object;
  if(object.type==='stroke') stroke(ctx,object.points,object.style,object.tool);
  else if(object.type==='shape') shape(ctx,object);
  else if(object.type==='text') drawText(ctx,object,options);
  else if(object.type==='table') drawTable(ctx,object,options);
  else if(object.type==='image'){
    const image=options.images?.get(object.attachment);
    if(image){
      const [a,b,c,d]=object.crop??[0,0,1,1];
      const iw=image.width,ih=image.height;
      ctx.drawImage(image,a*iw,b*ih,c*iw,d*ih,x,y,w,h);
    }
  } else if(object.type==='flag'){
    const color=options.flags?.[object.category]??CATEGORIES[object.category]?.color??'#477ee5';
    ctx.font='700 13px Manrope, sans-serif';ctx.textBaseline='middle';
    const title=object.title||CATEGORIES[object.category]?.label||'Раздел';
    const width=Math.min(215,ctx.measureText(title).width+25);
    ctx.fillStyle=color;
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+width,y);ctx.lineTo(x+width-9,y+11);ctx.lineTo(x+width,y+22);ctx.lineTo(x,y+22);ctx.closePath();ctx.fill();
    ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x,y+34);ctx.stroke();
    ctx.fillStyle='#fff';ctx.fillText(title,x+7,y+11,width-14);
  }
  ctx.restore();
}

export function canvasPage(ctx,page,objects,options={}) {
  paper(ctx,page);
  const background=options.pdfImage;
  if(background) ctx.drawImage(background,0,0,page.width,page.height);
  for(const object of objects) drawObject(ctx,object,options);
}

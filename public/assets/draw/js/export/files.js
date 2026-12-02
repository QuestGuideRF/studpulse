import { makeNotebook, makePage, now, orderedFlags, uuid } from '../core/model.js?v=114';
import { canvasPage } from '../engine/render.js?v=115';
import { bounds } from '../engine/geometry.js?v=114';
import { GLYPH_ASSET_TYPE, HANDWRITING_FONTS, loadHandwritingFont } from '../engine/handwriting.js?v=115';
import { packInk, packRevision, unpackHistory, unpackInk } from '../storage/ink.js?v=114';
import { openZip, writeZip, writeZipEntries } from './zip.js?v=114';

const MAX_EXPANDED=Math.floor(Math.min(512,(globalThis.navigator?.deviceMemory??4)*48))*1024*1024;
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const mimePattern=/^(image\/(png|jpeg|webp|gif|avif)|application\/pdf|font\/(woff2?|ttf|otf))$/;
const assetType=type=>type===GLYPH_ASSET_TYPE||mimePattern.test(type);
const scripts=new Map();
const loadScript=(url,name)=>{
  if(globalThis[name]) return Promise.resolve(globalThis[name]);
  if(typeof document==='undefined'&&typeof importScripts==='function'){
    importScripts(new URL('../../vendor/'+url,import.meta.url).href);
    return Promise.resolve(globalThis[name]);
  }
  if(!scripts.has(name)) scripts.set(name,new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=new URL('../../vendor/'+url,import.meta.url);
    script.onload=()=>resolve(globalThis[name]);
    script.onerror=()=>{scripts.delete(name);reject(new Error('Не удалось загрузить библиотеку '+name));};
    document.head.append(script);
  }));
  return scripts.get(name);
};
const zipLibrary=()=>loadScript('jszip.js','JSZip');
const pdfLibrary=()=>loadScript('pdf-lib.js','PDFLib');
const fontFaces=new Map();

export function checkFile(file) {
  if(!file.size) throw new Error('Выбран пустой файл.');
}
export function saveFile(blob,name) {
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export const fileName=name=>name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,100)||'Конспект';
export function canvasBlob(canvas,type='image/png',quality) {
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Не удалось сохранить изображение')),type,quality));
}
const storedImage=/^image\/(png|jpeg|webp|gif|avif)$/;
const imageType=/^image\/(?:png|jpeg|webp|gif|avif|svg\+xml|heic|heif|bmp|x-ms-bmp|tiff|x-icon)$/;
const extensions={png:'png',jpg:'jpeg',jpeg:'jpeg',webp:'webp',gif:'gif',avif:'avif',svg:'svg+xml',heic:'heic',heif:'heif',bmp:'bmp',tiff:'tiff',tif:'tiff',ico:'x-icon'};
const staticSvgElements=new Set('svg g defs title desc path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath mask pattern use symbol'.split(' '));

async function cleanSVG(blob){
  const source=await blob.text();
  if(/<!DOCTYPE|<!ENTITY/i.test(source))throw new Error('SVG с внешними определениями не поддерживается.');
  const doc=new DOMParser().parseFromString(source,'image/svg+xml');
  const root=doc.documentElement;
  if(root.localName!=='svg'||root.namespaceURI!=='http://www.w3.org/2000/svg')throw new Error('Не удалось прочитать SVG.');
  for(const element of [root,...root.querySelectorAll('*')]){
    if(element.namespaceURI!==root.namespaceURI||!staticSvgElements.has(element.localName)){element.remove();continue;}
    for(const attr of Array.from(element.attributes)){
      const name=attr.localName.toLowerCase(),value=attr.value.trim();
      const local=/^#[\w.:-]+$/.test(value);
      const safePaint=/^url\(\s*#[\w.:-]+\s*\)$/.test(value);
      if(name.startsWith('on')||['style','src','base','cursor','filter'].includes(name)
        ||name==='href'&&!local||name!=='xmlns'&&value.includes('\\')||/url\(/i.test(value)&&!safePaint){
        element.removeAttributeNode(attr);
      }
    }
  }
  return new Blob([new XMLSerializer().serializeToString(root)],{type:'image/svg+xml'});
}

export async function decodeImage(blob) {
  if(!imageType.test(blob.type))throw new Error('Формат изображения не поддерживается этим браузером.');
  const img=new Image(),url=URL.createObjectURL(blob);
  try{
    img.src=url;
    await img.decode().catch(()=>{throw new Error('Браузер не смог декодировать изображение ('+blob.type+').');});
    if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>55_000_000)throw new Error('Размер изображения слишком большой.');
    return img;
  }finally{URL.revokeObjectURL(url);}
}

export async function prepareImage(file){
  checkFile(file);
  const inferred=extensions[file.name?.split('.').at(-1).toLowerCase()];
  const originalName=file.name||'Изображение';
  const validType=imageType.test(file.type)?file.type:inferred?'image/'+inferred:'';
  if(!validType)throw new Error('Формат изображения не поддерживается.');
  const source=file.type===validType?file:file.slice(0,file.size,validType);
  const decoded=await decodeImage(validType==='image/svg+xml'?await cleanSVG(source):source);
  const shrink=Math.min(1,2600/Math.max(decoded.naturalWidth,decoded.naturalHeight));
  if(storedImage.test(source.type)&&shrink===1)return {blob:source,name:originalName,width:decoded.naturalWidth,height:decoded.naturalHeight};
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(decoded.naturalWidth*shrink));
  canvas.height=Math.max(1,Math.round(decoded.naturalHeight*shrink));
  try{
    canvas.getContext('2d').drawImage(decoded,0,0,canvas.width,canvas.height);
    const jpeg=source.type==='image/jpeg';
    const blob=await canvasBlob(canvas,jpeg?'image/jpeg':'image/png',.93);
    return {blob,name:originalName.replace(/\.[^.]+$/,'')+(jpeg?'.jpg':'.png'),width:canvas.width,height:canvas.height};
  }finally{canvas.width=canvas.height=1;}
}
export async function registeredFont(item) {
  if(!item||!item.blob.type.startsWith('font/'))return 'Caveat';
  if(!fontFaces.has(item.id)) fontFaces.set(item.id,(async()=>{
    const name='DrawFont_'+item.id.replaceAll('-','');
    const face=new FontFace(name,await item.blob.arrayBuffer());
    await face.load();document.fonts.add(face);
    return name;
  })().catch(error=>{fontFaces.delete(item.id);throw error;}));
  return fontFaces.get(item.id);
}
async function pdfDocument(blob) {
  const pdf=await import('../../vendor/pdf.mjs');
  pdf.GlobalWorkerOptions.workerSrc=new URL('../../vendor/pdf.worker.mjs',import.meta.url).href;
  const initial=new Uint8Array(await blob.slice(0,65536).arrayBuffer());
  const range=new pdf.PDFDataRangeTransport(blob.size,initial,true);
  let task;
  range.requestDataRange=(begin,end)=>blob.slice(begin,end).arrayBuffer()
    .then(bytes=>range.onDataRange(begin,new Uint8Array(bytes)))
    .catch(()=>task?.destroy());
  task=pdf.getDocument({range,length:blob.size,disableAutoFetch:true,disableStream:true,isEvalSupported:false,useWasm:false,
    cMapUrl:new URL('../../vendor/cmaps/',import.meta.url).href,cMapPacked:true,
    standardFontDataUrl:new URL('../../vendor/standard_fonts/',import.meta.url).href});
  return task.promise;
}

export class Media {
  constructor(attachments) {
    this.attachments=new Map(attachments.map(item=>[item.id,item]));
    this.images=new Map();
    this.pdfs=new Map();
    this.backgrounds=new Map();
    this.glyphProfiles=new Map();
  }
  async glyphProfile(id){
    if(!this.glyphProfiles.has(id)){
      const blob=this.attachments.get(id)?.blob;
      const profile=async()=>{
        ensure(blob?.type===GLYPH_ASSET_TYPE&&blob.size<=MAX_EXPANDED,'В тетради отсутствует сохранённый почерк.');
        const value=JSON.parse(await blob.text());
        ensure(value&&text(value.title,120)&&value.glyphs&&validGlyphs(value.glyphs),'Повреждены данные почерка.');
        return value;
      };
      this.glyphProfiles.set(id,profile());
    }
    return this.glyphProfiles.get(id);
  }
  async page(page,objects,backgroundLimit) {
    const ids=new Set(objects.filter(o=>o.type==='image').map(o=>o.attachment));
    const images=new Map();
    await Promise.all([...ids].map(async id=>{
      const item=this.attachments.get(id);
      if(item)images.set(id,this.images.get(id)??await decodeImage(item.blob));
    }));
    this.images=images;
    const families=new Set(['Caveat']),glyphs=new Map();
    for(const item of objects) if(item.layout===1){
      if(item.font==='custom')glyphs.set(item.fontAttachment,null);
      else families.add(item.font);
    }
    for(const item of objects) if(item.type==='text'){
      if(item.layout===1)continue;
      if(item.fontAttachment)item.font=await registeredFont(this.attachments.get(item.fontAttachment));
      else if(item.font==='Marck Script')families.add(item.font);
    }
    await Promise.all([...families].map(loadHandwritingFont));
    await Promise.all([...glyphs.keys()].map(async id=>glyphs.set(id,await this.glyphProfile(id))));
    return {images,glyphs,pdfImage:await this.background(page,backgroundLimit)};
  }
  async background(page,limit=2600) {
    if(!page.pdf)return null;
    const cacheKey=page.id+':'+limit;
    if(this.backgrounds.has(cacheKey))return this.backgrounds.get(cacheKey);
    const {attachment,index}=page.pdf,item=this.attachments.get(attachment);
    if(!item)throw new Error('Оригинал PDF отсутствует.');
    if(!this.pdfs.has(attachment))this.pdfs.set(attachment,pdfDocument(item.blob));
    const doc=await this.pdfs.get(attachment),p=await doc.getPage(index+1);
    const vp=p.getViewport({scale:1});
    const ratio=Math.min(2,(devicePixelRatio||1)*page.width/vp.width,limit/Math.max(vp.width,vp.height));
    const viewport=p.getViewport({scale:ratio});
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    await p.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
    p.cleanup();
    this.backgrounds.set(cacheKey,canvas);
    if(this.backgrounds.size>3)this.backgrounds.delete(this.backgrounds.keys().next().value);
    return canvas;
  }
  destroy(){for(const p of this.pdfs.values())p.then(doc=>doc.destroy()).catch(()=>{});this.pdfs.clear();this.images.clear();this.backgrounds.clear();this.glyphProfiles.clear();}
}
export async function fromPDF(file,subjectId=null) {
  checkFile(file);
  const blob=new Blob([file],{type:'application/pdf'}), doc=await pdfDocument(blob);
  try{
    const book=makeNotebook(file.name?.replace(/\.pdf$/i,'')||'Документ PDF',subjectId,'#a5aec7');
    const attachment={id:uuid(),bookId:book.id,name:file.name||'Документ.pdf',blob};
    const pages=[];
    for(let i=0;i<doc.numPages;i++){
      const source=await doc.getPage(i+1),{width,height}=source.getViewport({scale:1});
      const scale=Math.min(1,4000/Math.max(width,height));
      const page={...makePage(book.id,{paper:'blank'}),width,height};
      page.width=Math.max(1,width*scale);page.height=Math.max(1,height*scale);
      page.pdf={attachment:attachment.id,index:i};
      pages.push(page);
      source.cleanup();
    }
    book.pageIds=pages.map(page=>page.id);
    return {book,pages,attachments:[attachment],objects:[],journal:[]};
  }finally{await doc.destroy();}
}

function ensure(condition,message='Структура архива Draw повреждена.') {
  if(!condition)throw new Error(message);
}
const bounded=(x,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
const text=(x,max)=>typeof x==='string'&&x.length<=max;
const hex=x=>typeof x==='string'&&/^#[\da-f]{6}$/i.test(x);
const id=x=>typeof x==='string'&&idPattern.test(x);
const instant=x=>typeof x==='string'&&x.length<=35&&Number.isFinite(Date.parse(x));
const point=p=>Array.isArray(p)&&p.length>=2&&p.length<=6&&p.every(n=>bounded(n,-1e9,1e12))&&p.slice(0,2).every(n=>bounded(n,-20000,20000));
const runs=value=>Array.isArray(value)&&value.every(run=>run&&text(run.text,10000)&&[run.bold,run.underline].every(flag=>flag===undefined||typeof flag==='boolean'));
const sample=g=>g&&bounded(g.advance,.05,4)&&Array.isArray(g.paths)&&g.paths.length<=40&&
  g.paths.every(path=>Array.isArray(path)&&path.length<=1500&&path.every(p=>Array.isArray(p)&&p.length===2&&p.every(n=>bounded(n,-1,4))));
function validGlyphs(glyphs){
  if(!glyphs)return true;
  if(typeof glyphs!=='object'||Array.isArray(glyphs))return false;
  const entries=Object.entries(glyphs);
  return entries.length<=300&&entries.every(([key,g])=>Array.from(key).length===1&&sample(g)&&
    (!g.variants||Array.isArray(g.variants)&&g.variants.length<=6&&g.variants.every(sample)));
}
function validWritingLayout(o){
  return o.layout===1&&hex(o.color)&&bounded(o.size,.01,1500)&&bounded(o.capSize,.01,1500)&&
    bounded(o.step,.01,4000)&&bounded(o.baseline,0,o.h)&&
    (o.font==='custom'?id(o.fontAttachment):HANDWRITING_FONTS.includes(o.font)&&!o.fontAttachment);
}
function validObject(o) {
  if(!o||!id(o.id)||!id(o.pageId)||!id(o.bookId)||!instant(o.created)||!bounded(o.order,0,1e15))return false;
  if(o.matrix&&(!Array.isArray(o.matrix)||o.matrix.length!==6||!o.matrix.every(n=>bounded(n,-1e5,1e5))))return false;
  if(o.type==='stroke'||o.type==='shape'){
    if(!Array.isArray(o.points)||!o.points.length||o.points.length>100000||!o.points.every(point))return false;
    const {style}=o;
    if(!style||!hex(style.color)||!bounded(style.opacity,0,1)||!bounded(style.width,.1,300))return false;
    if(o.type==='stroke')return ['pen','marker','pencil','brush'].includes(o.tool);
    return o.points.length>=2&&['rectangle','ellipse','curve','line','arrow','doubleArrow','semicircle','polygon'].includes(o.kind)&&(!Object.hasOwn(o,'bend')||bounded(o.bend,-2,2));
  }
  if(![o.x,o.y].every(n=>bounded(n,-1e5,1e5))||![o.w,o.h].every(n=>bounded(n,0,12000)))return false;
  if(o.type==='flag')return ['lecture','practice','lab','homework'].includes(o.category)&&text(o.title,120)&&instant(o.date);
  if(o.type==='image')return id(o.attachment)&&(!o.crop||(Array.isArray(o.crop)&&o.crop.length===4&&o.crop.every(n=>bounded(n,0,1))&&o.crop[2]>0&&o.crop[3]>0&&o.crop[0]+o.crop[2]<=1.00001&&o.crop[1]+o.crop[3]<=1.00001));
  if(o.type==='table'){
    if(!Array.isArray(o.cells)||!o.cells.length||!Array.isArray(o.cells[0])||!o.cells[0].length||
      !o.cells.every(row=>Array.isArray(row)&&row.length===o.cells[0].length&&row.every(s=>text(s,10000))))return false;
    if(o.layout===1&&!bounded(o.cellPad,0,o.w/o.cells[0].length/2))return false;
    const metrics=o.layout===1?validWritingLayout(o):bounded(o.step,8,100)&&bounded(o.size,6,200)&&hex(o.color)&&validGlyphs(o.glyphs);
    return !o.rows&&o.layout!==1||metrics&&Array.isArray(o.rows)&&o.rows.length===o.cells.length&&o.rows.every(row=>row&&bounded(row.height,o.layout===1?.01:o.step,12000)&&
        Array.isArray(row.lines)&&row.lines.length===o.cells[0].length&&row.lines.every(cell=>Array.isArray(cell)&&cell.every(runs)));
  }
  // Keep existing archives and their revision history readable after removing this tool.
  if(o.type==='graph')return ['function','table'].includes(o.sourceKind)&&text(o.source,10000)&&Array.isArray(o.series)&&o.series.length<=4096&&o.series.every(p=>p===null||Array.isArray(p)&&p.length===2&&p.every(n=>bounded(n,-1e15,1e15)))&&[o.xmin,o.xmax,o.ymin,o.ymax].every(n=>bounded(n,-1e8,1e8))&&o.xmin<o.xmax&&o.ymin<o.ymax&&hex(o.color)&&bounded(o.lineWidth,0,15)&&bounded(o.pointSize,0,15)&&[o.xLabel,o.yLabel,o.legend].every(label=>text(label,100));
  if(o.type==='text'&&o.layout===1)return text(o.text,10000)&&validWritingLayout(o)&&Array.isArray(o.lines)&&o.lines.length>0&&o.lines.every(runs);
  if(o.type!=='text'||!text(o.text,10000)||!hex(o.color)||!bounded(o.size,6,200)||!bounded(o.lineHeight,.8,4)||!bounded(o.spacing,-8,40)||o.fontAttachment&&!id(o.fontAttachment))return false;
  if(o.font!==undefined&&!/^(?:Caveat|Marck Script|DrawFont_[a-f0-9]{32})$/i.test(o.font))return false;
  return validGlyphs(o.glyphs)&&(!o.lines||bounded(o.step,8,200)&&Array.isArray(o.lines)&&o.lines.every(runs));
}
function validPage(p,bookId) {
  return p&&id(p.id)&&p.bookId===bookId&&bounded(p.width,1,4000)&&bounded(p.height,1,4000)&&bounded(p.spacing,8,100)&&['grid','lines','blank'].includes(p.paper)&&(!p.pdf||id(p.pdf.attachment)&&p.pdf.index>=0&&Number.isSafeInteger(p.pdf.index));
}
export function validateBundle(meta) {
  ensure(meta?.format==='draw'&&meta.version===1,'Версия архива Draw не поддерживается.');
  const {book,subject,pages,objects,attachments,journal=[]}=meta;
  ensure(book&&id(book.id)&&text(book.title,120)&&hex(book.color)&&instant(book.created)&&instant(book.updated)&&(!book.opened||instant(book.opened))&&(!book.deleted||instant(book.deleted))&&Number.isSafeInteger(book.revision)&&book.revision>=0&&(!book.subjectId||id(book.subjectId)));
  if(subject)ensure(id(subject.id)&&book.subjectId===subject.id&&text(subject.title,120)&&hex(subject.color));
  ensure(Array.isArray(pages)&&pages.length>0&&pages.every(p=>validPage(p,book.id)));
  const pageIds=new Set(pages.map(p=>p.id));
  ensure(Array.isArray(book.pageIds)&&book.pageIds.length===pages.length&&pageIds.size===pages.length&&new Set(book.pageIds).size===pages.length&&book.pageIds.every(p=>pageIds.has(p)));
  ensure(Array.isArray(attachments)&&attachments.every(a=>a&&id(a.id)&&text(a.name,255)&&assetType(a.type)&&Number.isSafeInteger(a.size)&&a.size>0));
  const assetIds=new Map(attachments.map(a=>[a.id,a.type]));
  const hasAssets=o=>(!o.attachment||assetIds.has(o.attachment))&&
    (!o.fontAttachment||(o.layout===1?assetIds.get(o.fontAttachment)===GLYPH_ASSET_TYPE:assetIds.has(o.fontAttachment)));
  ensure(assetIds.size===attachments.length&&(!book.cover||assetIds.has(book.cover))&&pages.every(p=>!p.pdf||assetIds.has(p.pdf.attachment)));
  ensure(Array.isArray(objects)&&objects.every(o=>validObject(o)&&o.bookId===book.id&&pageIds.has(o.pageId)&&hasAssets(o)));
  ensure(new Set(objects.map(o=>o.id)).size===objects.length);
  ensure(Array.isArray(journal)&&journal.every(j=>j&&id(j.id)&&j.bookId===book.id&&instant(j.at)&&text(j.operation,150)&&
    (j.notebook===undefined||text(j.notebook,120))&&(j.subject===undefined||text(j.subject,120))&&(j.pageId==null||id(j.pageId))&&
    bounded(j.revision,0,book.revision)&&Array.isArray(j.changes)&&j.changes.every(c=>{
    if(!c)return false;
    if(c.store==='objects')return id(c.id)&&[c.before,c.after].every(o=>o===null||(validObject(o)&&o.id===c.id&&o.bookId===book.id&&hasAssets(o)));
    if(c.store==='pages')return id(c.id)&&[c.before,c.after].every(p=>p===null||(validPage(p,book.id)&&p.id===c.id&&(!p.pdf||assetIds.has(p.pdf.attachment))));
    if(c.store!=='book')return false;
    return [c.before,c.after].every(value=>{
      if(c.id==='pageIds')return Array.isArray(value)&&value.length>0&&new Set(value).size===value.length&&value.every(id);
      if(c.id==='title')return text(value,120);
      if(c.id==='color')return hex(value);
      if(c.id==='deleted')return value===null||instant(value);
      if(c.id==='subjectId')return value===null||id(value);
      if(c.id==='cover')return value===null||assetIds.has(value);
      if(c.id==='paper')return value===null||['grid','lines','blank'].includes(value);
      return false;
    });
  })));
  ensure(new Set(journal.map(j=>j.id)).size===journal.length);
  const records=new Map(pages.map(p=>[p.id,p]));
  let order=book.pageIds;
  for(const j of [...journal].sort((a,b)=>b.revision-a.revision)){
    let structural=false;
    for(const c of [...j.changes].reverse()){
      if(c.store==='pages'){structural=true;if(c.before)records.set(c.id,c.before);else records.delete(c.id);}
      if(c.store==='book'&&c.id==='pageIds'){structural=true;order=c.before;}
    }
    if(structural) ensure(order.length===records.size&&order.every(key=>records.has(key)));
  }
  return meta;
}
export const toArchive=bundle=>archiveWorker('encode',bundle);
export const fromArchive=file=>archiveWorker('decode',file);
export const toDelta=value=>archiveWorker('encode-delta',value);
export const fromDelta=file=>archiveWorker('decode-delta',file);

function blobMetadata(attachments){
  return attachments.map(({id,name,blob})=>({id,name,type:blob.type,size:blob.size}));
}

function archiveWorker(kind,value){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('../workers/archive-worker.js?v=115',import.meta.url));
    const done=(output,error)=>{
      clearTimeout(timer);worker.terminate();
      if(error)reject(new Error(error));else resolve(output);
    };
    const timer=setTimeout(()=>done(null,'Обработка архива заняла слишком много времени.'),90000);
    worker.onmessage=({data})=>done(data.value,data.error);
    worker.onerror=()=>done(null,'Не удалось запустить обработчик архива.');
    worker.postMessage({kind,value});
  });
}
export async function encodeArchive(bundle) {
  const attachments=blobMetadata(bundle.attachments);
  const meta={format:'draw',version:1,book:bundle.book,subject:bundle.subject,pages:bundle.pages,objects:bundle.objects,attachments,journal:bundle.journal??[]};
  validateBundle(meta);
  return encodeZip('notebook.json',meta,bundle.attachments);
}
async function encodeZip(name,meta,attachments){
  return writeZip(name,meta,attachments);
}
export async function decodeArchive(file) {
  const result=await decodeZip(file,'notebook.json',validateBundle);
  return {...result,journal:result.journal??[]};
}
async function decodeZip(file,name,validate){
  checkFile(file);
  const allowed=entry=>entry===name||entry==='assets/'||entry.startsWith('assets/')&&id(entry.slice(7));
  const archive=await openZip(file,{allowed,maxMetadata:MAX_EXPANDED});
  const contents=await archive.get(name,true);
  if(contents){
    const data=validate(JSON.parse(await contents.text()));
    const count=archive.entries.size-1-Number(archive.entries.has('assets/'));
    ensure(count===data.attachments.length);
    const attachments=[];
    let supported=true;
    for(const item of data.attachments){
      const path='assets/'+item.id;
      ensure(archive.entries.get(path)?.lengthOut===item.size);
      const blob=await archive.get(path);
      if(!blob){supported=false;break;}
      attachments.push({id:item.id,bookId:data.book.id,name:item.name,blob:blob.slice(0,blob.size,item.type)});
    }
    if(supported)return {...data,attachments};
  }
  ensure(file.size<=MAX_EXPANDED,'Для этого архива требуется браузер с потоковой распаковкой ZIP.');
  const JSZip=await zipLibrary(), zip=await JSZip.loadAsync(await file.arrayBuffer());
  const entries=Object.values(zip.files);
  ensure(entries.filter(entry=>entry.dir).every(entry=>entry.name==='assets/')&&entries.filter(entry=>!entry.dir).every(entry=>{
    return entry.unsafeOriginalName===entry.name&&(entry.name===name||entry.name.startsWith('assets/')&&id(entry.name.slice(7)))&&bounded(entry._data.uncompressedSize,1,MAX_EXPANDED);
  }),'Архив содержит неожиданные или небезопасные пути.');
  ensure(entries.reduce((sum,entry)=>sum+(entry.dir?0:entry._data.uncompressedSize),0)<=MAX_EXPANDED,'Слишком большой распакованный архив.');
  const manifest=zip.file(name);
  ensure(manifest,'В архиве нет '+name+'.');
  const data=validate(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await unpack(manifest))));
  const assetCount=entries.filter(entry=>!entry.dir&&entry.name!==name).length;
  ensure(assetCount===data.attachments.length);
  const attachments=[];
  for(const item of data.attachments){
    const entry=zip.file('assets/'+item.id);
    ensure(entry&&entry._data.uncompressedSize===item.size);
    attachments.push({id:item.id,bookId:data.book.id,name:item.name,blob:new Blob([await unpack(entry)],{type:item.type})});
  }
  return {...data,attachments};
}
function serializeInk(object){
  if(!object)return object;
  const {ink,...rest}=packInk(object);
  if(!ink)return object;
  let binary='';
  for(let i=0;i<ink.length;i+=8192)binary+=String.fromCharCode(...ink.subarray(i,i+8192));
  return {...rest,ink:btoa(binary)};
}
function deserializeInk(object){
  if(!object?.ink)return object;
  ensure(typeof object.ink==='string');
  return unpackInk({...object,ink:Uint8Array.from(atob(object.ink),char=>char.charCodeAt(0))});
}
export async function encodeDelta({bundle,base,known}){
  const at=bundle.journal.findIndex(entry=>entry.id===base);
  if(at<0||at===bundle.journal.length-1)throw new Error('Базовая версия блокнота недоступна.');
  const seen=new Set(known),atRevision=bundle.journal[at].revision,entries=bundle.journal.slice(at+1),touched=new Map();
  for(const entry of entries)for(const change of entry.changes){
    if(change.store==='pages'||change.store==='objects'){
      const after=change.store==='objects'?serializeInk(change.after):change.after;
      touched.set(change.store+':'+change.id,{store:change.store,id:change.id,after});
    }
  }
  const journal=entries.map(entry=>{
    const packed=packRevision(entry);
    return {...packed,changes:entry.changes.map((change,i)=>change.store==='objects'?
      {...packed.changes[i],before:serializeInk(change.before)}:change)};
  });
  const attachments=bundle.attachments.filter(item=>!seen.has(item.id));
  const data={format:'draw-delta',version:1,base,atRevision,book:bundle.book,subject:bundle.subject,changes:[...touched.values()],
    journal,attachments:blobMetadata(attachments),assetIds:bundle.attachments.map(item=>item.id)};
  return encodeZip('delta.json',data,attachments);
}
export function decodeDelta(file){
  return decodeZip(file,'delta.json',meta=>{
    ensure(meta?.format==='draw-delta'&&meta.version===1&&id(meta.base)&&id(meta.book?.id)&&Number.isSafeInteger(meta.atRevision));
    ensure(Array.isArray(meta.journal)&&meta.journal.length&&Array.isArray(meta.changes)&&Array.isArray(meta.attachments)&&Array.isArray(meta.assetIds)&&meta.assetIds.every(id));
    ensure(meta.attachments.every(a=>id(a?.id)&&text(a.name,255)&&assetType(a.type)&&Number.isSafeInteger(a.size)&&a.size>0));
    return meta;
  });
}
export function applyDelta(bundle,delta,stamp){
  const base=bundle.journal.at(-1)?.id??bundle.book.id;
  ensure(base===delta.base&&bundle.book.id===delta.book.id&&bundle.book.revision===delta.atRevision&&delta.journal.at(-1)?.id===stamp,'Нарушена последовательность версий Draw.');
  const maps={pages:new Map(bundle.pages.map(p=>[p.id,p])),objects:new Map(bundle.objects.map(o=>[o.id,o]))};
  for(const change of delta.changes){
    ensure(id(change?.id)&&Object.hasOwn(maps,change.store));
    const target=maps[change.store];
    if(change.after){
      ensure(change.after.id===change.id);
      target.set(change.id,change.store==='objects'?deserializeInk(change.after):change.after);
    }else target.delete(change.id);
  }
  const assets=new Map([...bundle.attachments,...delta.attachments].map(a=>[a.id,a]));
  const attachments=delta.assetIds.map(id=>assets.get(id));
  ensure(attachments.every(Boolean));
  const objects=[...maps.objects.values()],pages=[...maps.pages.values()];
  const raw=delta.journal.map(entry=>({...entry,changes:entry.changes.map(c=>c.store==='objects'?{...c,before:deserializeInk(c.before)}:c)}));
  const journal=[...bundle.journal,...unpackHistory(raw,objects)];
  const updated={book:delta.book,subject:delta.subject,pages,objects,attachments,journal};
  validateBundle({...updated,format:'draw',version:1,attachments:blobMetadata(attachments)});
  return updated;
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++)i=i&1?(i>>>1)^0xedb88320:i>>>1;
  return i>>>0;
});
function unpack(entry){
  const size=entry._data.uncompressedSize;
  const all=new Uint8Array(size), stream=entry.internalStream('uint8array');
  return new Promise((resolve,reject)=>{
    let offset=0,crc=0xffffffff;
    stream.on('data',chunk=>{
      if(offset+chunk.length>size){stream.pause();reject(new Error('Распакованный файл превышает заявленный размер.'));return;}
      all.set(chunk,offset);offset+=chunk.length;
      for(const byte of chunk)crc=(crc>>>8)^crcTable[(crc^byte)&255];
    }).on('error',reject).on('end',()=>{
      if(offset!==size||((crc^0xffffffff)>>>0)!==(entry._data.crc32>>>0)){
        reject(new Error('Проверка целостности архива .draw не пройдена.'));
      }else resolve(all);
    }).resume();
  });
}

export async function readWritingDocument(file){
  checkFile(file);
  if(/\.txt$/i.test(file.name)){
    if(file.size>32*1024*1024)throw new Error('Текст слишком велик для вставки за один раз. Разделите его на несколько файлов.');
    const bytes=await file.arrayBuffer();
    let text;
    if(new Uint8Array(bytes,0,Math.min(2,bytes.byteLength)).join(',')==='255,254')text=new TextDecoder('utf-16le').decode(bytes);
    else if(new Uint8Array(bytes,0,Math.min(2,bytes.byteLength)).join(',')==='254,255')text=new TextDecoder('utf-16be').decode(bytes);
    else{
      try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
      catch{text=new TextDecoder('windows-1251').decode(bytes);}
    }
    return {blocks:text.replaceAll('\r\n','\n').replaceAll('\r','\n').split('\n').map(text=>({type:'paragraph',runs:[{text}]})),warnings:[]};
  }
  if(!/\.docx$/i.test(file.name))throw new Error('Выберите файл DOCX или TXT.');
  const JSZip=await zipLibrary(),zip=await JSZip.loadAsync(await file.arrayBuffer()),read=new Map();
  let expanded=0;
  const entry=async(name,limit,optional=false)=>{
    if(read.has(name))return read.get(name);
    const source=zip.file(name);
    if(optional&&!source)return null;
    ensure(source&&source.unsafeOriginalName===name&&bounded(source._data.uncompressedSize,1,limit),'Документ Word повреждён или превышает доступный объём распаковки.');
    expanded+=source._data.uncompressedSize;
    ensure(expanded<=96*1024*1024,'Документ Word содержит слишком много данных для распаковки в браузере.');
    const data=await unpack(source);
    read.set(name,data);
    return data;
  };
  const xml=async(name,optional=false)=>{
    const bytes=await entry(name,16*1024*1024,optional);
    if(!bytes)return null;
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    ensure(!/<!(?:DOCTYPE|ENTITY)\b/i.test(text),'Этот XML использует неподдерживаемые объявления.');
    const parsed=new DOMParser().parseFromString(text,'application/xml');
    ensure(!parsed.querySelector('parsererror'),'Повреждена структура документа Word.');
    return parsed;
  };
  const elements=(node,name)=>[...(node?.children??[])].filter(el=>el.localName===name);
  const descendants=(node,name)=>[...(node?.getElementsByTagNameNS('*',name)??[])];
  const attr=(node,name)=>[...(node?.attributes??[])].find(a=>a.localName===name)?.value;
  const [document,rels,numbering,styles]=await Promise.all([
    xml('word/document.xml'),xml('word/_rels/document.xml.rels',true),xml('word/numbering.xml',true),xml('word/styles.xml',true),
  ]);
  const child=(node,name)=>elements(node,name)[0];
  const styleNodes=new Map(descendants(styles,'style').map(el=>[attr(el,'styleId'),el]));
  const format=(props,base)=>{
    const flag=(name,otherwise)=>{
      const element=child(props,name);
      return element?!['0','false','off','none'].includes(attr(element,'val')):otherwise;
    };
    return {bold:flag('b',flag('bCs',base.bold)),underline:flag('u',base.underline)};
  };
  const defaults=format(descendants(styles,'rPrDefault').map(el=>child(el,'rPr'))[0],{bold:false,underline:false});
  const applyStyle=(id,base,visited=new Set())=>{
    const node=styleNodes.get(id);
    if(!node||visited.has(id)||visited.size>=32)return base;
    visited.add(id);
    return format(child(node,'rPr'),applyStyle(attr(child(node,'basedOn'),'val'),base,visited));
  };
  const relationships=new Map(descendants(rels,'Relationship').filter(el=>attr(el,'TargetMode')!=='External').map(el=>[attr(el,'Id'),attr(el,'Target')]));
  const nums=new Map(descendants(numbering,'num').map(el=>[attr(el,'numId'),attr(child(el,'abstractNumId'),'val')]));
  const abstract=new Map(descendants(numbering,'abstractNum').map(el=>[attr(el,'abstractNumId'),new Map(elements(el,'lvl').map(level=>
    [attr(level,'ilvl'),attr(child(level,'numFmt'),'val')]))]));
  const counters=new Map(),warnings=[],blocks=[],assets=new Map();
  const wrappers=new Set(['hyperlink','smartTag','sdt','sdtContent','customXml','ins','moveTo','fldSimple']);
  function* ordered(node,kinds){
    for(const el of node?.children??[]){
      if(kinds.includes(el.localName))yield el;
      else if(wrappers.has(el.localName))yield* ordered(el,kinds);
      else if(el.localName==='AlternateContent'){
        yield* ordered(child(el,'Choice')??child(el,'Fallback'),kinds);
      }
    }
  }
  const image=async(node)=>{
    const target=relationships.get(attr(node,'embed')??attr(node,'id'));
    if(!target||!/^\/?(?:word\/)?media\/[\w .-]+$/i.test(target)){
      warnings.push('В документе есть изображение, которое нужно вставить отдельно.');return null;
    }
    const path=target.startsWith('media/')?'word/'+target:target.replace(/^\//,'');
    if(!assets.has(path)){
      const fileName=path.split('/').at(-1),extension=extensions[fileName.split('.').at(-1).toLowerCase()];
      try{
        if(!extension)throw new Error();
        assets.set(path,new File([await entry(path,48*1024*1024)],fileName,{type:'image/'+extension}));
      }catch{
        warnings.push('Вставьте изображение '+fileName+' отдельно.');return null;
      }
    }
    return {type:'image',file:assets.get(path)};
  };
  const paragraph=async node=>{
    const props=child(node,'pPr'),styleId=attr(child(props,'pStyle'),'val')??'';
    const styleNode=styleNodes.get(styleId);
    const styleName=attr(child(styleNode,'name'),'val')??styleId;
    const heading=/^(?:heading|title|заголовок)\s*\d*$/i.test(styleName)||
      Boolean(child(props,'outlineLvl')??child(child(styleNode,'pPr'),'outlineLvl'));
    const paragraphStyle=format(child(props,'rPr'),applyStyle(styleId,{...defaults,bold:defaults.bold||heading}));
    const num=child(props,'numPr'),id=attr(child(num,'numId'),'val'),level=attr(child(num,'ilvl'),'val')??'0';
    let runs=[];
    const result=[];
    if(id&&id!=='0'){
      const key=id+':'+level,count=(counters.get(key)??0)+1;
      counters.set(key,count);
      runs.push({text:'  '.repeat(Math.max(0,Math.min(8,Number(level)||0)))+(abstract.get(nums.get(id))?.get(level)==='bullet'?'• ':count+'. ')});
    }
    const flush=()=>{
      if(runs.length){result.push({type:'paragraph',runs,heading});runs=[];}
    };
    for(const run of ordered(node,['r'])){
      const rp=child(run,'rPr'),runStyle=format(rp,applyStyle(attr(child(rp,'rStyle'),'val'),paragraphStyle));
      let value='';
      const add=()=>{
        if(value){runs.push({text:value,...runStyle});value='';}
      };
      for(const part of ordered(run,['t','br','cr','tab','noBreakHyphen','drawing','pict','object'])){
        if(part.localName==='t')value+=part.textContent;
        else if(part.localName==='br'||part.localName==='cr')value+='\n';
        else if(part.localName==='tab')value+='\t';
        else if(part.localName==='noBreakHyphen')value+='\u2011';
        else{
          for(const node of [...descendants(part,'blip'),...descendants(part,'imagedata')]){
            const asset=await image(node);
            if(asset){add();flush();result.push(asset);}
          }
        }
      }
      add();
    }
    flush();
    return result.length?result:[{type:'paragraph',runs:[],heading}];
  };
  const table=async (el,depth=0)=>{
    if(depth>12)throw new Error('Документ Word содержит слишком глубоко вложенные таблицы.');
    const items=[];
    let rows=[];
    const allRows=[...ordered(el,['tr'])];
    let columns=elements(child(el,'tblGrid'),'gridCol').length;
    for(const row of allRows){
      let count=0;
      for(const cell of ordered(row,['tc'])){
        const span=Number(attr(child(child(cell,'tcPr'),'gridSpan'),'val'))||1;
        count+=Math.min(100,Math.max(1,span));
      }
      columns=Math.max(columns,count);
    }
    if(!columns)return items;
    const repeatHeader=Boolean(child(child(allRows[0],'trPr'),'tblHeader'));
    const flush=()=>{
      if(rows.length)items.push({type:'table',rows,repeatHeader});
      rows=[];
    };
    for(const row of allRows){
      const cells=[],extras=[];
      for(const cell of ordered(row,['tc'])){
        const runs=[];
        let hasParagraph=false;
        for(const content of ordered(cell,['p','tbl'])){
          if(content.localName==='tbl'){
            extras.push(...await table(content,depth+1));continue;
          }
          if(hasParagraph)runs.push({text:'\n'});
          hasParagraph=true;
          for(const part of await paragraph(content)){
            if(part.type==='paragraph')runs.push(...part.runs);
            else extras.push(part);
          }
        }
        cells.push(runs);
        const span=Number(attr(child(child(cell,'tcPr'),'gridSpan'),'val'))||1;
        for(let i=1;i<Math.min(100,span);i++)cells.push([]);
      }
      while(cells.length<columns)cells.push([]);
      rows.push(cells);
      if(extras.length){flush();items.push(...extras);}
    }
    flush();
    return items;
  };
  for(const el of ordered(descendants(document,'body')[0],['p','tbl'])){
    const content=el.localName==='p'?await paragraph(el):await table(el);
    for(const block of content)blocks.push(block);
  }
  return {blocks,warnings:[...new Set(warnings)]};
}
export function forkBundle(bundle,title,{keepHistory=false}={}) {
  const map=new Map();
  const translate=value=>{
    if(!map.has(value))map.set(value,uuid());
    return map.get(value);
  };
  const book={...bundle.book,id:translate(bundle.book.id),title,deleted:null,opened:null,created:now(),updated:now(),pageIds:bundle.book.pageIds.map(translate),cover:bundle.book.cover?translate(bundle.book.cover):null};
  const page=p=>({...p,id:translate(p.id),bookId:book.id,pdf:p.pdf?{...p.pdf,attachment:translate(p.pdf.attachment)}:null});
  const object=o=>({...o,id:translate(o.id),bookId:book.id,pageId:translate(o.pageId),attachment:o.attachment?translate(o.attachment):undefined,fontAttachment:o.fontAttachment?translate(o.fontAttachment):undefined,font:o.fontAttachment&&o.layout!==1?'Caveat':o.font});
  const change=(value,c)=>{
    if(value===null)return null;
    if(c.store==='pages')return page(value);
    if(c.store==='objects')return object(value);
    if(c.id==='pageIds')return value.map(translate);
    if(c.id==='cover')return translate(value);
    return value;
  };
  return {book,subject:bundle.subject,pages:bundle.pages.map(page),objects:bundle.objects.map(object),
    attachments:bundle.attachments.map(a=>({...a,id:translate(a.id),bookId:book.id})),
    journal:keepHistory?bundle.journal.map(j=>({...j,id:translate(j.id),bookId:book.id,pageId:j.pageId?translate(j.pageId):null,
      changes:j.changes.map(c=>({...c,id:c.store==='book'?c.id:translate(c.id),before:change(c.before,c),after:change(c.after,c)}))})):[]};
}
export function pageParts(bundle,scope='all',key) {
  const pages=new Map(bundle.pages.map(p=>[p.id,p]));
  const byPage=new Map();
  for(const o of bundle.objects){
    if(!byPage.has(o.pageId))byPage.set(o.pageId,[]);
    byPage.get(o.pageId).push(o);
  }
  const flags=orderedFlags(bundle.book.pageIds,bundle.objects.filter(o=>o.type==='flag'));
  const flagIndex=flags.findIndex(o=>o.id===key),start=flags[flagIndex],end=flags[flagIndex+1];
  if(scope==='section'&&!start)throw new Error('Раздел не найден.');
  const first=start?bundle.book.pageIds.indexOf(start.pageId):0,last=end?bundle.book.pageIds.indexOf(end.pageId):bundle.book.pageIds.length-1;
  return bundle.book.pageIds.flatMap((id,index)=>{
    const p=pages.get(id);
    if(scope==='selected'&&!key.has(id)||scope==='page'&&id!==key||scope==='section'&&(index<first||index>last))return [];
    const top=scope==='section'&&id===start.pageId?Math.max(0,Math.min(p.height-1,start.y)):0;
    const bottom=scope==='section'&&end&&id===end.pageId?Math.max(0,Math.min(p.height,end.y)):p.height;
    if(bottom<=top)return [];
    const objects=(byPage.get(id)??[]).filter(o=>{
      if(o.type==='flag'&&end?.id===o.id&&scope==='section')return false;
      const b=bounds(o);return b.maxY>=top&&b.minY<=bottom;
    }).sort((a,b)=>a.order-b.order);
    return [{page:p,objects,index,top,bottom}];
  });
}
export async function partCanvas(part,media,flags,transparent=false,limit=2300) {
  const {page,objects,top,bottom}=part,w=page.width,h=bottom-top;
  const canvas=document.createElement('canvas'),scale=Math.min(1.65,limit/Math.max(w,h));
  canvas.width=Math.ceil(w*scale);canvas.height=Math.ceil(h*scale);
  const ctx=canvas.getContext('2d');
  ctx.scale(scale,scale);ctx.translate(0,-top);
  const options={...await media.page(transparent?{...page,pdf:null}:page,objects),flags};
  if(transparent){
    const {drawObject}=await import('../engine/render.js?v=115');
    for(const o of objects)drawObject(ctx,o,options);
  }else canvasPage(ctx,page,objects,options);
  return canvas;
}
function cacheRaster(cache,key,value){
  if(!cache)return;
  cache.set(key,value);
  const size=item=>(item.blob??item).size;
  let bytes=[...cache.values()].reduce((total,item)=>total+size(item),0);
  for(const [old,image] of cache){
    if(bytes<=24*1024*1024&&cache.size<=64)break;
    cache.delete(old);bytes-=size(image);
  }
}
export async function exportFiles(bundle,format,scope,key,flags,raster={}) {
  const parts=pageParts(bundle,scope,key);
  if(!parts.length)throw new Error('В выбранном диапазоне нет страниц.');
  if(format==='draw'){
    if(scope==='all')return {blob:await toArchive(bundle),ext:'draw'};
    const pages=parts.map(({page})=>page),objects=parts.flatMap(part=>part.objects);
    const book={...bundle.book,pageIds:pages.map(page=>page.id)};
    return {blob:await toArchive({...bundle,book,pages,objects,journal:[]}),ext:'draw'};
  }
  const media=new Media(bundle.attachments);
  try{
    if(format==='png'&&parts.length===1)return {blob:await canvasBlob(await partCanvas(parts[0],media,flags)),ext:'png'};
    if(format==='png'){
      async function* images(){
        for(const p of parts){
          const canvas=await partCanvas(p,media,flags);
          try{yield ['Страница_'+(p.index+1)+'.png',await canvasBlob(canvas)];}
          finally{canvas.width=canvas.height=1;}
        }
      }
      return {blob:await writeZipEntries(images()),ext:'zip'};
    }
    const source=parts[0].page.pdf?.attachment;
    if(source&&parts.length===bundle.pages.length&&parts.every((part,i)=>
      part.page.pdf?.attachment===source&&part.page.pdf.index===i&&!part.objects.length&&part.top===0&&part.bottom===part.page.height)){
      const original=media.attachments.get(source)?.blob;
      if(original){
        const doc=await pdfDocument(original);
        try{if(doc.numPages===parts.length)return {blob:original,ext:'pdf'};}
        finally{await doc.destroy();}
      }
    }
    const pixels=parts.reduce((total,{page,top,bottom})=>{
      const h=bottom-top,scale=Math.min(1.65,2300/Math.max(page.width,h));
      return total+page.width*h*scale*scale;
    },0);
    if(pixels*4>MAX_EXPANDED){
      const {rasterPDF}=await import('./raster-pdf.js?v=114');
      const blob=await rasterPDF(parts,async part=>{
        const key=raster.key?.(part.page)+':jpeg';
        const existing=raster.cache?.get(key);
        if(existing)return existing;
        const canvas=await partCanvas(part,media,flags,false,1600);
        try{
          const image={blob:await canvasBlob(canvas,'image/jpeg',.94),width:canvas.width,height:canvas.height};
          cacheRaster(raster.cache,key,image);
          return image;
        }
        finally{canvas.width=canvas.height=1;}
      });
      return {blob,ext:'pdf'};
    }
    const {PDFDocument}=await pdfLibrary(),pdf=await PDFDocument.create(),sources=new Map();
    for(const part of parts){
      const {page,top,bottom}=part;
      let target;
      if(page.pdf&&top===0&&bottom===page.height){
        const {attachment,index}=page.pdf;
        if(!sources.has(attachment)){
          try {sources.set(attachment,await PDFDocument.load(await media.attachments.get(attachment).blob.arrayBuffer()));}
          catch {sources.set(attachment,null);}
        }
        const source=sources.get(attachment);
        if(source&&source.getPage(index).getRotation().angle===0){
          [target]=await pdf.copyPages(source,[index]);pdf.addPage(target);
        }
      }
      const cacheKey=raster.key?.(page)+':'+Boolean(target);
      let bitmap=raster.cache?.get(cacheKey);
      if(!bitmap){
        const canvas=await partCanvas(part,media,flags,Boolean(target));
        try{bitmap=await canvasBlob(canvas);}
        finally{canvas.width=canvas.height=1;}
        cacheRaster(raster.cache,cacheKey,bitmap);
      }
      if(!target)target=pdf.addPage([page.width,bottom-top]);
      const {width,height}=target.getSize();
      const embed=await pdf.embedPng(await bitmap.arrayBuffer());
      target.drawImage(embed,{x:0,y:0,width,height});
    }
    return {blob:new Blob([await pdf.save()],{type:'application/pdf'}),ext:'pdf'};
  }finally{media.destroy();}
}

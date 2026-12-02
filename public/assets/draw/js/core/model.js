export const uuid = () => globalThis.crypto.randomUUID();
export const now = () => new Date().toISOString();
export async function stableId(identity){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity)));
  const hex=Array.from(bytes.slice(0,16),n=>n.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),'5'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-');
}
export function localDay(value=new Date()){
  const d=new Date(value);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
export const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
export const CATEGORIES = {
  lecture:{label:'Лекция',color:'#477ee5'}, practice:{label:'Практика',color:'#35966e'},
  lab:{label:'Лабораторная',color:'#9857cf'}, homework:{label:'Домашнее задание',color:'#de802e'}
};
export const PAPER = {grid:'В клетку', lines:'В линейку', blank:'Чистая'};
export const TOOLS = {pen:'Ручка',marker:'Маркер',eraser:'Ластик',lasso:'Лассо',shape:'Фигуры',ruler:'Линейка',image:'Изображение',text:'Рукописный текст',flag:'Флажки'};
export const PEN_TOOLS = new Set(['pen']);
export const inkStyle = tool => PEN_TOOLS.has(tool)||tool==='marker' ? tool : 'pen';
export const DEFAULTS = {
  theme:'dark', accent:'#dfb875', neon:false, motion:true, finger:false, snap:false, pressure:true, tilt:true,
  autoPen:false, scratch:false, toolbar:'top',
  view:'continuous', direction:'vertical', fullscreen:'workspace', layout:'grid', sort:'updated', autoSync:true, toolOrder:Object.keys(TOOLS),
  flags:Object.fromEntries(Object.entries(CATEGORIES).map(([key,data])=>[key,data.color])),
  pen:{color:'#2b3448',width:3,opacity:1,kind:'ball',stabilize:1},
  marker:{color:'#f6cb3f',width:18,opacity:.34,kind:'vector',stabilize:0},
  eraser:{width:19,kind:'object'},
  shape:{kind:'rectangle',color:'#2b3448',width:3,opacity:1,stabilize:1},
};
export function defaults(saved = {}) {
  const settings = {...structuredClone(DEFAULTS), ...Object.fromEntries(Object.entries(saved).filter(([key])=>Object.hasOwn(DEFAULTS,key)||['pens','recentColors'].includes(key)))};
  for(const key of ['flags','pen','marker','eraser','shape']) settings[key] = {...DEFAULTS[key], ...saved[key]};
  settings.flags=Object.fromEntries(Object.keys(CATEGORIES).map(key=>[key,settings.flags[key]]));
  if(settings.shape.kind==='curve')settings.shape.kind=DEFAULTS.shape.kind;
  if(!['ball','fountain','dashed','dashdot'].includes(settings.pen.kind))settings.pen.kind=DEFAULTS.pen.kind;
  settings.pens=Object.fromEntries(['ball','fountain','dashed','dashdot'].map(kind=>[kind,{
    ...DEFAULTS.pen,...saved.pens?.[kind],...(settings.pen.kind===kind?settings.pen:{}),kind
  }]));
  settings.pen=settings.pens[settings.pen.kind];
  settings.recentColors=[...new Set((Array.isArray(saved.recentColors)?saved.recentColors:[]).filter(value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)).map(value=>value.toLowerCase()))].slice(0,8);
  settings.toolOrder=[...new Set([...(saved.toolOrder??[]),...Object.keys(TOOLS)])].filter(key=>Object.hasOwn(TOOLS,key));
  return settings;
}
export function makeNotebook(title, subjectId, color) {
  const stamp = now();
  return {id:uuid(), title, subjectId, color, created:stamp, updated:stamp, opened:null, deleted:null, revision:0, pageIds:[]};
}
export const A4 = {width:840,height:1188};
export function makePage(bookId, {paper='grid'} = {}) {
  return {id:uuid(),bookId,...A4,paper,spacing:24,pdf:null};
}
export function orderedFlags(pages, flags) {
  const index = new Map(pages.map((id,i)=>[id,i]));
  return flags.filter(flag=>index.has(flag.pageId)).sort((a,b)=>index.get(a.pageId)-index.get(b.pageId)||a.y-b.y||a.x-b.x||a.id.localeCompare(b.id));
}
export function inverse(changes) {
  return changes.slice().reverse().map(change=>({...change,before:change.after,after:change.before}));
}
export function diff(store,before,after) {
  const left = new Map(before.map(item=>[item.id,item]));
  const right = new Map(after.map(item=>[item.id,item]));
  return [...new Set([...left.keys(),...right.keys()])].flatMap(id=>{
    const a=left.get(id)??null,b=right.get(id)??null;
    return a===b||JSON.stringify(a)===JSON.stringify(b)?[]:[{store,id,before:a,after:b}];
  });
}

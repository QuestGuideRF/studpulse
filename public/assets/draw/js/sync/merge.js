import { diff, localDay, now, uuid } from '../core/model.js?v=114';

const conflict=Symbol();
const same=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b);
const choose=(base,local,remote)=>same(local,remote)||same(base,remote)?local:same(base,local)?remote:conflict;

function records(items){return new Map(items.map(item=>[item.id,item]));}

function combine(base,local,remote){
  const left=records(local),right=records(remote),result=[];
  for(const id of new Set([...base.keys(),...left.keys(),...right.keys()])){
    const selected=choose(base.get(id),left.get(id),right.get(id));
    if(selected===conflict)return null;
    if(selected)result.push(selected);
  }
  return result;
}

function orderPages(base,left,right,valid){
  const selected=choose(base,left,right);
  if(selected!==conflict)return selected.filter(id=>valid.has(id));
  const previous=new Set(base),baseOrder=base.filter(id=>valid.has(id));
  const known=order=>order.filter(id=>previous.has(id)&&valid.has(id));
  const order=choose(baseOrder,known(left),known(right));
  if(order===conflict)return null;
  const insertions=new Map(),anchors=new Map();
  for(const side of [left,right]){
    let anchor=null;
    for(const id of side){
      if(!valid.has(id))continue;
      if(previous.has(id)){anchor=id;continue;}
      if(anchors.has(id)&&anchors.get(id)!==anchor)return null;
      anchors.set(id,anchor);
      if(!insertions.has(anchor))insertions.set(anchor,new Set());
      insertions.get(anchor).add(id);
    }
  }
  const merged=[...(insertions.get(null)??[])];
  for(const id of order)merged.push(id,...(insertions.get(id)??[]));
  return merged.length===valid.size?merged:null;
}

export function mergeBundles(local,remote){
  if(local.book.id!==remote.book.id)return null;
  const remoteHistory=new Set(remote.journal.map(entry=>entry.id));
  const ancestor=local.journal.findLastIndex(entry=>remoteHistory.has(entry.id));
  if(ancestor<0)return null;
  const base={book:{...local.book},pages:records(local.pages),objects:records(local.objects)};
  for(const entry of local.journal.slice(ancestor+1).reverse())for(const change of [...entry.changes].reverse()){
    if(change.store==='book'){base.book[change.id]=change.before;continue;}
    const target=base[change.store];
    if(!target)continue;
    if(change.before)target.set(change.id,change.before);
    else target.delete(change.id);
  }
  const book={...local.book},fields=['title','subjectId','color','cover','deleted','paper'];
  for(const key of fields){
    const value=choose(base.book[key]??null,local.book[key]??null,remote.book[key]??null);
    if(value===conflict)return null;
    if(value!==null||Object.hasOwn(book,key))book[key]=value;
  }
  const pages=combine(base.pages,local.pages,remote.pages),objects=combine(base.objects,local.objects,remote.objects);
  if(!pages||!objects)return null;
  const valid=new Set(pages.map(page=>page.id));
  if(objects.some(object=>!valid.has(object.pageId)))return null;
  book.pageIds=orderPages(base.book.pageIds,local.book.pageIds,remote.book.pageIds,valid);
  if(!book.pageIds?.length)return null;
  // Archive links are immutable. Preserve the local file when both sides refer to it.
  const attachments=records(remote.attachments);
  for(const attachment of local.attachments){
    const seen=attachments.get(attachment.id);
    if(seen&&(seen.blob.size!==attachment.blob.size||seen.blob.type!==attachment.blob.type))return null;
    attachments.set(attachment.id,attachment);
  }
  const changes=[
    ...diff('pages',local.pages,pages).filter(c=>c.after),
    ...diff('objects',local.objects,objects),
    ...diff('pages',local.pages,pages).filter(c=>!c.after),
    ...[...fields,'pageIds'].filter(key=>!same(local.book[key]??null,book[key]??null)).map(id=>({store:'book',id,before:local.book[id]??null,after:book[id]??null}))
  ];
  const subject=[local.subject,remote.subject].find(s=>s?.id===book.subjectId)??null;
  book.revision++;book.updated=now();
  const entry={id:uuid(),bookId:book.id,revision:book.revision,at:book.updated,day:localDay(),
    subject:subject?.title??'Без предмета',notebook:book.title,operation:'Объединение изменений',changes};
  book.stamp=entry.id;
  return {book,subject,pages,objects,attachments:[...attachments.values()],journal:[...local.journal,entry]};
}

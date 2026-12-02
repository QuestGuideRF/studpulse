import { localDay, orderedFlags } from '../core/model.js?v=114';
import { transform } from '../engine/geometry.js?v=114';

export function entryPages(entry,order){
  const ids=new Set([entry.pageId,...entry.changes.map(c=>c.store==='pages'?c.id:c.store==='objects'?(c.after??c.before)?.pageId:null)].filter(Boolean));
  if(!ids.size&&entry.revision===1)for(const id of order)ids.add(id);
  return [...ids];
}
export const entryDay=entry=>/^\d{4}-\d{2}-\d{2}$/.test(entry.day??'')?entry.day:localDay(entry.at);

export function dailyHistory(bundle,images=new Map()){
  const partitions=new Map(),contexts=journalContexts(bundle);
  for(const entry of bundle.journal){
    const day=entryDay(entry),{pages,sections}=contexts.get(entry.id);
    if(!partitions.has(day)){
      partitions.set(day,{day,bookId:bundle.book.id,subject:bundle.subject?.title??'Без предмета',notebook:bundle.book.title,
        sections:new Set(),pageIds:new Set(),newPages:new Set(),operations:new Set(),objects:new Map()});
    }
    const summary=partitions.get(day);
    summary.subject=entry.subject??summary.subject;summary.notebook=entry.notebook??summary.notebook;
    pages.forEach(id=>summary.pageIds.add(id));
    sections.forEach(category=>summary.sections.add(category));
    for(const change of entry.changes){
      if(change.store==='pages'&&!change.before&&change.after)summary.newPages.add(change.id);
      if(change.store!=='objects')continue;
      const prior=summary.objects.get(change.id);
      summary.objects.set(change.id,{before:prior?prior.before:Boolean(change.before),after:Boolean(change.after)});
    }
    if(!/^(?:Отмена: |Повтор: )?(?:Рукописный штрих|Выделение маркером|Фигура|Кривая линия|Стирание|Зачёркивание)$/.test(entry.operation))
      summary.operations.add(entry.operation);
  }
  const summaries=[...partitions.values()].map(({objects,sections,pageIds,newPages,operations,...summary})=>{
    const counts={added:0,changed:0,removed:0};
    for(const {before,after} of objects.values()){
      if(!before&&after)counts.added++;
      if(before&&after)counts.changed++;
      if(before&&!after)counts.removed++;
    }
    return {...summary,...counts,sections:[...sections],pageIds:[...pageIds],newPages:[...newPages],operations:[...operations],
      images:[...pageIds].flatMap(pageId=>{
        const id=images.get(summary.day+':'+pageId);
        return id?[{pageId,url:'https://drive.google.com/open?id='+encodeURIComponent(id)}]:[];
      })};
  });
  for(const item of bundle.book.archivedDays??[]){
    if(partitions.has(item.day))continue;
    summaries.push({...item,images:item.pageIds.flatMap(pageId=>{
      const id=images.get(item.day+':'+pageId);
      return id?[{pageId,url:'https://drive.google.com/open?id='+encodeURIComponent(id)}]:[];
    })});
  }
  return summaries.sort((a,b)=>a.day.localeCompare(b.day));
}

export function compactCheckpoint(bundle,cloudRevision){
  const cutoff=localDay(new Date(Date.now()-30*86_400_000)),entries=[];
  for(const entry of bundle.journal.slice(0,-1)){
    if(entryDay(entry)>=cutoff||cloudRevision!=null&&entry.revision>=cloudRevision)break;
    entries.push(entry);
  }
  if(!entries.length)return bundle;
  const lastDay=entryDay(entries.at(-1));
  while(entries.length&&bundle.journal[entries.length]&&entryDay(bundle.journal[entries.length])===lastDay)entries.pop();
  if(!entries.length)return bundle;
  const archivedDays=dailyHistory({...bundle,journal:entries}).map(({images,...summary})=>summary);
  return {...bundle,book:{...bundle.book,archivedDays},journal:bundle.journal.slice(entries.length)};
}

export function journalContexts(bundle){
  let order=bundle.book.pageIds;
  const flags=new Map(bundle.objects.filter(o=>o.type==='flag').map(o=>[o.id,o]));
  const contexts=new Map();
  let spatial,positions;
  for(const entry of [...bundle.journal].reverse()){
    if(!spatial){spatial=orderedFlags(order,[...flags.values()]);positions=new Map(order.map((id,i)=>[id,i]));}
    const items=entry.changes.filter(c=>c.store==='objects');
    const pages=entryPages(entry,order);
    const category=(id,x,y)=>{
      const position=positions.get(id);
      for(let i=spatial.length-1;i>=0;i--){
        const flag=spatial[i];
        if(positions.get(flag.pageId)<position||flag.pageId===id&&(flag.y<y||flag.y===y&&flag.x<=x))return flag.title||flag.category;
      }
      return null;
    };
    const groups=items.length?items.map(c=>{
      const o=c.after??c.before;
      if(o.type==='flag')return o.title||(c.before?.title??'')||o.category;
      const [x,y]=transform(o.points?.[0]??[o.x,o.y],o.matrix);
      return category(o.pageId,x,y);
    }):pages.map(id=>category(id,Infinity,Infinity));
    contexts.set(entry.id,{pages,sections:[...new Set(groups.filter(Boolean))]});
    for(const c of [...entry.changes].reverse()){
      if(c.store==='book'&&c.id==='pageIds'){order=c.before;spatial=null;}
      if(c.store==='objects'&&(c.before?.type==='flag'||c.after?.type==='flag')){
        if(c.before?.type==='flag')flags.set(c.id,c.before);else flags.delete(c.id);
        spatial=null;
      }
    }
  }
  return contexts;
}

export function* snapshotParts(bundle,afterRevision){
  const {book,journal}=bundle;
  const todo=new Map();
  for(const entry of journal){
    if(entry.revision<=afterRevision)continue;
    const day=entryDay(entry);
    if(!todo.has(day))todo.set(day,{revision:entry.revision,ids:new Set()});
    const plan=todo.get(day);
    plan.revision=Math.max(plan.revision,entry.revision);
    for(const id of entryPages(entry,book.pageIds))plan.ids.add(id);
  }
  if(afterRevision===0){
    const day=entryDay(journal.at(-1)??{at:book.updated}), seen=new Set([...todo.values()].flatMap(plan=>[...plan.ids]));
    if(!todo.has(day))todo.set(day,{revision:book.revision,ids:new Set()});
    for(const id of book.pageIds)if(!seen.has(id))todo.get(day).ids.add(id);
  }
  const pages=new Map(bundle.pages.map(page=>[page.id,page]));
  const objects=new Map();
  for(const object of bundle.objects){
    if(!objects.has(object.pageId))objects.set(object.pageId,new Map());
    objects.get(object.pageId).set(object.id,object);
  }
  let order=book.pageIds,index=journal.length-1;
  for(const [day,{revision,ids}] of [...todo].sort((a,b)=>b[1].revision-a[1].revision)){
    while(index>=0&&journal[index].revision>revision){
      for(const change of [...journal[index].changes].reverse()){
        const {id,before,after}=change;
        if(change.store==='pages'){
          if(before)pages.set(id,before);else pages.delete(id);
        }else if(change.store==='book'&&id==='pageIds')order=before;
        else if(change.store==='objects'){
          const pageId=(before??after)?.pageId;
          if(!pageId)continue;
          if(!objects.has(pageId))objects.set(pageId,new Map());
          if(before)objects.get(pageId).set(id,before);else objects.get(pageId).delete(id);
        }
      }
      index--;
    }
    for(const id of ids){
      const page=pages.get(id), position=order.indexOf(id);
      if(!page||position<0)continue;
      const list=[...(objects.get(id)?.values()??[])].sort((a,b)=>a.order-b.order);
      yield {day,part:{page,index:position,top:0,bottom:page.height,objects:list}};
    }
  }
}

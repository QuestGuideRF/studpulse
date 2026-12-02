import { uuid, now, inverse, localDay } from '../core/model.js?v=114';
import { packInk, packRevision, unpackHistory, unpackInk } from './ink.js?v=114';

export const handwritingId='00000000-0000-4000-8000-000000000001';

const schema = {
  subjects:[], notebooks:[], pages:['bookId'], objects:['pageId','bookId'], attachments:['bookId'],
  settings:[], journal:['bookId'], queue:[], sync:[], styles:['signature'],
};
const request = req => new Promise((resolve,reject)=>{
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
});
const finished = tx => new Promise((resolve,reject)=>{
  tx.oncomplete=resolve;
  tx.onabort=()=>reject(tx.error ?? new Error('Транзакция прервана'));
  tx.onerror=()=>reject(tx.error ?? new Error('Ошибка хранилища'));
});

export class Store {
  async open(owner) {
    const req = indexedDB.open('studpulse-draw-v1:' + owner, 2);
    req.onupgradeneeded=()=>{
      for(const [name,indices] of Object.entries(schema)) {
        if(req.result.objectStoreNames.contains(name))continue;
        const store = req.result.createObjectStore(name,{keyPath:'id',autoIncrement:name==='styles'});
        for(const index of indices) store.createIndex(index,index,{unique:index==='signature'});
        if(name==='objects')store.createIndex('bookType',['bookId','type']);
      }
    };
    this.db = await request(req);
    this.db.onversionchange=()=>this.db.close();
    return this;
  }
  async transaction(names,mode,run) {
    let tx;
    try { tx=this.db.transaction(names,mode,mode==='readwrite'?{durability:'strict'}:undefined); }
    catch { tx=this.db.transaction(names,mode); }
    const done=finished(tx);
    done.catch(()=>{});
    try {
      const data = await run(name=>tx.objectStore(name));
      await done;
      return data;
    } catch(error) {
      try {tx.abort();} catch {}
      if(error?.name==='QuotaExceededError') throw new Error('Хранилище заполнено. Освободите место или экспортируйте тетрадь перед закрытием.');
      throw error;
    }
  }
  get(type,id) { return this.transaction(type==='objects'?[type,'styles']:[type],'readonly',async s=>{
    const item=await request(s(type).get(id));
    return item&&type==='objects'?(await this.readObjects([item],s('styles')))[0]:item;
  }); }
  all(type) { return this.transaction(type==='objects'?[type,'styles']:[type],'readonly',async s=>{
    const items=await request(s(type).getAll());
    return type==='objects'?this.readObjects(items,s('styles')):items;
  }); }
  by(type,index,id) { return this.transaction(type==='objects'?[type,'styles']:[type],'readonly',async s=>{
    const items=await request(s(type).index(index).getAll(id));
    return type==='objects'?this.readObjects(items,s('styles')):items;
  }); }
  put(type,item) { return this.transaction([type],'readwrite',s=>request(s(type).put(item))); }
  remove(type,id) { return this.transaction([type],'readwrite',s=>request(s(type).delete(id))); }

  async writeObject(store,object,cache){
    const packed=packInk(object);
    if(!packed.ink)return packed;
    const {style,...record}=packed,signature=JSON.stringify(style);
    if(!cache.has(signature)){
      const row=await request(store.index('signature').get(signature));
      cache.set(signature,row?.id??await request(store.add({signature,style})));
    }
    return {...record,styleId:cache.get(signature)};
  }
  async readObjects(items,store){
    const ids=[...new Set(items.flatMap(item=>item.styleId?[item.styleId]:[]))];
    const styles=new Map(await Promise.all(ids.map(async id=>[id,(await request(store.get(id)))?.style])));
    return items.map(item=>{
      const {styleId,...record}=item;
      return unpackInk(styleId?{...record,style:styles.get(styleId)}:record);
    });
  }

  async catalogRecords() {
    const [subjects,profile]=await Promise.all([this.all('subjects'),this.get('settings','glyph-profile')]);
    return [
      ...subjects.map(({id,stamp,base,title,color,deleted,seeded})=>({kind:'subject',id,stamp,base,data:{title,color,deleted,seeded}})),
      ...(profile?[{kind:'handwriting',id:handwritingId,stamp:profile.stamp,base:profile.base,baseData:profile.baseData,
        data:{title:profile.title??'Мой почерк',glyphs:profile.glyphs??{}}}]:[])
    ];
  }
  async writeCatalog(row,seen) {
    const subject=row.kind==='subject',type=subject?'subjects':'settings',id=subject?row.id:'glyph-profile';
    return this.transaction([type],'readwrite',async s=>{
      const store=s(type),old=await request(store.get(id));
      if(seen!==undefined&&(old?.stamp??null)!==seen)return false;
      const stamp=row.stamp??uuid(),base=row.base??old?.base??'';
      const changes=subject?{}:{baseData:base===stamp?row.data:row.baseData??old?.baseData};
      await request(store.put({id,...row.data,...changes,stamp,base}));
      return true;
    });
  }
  saveSubject({id,title,color,deleted,seeded}){
    return this.writeCatalog({kind:'subject',id,data:{title,color,deleted,seeded}});
  }

  async bundle(id) {
    return this.transaction(['notebooks','subjects','pages','objects','attachments','journal','styles'],'readonly',async s=>{
      const book = await request(s('notebooks').get(id));
      if(!book) throw new Error('Тетрадь не найдена');
      const indexed = name=>request(s(name).index('bookId').getAll(id));
      const [subject,pages,objects,attachments,journal] = await Promise.all([
        book.subjectId ? request(s('subjects').get(book.subjectId)) : null,
        indexed('pages'),indexed('objects'),indexed('attachments'),indexed('journal'),
      ]);
      const content=await this.readObjects(objects,s('styles'));
      return {book,subject,pages,objects:content,attachments,journal:unpackHistory(journal,content)};
    });
  }
  async insert(bundle, {queue=true, preserveRevision=false, initialStamp=null}={}) {
    const {book,subject,pages,objects=[],attachments=[],journal=[]}=bundle;
    return this.transaction(Object.keys(schema),'readwrite',async s=>{
      const stamp=preserveRevision?journal.at(-1)?.id??book.id:initialStamp??uuid();
      await request(s('notebooks').add({...book,stamp,revision:preserveRevision?book.revision:1}));
      if(subject && !await request(s('subjects').get(subject.id))) await request(s('subjects').add({...subject,stamp:uuid(),base:''}));
      const palette=new Map();
      for(const [name,items] of Object.entries({pages,objects,attachments,journal})) {
        for(const item of items)s(name).add(name==='objects'?await this.writeObject(s('styles'),item,palette):name==='journal'?packRevision(item):item);
      }
      if(!preserveRevision){
        const selected=book.subjectId?await request(s('subjects').get(book.subjectId)):null;
        s('journal').add({id:stamp,bookId:book.id,revision:1,at:now(),day:localDay(),notebook:book.title,
          subject:selected?.title??'Без предмета',operation:'Создание тетради',changes:[]});
      }
      if(queue) s('queue').put({id:book.id,revision:preserveRevision?book.revision:1});
    });
  }
  async apply(id, expected, operation, changes, metadata={}) {
    return this.transaction(['notebooks','subjects','pages','objects','attachments','journal','queue','styles'],'readwrite',async s=>{
      const old=await request(s('notebooks').get(id));
      if(!old || old.revision!==expected) throw new Error('Тетрадь изменилась в другом окне. Сохраните рабочую копию или откройте её заново.');
      const palette=new Map();
      for(const {store,id:target,after} of changes) {
        if(store==='book') continue;
        if(!['pages','objects','attachments'].includes(store))throw new Error('Недопустимая операция хранилища.');
        const owner=await request(s(store).get(target));
        if(owner&&owner.bookId!==id||after&&(after.bookId!==id||after.id!==target))throw new Error('Конфликт идентификаторов тетради.');
        if(after&&store==='objects'){
          const page=await request(s('pages').get(after.pageId));
          if(page?.bookId!==id)throw new Error('Объект ссылается на чужую или отсутствующую страницу.');
        }
        if(after)s(store).put(store==='objects'?await this.writeObject(s('styles'),after,palette):after);
        else s(store).delete(target);
      }
      const metadataPatch=Object.fromEntries(changes.filter(c=>c.store==='book').map(c=>[c.id,c.after]));
      const book={...old,...metadataPatch,updated:now(),revision:expected+1,stamp:uuid()};
      const subject=book.subjectId?await request(s('subjects').get(book.subjectId)):null;
      const entry={id:book.stamp,bookId:id,revision:book.revision,at:book.updated,day:localDay(),
        notebook:book.title,subject:subject?.title??'Без предмета',operation,changes,...metadata};
      s('notebooks').put(book);
      s('journal').add(packRevision(entry));
      s('queue').put({id,revision:book.revision});
      return book;
    });
  }
  async restore(id, revision) {
    const {book,journal} = await this.bundle(id);
    const changes=journal.filter(item=>item.revision>revision).reverse().flatMap(item=>inverse(item.changes));
    if(!changes.length) return book;
    return this.apply(id,book.revision,'Восстановление версии '+revision,changes);
  }
  async opened(id) {
    return this.transaction(['notebooks'],'readwrite',async s=>{
      const store=s('notebooks'),book=await request(store.get(id));
      if(book) store.put({...book,opened:now()});
    });
  }
  async purge(id,deleted) {
    return this.transaction(['notebooks','pages','objects','attachments','journal','queue','sync'],'readwrite',async s=>{
      const book=await request(s('notebooks').get(id));
      if(!book?.deleted||book.deleted!==deleted)return false;
      const prior=await request(s('sync').get(id));
      for(const name of ['pages','objects','attachments','journal']) {
        const store=s(name), keys=await request(store.index('bookId').getAllKeys(id));
        for(const key of keys) store.delete(key);
      }
      for(const name of ['notebooks','queue']) s(name).delete(id);
      s('sync').put({...prior,id,purged:true,purgedAt:now()});
      return true;
    });
  }
  async purgeExpired() {
    for(const book of await this.all('notebooks')) {
      if(!book.deleted||Date.now()-Date.parse(book.deleted)<=30*86_400_000)continue;
      const pending=await this.get('queue',book.id);
      const server=await this.get('settings','server-book:'+book.id);
      if(!pending||book.stamp&&book.stamp===server?.stamp)await this.purge(book.id,book.deleted);
    }
  }
  async compactHistory(book,firstRevision){
    return this.transaction(['notebooks','journal'],'readwrite',async s=>{
      const current=await request(s('notebooks').get(book.id));
      const journal=s('journal'),records=await request(journal.index('bookId').getAll(book.id));
      if(!current||current.revision<book.revision||book.stamp&&!records.some(entry=>entry.id===book.stamp))return;
      for(const entry of records)if(entry.revision<firstRevision)journal.delete(entry.id);
      s('notebooks').put({...current,archivedDays:book.archivedDays});
    });
  }
  async markSynced(id,revision,metadata) {
    return this.transaction(['queue','sync'],'readwrite',async s=>{
      const item=await request(s('queue').get(id));
      const prior=await request(s('sync').get(id));
      if(prior?.purged)return;
      if(item?.revision===revision) s('queue').delete(id);
      s('sync').put({id,...metadata});
    });
  }
  async replaceRemote(bundle,expected,{server=false}={}) {
    const id=bundle.book.id;
    return this.transaction(['notebooks','subjects','pages','objects','attachments','journal','queue','styles'],'readwrite',async s=>{
      const old=await request(s('notebooks').get(id));
      if(old?.revision!==expected || !server&&await request(s('queue').get(id))) throw new Error('Есть несохранённые в облаке изменения');
      const {book,subject,pages,objects,attachments,journal}=bundle;
      const palette=new Map();
      for(const [name,items] of Object.entries({pages,objects,attachments,journal})) {
        const store=s(name);
        for(const key of await request(store.index('bookId').getAllKeys(id))) store.delete(key);
        for(const item of items)store.add(name==='objects'?await this.writeObject(s('styles'),item,palette):name==='journal'?packRevision(item):item);
      }
      if(subject && !await request(s('subjects').get(subject.id))) s('subjects').put(subject);
      s('notebooks').put({...book,stamp:journal.at(-1)?.id??book.id,opened:old?.opened??book.opened});
      if(server)s('queue').put({id,revision:book.revision});
    });
  }
}

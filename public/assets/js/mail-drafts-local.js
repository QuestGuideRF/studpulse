import {drawOfflineOwner} from './offline.js?v=113';

const request = request => new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});

async function access(owner,mode,operation){
  if(!owner||drawOfflineOwner()?.id!==owner)return null;
  const open=indexedDB.open('studpulse-mail-drafts',1);
  open.onupgradeneeded=()=>open.result.createObjectStore('drafts',{keyPath:['owner','id']}).createIndex('owner','owner');
  const db=await request(open);
  try{
    if(drawOfflineOwner()?.id!==owner)return null;
    const transaction=db.transaction('drafts',mode);
    const done=new Promise((resolve,reject)=>{
      transaction.oncomplete=resolve;
      transaction.onabort=()=>reject(transaction.error);
    });
    done.catch(()=>{});
    const result=await request(operation(transaction.objectStore('drafts')));
    await done;
    return drawOfflineOwner()?.id===owner?result:null;
  }finally{db.close();}
}

export const saveDraftLocally=(owner,draft)=>access(owner,'readwrite',store=>store.put({...draft,owner}));
export const removeLocalDraft=(owner,id)=>access(owner,'readwrite',store=>store.delete([owner,id]));
export async function localDrafts(owner,address){
  return ((await access(owner,'readonly',store=>store.index('owner').getAll(owner)))??[])
    .filter(draft=>!address||draft.address===address)
    .sort((a,b)=>b.updated-a.updated);
}

export async function mountOfflineDrafts(host){
  const owner=drawOfflineOwner()?.id;
  if(!owner)return;
  const drafts=await localDrafts(owner);
  if(!host.isConnected||!drafts.length)return;
  host.hidden=false;
  const title=document.createElement('h2');
  title.textContent='Почтовые черновики';
  host.replaceChildren(title);
  for(const draft of drafts){
    const group=document.createElement('details'),summary=document.createElement('summary');
    summary.textContent=draft.subject||'Без темы';
    const form=document.createElement('form');
    form.className='form-grid mt-sm';
    form.onsubmit=event=>event.preventDefault();
    let saving=Promise.resolve();
    const status=document.createElement('p');
    status.className='muted small';
    status.setAttribute('role','status');
    status.textContent=draft.sending?'Проверьте «Отправленные» после подключения.':'Черновик на этом устройстве';
    const persist=()=>{
      draft.updated=Date.now();draft.changed=(draft.changed??0)+1;
      draft.saveKeyUpdate=null;
      const snapshot=structuredClone(draft);
      saving=saving.catch(()=>{}).then(()=>saveDraftLocally(owner,snapshot)).then(()=>{status.textContent='Сохранено на устройстве';})
        .catch(error=>{status.textContent=error.message||'Не удалось сохранить черновик';});
    };
    for(const [key,label] of [['to','Кому'],['subject','Тема'],['text','Текст']]){
      const field=document.createElement('label'),input=document.createElement(key==='text'?'textarea':'input');
      field.className='field';field.textContent=label;
      input.value=draft[key]??'';input.disabled=draft.sending;
      if(key==='to')input.type='email';
      if(key==='text')input.rows=5;
      input.maxLength=key==='to'?254:key==='text'?25000:180;
      input.oninput=()=>{draft[key]=input.value;if(key==='subject')summary.textContent=input.value||'Без темы';persist();};
      field.append(input);form.append(field);
    }
    const names=[...(draft.files??[]).filter(file=>!draft.removed?.includes(file.id)).map(file=>file.name),
      ...(draft.pending??[]).map(item=>item.file.name)];
    if(names.length){
      const list=document.createElement('p');
      list.className='small muted';list.textContent='Вложения: '+names.join(', ');
      form.append(list);
    }
    form.append(status);group.append(summary,form);host.append(group);
  }
}

import {esc,nextPage,empty} from "./ui.js?v=116";
import {icon} from "./icons.js?v=115";
import {shareButton} from "./links.js?v=1";

const home="/library?section=materials", folders=home+"&collection=folders";
const folderLink=id=>folders+"&folder="+encodeURIComponent(id);
const readFolders=(ctx,id)=>ctx.api("/library/folders"+(id?"?material="+encodeURIComponent(id):""),{revalidate:true});
const isSet=value=>Number(value)===1;
function star(on){
  return `<svg class="icon" viewBox="0 0 24 24" fill="${on?"currentColor":"none"}" stroke="currentColor" stroke-linejoin="round" stroke-width="1.7"><path d="m12 2 3 6.3 7 1-5 5 1.2 7L12 18l-6.2 3.3L7 14.3l-5-5 7-1Z"/></svg>`;
}
function toggle(button,on){
  button.setAttribute("aria-pressed",String(on));
  button.title=on?"Убрать из избранного":"В избранное";
  button.setAttribute("aria-label",button.title);
  button.innerHTML=star(on);
}
export function controls(ctx,item,detail=false){
  if(!ctx.actions.favoriteMaterial)bindCollections(ctx);
  const id=esc(item.id),on=isSet(item.favorite),label=on?"Убрать из избранного":"В избранное";
  return `<div class="collection-tools"><button type="button" class="icon-btn" data-action="favoriteMaterial" data-id="${id}" aria-pressed="${on}" aria-label="${label}" title="${label}">${star(on)}</button><button type="button" class="icon-btn" data-action="pickFolders" data-id="${id}" aria-label="Мои папки" title="Мои папки">${icon("folder")}</button>${item.visibility==="group"?shareButton(ctx,"/materials/"+item.id,!detail):""}</div>`;
}
function bindCollections(ctx){
  const mark=(id,selected,folder)=>ctx.api("/library/marks/"+id,{method:"POST",body:{selected,folder}});
  ctx.actions.favoriteMaterial=async b=>{
    const yes=b.getAttribute("aria-pressed")!=="true";
    toggle(b,yes);
    try{await mark(b.dataset.id,yes)}
    catch(e){toggle(b,!yes);throw e}
    if(!yes&&ctx.isCurrent()&&new URLSearchParams(location.search).get("collection")==="favorites")await ctx.refresh();
  };
  ctx.actions.pickFolders=async b=>{
    const mid=b.dataset.id;
    const {items}=await readFolders(ctx,mid);
    if(!ctx.isCurrent())return;
    const option=f=>`<button class="btn wide" type="button" aria-pressed="${isSet(f.selected)}" data-action="inFolder" data-id="${esc(f.id)}">${icon(isSet(f.selected)?"check":"folder")}<span>${esc(f.name)}</span></button>`;
    ctx.actions.inFolder=async el=>{
      const selected=el.getAttribute("aria-pressed")!=="true";
      await mark(mid,selected,el.dataset.id);
      el.outerHTML=option({id:el.dataset.id,name:el.textContent,selected});
      const p=new URLSearchParams(location.search);
      if(!selected&&p.get("collection")==="folders"&&el.dataset.id===p.get("folder")){
        ctx.closeModal();await ctx.refresh();
      }
    };
    ctx.actions["form:createWithMaterial"]=async data=>{
      await ctx.api("/library/folders",{method:"POST",body:{name:data.get("name"),material:mid}});
      ctx.closeModal();ctx.toast("Материал добавлен в папку");
    };
    ctx.modal("Мои папки",`<div class="stack collection-options">${items.map(option).join("")}${nameForm("createWithMaterial","","Создать и добавить")}</div>`);
  };
}
function nameForm(form,value="",text="Сохранить"){
  return `<form class="stack" data-form="${form}"><label>Название папки<input name="name" required maxlength="80" placeholder="Мои учебники" value="${esc(value)}"></label><button class="btn primary">${text}</button></form>`;
}
export async function collectionView(ctx,all){
  const p=new URLSearchParams(location.search),mode=p.get("collection"),id=p.get("folder");
  const tabs=`<nav class="row mb collection-nav" aria-label="Материалы">${[["","Все"],["favorites","Избранное"],["folders","Мои папки"]].map(([key,title])=>`<a class="btn" ${(mode||"")===key?'aria-current="page"':""} href="${home}${key?"&collection="+key:""}">${title}</a>`).join("")}</nav>`;
  if(!["folders","favorites"].includes(mode))return tabs+await all();
  const byFolder=mode==="folders";
  if(byFolder&&!id){
    const {items}=await readFolders(ctx);
    const find=b=>items.find(f=>f.id===b.dataset.id);
    ctx.actions.editFolder=b=>{
      const f=find(b);
      ctx.actions["form:saveFolder"]=async data=>{
        await ctx.api("/library/folders"+(f?"/"+f.id:""),{method:f?"PATCH":"POST",body:{name:data.get("name")}});
        ctx.closeModal();await ctx.refresh();
      };
      ctx.modal(f?"Переименовать папку":"Создать папку",nameForm("saveFolder",f?.name));
    };
    ctx.actions.removeFolder=b=>{
      const f=find(b);
      ctx.actions.confirmFolder=async()=>{
        await ctx.api("/library/folders/"+f.id,{method:"DELETE",body:{}});
        ctx.closeModal();await ctx.refresh();
      };
      ctx.modal("Удалить папку?",`<p>Папка «${esc(f.name)}» будет удалена. Материалы останутся в библиотеке.</p><button class="btn danger mt" data-action="confirmFolder">Удалить папку</button>`);
    };
    return tabs+`<button class="btn primary mb" data-action="editFolder">${icon("plus")}Создать папку</button><div class="card">${items.map(f=>`<div class="collection-row"><a class="list-item" href="${folderLink(f.id)}">${icon("folder")}<strong>${esc(f.name)}</strong></a><button class="icon-btn" data-action="editFolder" data-id="${esc(f.id)}" aria-label="Переименовать">${icon("edit")}</button><button class="icon-btn" data-action="removeFolder" data-id="${esc(f.id)}" aria-label="Удалить">${icon("trash")}</button></div>`).join("")||empty("Здесь будут ваши папки","Создайте папку для личной подборки.","folder")}</div>`;
  }
  const query=new URLSearchParams({collection:mode,view:"cards"});
  if(byFolder)query.set("folder",id);
  for(const key of ["q","cursor"])if(p.get(key))query.set(key,p.get(key));
  const result=await ctx.api("/library?"+query,{revalidate:true});
  ctx.actions["form:filterCollection"]=data=>{
    const url=new URL(location.href);
    url.searchParams.delete("cursor");url.searchParams.set("q",data.get("q"));
    return ctx.navigate(url.pathname+url.search);
  };
  return tabs+`${byFolder?`<h2 class="mb">${esc(result.folder?.name)}</h2>`:""}<form class="row mb" data-form="filterCollection"><input type="search" aria-label="Поиск" name="q" maxlength="100" placeholder="Название или описание" value="${esc(p.get("q"))}"><button class="btn">Найти</button></form><div class="card">${result.items.map(m=>`<div class="collection-row"><a class="list-item" href="/materials/${esc(m.id)}"><div class="list-item-main"><h3>${esc(m.title)}</h3><p>${esc(m.subject_title||m.author_name)}</p></div></a>${controls(ctx,m)}</div>`).join("")||empty(p.get("q")?"Ничего не найдено":byFolder?"В папке пока нет материалов":"В избранном пока нет материалов","","folder")}</div>${nextPage(result)}`;
}

const uuid="[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const direct=new RegExp("^(?:/(?:homework|materials)/"+uuid+"|/schedule\\?date=\\d{4}-\\d{2}-\\d{2}&lesson=(?:[a-f0-9]{64}|"+uuid+")|/bars\\?section=appointments&appointment="+uuid+")$","i");
export function destination(value){
  return typeof value==="string"&&direct.test(value)?value:"";
}
export function signIn(){
  const target=destination(location.pathname+location.search);
  return target?"/login?next="+encodeURIComponent(target):"/login";
}
export function afterLogin(){
  return destination(new URLSearchParams(location.search).get("next"))||"/schedule";
}
export function shareButton(ctx,path,compact=false){
  if(!destination(path)||path.startsWith("/bars"))return "";
  ctx.actions.shareCard=async button=>{
    const route=destination(button.dataset.route);
    if(!route||route.startsWith("/bars"))return;
    const url=new URL(route,location.origin).href;
    if(navigator.share){
      try{await navigator.share({title:"StudPulse",url});return}
      catch(e){if(e.name==="AbortError")return}
    }
    try{await navigator.clipboard.writeText(url);ctx.toast("Ссылка скопирована")}
    catch{
      if(!ctx.isCurrent())return;
      ctx.modal("Поделиться",'<label>Скопируйте ссылку<input readonly id="card-link"></label>');
      const field=document.getElementById("card-link");
      field.value=url;field.select();
    }
  };
  return `<button type="button" class="${compact?"icon-btn":"btn"}" data-action="shareCard" data-route="${path.replaceAll("&","&amp;")}" title="Поделиться" aria-label="Поделиться"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 15V3m-5 5 5-5 5 5M5 11H3v10h18V11h-2"/></svg>${compact?"":"Поделиться"}</button>`;
}

import {readCachedData,saveCachedData,belongsToOfflineOwner} from "./offline.js?v=124";
const savedKey="/bars/appointments/offline";
export async function savedAppointments(owner){
  const row=await readCachedData(owner,savedKey);
  return row&&belongsToOfflineOwner(owner,row.data)?row.data:null;
}
export async function saveAppointments(ctx,owner,data){
  if(!owner||!ctx.isCurrent()||owner!==ctx.state.cacheOwner||!data?.verifiedAt||!Array.isArray(data.items))return;
  const items=data.items.map(({id,start,unit,schedule,room,info,condition})=>({id,start,unit,schedule,room,info,condition}));
  return saveCachedData(owner,savedKey,{items,verifiedAt:data.verifiedAt,observedAt:data.verifiedAt,
    details:{offlineContext:ctx.state.user.offlineContext}},{scope:"appointments",isCurrent:ctx.isCurrent});
}
import {esc} from "./ui.js?v=116";
import {time,formatDate,dateValue} from "./time.js?v=112";
export const base="/bars/appointments";
export const stamp=start=>formatDate(start,{year:"numeric",hour:"2-digit",minute:"2-digit"})+" мск";
export const link=id=>"/bars?section=appointments&appointment="+encodeURIComponent(id);
export function conflicts(lessons,appointments,instant,exclude){
  const at=Date.parse(instant),hits=[];
  for(const item of lessons){
    if(item.status==="cancelled")continue;
    const from=+dateValue(item.start_at),to=+dateValue(item.end_at);
    if(from<=at&&at<to)hits.push(`${item.subject_title} · ${time(item.start_at)}–${time(item.end_at)}`);
  }
  for(const item of appointments){
    if(item.id!==exclude&&at===Date.parse(item.start))hits.push(`${item.schedule} · ${time(item.start)}`);
  }
  return hits;
}
export async function fetchAppointments(ctx,live=true){
  const owner=ctx.state.cacheOwner;
  const data=await ctx.api(base+(live?"":"?view=snapshot"),{revalidate:true});
  if(!ctx.isCurrent()||ctx.state.cacheOwner!==owner)return null;
  if(data.verifiedAt)await saveAppointments(ctx,owner,data);
  return data;
}
export async function mountAppointments(ctx,day,box,offline){
  if(!box)return;
  const owner=ctx.state.cacheOwner;
  const paint=(data,stale)=>{
    if(!ctx.isCurrent()||owner!==ctx.state.cacheOwner||!box.isConnected||!data?.verifiedAt)return;
    const items=data.items.filter(i=>i.start.slice(0,10)===day&&Date.parse(i.start)>Date.now());
    box.innerHTML=items.map(i=>`<article class="card card-pad appointment-event mb">
        <span class="badge accent">Приём · ${esc(time(i.start))} мск</span>
        <h3>${esc(i.schedule)}</h3><p>${esc([i.unit,i.room].filter(Boolean).join(" · "))}</p>
        ${i.info?`<p class="muted">${esc(i.info)}</p>`:""}
        ${stale?`<small>Сохранено ${esc(stamp(data.verifiedAt))}</small>`:""}
        ${offline?"":`<a href="${link(i.id)}" class="text-link">Открыть запись</a>`}
      </article>`).join("");
  };
  const saved=await savedAppointments(owner);
  if(saved)paint(saved,!navigator.onLine||offline||Date.now()-Date.parse(saved.verifiedAt)>1800000);
  if(offline||!navigator.onLine||!ctx.isCurrent()||saved&&Date.now()-Date.parse(saved.verifiedAt)<45000)return;
  try{
    const snapshot=await fetchAppointments(ctx,false);
    if(!snapshot)return;
    const stale=!snapshot.verifiedAt||Date.now()-Date.parse(snapshot.verifiedAt)>1800000;
    paint(snapshot,stale);
    if(stale&&ctx.isCurrent())paint(await fetchAppointments(ctx),false);
  }catch{ /* The schedule remains available during a BARS outage. */ }
}

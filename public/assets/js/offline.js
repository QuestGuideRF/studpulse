import{dateValue as e,dayKey as t,shiftDay as n}from"./time.js?v=110";import{lessonColor as r,lessonColors as o}from"./lesson-colors.js?v=110";const a="studpulse-private-v1",s="sp-offline-owner-v2";function i(){return new Promise((e,t)=>{const n=indexedDB.open(a,1);n.onupgradeneeded=()=>n.result.createObjectStore("schedule"),n.onsuccess=()=>e(n.result),n.onerror=()=>t(n.error)})}async function c(e){const t=await crypto.subtle.digest("SHA-256",(new TextEncoder).encode(e));return Array.from(new Uint8Array(t),e=>e.toString(16).padStart(2,"0")).join("")}function l(){try{return JSON.parse(localStorage.getItem(s)||"null")}catch{return null}}export function offlineOwner(){const e=l();return e?.expiresAt>Date.now()&&/^[a-f0-9]{64}$/.test(e.owner)?e.owner:null}export function offlineAccessExpired(){const e=l();return Boolean(e?.owner&&e.expiresAt<=Date.now())}function u(e){const[t,r=t]=e.split(":");if(!/^\d{4}-\d{2}-\d{2}$/.test(t)||!/^\d{4}-\d{2}-\d{2}$/.test(r))return[];if(t>r||!Number.isFinite(Date.parse(t))||!Number.isFinite(Date.parse(r)))return[];const o=[];for(let e=t;e<=r&&o.length<93;e=n(e,1))o.push(e);return o}async function d(e,t){if(!e||offlineOwner()!==e)return;let n;try{const r=(new Date).toISOString(),o=await Promise.all(t.map(async([t,n])=>{const o=JSON.stringify(n);return[await c(e+":"+t),{payload:o,checksum:await c(o),savedAt:r}]}));if(n=await i(),offlineOwner()!==e)return;await new Promise((e,t)=>{const r=n.transaction("schedule","readwrite"),a=r.objectStore("schedule");for(const[e,t]of o)a.put(t,e);r.oncomplete=e,r.onerror=r.onabort=()=>t(r.error)})}catch{}finally{n?.close()}}async function f(e,t,n=2592e5){if(!e||offlineOwner()!==e)return[];let r;try{const o=await Promise.all(t.map(t=>c(e+":"+t)));r=await i();const a=r.transaction("schedule").objectStore("schedule"),s=await Promise.all(o.map(e=>new Promise((t,n)=>{const r=a.get(e);r.onsuccess=()=>t(r.result),r.onerror=()=>n(r.error)}))),l=Date.now()-n,u=await Promise.all(s.map(async e=>e&&Date.parse(e.savedAt)>l&&e.checksum===await c(e.payload)?{data:JSON.parse(e.payload),savedAt:e.savedAt}:null));return offlineOwner()===e?u:[]}catch{return[]}finally{r?.close()}}export function belongsToOfflineOwner(e,t){const n=l();return!e||offlineOwner()===e&&(!n.context||n.context===t.details?.offlineContext)}export async function saveSchedule(n,r,o){if(!Array.isArray(o?.items)||o.details?.stale||!belongsToOfflineOwner(n,o))return;const a=u(r),s=new Map(a.map(e=>[e,[]]));for(const n of o.items){const r=e(n.start_at);if(!r||!Number.isFinite(r.getTime()))continue;const{id:o,start_at:a,end_at:i,subject_title:c,class_type:l,teacher_name:u,official_room_code:d,subgroup_name:f,subgroup_id:p,status:m}=n;s.get(t(r))?.push({id:o,start_at:a,end_at:i,subject_title:c,class_type:l,teacher_name:u,official_room_code:d,subgroup_name:f,subgroup_id:p,status:m})}const i={group:o.details?.group};await d(n,[...[...s].map(([e,t])=>["schedule:"+e,{details:i,items:t}]),["schedule:loaded",!0]])}export async function readSchedule(e,t){const n=u(t),r=await f(e,n.map(e=>"schedule:"+e),1/0),o=r.filter(Boolean);if(!o.length)return null;const a=o.map(e=>e.savedAt).sort().at(-1),s=o[0].data;return{savedAt:a,data:{...s,items:o.flatMap(e=>e.data.items),details:{...s.details,offlineDays:n.filter((e,t)=>r[t])}}}}export async function hasSavedSchedule(e){return Boolean((await f(e,["schedule:loaded"],1/0))[0])}export function saveAppearance(owner,preferences){
  const {theme,accent,neon,lessonColors,menu,hiddenMenu}=preferences||{};
  return d(owner,[["appearance",{theme,accent,neon,lessonColors,menu,hiddenMenu}]]);
}
export async function readAppearance(owner){
  const stored=(await f(owner,["appearance"],1/0))[0]?.data;
  if(!stored)return undefined;
  const {theme,accent,neon,lessonColors,menu,hiddenMenu}=stored;
  const clean={theme,accent,neon,lessonColors,menu,hiddenMenu};
  if(Object.keys(stored).some(key=>!["theme","accent","neon","lessonColors","menu","hiddenMenu"].includes(key)))await d(owner,[["appearance",clean]]);
  return clean;
}
export function applyAppearance(preferences){
  const root=document.documentElement,theme=preferences?.theme;
  const resolved=theme==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):theme||"dark";
  root.dataset.theme=resolved;
  root.toggleAttribute("data-neon",preferences?.neon===true);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content",resolved==="dark"?preferences?.neon?"#0e0e12":"#181818":"#f5f6fa");
  for(const key of Object.keys(o))root.style.setProperty(`--lesson-${key}`,r(key,preferences?.lessonColors));
  if(!preferences){delete root.dataset.accent;return;}
  root.dataset.accent=preferences.accent;
}export function saveOfflineHomework(e,t){if(Array.isArray(t))return d(e,[["homework",t.map(({title:e,due_at:t})=>({title:e,due_at:t}))]])}export async function readOfflineHomework(e){return(await f(e,["homework"]))[0]||null}export async function clearPrivateCache({preserveDraw=false}={}){try{localStorage.removeItem(s),localStorage.removeItem("sp-appearance"),(!preserveDraw&&localStorage.removeItem("sp-draw-owner")),sessionStorage.removeItem("sp-owner"),sessionStorage.removeItem("sp-permission-expiry")}catch{}await new Promise(e=>{const t=indexedDB.deleteDatabase(a);t.onsuccess=t.onerror=t.onblocked=e}).catch(()=>{})}export async function bindOwner(e){bindDrawOfflineOwner(e);try{const n=e.offlineUntil;if(!(n>Date.now()))return await clearPrivateCache(),null;const r=t(),o=Number(r.slice(0,4)),a=Number(r.slice(5,7)),i=a>=9?o+":autumn":1===a?o-1+":autumn":o+":spring",u=await c(JSON.stringify([e.id,e.universityProfile?.group,e.group?.id,e.group?.termId||i,e.group?.role,e.group?.validTo]));return l()?.owner!==u&&await clearPrivateCache({preserveDraw:true}),localStorage.setItem(s,JSON.stringify({owner:u,expiresAt:n,context:e.offlineContext})),u}catch{return null}}
export function drawOfflineOwner(){try{const data=JSON.parse(localStorage.getItem('sp-draw-owner')||'null');return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data?.id??'')&&Number.isFinite(data.until)&&data.until>Date.now()?data:null}catch{return null}}
export function bindDrawOfflineOwner(user){try{const id=user?.id,until=user?.offlineUntil;if(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id??'')&&Number.isFinite(until)&&until>Date.now())localStorage.setItem('sp-draw-owner',JSON.stringify({id,until}));else localStorage.removeItem('sp-draw-owner')}catch{}}

const cachedPreferenceKeys=["theme","accent","neon","lessonColors","drawPens","timezone","menu","hiddenMenu","favorites","notifications","subgroups","subgroupPromptGroup","libraryGroupId"];
const cachedNotificationKeys=["homework","announcements","reminders","academicUpdates","pushDetails","barsThanks","barsOrders","barsDiscipline","barsEvents","barsStatus","barsOther","newGrades","retakes","gradeChanges","assessments","absences","scheduleChanges","mail","materials"];
function sanitizeCachedSettings(data){
  if(!data||typeof data!=="object"||!data.preferences||typeof data.preferences!=="object")return data;
  const preferences=Object.fromEntries(Object.entries(data.preferences).filter(([key])=>cachedPreferenceKeys.includes(key)));
  if(preferences.notifications&&typeof preferences.notifications==="object")preferences.notifications=Object.fromEntries(Object.entries(preferences.notifications).filter(([key])=>cachedNotificationKeys.includes(key)));
  return {...data,preferences};
}
export async function readCachedData(owner,path){
  const entry=(await f(owner,["api:"+path],86400000))[0]??null;
  if(path!=="/settings"||!entry)return entry;
  const data=sanitizeCachedSettings(entry.data);
  if(JSON.stringify(data)!==JSON.stringify(entry.data)){
    await d(owner,[["api:"+path,data]]);
    return {...entry,data};
  }
  return entry;
}
export function saveCachedData(owner,path,data){
  return d(owner,[["api:"+path,path==="/settings"?sanitizeCachedSettings(data):data]]);
}
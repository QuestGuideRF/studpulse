const precision=16,clamp=(t,e,n)=>Math.max(e,Math.min(n,t));function reducePoints(t,e){if(t.length<3)return t;const n=Math.max(.12,Math.min(.35,.12*(e?.width??3))),r=[t[0]];let o=0;for(let e=2;e<t.length;e++){const s=t[o],a=t[e],c=a[0]-s[0],i=a[1]-s[1],p=c*c+i*i;let u=e-o<=16;for(let r=o+1;u&&r<e;r++){const e=t[r],o=p?clamp(((e[0]-s[0])*c+(e[1]-s[1])*i)/p,0,1):0,h=t=>Math.abs((e[t]??0)-(s[t]??0)-((a[t]??0)-(s[t]??0))*o);u=Math.hypot(e[0]-s[0]-c*o,e[1]-s[1]-i*o)<=n&&h(2)<=.018&&h(3)<=2&&h(4)<=2}u||(o=e-1,r.push(t[o]))}return r.push(t.at(-1)),r}export function packInk(t){if(!t.points?.length||!["stroke","shape"].includes(t.type))return t;const e=[],n=[0,0,128,0,0],r="stroke"===t.type?reducePoints(t.points,t.style):t.points;for(const[t,o,s=.5,a=0,c=0]of r){const r=[Math.round(16*t),Math.round(16*o),Math.round(255*clamp(s,0,1)),Math.round(clamp(a,-90,90)),Math.round(clamp(c,-90,90))];for(let t=0;t<r.length;t++){const o=r[t]-n[t];n[t]=r[t];let s=o<<1^o>>31;for(;s>=128;)e.push(127&s|128),s>>>=7;e.push(s)}}const{points:o,...s}=t;return{...s,ink:new Uint8Array(e)}}export function unpackInk(t){if(!t?.ink)return t;const{ink:e,...n}=t,r=[],o=[0,0,128,0,0];let s=0;for(;s<e.length;){for(let t=0;t<o.length;t++){let n,r=0,a=0;do{if(s>=e.length||a>28)throw new Error("Повреждён блок рукописных точек.");n=e[s++],r|=(127&n)<<a,a+=7}while(128&n);o[t]+=r>>>1^-(1&r)}r.push([o[0]/16,o[1]/16,o[2]/255,o[3],o[4]])}return{...n,points:r}}export function packRevision(t){return{...t,changes:t.changes.map(t=>"objects"!==t.store?t:{...t,before:t.before?packInk(t.before):null,after:!!t.after||null})}}export function unpackHistory(t,e){const n=new Map(e.map(t=>[t.id,t]));return t.sort((t,e)=>e.revision-t.revision).map(t=>{const e=[...t.changes].reverse().map(t=>{if("objects"!==t.store)return t;const e=unpackInk(t.before),r=!0===t.after?n.get(t.id)??null:unpackInk(t.after);return e?n.set(t.id,e):n.delete(t.id),{...t,before:e,after:r}}).reverse();return{...t,changes:e}}).reverse()}
// Keep reversible transitions only between versions still needed by synchronization.
export function checkpointHistory(history, confirmed) {
    if (!history.length) return [];
    const ordered=history.sort((left,right)=>left.revision-right.revision);
    const head=ordered.at(-1);
    const base=ordered.find(entry=>confirmed.has(entry.id))??ordered[0];
    const result=[];
    const changes=new Map();
    const aliases=new Set();
    for (const entry of ordered) {
        for (const stamp of entry.mergedFrom??[]) aliases.add(stamp);
        if (entry.revision<base.revision) continue;
        if (entry!==base) for (const change of entry.changes) {
            const key=change.store+":"+change.id;
            const prior=changes.get(key);
            changes.set(key,prior?{...prior,after:change.after}:change);
        }
        if (entry===base||entry===head||confirmed.has(entry.id)) {
            const delta=[...changes.values()].filter(change=>change.before!==change.after);
            result.push({...entry,changes:delta,mergedFrom:[...aliases],operation:"Контрольная версия",checkpoint:true});
            changes.clear();
            aliases.clear();
        }
    }
    return result;
}

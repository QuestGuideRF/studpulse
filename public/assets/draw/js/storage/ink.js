const precision=16;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));

function reducePoints(points,style){
  if(points.length<3)return points;
  const tolerance=Math.max(.17,Math.min(.60,(style?.width??3)*.198));
  const result=[points[0]];
  let start=0;
  for(let end=2;end<points.length;end++){
    const a=points[start],b=points[end],dx=b[0]-a[0],dy=b[1]-a[1],squared=dx*dx+dy*dy;
    let fits=end-start<=16;
    for(let i=start+1;fits&&i<end;i++){
      const point=points[i];
      const t=squared?clamp(((point[0]-a[0])*dx+(point[1]-a[1])*dy)/squared,0,1):0;
      const error=j=>Math.abs((point[j]??0)-(a[j]??0)-((b[j]??0)-(a[j]??0))*t);
      fits=Math.hypot(point[0]-a[0]-dx*t,point[1]-a[1]-dy*t)<=tolerance
        &&error(2)<=.018&&error(3)<=2&&error(4)<=2;
    }
    if(!fits){start=end-1;result.push(points[start]);}
  }
  result.push(points.at(-1));
  return result;
}

export function packInk(object){
  if(!object.points?.length||!['stroke','shape'].includes(object.type))return object;
  const bytes=[],last=[0,0,128,0,0];
  const points=object.type==='stroke'?reducePoints(object.points,object.style):object.points;
  for(const [x,y,pressure=.5,tiltX=0,tiltY=0] of points){
    const values=[Math.round(x*precision),Math.round(y*precision),Math.round(clamp(pressure,0,1)*255),Math.round(clamp(tiltX,-90,90)),Math.round(clamp(tiltY,-90,90))];
    for(let i=0;i<values.length;i++){
      const delta=values[i]-last[i];
      last[i]=values[i];
      let code=(delta<<1)^(delta>>31);
      while(code>=128){bytes.push((code&127)|128);code>>>=7;}
      bytes.push(code);
    }
  }
  const {points:_,...rest}=object;
  return {...rest,ink:new Uint8Array(bytes)};
}

export function unpackInk(object){
  if(!object?.ink)return object;
  const {ink,...rest}=object,points=[],last=[0,0,128,0,0];
  let offset=0;
  while(offset<ink.length){
    for(let i=0;i<last.length;i++){
      let value=0,shift=0,byte;
      do{
        if(offset>=ink.length||shift>28)throw new Error('Повреждён блок рукописных точек.');
        byte=ink[offset++];value|=(byte&127)<<shift;shift+=7;
      }while(byte&128);
      last[i]+=(value>>>1)^-(value&1);
    }
    points.push([last[0]/precision,last[1]/precision,last[2]/255,last[3],last[4]]);
  }
  return {...rest,points};
}

export function packRevision(entry){
  return {...entry,changes:entry.changes.map(change=>{
    if(change.store!=='objects')return change;
    return {...change,before:change.before?packInk(change.before):null,after:change.after?true:null};
  })};
}

export function unpackHistory(entries,objects){
  const latest=new Map(objects.map(object=>[object.id,object]));
  return entries.sort((a,b)=>b.revision-a.revision).map(entry=>{
    const changes=[...entry.changes].reverse().map(change=>{
      if(change.store!=='objects')return change;
      const before=unpackInk(change.before),after=change.after===true?(latest.get(change.id)??null):unpackInk(change.after);
      if(before)latest.set(change.id,before);
      else latest.delete(change.id);
      return {...change,before,after};
    }).reverse();
    return {...entry,changes};
  }).reverse();
}

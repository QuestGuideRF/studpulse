import { clamp, uuid } from '../core/model.js?v=114';

export const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const IDENTITY=[1,0,0,1,0,0];
export function transform([x,y,...rest],matrix=IDENTITY) {
  const [a,b,c,d,e,f]=matrix;
  return [a*x+c*y+e,b*x+d*y+f,...rest];
}
export function multiply([a,b,c,d,e,f],[g,h,i,j,k,l]) {
  return [a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f];
}
export function about(x,y,scale=1,degrees=0,dx=0,dy=0) {
  const angle=degrees*Math.PI/180,a=Math.cos(angle)*scale,b=Math.sin(angle)*scale;
  return [a,b,-b,a,x-a*x+b*y+dx,y-b*x-a*y+dy];
}
export function box(points) {
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const [x,y] of points) {
    minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
  }
  return points.length ? {minX,minY,maxX,maxY} : {minX:0,minY:0,maxX:0,maxY:0};
}
export const rectPoints=({minX,minY,maxX,maxY})=>[[minX,minY],[maxX,minY],[maxX,maxY],[minX,maxY]];
const inkPadding=(type,style)=>(style.width??2)*(type==='shape'?.5:({fountain:.92,brush:.93,pencil:.9}[style.kind]??.71));
export function bounds(object) {
  const {x=0,y=0,w=0,h=0,style={}}=object;
  const points=object.type==='shape'?shapeOutline(object):object.points;
  const raw=points?.length?box(points):{minX:x,minY:y,maxX:x+w,maxY:y+h};
  const pad=object.type==='stroke'||object.type==='shape'?inkPadding(object.type,style):0;
  return box(rectPoints({minX:raw.minX-pad,minY:raw.minY-pad,maxX:raw.maxX+pad,maxY:raw.maxY+pad}).map(p=>transform(p,object.matrix)));
}
export const overlap=(a,b)=>a.minX<=b.maxX&&a.maxX>=b.minX&&a.minY<=b.maxY&&a.maxY>=b.minY;
export const inside=([x,y],b)=>x>=b.minX&&x<=b.maxX&&y>=b.minY&&y<=b.maxY;
export function pointSegment(p,a,b) {
  const dx=b[0]-a[0],dy=b[1]-a[1];
  const t=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1),0,1);
  return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
}
export function inPolygon(point, polygon) {
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const [x,y]=polygon[i],[px,py]=polygon[j];
    if((y>point[1])!==(py>point[1])&&point[0]<(px-x)*(point[1]-y)/(py-y)+x) inside=!inside;
  }
  return inside;
}
export function pointsOnPath(points,step) {
  let length=0;
  for(let i=1;i<points.length;i++)length+=distance(points[i-1],points[i]);
  step=Math.max(step,length/20000);
  const output=points.slice(0,1);
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i], count=Math.max(1,Math.ceil(distance(a,b)/step));
    for(let j=1;j<=count;j++) output.push(a.map((v,k)=>v+((b[k]??v)-v)*j/count));
  }
  return output;
}
export function shapeOutline({kind,points,bend,style={}}) {
  const [a,b]=points;
  if(!b)return points;
  if(kind==='rectangle'||kind==='ellipse'){
    const rect=box(points);
    if(kind==='rectangle'){
      const corners=rectPoints(rect);return [...corners,corners[0]];
    }
    const cx=(rect.maxX+rect.minX)/2,cy=(rect.maxY+rect.minY)/2,rx=rect.maxX-cx,ry=rect.maxY-cy;
    return Array.from({length:65},(_,i)=>{const t=i*Math.PI/32;return [cx+rx*Math.cos(t),cy+ry*Math.sin(t)];});
  }
  if(kind==='polygon')return [...points,a];
  if(kind==='semicircle'){
    const {minX,minY,maxX,maxY}=box(points), rx=(maxX-minX)/2;
    const arc=Array.from({length:33},(_,i)=>{
      const t=i*Math.PI/32;
      return [minX+rx+rx*Math.cos(t),maxY-(maxY-minY)*Math.sin(t)];
    });
    return [...arc,arc[0]];
  }
  if(kind==='arrow'||kind==='doubleArrow'){
    const angle=Math.atan2(b[1]-a[1],b[0]-a[0]),head=Math.min(distance(a,b)*.45,Math.max(9,(style.width??2)*4));
    const edge=(p,angle,delta)=>[p[0]-head*Math.cos(angle+delta),p[1]-head*Math.sin(angle+delta)];
    const tail=kind==='doubleArrow'?[edge(a,angle+Math.PI,.54),a,edge(a,angle+Math.PI,-.54),a]:[a];
    return [...tail,b,edge(b,angle,.54),b,edge(b,angle,-.54)];
  }
  if(kind==='curve'&&bend!==undefined){
    const cx=(a[0]+b[0])/2-(b[1]-a[1])*bend,cy=(a[1]+b[1])/2+(b[0]-a[0])*bend;
    return Array.from({length:33},(_,i)=>{
      const t=i/32,s=1-t;
      return [s*s*a[0]+2*t*s*cx+t*t*b[0],s*s*a[1]+2*t*s*cy+t*t*b[1]];
    });
  }
  if(kind==='curve'){
    let start=a;
    const output=[start];
    spline(points,(control,end)=>{
      const steps=Math.max(2,Math.ceil((distance(start,control)+distance(control,end))/5));
      for(let i=1;i<=steps;i++){
        const t=i/steps,s=1-t;
        output.push([0,1].map(axis=>s*s*start[axis]+2*s*t*control[axis]+t*t*end[axis]));
      }
      start=end;
    });
    return [...output,points.at(-1)];
  }
  return points;
}
export function spline(points,quadratic){
  for(let i=1;i<points.length-1;i++){
    const a=points[i],b=points[i+1];
    quadratic(a,[(a[0]+b[0])/2,(a[1]+b[1])/2]);
  }
}
function segmentDistance(a,b,c,d){
  const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
  if(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)return 0;
  return Math.min(pointSegment(a,c,d),pointSegment(b,c,d),pointSegment(c,a,b),pointSegment(d,a,b));
}
export function eraseStroke(object,trail,radius,partial) {
  const matrix=object.matrix??IDENTITY;
  const points=object.points;
  const hit=p=>{
    const world=transform(p,matrix);
    return trail.length===1?distance(world,trail[0])<=radius:trail.some((b,i)=>i>0&&pointSegment(world,trail[i-1],b)<=radius);
  };
  if(!points?.length) return [object];
  radius+=inkPadding(object.type,object.style)*Math.max(Math.hypot(matrix[0],matrix[1]),Math.hypot(matrix[2],matrix[3]));
  if(!partial){
    const segments=trail.length===1?[trail[0],trail[0]]:trail;
    let previous=transform(points[0],matrix);
    if(hit(points[0]))return [];
    for(let i=1;i<points.length;i++){
      const next=transform(points[i],matrix);
      if(segments.some((end,j)=>j>0&&segmentDistance(previous,next,segments[j-1],end)<=radius))return [];
      previous=next;
    }
    return [object];
  }
  const dense=pointsOnPath(points,Math.max(.6,radius/3/Math.max(.05,Math.hypot(matrix[0],matrix[1]))));
  if(!dense.some(hit)) return [object];
  const pieces=[];
  let chunk=[];
  for(const p of dense) {
    if(hit(p)) {
      if(chunk.length) pieces.push(chunk);
      chunk=[];
    } else chunk.push(p);
  }
  if(chunk.length) pieces.push(chunk);
  return pieces.map((part,i)=>({...object,id:i===0?object.id:uuid(),points:part}));
}

export class SpatialIndex {
  cells=new Map();
  overflow=new Set();
  entries=new Map();
  constructor(objects,size=144) {
    this.size=size;
    for(const object of objects)this.add(object);
  }
  add(object) {
    const rect=bounds(object);
    this.entries.set(object,rect);
    const w=rect.maxX-rect.minX,h=rect.maxY-rect.minY,s=this.size;
    if(w*h>s*s*100||Math.max(w,h)>s*100){
      this.overflow.add(object);
      return;
    }
    this.visit(rect,key=>{
      if(!this.cells.has(key))this.cells.set(key,new Set());
      this.cells.get(key).add(object);
    });
  }
  remove(object) {
    const rect=this.entries.get(object);
    if(!rect)return;
    this.entries.delete(object);
    if(!this.overflow.delete(object))this.visit(rect,key=>this.cells.get(key)?.delete(object));
  }
  visit(rect,callback) {
    const s=this.size;
    for(let y=Math.floor(rect.minY/s);y<=Math.floor(rect.maxY/s);y++)
      for(let x=Math.floor(rect.minX/s);x<=Math.floor(rect.maxX/s);x++) callback(x+','+y);
  }
  query(rect) {
    const output=new Set(this.overflow);
    this.visit(rect,key=>{for(const item of this.cells.get(key)??[]) output.add(item);});
    return [...output].filter(object=>overlap(this.entries.get(object),rect));
  }
}

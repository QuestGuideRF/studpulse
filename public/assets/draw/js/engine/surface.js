import { PEN_TOOLS, clamp, inkStyle, now, uuid } from '../core/model.js?v=114';
import { about, bounds, box, distance, eraseStroke, inPolygon, inside, multiply, pointsOnPath, rectPoints, shapeOutline, SpatialIndex, transform } from './geometry.js?v=114';
import { canvasPage, drawObject } from './render.js?v=115';

const inkTools=new Set([...PEN_TOOLS,'marker','shape']);
const editableTypes=new Set(['stroke','shape','flag','image','text','table']);
const sizeBounds=({minX,minY,maxX,maxY},r)=>({minX:minX-r,minY:minY-r,maxX:maxX+r,maxY:maxY+r});
const snapAngles=[0,30,45,60,90,120,135,150,180,210,225,240,270,300,315,330,360];
const wrapAngle=angle=>((angle%360)+360)%360;
const rulerAngle=angle=>{
  angle=wrapAngle(angle);
  const nearest=snapAngles.find(value=>Math.abs(value-angle)<=3);
  return wrapAngle(nearest??angle);
};

export class Surface {
  zoom=1;
  objects=[];
  selected=new Set();
  touches=new Map();
  ruler={visible:false,x:0,y:0,angle:0};
  rulerPositions=new Map();
  constructor(scroller,callbacks) {
    this.scroller=scroller;
    this.stage=scroller.querySelector('.page-stage');
    this.paper=this.stage.querySelector('.canvas-paper');
    this.overlay=this.stage.querySelector('.canvas-input');
    this.base=this.paper.getContext('2d',{alpha:false});
    this.live=this.overlay.getContext('2d');
    this.callbacks=callbacks;
    this.tool='pen';
    this.indexDirty=true;
    this.fit=this.fit.bind(this);
    this.resizer=new ResizeObserver(this.fit);
    this.resizer.observe(scroller);
    this.events=new AbortController();
    const signal=this.events.signal;
    for(const event of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture']) {
      this.scroller.addEventListener(event,e=>{
        if(event==='pointerdown'){
          if(!e.target.classList.contains('canvas-input'))return;
          if(!this.active&&!this.touches.size&&!this.rulerPointers?.size&&this.callbacks.activate?.(e.target)===false)return;
        }
        this[event](e);
      },{signal});
    }
    this.scroller.addEventListener('contextmenu',e=>e.preventDefault(),{signal});
    scroller.addEventListener('wheel',e=>this.wheel(e),{passive:false,signal});
    this.scroller.addEventListener('dblclick',e=>{
      if(!e.target.classList.contains('canvas-input')||this.callbacks.activate?.(e.target)===false)return;
      const obj=this.query(sizeBounds(box([this.point(e)]),3)).reverse().find(o=>!['stroke','shape'].includes(o.type));
      if(obj) this.callbacks.edit(obj);
    },{signal});
  }
  destroy(){this.events.abort();this.resizer.disconnect();cancelAnimationFrame(this.raf);cancelAnimationFrame(this.flingFrame);clearTimeout(this.zoomTimer);}
  set(page,objects,options,stage=this.stage) {
    this.cancel();
    clearTimeout(this.zoomTimer);
    if(this.page?.id!==page.id){
      const {visible,x,y,angle,rawAngle}=this.ruler;
      if(this.page)this.rulerPositions.set(this.page.id,{x,y,angle,rawAngle});
      this.ruler={visible,...(this.rulerPositions.get(page.id)??{x:page.width*.5,y:page.height*.45,angle,rawAngle})};
    }
    if(this.stage!==stage){
      if(this.page)this.live.clearRect(0,0,this.page.width,this.page.height);
      this.stage=stage;this.paper=stage.querySelector('.canvas-paper');this.overlay=stage.querySelector('.canvas-input');
      this.base=this.paper.getContext('2d',{alpha:false});this.live=this.overlay.getContext('2d');
    }
    this.page=page;this.objects=objects;this.options=options;
    this.selected.clear();this.indexDirty=true;
    this.fit(true);
    if(!this.callbacks.pages)this.scroller.scrollTo(0,0);
  }
  setObjects(objects, incremental) {
    this.objects=objects;
    this.indexDirty=true;
    if(incremental?.length) for(const object of incremental) drawObject(this.base,object,this.options);
    else this.redraw();
    this.invalidate();
  }
  query(rect) {
    if(this.indexDirty){this.index=new SpatialIndex(this.objects.filter(object=>editableTypes.has(object.type)));this.indexDirty=false;}
    return this.index.query(rect);
  }
  fit(force=false,resizeBacking=true) {
    if(!this.page) return;
    if(this.callbacks.pages){
      this.callbacks.pages.layout(this.zoom,resizeBacking);
      this.scale=this.callbacks.pages.active?.scale??1;
      if(resizeBacking){this.redraw();this.invalidate();}
      return;
    }
    const {width,height}=this.page;
    const available=Math.max(100,this.scroller.clientWidth-38);
    const previous=this.scale;
    this.scale=Math.min(1,available/width)*this.zoom;
    if(force!==true&&Math.abs(this.scale-previous)<.002) return;
    this.stage.style.width=Math.round(width*this.scale)+'px';
    this.stage.style.height=Math.round(height*this.scale)+'px';
    if(!resizeBacking)return;
    const pixel=Math.min(this.scale*(devicePixelRatio||1),4096/Math.max(width,height),Math.sqrt(10_000_000/(width*height)));
    for(const canvas of [this.paper,this.overlay]){
      canvas.width=Math.max(1,Math.ceil(width*pixel));canvas.height=Math.max(1,Math.ceil(height*pixel));
      canvas.getContext('2d').setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    }
    this.redraw();
    this.invalidate();
  }
  zoomAt(factor,clientX,clientY) {
    if(!this.page) return;
    const before=this.overlay.getBoundingClientRect(), x=(clientX-before.left)/before.width,y=(clientY-before.top)/before.height;
    this.zoom=clamp(this.zoom*factor,.45,3.5);
    this.fit(true,false);
    clearTimeout(this.zoomTimer);
    this.zoomTimer=setTimeout(()=>this.fit(true),145);
    const after=this.overlay.getBoundingClientRect();
    this.scroller.scrollBy(after.left+x*after.width-clientX,after.top+y*after.height-clientY);
    this.callbacks.zoom(this.zoom);
  }
  wheel(e) {
    if(e.ctrlKey){e.preventDefault();this.zoomAt(Math.exp(-e.deltaY/330),e.clientX,e.clientY);return;}
    const rect=this.overlay.getBoundingClientRect();
    if(this.page&&e.clientX>=rect.left&&e.clientX<=rect.right&&e.clientY>=rect.top&&e.clientY<=rect.bottom&&this.onRuler(this.point(e))){
      e.preventDefault();
      this.rotateRuler((this.ruler.rawAngle??this.ruler.angle)+clamp(e.deltaY*.15,-12,12));
      return;
    }
    if(this.callbacks.pages)return;
    const horizontal=this.callbacks.settings().direction==='horizontal';
    const d=horizontal?(e.deltaX||e.deltaY):e.deltaY;
    const s=this.scroller;
    const max=horizontal?s.scrollWidth-s.clientWidth:s.scrollHeight-s.clientHeight;
    const start=horizontal?s.scrollLeft:s.scrollTop;
    if(horizontal && !e.deltaX && max>2){e.preventDefault();s.scrollLeft+=d;}
    if((d>0&&start>=max-2)||(d<0&&start<=1)) {
      const t=performance.now();
      if(t-(this.wheelTime??-1000)>700||d*this.wheelDistance<0){this.wheelDistance=0;this.wheelStart=t;this.wheelEvents=0;}
      this.wheelDistance=(this.wheelDistance??0)+d*(e.deltaMode===1?16:1);
      this.wheelEvents=(this.wheelEvents??0)+1;
      this.wheelTime=t;
      if(this.wheelEvents>=2&&Math.abs(this.wheelDistance)>150&&t-this.wheelStart>95&&t-(this.lastFlip??-1000)>800){
        this.lastFlip=t;this.wheelDistance=0;this.callbacks.turn(Math.sign(d),false);
      }
    }else{this.wheelDistance=0;this.wheelTime=undefined;}
  }
  redraw() {
    if(!this.page)return;
    canvasPage(this.base,this.page,this.objects,this.options);
  }
  invalidate() {
    if(this.raf)return;
    this.raf=requestAnimationFrame(()=>{this.raf=0;this.drawLive();});
  }
  drawLive() {
    if(!this.page)return;
    const c=this.live;c.clearRect(0,0,this.page.width,this.page.height);
    if(this.ruler.visible) this.drawRuler();
    const active=this.active;
    if(active?.object){
      if(!this.callbacks.pages?.preview(active))drawObject(c,active.object,this.options);
    }else this.callbacks.pages?.clearPreview();
    if(active?.tool==='lasso'&&!active.drag&&active.points.length>1){
      c.save();c.strokeStyle='#4b75b3';c.fillStyle='#4b75b31a';c.lineWidth=1.5;c.setLineDash([5,4]);c.beginPath();
      const path=active.mode==='free'?active.points:rectPoints(box([active.points[0],active.points.at(-1)]));
      for(const [x,y] of path)c.lineTo(x,y);
      c.closePath();c.fill();c.stroke();c.restore();
    }
    if(active?.tool==='eraser'&&active.points.length){
      const p=active.points.at(-1);
      c.beginPath();c.arc(p[0],p[1],active.radius,0,Math.PI*2);c.strokeStyle='#4b75b3';c.lineWidth=1.2;c.stroke();
    }
    if(this.selected.size) {
      c.save();c.strokeStyle='#4b75b3';c.lineWidth=1.2;c.setLineDash([5,3]);
      const offset=active?.drag?[active.points.at(-1)[0]-active.points[0][0],active.points.at(-1)[1]-active.points[0][1]]:[0,0];
      for(const o of this.objects.filter(item=>this.selected.has(item.id))){
        const {minX,minY,maxX,maxY}=bounds(o);
        c.strokeRect(minX-3+offset[0],minY-3+offset[1],maxX-minX+6,maxY-minY+6);
        if(active?.drag) drawObject(c,{...o,matrix:multiply(about(0,0,1,0,...offset),o.matrix??[1,0,0,1,0,0])},this.options);
      }
      c.restore();
    }
  }
  drawRuler() {
    const {x,y,angle}=this.ruler,c=this.live;
    c.save();c.translate(x,y);c.rotate(angle*Math.PI/180);
    const length=Math.min(this.page.width*.8,530), start=-length/2;
    c.fillStyle='#e8c98bc4';c.strokeStyle='#785b34';c.lineWidth=1;
    c.fillRect(start,0,length,43);c.strokeRect(start,0,length,43);c.beginPath();
    for(let i=0;i<length;i+=8){c.moveTo(start+i,0);c.lineTo(start+i,i%40===0?13:7);}
    c.stroke();c.fillStyle='#533b1a';c.font='14px Manrope, sans-serif';c.textAlign='center';c.fillText(Math.round(angle)+'°',0,34);c.restore();
  }
  onRuler(p) {
    if(!this.ruler.visible)return false;
    const {x,y,angle}=this.ruler,a=angle*Math.PI/180;
    const dx=p[0]-x,dy=p[1]-y;
    return Math.abs(dx*Math.cos(a)+dy*Math.sin(a))<=Math.min(this.page.width*.8,530)/2
      &&dy*Math.cos(a)-dx*Math.sin(a)>=0&&dy*Math.cos(a)-dx*Math.sin(a)<=43;
  }
  rotateRuler(raw) {
    this.ruler.rawAngle=wrapAngle(raw);
    this.ruler.angle=rulerAngle(raw);
    this.callbacks.rulerAngle?.(this.ruler.angle);
    this.invalidate();
  }
  moveRuler(before,after){
    const [a,b]=before,[c,d]=after;
    if(b&&d){
      const delta=Math.atan2(d[1]-c[1],d[0]-c[0])-Math.atan2(b[1]-a[1],b[0]-a[0]);
      const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;
      const dx=(c[0]+d[0])/2-x,dy=(c[1]+d[1])/2-y;
      [this.ruler.x,this.ruler.y]=transform([this.ruler.x,this.ruler.y],about(x,y,1,delta*180/Math.PI,dx,dy));
      this.rotateRuler((this.ruler.rawAngle??this.ruler.angle)+delta*180/Math.PI);
    }else{
      this.ruler.x+=c[0]-a[0];this.ruler.y+=c[1]-a[1];
    }
    this.ruler.x=clamp(this.ruler.x,0,this.page.width);
    this.ruler.y=clamp(this.ruler.y,0,this.page.height);
    this.invalidate();
  }
  point(e,rect=this.overlay.getBoundingClientRect(),unbounded=false) {
    const x=(e.clientX-rect.left)*this.page.width/rect.width,y=(e.clientY-rect.top)*this.page.height/rect.height;
    return [clamp(x,0,this.page.width),unbounded?y:clamp(y,0,this.page.height),
      e.pointerType==='pen'?(e.pressure||.12):.5,e.tiltX||0,e.tiltY||0,Math.round(e.timeStamp)];
  }
  snap(p) {
    const s=this.page.spacing;
    return this.callbacks.settings().snap&&this.page.paper==='grid'?[Math.round(p[0]/s)*s,Math.round(p[1]/s)*s,...p.slice(2)]:p;
  }
  project(p,anchor) {
    const {x,y,angle,visible}=this.ruler;
    if(!visible) return p;
    const a=angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a), dx=p[0]-x,dy=p[1]-y;
    if(!anchor&&(Math.abs(dy*c-dx*s)>22||Math.abs(dx*c+dy*s)>Math.min(this.page.width*.8,530)/2+12)) return p;
    const length=dx*c+dy*s;
    return [x+length*c,y+length*s,...p.slice(2)];
  }
  pointerdown(e) {
    cancelAnimationFrame(this.flingFrame);
    if(!this.page||e.button!==0||this.callbacks.blocked())return;
    const at=this.point(e);
    if(e.pointerType!=='pen'&&!this.active&&!this.gesture&&this.tool!=='place'&&this.onRuler(at)){
      this.rulerPointers??=new Map();
      this.rulerPointers.set(e.pointerId,at);
      this.overlay.setPointerCapture(e.pointerId);
      return;
    }
    if(this.rulerPointers?.size)return;
    if(e.pointerType==='touch'){
      if(this.active?.pointer==='pen'||performance.now()-(this.lastPen??-1000)<340)return;
      this.touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
      this.overlay.setPointerCapture(e.pointerId);
      if(this.touches.size===1)this.gesture={time:performance.now(),max:1,moved:0,dx:0,dy:0};
      if(this.touches.size>1){
        this.gesture.max=Math.max(this.gesture.max,this.touches.size);
        this.cancel();
        return;
      }
      if(!this.callbacks.settings().finger&&this.tool!=='place')return;
    }else if(e.pointerType==='pen'){
      this.lastPen=performance.now();this.touches.clear();this.gesture=null;
    }
    if(this.active)return;
    this.overlay.setPointerCapture(e.pointerId);
    const p=this.point(e);
    if(this.tool==='place'){this.callbacks.place(p);return;}
    const settings=this.callbacks.settings();
    const a={id:e.pointerId,pointer:e.pointerType,tool:this.tool,rect:this.overlay.getBoundingClientRect(),points:[p],created:now()};
    if(this.tool==='eraser') {
      a.radius=settings.eraser.width/2;a.partial=settings.eraser.kind==='partial';
      a.original=this.objects;
      this.erase(a,[p]);
    }
    if(this.tool==='lasso'){
      a.mode=this.callbacks.selection().mode;
      a.drag=this.query(sizeBounds(box([p]),4)).some(o=>this.selected.has(o.id));
      if(!a.drag){this.selected.clear();this.callbacks.selectionChanged();}
    }
    if(inkTools.has(this.tool)){
      a.stylus={pressure:settings.pressure,tilt:settings.tilt};
      this.applyStylus(p,a.stylus);
      a.style={...settings[settings[this.tool]?this.tool:inkStyle(this.tool)]};
      const projected=this.tool==='pen'?this.project(p,false):p;
      a.projected=projected!==p;
      a.points=[projected];
      a.object=this.objectFor(a);
    }
    this.active=a;
    this.invalidate();
  }
  applyStylus(point,style){
    if(!style.pressure)point[2]=.5;
    if(!style.tilt)point[3]=point[4]=0;
  }
  objectFor(a) {
    const core={type:'stroke',tool:PEN_TOOLS.has(a.tool)?'pen':a.tool,points:a.points,style:a.style,created:a.created};
    if(PEN_TOOLS.has(a.tool)||a.tool==='marker'){
      if(a.projected)return {...core,points:a.points.length===1?a.points:[a.points[0],a.points.at(-1)]};
      return core;
    }
    let p=this.snap(a.points[0]),q=this.snap(a.points.at(-1));
    const settings=this.callbacks.settings();
    const kind=settings.shape.kind;
    if(kind==='circle'||kind==='square'){
      const k=Math.max(Math.abs(q[0]-p[0]),Math.abs(q[1]-p[1]));
      q=[p[0]+(Math.sign(q[0]-p[0])||1)*k,p[1]+(Math.sign(q[1]-p[1])||1)*k];
    }
    const {minX,minY,maxX,maxY}=box([p,q]),rx=(maxX-minX)/2,ry=(maxY-minY)/2,x=minX+rx,y=minY+ry;
    const polygons={triangle:[[x,minY],[maxX,maxY],[minX,maxY]],rhombus:[[x,minY],[maxX,y],[x,maxY],[minX,y]],
      trapezoid:[[x-rx*.55,minY],[x+rx*.55,minY],[maxX,maxY],[minX,maxY]]};
    if(polygons[kind])return {...core,type:'shape',kind:'polygon',points:polygons[kind]};
    const count={polygon:5,pentagon:5,hexagon:6,star:10}[kind];
    if(count){
      const points=Array.from({length:count},(_,i)=>{
        const angle=i*2*Math.PI/count-Math.PI/2, r=kind==='star'&&i%2?.42:1;
        return this.snap([x+rx*r*Math.cos(angle),y+ry*r*Math.sin(angle)]);
      });
      return {...core,type:'shape',kind:'polygon',points};
    }
    return {...core,type:'shape',kind:({circle:'ellipse',square:'rectangle'}[kind]??kind),points:[p,q]};
  }
  pointermove(e) {
    if(this.rulerPointers?.has(e.pointerId)){
      const before=[...this.rulerPointers.values()];
      this.rulerPointers.set(e.pointerId,this.point(e));
      this.moveRuler(before,[...this.rulerPointers.values()]);
      return;
    }
    if(this.touches.has(e.pointerId)&&this.gesture){
      const old=this.touches.get(e.pointerId),prev=[...this.touches.values()];
      this.touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
      const gesture=this.gesture,dx=e.clientX-old.x,dy=e.clientY-old.y;
      gesture.moved+=Math.hypot(dx,dy);gesture.dx+=dx;gesture.dy+=dy;
      const now=performance.now(),dt=clamp(now-(gesture.lastMotion??now-16),8,75);
      gesture.vx=(gesture.vx??0)*.48-dx/dt*.52;
      gesture.vy=(gesture.vy??0)*.48-dy/dt*.52;
      gesture.lastMotion=now;

      if(this.touches.size>=2){
        const [a,b]=[...this.touches.values()], [u,v]=prev;
        const oldSpan=Math.hypot(u.x-v.x,u.y-v.y),span=Math.hypot(a.x-b.x,a.y-b.y);
        if(oldSpan>10 && Math.abs(span-oldSpan)>1.1) this.zoomAt(span/oldSpan,(a.x+b.x)/2,(a.y+b.y)/2);
      }
      if(!this.active){
        const s=this.scroller;
        const horizontal=this.callbacks.settings().direction==='horizontal';
        const axis=horizontal?s.scrollLeft:s.scrollTop,max=horizontal?s.scrollWidth-s.clientWidth:s.scrollHeight-s.clientHeight;
        if(gesture.edge===undefined)gesture.edge=axis<=1?-1:axis>=max-2?1:0;
        if(max<=2)gesture.edge=2;
        s.scrollBy(-dx/(this.touches.size||1),-dy/(this.touches.size||1));
        if(this.touches.size===1&&gesture.max===1)this.callbacks.pages?.pan(-dy);
        return;
      }
    }
    const a=this.active;
    if(!a||a.id!==e.pointerId)return;
    const events=e.getCoalescedEvents?.()??[];
    const previous=a.points.at(-1);
    for(const ev of events.length?events:[e]){
      let p=this.point(ev,this.callbacks.pages?this.overlay.getBoundingClientRect():a.rect,this.callbacks.pages?.canCross(a)), last=a.points.at(-1);
      if(a.stylus)this.applyStylus(p,a.stylus);
      if(a.projected)p=this.project(p,true);
      if(distance(p,last)<.23)continue;
      const stability=[1,.76,.56,.42][a.style?.stabilize??0]??1;
      const blend=a.projected?1:stability+(1-stability)*clamp(distance(last,p)*this.scale/25,0,.62);
      a.points.push(inkTools.has(a.tool)?[last[0]+(p[0]-last[0])*blend,last[1]+(p[1]-last[1])*blend,...p.slice(2)]:p);
    }
    if(a.tool==='eraser'){
      this.erase(a,a.points);
      a.points=[a.points.at(-1)];
    }
    if(inkTools.has(a.tool)){
      a.object=this.objectFor(a);
      const last=a.points.at(-1);
    }
    this.invalidate();
  }
  fling({vx=0,vy=0}){
    const started=performance.now();
    let previous=started;
    const tick=now=>{
      if(this.active||this.touches.size||now-started>330)return;
      const dt=Math.min(26,now-previous),decay=Math.exp(-dt/85);
      previous=now;
      vx*=decay;vy*=decay;
      if(Math.hypot(vx,vy)<.05)return;
      this.scroller.scrollBy(vx*dt,vy*dt);
      this.flingFrame=requestAnimationFrame(tick);
    };
    this.flingFrame=requestAnimationFrame(tick);
  }
  pointerup(e){this.finish(e,false);}
  pointercancel(e){this.finish(e,true);}
  lostpointercapture(e){if(this.active?.id===e.pointerId||this.touches.has(e.pointerId)||this.rulerPointers?.has(e.pointerId))this.finish(e,true);}
  finish(e,cancelled) {
    if(this.rulerPointers?.delete(e.pointerId))return;
    if(e.pointerType==='pen')this.lastPen=performance.now();
    if(this.touches.delete(e.pointerId)&&!this.touches.size&&this.gesture){
      const {max,moved,time,dx,dy,edge}=this.gesture;
      if(!cancelled&&max>1&&moved<20&&performance.now()-time<430){
        if(max===2)this.callbacks.undo();
        if(max===3)this.callbacks.redo();
      }
      if(!cancelled&&max===1&&!this.active){
        const horizontal=this.callbacks.settings().direction==='horizontal';
        const displacement=horizontal?dx:dy;
        if(!this.callbacks.pages&&Math.abs(displacement)>94&&Math.abs(displacement)>Math.abs(horizontal?dy:dx)*1.4&&(edge===2||-Math.sign(displacement)===edge)) {
          this.callbacks.turn(-Math.sign(displacement),false);
        }
      }
      if(!cancelled&&max===1&&!this.active&&this.callbacks.pages&&moved>36&&performance.now()-(this.gesture.lastMotion??0)<80)this.fling(this.gesture);
      this.gesture=null;
    }
    const a=this.active;
    if(!a||a.id!==e.pointerId)return;
    if(!cancelled&&a.tool!=='lasso')this.pointermove(e);
    if(a.tool==='eraser'){
      const result=this.objects;
      this.active=null;
      this.objects=a.original;
      if(result!==a.original)this.callbacks.change(result,'Стирание');
      if(this.callbacks.settings().autoPen)this.callbacks.previousTool();
      this.invalidate();
      return;
    }
    this.cancel();
    if(cancelled&&a.points.length<2)return;
    if(cancelled&&!inkTools.has(a.tool))return;
    if(a.tool==='lasso') this.select(a);
    else if(a.object){
      if(this.callbacks.pages?.commit(a))return;
      if(PEN_TOOLS.has(a.tool)&&this.callbacks.settings().scratch&&this.scratch(a.points))return;
      if(a.object.type==='shape'&&distance(a.points[0],a.points.at(-1))<2&&!a.normal)return;
      this.callbacks.add(a.object,a.object.type==='shape'?'Фигура':a.tool==='marker'?'Выделение маркером':'Рукописный штрих');
    }
  }
  cancel(){

    if(this.active?.original&&this.objects!==this.active.original){
      this.objects=this.active.original;this.indexDirty=true;this.redraw();
    }
    this.active=null;this.invalidate();
  }
  erase(a,trail) {
    const candidate=this.query(sizeBounds(box(trail),a.radius));
    const changes=new Map();
    for(const object of candidate){
      if(object.type==='flag')continue;
      if(object.type==='stroke'){
        const result=eraseStroke(object,trail,a.radius,a.partial);
        if(result[0]!==object)changes.set(object.id,result);
      }else if(object.type==='shape'){
        const traced={...object,type:'stroke',tool:'pen',points:shapeOutline(object)};
        const result=eraseStroke(traced,trail,a.radius,a.partial);
        if(result[0]!==traced)changes.set(object.id,result);
      }else if(!a.partial&&pointsOnPath(trail,Math.max(2,a.radius/2)).some(p=>inside(p,sizeBounds(bounds(object),a.radius)))){
        changes.set(object.id,[]);
      }
    }
    if(!changes.size)return;
    const removed=candidate.filter(o=>changes.has(o.id));
    const dirty=sizeBounds(box(removed.flatMap(o=>rectPoints(bounds(o)))),3);
    for(const o of removed){
      this.index.remove(o);
      for(const part of changes.get(o.id))this.index.add(part);
    }
    this.objects=this.objects.flatMap(o=>changes.get(o.id)??[o]);
    const c=this.base;
    c.save();c.beginPath();c.rect(dirty.minX,dirty.minY,dirty.maxX-dirty.minX,dirty.maxY-dirty.minY);c.clip();
    canvasPage(c,this.page,this.query(dirty).sort((a,b)=>a.order-b.order),this.options);
    c.restore();
  }
  scratch(points) {
    if(points.length<14)return false;
    const b=box(points),w=b.maxX-b.minX,h=b.maxY-b.minY;
    if(w<30||h<11)return false;
    const k=w>=h?0:1;
    let direction=0,turns=0,length=0,last=points[0];
    for(const p of points.slice(1)){
      length+=distance(p,last);
      const delta=p[k]-last[k];
      if(Math.abs(delta)>2){const next=Math.sign(delta);if(direction&&direction!==next)turns++;direction=next;}
      last=p;
    }
    if(turns<5||length<3.1*Math.max(w,h))return false;
    const deleted=new Set(this.query(b).filter(o=>o.type==='stroke'&&eraseStroke(o,points,5,false).length===0).map(o=>o.id));
    if(!deleted.size)return false;
    this.callbacks.change(this.objects.filter(o=>!deleted.has(o.id)),'Зачёркивание');
    return true;
  }
  select(a) {
    if(a.drag){
      const end=a.points.at(-1),start=a.points[0];
      if(distance(start,end)>1)this.transformSelection(1,0,end[0]-start[0],end[1]-start[1]);
      return;
    }
    const b=box(a.points),tiny=Math.abs(b.maxX-b.minX)+Math.abs(b.maxY-b.minY)<8;
    const allowed=this.callbacks.selection().filters;
    for(const o of this.query(sizeBounds(b,tiny?5:0))){
      const key=o.type==='stroke'?(o.tool==='marker'?'marker':'pen'):o.type;
      if(!allowed.has(key))continue;
      if(a.mode==='free'&&!tiny){
        const points=o.points??rectPoints(bounds(o));
        if(!points.some(p=>inPolygon(o.points?transform(p,o.matrix):p,a.points)))continue;
      }
      this.selected.add(o.id);
    }
    this.callbacks.selectionChanged();this.invalidate();
  }
  transformSelection(scale,rotation,dx=0,dy=0) {
    const selected=this.objects.filter(o=>this.selected.has(o.id)),b=box(selected.flatMap(o=>rectPoints(bounds(o))));
    const matrix=about((b.minX+b.maxX)/2,(b.minY+b.maxY)/2,scale,rotation,dx,dy);
    const result=this.objects.map(o=>{
      if(!this.selected.has(o.id))return o;
      if(o.type==='flag'){const [x,y]=transform([o.x,o.y],matrix);return {...o,x,y};}
      return {...o,matrix:multiply(matrix,o.matrix??[1,0,0,1,0,0])};
    });
    this.callbacks.change(result,'Преобразование выделения');
  }
  highlight(x,y) {
    this.stage.scrollIntoView({block:'nearest',inline:'nearest'});
    const a=this.stage.getBoundingClientRect(),b=this.scroller.getBoundingClientRect();
    this.scroller.scrollBy(a.left-b.left+x*this.scale-b.width/2,a.top-b.top+y*this.scale-b.height*.33);
  }
  attach(object) {
    const order=object.order??Math.max(Date.now(),(this.objects.at(-1)?.order??0)+1);
    return {...object,id:object.id??uuid(),bookId:this.page.bookId,pageId:this.page.id,created:object.created??now(),order};
  }
}

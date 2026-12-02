import { canvasPage, drawObject } from './render.js?v=115';
import { distance } from './geometry.js?v=114';

// The document holds only page geometry. Canvas buffers and object lists belong to nearby pages.
export class PageStack {
  constructor(editor){
    this.editor=editor;
    this.scroll=editor.scroller;
    this.wrap=this.scroll.querySelector('.stage-wrap');
    this.wrap.replaceChildren();
    this.wrap.classList.add('continuous-pages');
    this.entries=new Map();
    this.visible=new Set();
    this.previewed=new Set();
    this.listeners=new AbortController();
    this.scroll.addEventListener('scroll',()=>this.onScroll(),{signal:this.listeners.signal});
    this.scroll.addEventListener('wheel',event=>{
      if(!event.ctrlKey&&event.deltaY>0&&!event.defaultPrevented&&this.atEnd())this.extend();
    },{signal:this.listeners.signal,passive:true});
  }
  async prepare(){
    const pages=await this.editor.store.by('pages','bookId',this.editor.book.id);
    for(const page of pages)this.entries.set(page.id,{page});
  }
  async get(id){
    if(!this.entries.has(id)){
      const page=this.editor.paperDrafts.get(id)??await this.editor.store.get('pages',id);
      if(!page)throw new Error('Страница не найдена.');
      this.entries.set(id,{page});
    }
    return this.entries.get(id);
  }
  layout(zoom,resize=true){
    if(this.closed)return;
    const available=Math.max(100,this.scroll.clientWidth-38);
    let top=18,maxWidth=available;
    this.pages=this.editor.book.pageIds.map(id=>this.entries.get(id)).filter(Boolean);
    for(const entry of this.pages){
      const page=this.editor.paperDrafts.get(entry.page.id)??entry.page;
      entry.scale=Math.min(1,available/page.width)*zoom;
      entry.top=top;entry.width=page.width*entry.scale;entry.height=page.height*entry.scale;
      top+=entry.height;
      maxWidth=Math.max(maxWidth,entry.width);
    }
    this.wrap.style.width=Math.ceil(maxWidth+38)+'px';
    this.wrap.style.height=Math.ceil(top+18)+'px';
    this.refresh(resize);
  }
  indexAt(y) {
    let low=0,high=this.pages.length-1;
    while(low<high){
      const mid=Math.floor((low+high)/2),p=this.pages[mid];
      if(y>=p.top+p.height)low=mid+1;
      else high=mid;
    }
    return low;
  }
  refresh(resize=true){
    if(!this.pages?.length)return;
    const first=this.indexAt(this.scroll.scrollTop),last=this.indexAt(this.scroll.scrollTop+this.scroll.clientHeight);
    const top=this.scroll.scrollTop,forward=top>=(this.lastScrollTop??top);
    this.lastScrollTop=top;
    const extra=(navigator.deviceMemory??4)>=4?2:1;
    const desired=new Set(this.pages.slice(Math.max(0,first-(forward?1:extra)),last+(forward?extra:1)+1));
    if(this.active)desired.add(this.active);
    for(const entry of this.visible)if(!desired.has(entry)){
      for(const canvas of entry.stage.children){canvas.width=canvas.height=1;}
      entry.stage.remove();entry.stage=null;entry.objects=null;entry.options=null;
      this.visible.delete(entry);
    }
    for(const entry of desired){
      this.mount(entry);
      if(resize)this.paint(entry);
      if(!entry.objects)this.load(entry).catch(error=>this.editor.report(error));
    }
  }
  mount(entry){
    if(!entry.stage){
      const stage=document.createElement('div');
      stage.className='page-stage';stage.dataset.page=entry.page.id;
      stage.innerHTML='<canvas class="canvas-paper" aria-hidden="true"></canvas><canvas class="canvas-input" aria-label="Рукописная страница"></canvas>';
      this.wrap.append(stage);
      entry.stage=stage;
      this.visible.add(entry);
    }
    Object.assign(entry.stage.style,{top:entry.top+'px',width:entry.width+'px',height:entry.height+'px'});
  }
  async load(entry,force=false){
    if(entry.loading)return entry.loading;
    const id=entry.page.id,stage=entry.stage;
    const load=async()=>{
      const e=this.editor;
      const page=e.paperDrafts.get(id)??(force?await e.store.get('pages',id):null)??entry.page;
      const objects=e.drafts.get(id)??(entry.objects&&!force?entry.objects:(await e.store.by('objects','pageId',id)).sort((a,b)=>a.order-b.order));
      if(this.closed||entry.stage!==stage)return;
      entry.page=page;entry.objects=objects;
      entry.options??={images:new Map(),flags:e.settings.flags};
      this.paint(entry,true);
      const media=await e.media.page(page,objects);
      if(this.closed||entry.stage!==stage||entry.objects!==objects||entry.page!==page)return;
      entry.options={...media,flags:e.settings.flags};
      if(entry===this.active){e.engine.options=entry.options;e.engine.redraw();}
      else this.paint(entry,true);
    };
    entry.loading=load().finally(()=>{entry.loading=null;});
    return entry.loading;
  }
  paint(entry,force=false){
    if(!entry.stage)return;
    const {page,scale}=entry;
    const ratio=Math.min(scale*(devicePixelRatio||1),2600/Math.max(page.width,page.height),Math.sqrt(3_000_000/(page.width*page.height)));
    for(const canvas of entry.stage.children){
      const w=Math.max(1,Math.ceil(page.width*ratio)),h=Math.max(1,Math.ceil(page.height*ratio));
      const resized=canvas.width!==w||canvas.height!==h;
      if(!resized&&!force)continue;
      if(resized){canvas.width=w;canvas.height=h;}
      const ink=canvas.classList.contains('canvas-input'),ctx=canvas.getContext('2d',ink?undefined:{alpha:false});
      ctx.setTransform(w/page.width,0,0,h/page.height,0,0);
      if(!ink)canvasPage(ctx,page,entry.objects??[],entry.options??undefined);
    }
  }
  activate(canvas){
    const entry=this.entries.get(canvas.parentElement.dataset.page);
    if(!entry?.objects)return false;
    if(entry===this.active)return true;
    const e=this.editor,old=this.active;
    if(old){old.objects=e.engine.objects;old.page=e.page;old.options=e.engine.options;}
    this.active=entry;
    e.page=entry.page;
    e.engine.set(entry.page,entry.objects,entry.options,entry.stage);
    e.updatePageStatus();e.paintOptions(true);
    const active=e.panel.querySelector('.thumb.active');
    active?.classList.remove('active');
    e.panel.querySelector('[data-jump="'+entry.page.id+'"]')?.classList.add('active');
    return true;
  }
  async show(id,focus,reset=false){
    const entry=await this.get(id);
    this.layout(this.editor.engine.zoom);
    this.mount(entry);
    if(reset||!entry.objects){
      if(entry.loading)await entry.loading;
      await this.load(entry,reset);
    }
    if(this.closed)return;
    if(entry===this.active){
      const e=this.editor;
      e.page=entry.page;e.engine.page=entry.page;e.engine.options=entry.options;e.engine.setObjects(entry.objects);
    }else this.activate(entry.stage.lastElementChild);
    if(Math.abs(entry.top-this.scroll.scrollTop)>1)this.scroll.scrollTop=entry.top;
    if(focus)this.editor.engine.highlight(focus.x,focus.y);
    this.refresh();
  }
  atEnd(){
    return this.scroll.scrollHeight-this.scroll.scrollTop-this.scroll.clientHeight<3;
  }
  onScroll(){
    if(this.frame)return;
    this.frame=requestAnimationFrame(()=>{
      this.frame=0;
      if(!this.pages?.length||this.closed)return;
      this.refresh();
      const e=this.editor;
      if(!e.loading&&!e.engine.active&&!e.engine.touches.size&&!e.engine.rulerPointers?.size&&!e.placement){
        const current=this.viewEntry();
        if(current?.stage&&current.objects)this.activate(current.stage.lastElementChild);
      }
      e.rememberPosition();
    });
  }
  viewEntry(){
    return this.pages?.[this.indexAt(this.scroll.scrollTop+Math.min(110,this.scroll.clientHeight/3))];
  }
  pan(dy){
    if(dy>0&&this.atEnd())this.extend();
  }
  extend(){
    const e=this.editor;
    if(e.loading||e.closing||e.replaying||e.failed||e.engine.active||performance.now()-(this.extendedAt??-5000)<1250)return;
    this.extendedAt=performance.now();
    e.newPage(false).catch(error=>e.report(error));
  }
  canCross(a){return (a.tool==='pen'||a.tool==='marker')&&!a.projected;}
  split(object){
    const active=this.active;
    if(!active||!object.points.some(p=>p[1]<0||p[1]>active.page.height))return null;
    const screenY=p=>active.top+p[1]*active.scale;
    const map=(entry,p)=>[
      Math.max(0,Math.min(entry.page.width,(p[0]-active.page.width/2)*active.scale/entry.scale+entry.page.width/2)),
      Math.max(0,Math.min(entry.page.height,(screenY(p)-entry.top)/entry.scale)),...p.slice(2)
    ];
    const chunks=[];
    const draw=(entry,a,b)=>{
      const chunk=chunks.at(-1),start=map(entry,a),end=map(entry,b);
      if(chunk?.entry===entry&&distance(chunk.points.at(-1),start)<.01)chunk.points.push(end);
      else chunks.push({entry,points:[start,end]});
    };
    for(let i=1;i<object.points.length;i++){
      const a=object.points[i-1],b=object.points[i],from=screenY(a),to=screenY(b);
      const first=this.indexAt(from),last=this.indexAt(to),step=first<=last?1:-1;
      for(let j=first;;j+=step){
        const entry=this.pages[j],bottom=entry.top+entry.height;
        if(Math.max(from,to)>=entry.top&&Math.min(from,to)<=bottom){
          const at=y=>{
            const t=(y-from)/(to-from||1);
            return a.map((v,k)=>v+((b[k]??v)-v)*t);
          };
          const lo=Math.max(entry.top,Math.min(from,to)),hi=Math.min(bottom,Math.max(from,to));
          draw(entry,from<=to?lo===from?a:at(lo):hi===from?a:at(hi),from<=to?hi===to?b:at(hi):lo===to?b:at(lo));
        }
        if(j===last)break;
      }
    }
    return chunks;
  }
  clearPreview(){
    for(const entry of this.previewed){
      const ctx=entry.stage?.lastElementChild.getContext('2d');
      ctx?.clearRect(0,0,entry.page.width,entry.page.height);
    }
    this.previewed.clear();
  }
  preview(a){
    this.clearPreview();
    const chunks=this.canCross(a)&&this.split(a.object);
    if(!chunks)return false;
    for(const {entry,points} of chunks){
      const ctx=entry.stage?.lastElementChild.getContext('2d');
      if(!ctx)continue;
      drawObject(ctx,{...a.object,points},entry.options);
      if(entry!==this.active)this.previewed.add(entry);
    }
    return true;
  }
  commit(a){
    const chunks=this.canCross(a)&&this.split(a.object);
    if(!chunks)return false;
    this.editor.addSpanning(a.object,chunks).catch(error=>this.editor.report(error));
    return true;
  }
  destroy(){
    this.closed=true;this.listeners.abort();cancelAnimationFrame(this.frame);
  }
}

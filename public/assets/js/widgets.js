import {generateScript} from "./widgets-scriptable.js?v=2";

const TYPES={
  schedule_today:"Расписание на сегодня",schedule_tomorrow:"Расписание на завтра",
  next_class:"Ближайшая пара",current_class:"Текущая пара",group_rating:"Рейтинг группы",
  mail:"Почта",notifications:"Уведомления",combined:"Комбинированный виджет"
};
const BLOCKS=Object.keys(TYPES).filter(key=>key!=="combined");
const FAMILIES={small:"Маленький · small",medium:"Средний · medium",large:"Большой · large",extraLarge:"iPad · extraLarge",extraLargePortrait:"iPad · extraLargePortrait",
  accessoryCircular:"Круглый экран блокировки",accessoryRectangular:"Прямоугольный экран блокировки",
  accessoryInline:"Строка над часами"};
const DEFAULT={
  name:"StudPulse — Расписание",type:"schedule_today",family:"medium",theme:"system",
  colors:{primary:"#536dfe",accent:"#7c8cff",title:"#f7f8ff",text:"#d7dbeb",muted:"#a6adc3",background:"#171a25"},
  fontSize:13,showBrand:true,showLogo:true,
  fields:{time:true,room:true,teacher:false,classType:true,date:true,average:true,absences:true,notificationBody:true},
  blocks:["schedule_today","next_class","group_rating"],background:null
};
const PRESETS={
  classic:{},
  minimal:{type:"next_class",family:"small",showBrand:false,showLogo:false,blocks:["next_class"]},
  light:{theme:"light",colors:{primary:"#536dfe",accent:"#536dfe",title:"#171a25",text:"#34394b",muted:"#687084",background:"#f3f5fb"}},
  dark:{theme:"dark",colors:{primary:"#536dfe",accent:"#7c8cff",title:"#f7f8ff",text:"#d7dbeb",muted:"#a6adc3",background:"#171a25"}},
  compact:{type:"schedule_today",family:"small",fontSize:12,blocks:["schedule_today"]},
  combined:{type:"combined",family:"large",blocks:["schedule_today","next_class","group_rating","mail","notifications"]},
  lock:{type:"next_class",family:"accessoryRectangular",showBrand:false,showLogo:false,blocks:["next_class"]}
};
const PRESET_LABELS={classic:"Классический StudPulse",minimal:"Минималистичный",light:"Светлый",dark:"Тёмный",
  compact:"Компактное расписание",combined:"Комбинированный учебный виджет",lock:"Виджет экрана блокировки"};
const COLOR_LABELS={primary:"Основной цвет",accent:"Цвет акцентов",title:"Цвет заголовков",text:"Дополнительный текст",muted:"Вторичный текст",background:"Фон"};
const KEY_PREFIX="studpulse-scriptable-key:";
const esc=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const clone=value=>JSON.parse(JSON.stringify(value));
const hex=value=>/^#[0-9a-f]{6}$/i.test(value);
const rgba=value=>{const m=/^#([0-9a-f]{6})$/i.exec(value||"");return m?"rgb("+parseInt(m[1].slice(0,2),16)+", "+parseInt(m[1].slice(2,4),16)+", "+parseInt(m[1].slice(4,6),16)+")":""};
const COLOR_PALETTE=["#536dfe","#7c8cff","#13b8a6","#38a8ed","#ab76ff","#ed5c83","#f5a623","#27b080","#f3f5fb","#171a25"];

export function mountWidgets(page){
  if(document.querySelector("#scriptable-widgets"))return;
  const target=document.querySelector("#integrations")?.parentElement||document.querySelector(".settings-grid")||document.querySelector("#app");
  if(!target)return;
  target.insertAdjacentHTML("beforeend",'<section class="card card-pad sp-widgets-panel" id="scriptable-widgets"><div class="sp-widgets-intro"><div class="sp-scriptable-mark" aria-hidden="true"><svg viewBox="0 0 48 48"><rect x="5" y="4" width="38" height="40" rx="10" fill="currentColor"/><path d="M28 12 17 23l11 11M31 12 20 23l11 11" fill="none" stroke="white" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.5"/></svg></div><div><h2>Виджеты</h2><p>Создавайте свои виджеты StudPulse для домашнего экрана и экрана блокировки iPhone или iPad через Scriptable.</p><a class="text-link" href="https://apps.apple.com/app/scriptable/id1405459188" target="_blank" rel="noopener">Установить Scriptable ↗</a></div></div><div class="row mt"><button class="btn" type="button" data-widget-action="create">Создать виджет</button><button class="btn" type="button" data-widget-action="rotate-key">Заменить ключ доступа</button><button class="btn danger" type="button" data-widget-action="revoke-key">Отозвать общий ключ</button><span class="annotation" data-widget-key-state></span></div><div class="sp-widget-list" data-widget-list><p class="annotation">Загружаем список…</p></div><details class="mt"><summary>Как установить виджет</summary><ol class="sp-widget-steps"><li>Установите Scriptable из App Store.</li><li>Скопируйте готовый JavaScript-код виджета.</li><li>Откройте Scriptable и создайте скрипт кнопкой «+».</li><li>Вставьте код, оставьте предложенное название и запустите скрипт для проверки.</li><li>Добавьте виджет Scriptable на домашний экран или экран блокировки.</li><li>В параметрах виджета выберите созданный скрипт.</li></ol></details></section>');
  const panel=document.querySelector("#scriptable-widgets");
  const list=panel.querySelector("[data-widget-list]");
  const keyState=panel.querySelector("[data-widget-key-state]");
  const userId=page.state.user.id;
  const localKey=KEY_PREFIX+userId;
  let widgets=[];
  let access={enabled:false,version:null};
  const load=async()=>{
    const [result,key]=await Promise.all([page.api("/widgets"),page.api("/widgets/access")]);
    widgets=result.items||[];access=key;renderList();
  };
  function renderList(){
    keyState.textContent=access.enabled?"Общий ключ активен":"Общий ключ ещё не создан";
    if(!widgets.length){list.innerHTML='<p class="annotation">Сохранённых виджетов пока нет.</p>';return;}
    list.innerHTML=widgets.map(widget=>{
      const config=widget.config||DEFAULT;
      const type=TYPES[config.type]||"Виджет";
      const family=FAMILIES[config.family]||config.family;
      const bg=hex(config.colors?.background)?config.colors.background:DEFAULT.colors.background;
      const accent=hex(config.colors?.accent)?config.colors.accent:DEFAULT.colors.accent;
      return '<article class="sp-widget-row" data-widget-id="'+esc(widget.id)+'"><div class="sp-widget-thumb" style="--thumb-bg:'+bg+';--thumb-accent:'+accent+'"><span></span><span></span><span></span></div><div class="sp-widget-meta"><h3>'+esc(widget.name)+'</h3><p>'+esc(type)+' · '+esc(family)+'</p></div><div class="sp-widget-actions"><button class="btn" type="button" data-widget-action="edit" data-id="'+esc(widget.id)+'">Редактировать</button><button class="btn" type="button" data-widget-action="duplicate" data-id="'+esc(widget.id)+'">Дублировать</button><button class="btn" type="button" data-widget-action="rename" data-id="'+esc(widget.id)+'">Переименовать</button><button class="btn" type="button" data-widget-action="copy" data-id="'+esc(widget.id)+'">Скопировать JavaScript</button><button class="btn" type="button" data-widget-action="open" data-id="'+esc(widget.id)+'">Открыть Scriptable</button><button class="btn danger" type="button" data-widget-action="delete" data-id="'+esc(widget.id)+'">Удалить</button></div></article>';
    }).join("");
  }
  const refresh=()=>load().catch(error=>{list.innerHTML='<p class="annotation">'+esc(error.message||"Не удалось загрузить виджеты.")+'</p>';});
  refresh();
  panel.addEventListener("click",event=>{
    const button=event.target.closest("[data-widget-action]");
    if(!button)return;
    const action=button.dataset.widgetAction;
    const id=button.dataset.id;
    const widget=widgets.find(item=>item.id===id);
    if(action==="create")openEditor(null);
    else if(action==="edit"&&widget)openEditor(widget);
    else if(action==="duplicate"&&widget)duplicate(widget);
    else if(action==="rename"&&widget)rename(widget);
    else if(action==="copy"&&widget)showCode(widget);
    else if(action==="open"&&widget)openScriptable(widget.name);
    else if(action==="delete"&&widget)remove(widget);
    else if(action==="revoke-key")revokeKey();
    else if(action==="rotate-key")rotateKey();
  });

  function savedKey(){
    try{return JSON.parse(localStorage.getItem(localKey)||"null");}catch(_){return null;}
  }
  function storeKey(value){try{localStorage.setItem(localKey,JSON.stringify(value));}catch(_){}}
  async function ensureKey(){
    let key=savedKey();
    const state=await page.api("/widgets/access");
    access=state;
    if(key&&key.token&&key.version&&state.enabled&&key.version===state.version)return key;
    if(state.enabled){
      const replace=window.confirm("В этом браузере нет общего ключа. Чтобы создать новый код, нужно заменить ключ доступа. Ранее скопированные скрипты перестанут работать, пока вы не скопируете для них новый код. Продолжить?");
      if(!replace)throw new Error("Ключ не заменён. Откройте StudPulse на устройстве, где его создавали, или замените ключ доступа.");
    }
    const created=await page.api("/widgets/access",{method:"POST",body:{rotate:state.enabled===true}});
    if(!created.token)throw new Error("Не удалось получить ключ доступа.");
    key={token:created.token,version:created.version};storeKey(key);access={enabled:true,version:key.version};
    return key;
  }
  async function rotateKey(){
    if(!access.enabled){const key=await ensureKey();page.toast("Ключ создан и хранится в этом браузере.");renderList();return key;}
    if(!window.confirm("Замена общего ключа отключит все ранее скопированные скрипты. Для каждого виджета понадобится заново скопировать код. Продолжить?"))return;
    const created=await page.api("/widgets/access",{method:"POST",body:{rotate:true}});
    storeKey({token:created.token,version:created.version});access={enabled:true,version:created.version};
    page.toast("Ключ заменён. Скопируйте новый код для установленных виджетов.");renderList();
  }
  async function revokeKey(){
    if(!access.enabled)return;
    if(!window.confirm("Отозвать общий ключ? Все установленные скрипты перестанут получать данные. Конфигурации виджетов сохранятся."))return;
    await page.api("/widgets/access",{method:"DELETE"});
    try{localStorage.removeItem(localKey);}catch(_){}
    access={enabled:false,version:null};page.toast("Общий ключ отозван.");renderList();
  }
  async function duplicate(widget){
    const copy=await page.api("/widgets/"+widget.id+"/duplicate",{method:"POST",body:{name:widget.name+" — копия"}});
    page.toast("Виджет скопирован.");await refresh();openEditor(copy);
  }
  async function rename(widget){
    const name=window.prompt("Название виджета",widget.name);
    if(name===null)return;
    const config=clone(widget.config);config.name=name.trim();
    const result=await page.api("/widgets/"+widget.id,{method:"PATCH",body:{revision:widget.revision,config}});
    page.toast("Название сохранено.");await refresh();return result;
  }
  async function remove(widget){
    if(!window.confirm("Удалить виджет «"+widget.name+"»? Его скрипт больше не будет получать личные данные."))return;
    const result=await page.api("/widgets/"+widget.id,{method:"DELETE"});
    if(result.accessKeyRevoked){try{localStorage.removeItem(localKey);}catch(_){}access={enabled:false,version:null};}
    page.toast("Виджет удалён.");await refresh();
  }
  async function showCode(widget){
    const key=await ensureKey();
    const code=generateScript({id:widget.id,token:key.token,tokenVersion:key.version,userId:userId,baseUrl:location.origin});
    openCodeDialog(widget.name,code);
  }
  function openScriptable(name){
    const url="scriptable:///add";
    const link=document.createElement("a");link.href=url;link.rel="noopener";link.click();
    page.toast("Если Scriptable не открылся, установите его из App Store.");
  }

  const typeOptions=()=>Object.keys(TYPES).map(key=>'<option value="'+key+'">'+esc(TYPES[key])+'</option>').join("");
  const familyOptions=()=>Object.keys(FAMILIES).map(key=>'<option value="'+key+'">'+esc(FAMILIES[key])+'</option>').join("");
  function openEditor(widget){
    const original=widget?clone(widget.config):clone(DEFAULT);
    const state={widget:widget?{id:widget.id,revision:widget.revision}:null,config:original,
      data:null,imageDraft:null,imageURL:null,dialog:null,previewFamily:original.family,previewTimer:null,previewGeneration:0,
      photoAdjust:Object.assign({focusX:0.5,focusY:0.5,overlay:0.28,overlayMode:"dark"},original.background||{})};
    const dialog=document.createElement("dialog");dialog.className="sp-widget-dialog";
    state.dialog=dialog;
    document.body.append(dialog);
    const typeOpts=typeOptions(),familyOpts=familyOptions();
    dialog.innerHTML='<div class="sp-widget-dialog-head"><div><p class="eyebrow">Конструктор Scriptable</p><h2>'+(widget?"Редактировать виджет":"Создать виджет")+'</h2></div><button class="icon-btn" type="button" data-close aria-label="Закрыть">×</button></div><form class="sp-widget-form"><div class="sp-widget-editor"><div class="sp-widget-controls"><label>Название виджета<input name="name" maxlength="80" required value="'+esc(state.config.name)+'"></label><div class="sp-widget-control-row"><label>Тип содержания<select name="type">'+typeOpts+'</select></label><label>Размер<select name="family">'+familyOpts+'</select></label></div><label>Готовый шаблон<select name="template"><option value="">Выберите шаблон</option>'+Object.keys(PRESET_LABELS).map(key=>'<option value="'+key+'">'+esc(PRESET_LABELS[key])+'</option>').join("")+'</select></label><label>Тема<select name="theme"><option value="system">Системная тема</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></label><div class="sp-widget-colors"><h3>Цвета</h3>'+Object.keys(COLOR_LABELS).map(key=>'<div class="sp-color-row"><label>'+COLOR_LABELS[key]+'<span><input type="color" data-color-picker="'+key+'"><input type="text" data-color-hex="'+key+'" maxlength="7" placeholder="#536dfe"><input type="text" data-color-rgb="'+key+'" maxlength="16" placeholder="83, 109, 254" aria-label="'+COLOR_LABELS[key]+' RGB"></span></label><div class="sp-palette">'+COLOR_PALETTE.map(color=>'<button type="button" data-palette-color="'+key+'" data-color="'+color+'" style="--swatch:'+color+'" aria-label="'+color+'"></button>').join("")+'</div></div>').join("")+'</div><label>Размер текста <output data-font-output></output><input type="range" name="fontSize" min="10" max="22" step="1"></label><div class="sp-widget-checks"><label><input type="checkbox" name="showBrand"> Показывать название StudPulse</label><label><input type="checkbox" name="showLogo"> Показывать логотип</label></div><fieldset><legend>Отображаемые сведения</legend><label><input type="checkbox" data-field="time"> Время</label><label><input type="checkbox" data-field="room"> Аудитория</label><label><input type="checkbox" data-field="teacher"> Преподаватель</label><label><input type="checkbox" data-field="classType"> Тип занятия</label><label><input type="checkbox" data-field="date"> Дата</label><label><input type="checkbox" data-field="average"> Средний балл</label><label><input type="checkbox" data-field="absences"> Пропуски</label><label><input type="checkbox" data-field="notificationBody"> Текст уведомлений</label></fieldset><section class="sp-block-editor"><h3>Порядок блоков</h3><p class="annotation">Для комбинированного вида выберите блоки и задайте порядок кнопками.</p><div data-block-list></div></section><section class="sp-photo-controls"><h3>Фотография на фоне</h3><label class="btn" for="sp-widget-photo">Выбрать фотографию</label><input id="sp-widget-photo" type="file" accept="image/jpeg,image/png,image/webp" hidden><div class="sp-widget-control-row"><label>Кадрирование по горизонтали<input type="range" min="0" max="100" value="50" data-focus="focusX"></label><label>Кадрирование по вертикали<input type="range" min="0" max="100" value="50" data-focus="focusY"></label></div><label>Затемнение или осветление<input type="range" min="0" max="75" value="28" data-overlay></label><label>Режим наложения<select data-overlay-mode><option value="dark">Затемнить фон</option><option value="light">Осветлить фон</option></select></label><button class="btn" type="button" data-remove-photo>Убрать фотографию</button></section><button class="btn" type="button" data-reset>Восстановить стандартное оформление</button><div class="sp-widget-save-status" aria-live="polite"></div></div><div class="sp-widget-preview-col"><div class="sp-preview-heading"><h3>Предпросмотр</h3><select data-preview-family>'+familyOpts+'</select></div><div data-widget-preview></div><p class="annotation">Предпросмотр показывает пример раскладки. iOS может немного изменить вид и время обновления.</p></div></div><div class="sp-widget-dialog-footer"><button class="btn" type="button" data-close>Закрыть</button><button class="btn primary" type="submit">Сохранить</button></div></form>';
    dialog.querySelector('[name=type]').value=state.config.type;
    dialog.querySelector('[name=family]').value=state.config.family;
    dialog.querySelector('[name=theme]').value=state.config.theme;
    dialog.querySelector('[name=fontSize]').value=state.config.fontSize;
    dialog.querySelector('[name=showBrand]').checked=state.config.showBrand;
    dialog.querySelector('[name=showLogo]').checked=state.config.showLogo;
    for(const field of Object.keys(state.config.fields||{}))dialog.querySelector('[data-field="'+field+'"]').checked=state.config.fields[field];
    for(const key of Object.keys(COLOR_LABELS))syncColorInputs(dialog,key,state.config.colors[key]);
    for(const axis of ["focusX","focusY"])dialog.querySelector('[data-focus="'+axis+'"]').value=Math.round(state.photoAdjust[axis]*100);
    dialog.querySelector("[data-overlay]").value=Math.round(state.photoAdjust.overlay*100);
    dialog.querySelector("[data-overlay-mode]").value=state.photoAdjust.overlayMode;
    dialog.querySelector("[data-font-output]").textContent=state.config.fontSize+" pt";
    renderBlocks(state);renderPreview(state);
    dialog.showModal();
    dialog.addEventListener("close",()=>{clearTimeout(state.previewTimer);if(state.imageURL)URL.revokeObjectURL(state.imageURL);dialog.remove();},{once:true});
    dialog.addEventListener("click",event=>{
      const action=event.target.closest("[data-close],[data-reset],[data-remove-photo],[data-palette-color],[data-block-up],[data-block-down]");
      if(action){
        if(action.matches("[data-close]"))dialog.close();
        else if(action.matches("[data-reset]")){state.config=Object.assign({},state.config,{theme:DEFAULT.theme,colors:clone(DEFAULT.colors),fontSize:DEFAULT.fontSize,showBrand:DEFAULT.showBrand,showLogo:DEFAULT.showLogo,background:null});state.imageDraft=null;state.photoAdjust={focusX:0.5,focusY:0.5,overlay:0.28,overlayMode:"dark"};if(state.imageURL)URL.revokeObjectURL(state.imageURL);state.imageURL=null;syncForm(state);renderBlocks(state);renderPreview(state);}
        else if(action.matches("[data-remove-photo]")){state.config.background=null;state.imageDraft=null;state.photoAdjust={focusX:0.5,focusY:0.5,overlay:0.28,overlayMode:"dark"};if(state.imageURL)URL.revokeObjectURL(state.imageURL);state.imageURL=null;renderPreview(state);}
        else if(action.matches("[data-palette-color]")){const key=action.dataset.paletteColor;setColor(state,key,action.dataset.color);syncColorInputs(dialog,key,action.dataset.color);renderPreview(state);}
        else if(action.matches("[data-block-up],[data-block-down]")){moveBlock(state,action.dataset.block,action.hasAttribute("data-block-up")?-1:1);renderBlocks(state);renderPreview(state);}
      }
      const toggle=event.target.closest("[data-block-toggle]");
      if(toggle){const block=toggle.dataset.blockToggle;const next=dialog.querySelector('[data-block-toggle="'+block+'"]');if(next.checked&&!state.config.blocks.includes(block))state.config.blocks.push(block);if(!next.checked)state.config.blocks=state.config.blocks.filter(item=>item!==block);renderBlocks(state);renderPreview(state);queuePreviewData(state);}
    });
    dialog.addEventListener("input",event=>handleInput(state,event));
    dialog.addEventListener("change",event=>handleChange(state,event));
    dialog.querySelector("form").addEventListener("submit",event=>{event.preventDefault();saveWidget(state).catch(error=>showStatus(state,error.message,true));});
    const previewGeneration=++state.previewGeneration;
    loadPreviewData(state,previewGeneration).catch(()=>{if(previewGeneration===state.previewGeneration&&state.dialog?.isConnected){state.data=sampleData();renderPreview(state);}});
    if(widget?.config?.background)loadExistingImage(state);
  }
  function syncForm(state){
    const dialog=state.dialog,c=state.config;
    dialog.querySelector('[name=name]').value=c.name;
    dialog.querySelector('[name=type]').value=c.type;
    dialog.querySelector('[name=family]').value=c.family;
    dialog.querySelector('[name=theme]').value=c.theme;
    dialog.querySelector('[name=fontSize]').value=c.fontSize;
    dialog.querySelector('[data-font-output]').textContent=c.fontSize+" pt";
    dialog.querySelector('[name=showBrand]').checked=c.showBrand;
    dialog.querySelector('[name=showLogo]').checked=c.showLogo;
    for(const key of Object.keys(COLOR_LABELS))syncColorInputs(dialog,key,c.colors[key]);
    for(const key of Object.keys(c.fields))dialog.querySelector('[data-field="'+key+'"]').checked=c.fields[key];
    renderPreview(state);
  }
  function syncColorInputs(dialog,key,value){
    dialog.querySelector('[data-color-picker="'+key+'"]').value=hex(value)?value:"#536dfe";
    dialog.querySelector('[data-color-hex="'+key+'"]').value=value;
    dialog.querySelector('[data-color-rgb="'+key+'"]').value=rgba(value);
  }
  function setColor(state,key,value){
    if(hex(value)){state.config.colors[key]=value.toLowerCase();state.dialog.querySelector('[data-color-picker="'+key+'"]').value=value;state.dialog.querySelector('[data-color-hex="'+key+'"]').value=value;state.dialog.querySelector('[data-color-rgb="'+key+'"]').value=rgba(value);}
  }
  function handleInput(state,event){
    const input=event.target,c=state.config;
    if(input.name==="name")c.name=input.value.slice(0,80);
    else if(input.name==="fontSize"){c.fontSize=Number(input.value);state.dialog.querySelector("[data-font-output]").textContent=c.fontSize+" pt";}
    else if(input.dataset.colorPicker)setColor(state,input.dataset.colorPicker,input.value);
    else if(input.dataset.colorHex){if(hex(input.value))setColor(state,input.dataset.colorHex,input.value);}
    else if(input.dataset.colorRgb){const values=input.value.match(/\d{1,3}/g);if(values?.length===3&&values.every(value=>Number(value)<=255)){const value="#"+values.map(part=>Number(part).toString(16).padStart(2,"0")).join("");setColor(state,input.dataset.colorRgb,value);}}
    else if(input.dataset.focus){state.photoAdjust[input.dataset.focus]=Number(input.value)/100;if(c.background)c.background[input.dataset.focus]=state.photoAdjust[input.dataset.focus];}
    else if(input.hasAttribute("data-overlay")){state.photoAdjust.overlay=Number(input.value)/100;if(c.background)c.background.overlay=state.photoAdjust.overlay;}
    renderPreview(state);
  }
  function handleChange(state,event){
    const input=event.target,c=state.config;
    let dataChanged=false;
    if(input.name==="type"){
      const previous=c.type;c.type=input.value;
      if(c.name===scriptName(previous))c.name=scriptName(c.type);
      if(c.type!=="combined")c.blocks=[c.type];
      state.dialog.querySelector('[name=name]').value=c.name;renderBlocks(state);dataChanged=true;
    }
    else if(input.name==="family"){c.family=input.value;state.previewFamily=input.value;state.dialog.querySelector("[data-preview-family]").value=input.value;}
    else if(input.name==="theme")c.theme=input.value;
    else if(input.name==="showBrand")c.showBrand=input.checked;
    else if(input.name==="showLogo")c.showLogo=input.checked;
    else if(input.dataset.field){c.fields[input.dataset.field]=input.checked;dataChanged=true;}
    else if(input.hasAttribute("data-overlay-mode")){state.photoAdjust.overlayMode=input.value;if(c.background)c.background.overlayMode=input.value;}
    else if(input.dataset.previewFamily)state.previewFamily=input.value;
    else if(input.id==="sp-widget-photo")preparePhoto(state,input.files?.[0]).catch(error=>showStatus(state,error.message,true));
    else if(input.name==="template"&&input.value){applyPreset(state,input.value);input.value="";syncForm(state);renderBlocks(state);dataChanged=true;}
    if(dataChanged)queuePreviewData(state);
    renderPreview(state);
  }
  function applyPreset(state,key){
    const preset=PRESETS[key]||{};
    state.config=Object.assign(clone(DEFAULT),clone(preset),{
      name:scriptName(preset.type||DEFAULT.type),
      colors:Object.assign({},DEFAULT.colors,preset.colors||{}),
      fields:Object.assign({},DEFAULT.fields,preset.fields||{}),
      background:null
    });
    state.previewFamily=state.config.family;
    state.dialog.querySelector("[data-preview-family]").value=state.config.family;
    if(state.imageURL)URL.revokeObjectURL(state.imageURL);
    state.imageURL=null;state.imageDraft=null;state.photoAdjust={focusX:0.5,focusY:0.5,overlay:0.28,overlayMode:"dark"};
  }
  function scriptName(type){
    return {"schedule_today":"StudPulse — Расписание","schedule_tomorrow":"StudPulse — Расписание на завтра",
      "next_class":"StudPulse — Ближайшая пара","current_class":"StudPulse — Текущая пара",
      "group_rating":"StudPulse — Рейтинг","mail":"StudPulse — Почта","notifications":"StudPulse — Уведомления",
      "combined":"StudPulse — Комбинированный"}[type]||"StudPulse — Виджет";
  }
  function renderBlocks(state){
    const box=state.dialog.querySelector("[data-block-list]");
    const c=state.config;
    if(c.type!=="combined"){box.innerHTML='<p class="annotation">Для текущего типа используется блок «'+esc(TYPES[c.type])+'».</p>';return;}
    box.innerHTML=BLOCKS.map(key=>'<div class="sp-block-row"><label><input type="checkbox" data-block-toggle="'+key+'" '+(c.blocks.includes(key)?"checked":"")+'> '+esc(TYPES[key])+'</label><span>'+((c.blocks.indexOf(key)+1)||"")+'</span><button type="button" data-block-up data-block="'+key+'" aria-label="Поднять '+esc(TYPES[key])+'">↑</button><button type="button" data-block-down data-block="'+key+'" aria-label="Опустить '+esc(TYPES[key])+'">↓</button></div>').join("");
    for(const row of box.querySelectorAll(".sp-block-row")){const key=row.querySelector("[data-block-toggle]").dataset.blockToggle;row.hidden=!c.blocks.includes(key);}
  }
  function moveBlock(state,key,offset){
    const list=state.config.blocks,index=list.indexOf(key),next=index+offset;
    if(index<0||next<0||next>=list.length)return;
    [list[index],list[next]]=[list[next],list[index]];
  }
  function sampleData(){
    const today=new Date(),base=new Date(today.getTime()+45*60000);
    const later=new Date(base.getTime()+110*60000),end=new Date(base.getTime()+90*60000);
    const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(today);
    return {schedule:[{title:"Математический анализ",start:base.toISOString(),end:end.toISOString(),day:day,room:"Ауд. 312",type:"Лекция",teacher:"",color:"#7c8cff"},{title:"Программирование",start:later.toISOString(),end:new Date(later.getTime()+90*60000).toISOString(),day:day,room:"Ауд. 214",type:"Практика",teacher:"",color:"#13b8a6"}],rating:{place:7,average:4.6,absences:2},mail:3,notifications:[{title:"Изменено расписание",body:"Занятие перенесено в аудиторию 312."}]};
  }
  function queuePreviewData(state){
    clearTimeout(state.previewTimer);
    const generation=++state.previewGeneration;
    state.previewTimer=setTimeout(()=>loadPreviewData(state,generation).catch(()=>{}),180);
  }
  async function loadPreviewData(state,generation=++state.previewGeneration){
    const result=await page.api("/widgets/preview",{method:"POST",body:{config:state.config}});
    if(generation!==state.previewGeneration||!state.dialog?.isConnected)return;
    state.data=result.data||sampleData();renderPreview(state);
  }
  async function loadExistingImage(state){
    state.imageURL="/api/v1/widgets/"+state.widget.id+"/background?v="+encodeURIComponent(state.config.background?.version||"");
    renderPreview(state);
  }
  async function preparePhoto(state,file){
    if(!file)return;
    if(!/^image\/(jpeg|png|webp)$/.test(file.type))throw new Error("Выберите фотографию JPEG, PNG или WebP.");
    const bitmap=await createImageBitmap(file);
    const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",0.82));
    if(!blob||blob.size>1_500_000)throw new Error("Не удалось оптимизировать фотографию до 1,5 МБ.");
    state.imageDraft=new File([blob],"studpulse-background.jpg",{type:"image/jpeg"});
    const reader=new FileReader();
    state.imageURL=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error("Не удалось подготовить фотографию."));reader.readAsDataURL(blob);});
    state.photoAdjust=Object.assign({focusX:0.5,focusY:0.5,overlay:0.28,overlayMode:"dark"},state.config.background||{});
    showStatus(state,"Фотография подготовлена для загрузки.",false);renderPreview(state);
  }
  function previewMarkup(state){
    const c=state.config,data=state.data||sampleData(),family=state.previewFamily||c.family;
    const accessory=family.indexOf("accessory")===0;
    const now=Date.now(),systemDark=c.theme==="system"&&matchMedia("(prefers-color-scheme: dark)").matches;
    const useLight=c.theme==="light"||(c.theme==="system"&&!systemDark);
    const lightDefaults={title:"#171a25",text:"#34394b",muted:"#687084",background:"#f3f5fb",accent:"#536dfe"};
    const colors=accessory?{background:"#777a82",title:"#ffffff",text:"#f2f2f5",muted:"#e6e7eb",accent:"#ffffff"}:
      Object.fromEntries(Object.keys(DEFAULT.colors).map(key=>[key,useLight&&c.colors[key]===DEFAULT.colors[key]&&lightDefaults[key]?lightDefaults[key]:c.colors[key]]));
    const dateKey=date=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
    const dateLabel=date=>new Date(date).toLocaleDateString("ru-RU",{day:"numeric",month:"short",timeZone:"Europe/Moscow"});
    const clock=date=>new Date(date).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Moscow"});
    const schedule=(data.schedule||[]).filter(item=>item&&Date.parse(item.end)>now&&Number.isFinite(Date.parse(item.start)))
      .map(item=>Object.assign({},item,{day:item.day||dateKey(new Date(item.start))})).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
    const current=schedule.find(item=>Date.parse(item.start)<=now&&Date.parse(item.end)>now)||null;
    const next=schedule.find(item=>Date.parse(item.start)>now)||null;
    const today=dateKey(new Date()),tomorrowDate=new Date(today+"T12:00:00Z");
    tomorrowDate.setUTCDate(tomorrowDate.getUTCDate()+1);
    const tomorrow=dateKey(tomorrowDate);
    let todayList=schedule.filter(item=>item.day===today),todayLabel="Сегодня";
    if(!todayList.length){const nearest=schedule.find(item=>item.day>today);if(nearest){todayList=schedule.filter(item=>item.day===nearest.day);todayLabel="Ближайший учебный день";}}
    let tomorrowList=schedule.filter(item=>item.day===tomorrow),tomorrowLabel="Завтра";
    if(!tomorrowList.length){const nearest=schedule.find(item=>item.day>today);if(nearest){tomorrowList=schedule.filter(item=>item.day===nearest.day);tomorrowLabel="Ближайший учебный день";}}
    let blocks=c.type==="combined"?c.blocks:[c.type];
    blocks=blocks.slice(0,family.indexOf("accessory")===0?1:family==="small"?1:family==="medium"?2:family==="extraLarge"?4:3);
    const labels={schedule_today:todayLabel,schedule_tomorrow:tomorrowLabel,next_class:"Ближайшая пара",current_class:"Текущая пара",group_rating:"Рейтинг группы",mail:"Почта МЭИ",notifications:"Уведомления"};
    const lessonFor=kind=>kind==="current_class"?(current||next):kind==="schedule_tomorrow"?(tomorrowList[0]||next):
      kind==="schedule_today"?(todayList[0]||next):kind==="next_class"?(accessory?(next||current):next):(current||next);
    const targetDate=(kind,lesson)=>((kind==="current_class"&&current)||(kind==="schedule_today"&&current&&lesson?.start===current.start)||(kind==="next_class"&&!next&&current))?lesson.end:lesson?.start;
    const details=item=>[c.fields.date?dateLabel(item.start):null,c.fields.room?item.room:null,c.fields.classType?item.type:null,c.fields.teacher?item.teacher:null].filter(Boolean);
    const elapsed=date=>{const ms=Math.abs(Date.parse(date)-now);if(!Number.isFinite(ms))return "—";if(ms<3600000)return Math.max(1,Math.ceil(ms/60000))+" мин";if(ms<86400000)return Math.floor(ms/3600000)+" ч "+Math.ceil(ms%3600000/60000)+" мин";return Math.ceil(ms/86400000)+" дн";};
    const timerText=date=>Date.parse(date)>now?"через "+elapsed(date):"осталось "+elapsed(date);
    const blockHTML=kind=>{
      const lesson=lessonFor(kind),target=lesson?targetDate(kind,lesson):null;
      if(accessory&&family==="accessoryInline"){
        let line=kind==="group_rating"?(data.rating?.place?"Рейтинг · №"+data.rating.place:"Рейтинг группы"):
          kind==="mail"?"Непрочитанных · "+(data.mail??"—"):kind==="notifications"?(data.notifications?.[0]?.title||"Новых событий нет"):
          lesson?lesson.title+" · "+timerText(target):"Нет занятий";
        return '<div class="sp-accessory-inline">'+esc(line)+'</div>';
      }
      if(accessory&&family==="accessoryCircular"){
        let value=kind==="group_rating"?(data.rating?.place?"№"+data.rating.place:"—"):
          kind==="mail"?(data.mail??"—"):kind==="notifications"?(data.notifications?.length?"!":"—"):
          lesson?elapsed(target):"—";
        return '<div class="sp-accessory-circle-main">'+esc(value)+'</div>';
      }
      if(accessory&&family==="accessoryRectangular"){
        if(kind==="group_rating")return '<div class="sp-accessory-rect"><strong>Место в группе · '+esc(data.rating?.place??"—")+'</strong>'+(c.fields.average?'<span>Средний балл · '+esc(data.rating?.average??"—")+'</span>':"")+'</div>';
        if(kind==="mail")return '<div class="sp-accessory-rect"><strong>Почта МЭИ</strong><span>Непрочитанных писем · '+esc(data.mail??"—")+'</span></div>';
        if(kind==="notifications")return '<div class="sp-accessory-rect"><strong>'+esc(data.notifications?.[0]?.title||"Новых событий нет")+'</strong></div>';
        if(!lesson)return '<div class="sp-accessory-rect"><strong>Нет ближайшей пары</strong></div>';
        const info=[c.fields.time?clock(target):null,timerText(target),...details(lesson)].filter(Boolean).join(" · ");
        return '<div class="sp-accessory-rect"><strong>'+esc(lesson.title)+'</strong><span>'+esc(info)+'</span></div>';
      }
      const header=family==="small"?"":'<div class="sp-preview-block-title">'+esc(labels[kind]||"")+
        (c.fields.date&&["schedule_today","schedule_tomorrow"].includes(kind)?(kind==="schedule_today"?todayList:tomorrowList).length?" · "+esc(dateLabel((kind==="schedule_today"?todayList:tomorrowList)[0].start)):"":"")+'</div>';
      if(kind==="schedule_today"||kind==="schedule_tomorrow"){
        const items=(kind==="schedule_today"?todayList:tomorrowList).filter(item=>Date.parse(item.end)>now)
          .slice(0,family==="small"?2:family==="medium"?(blocks.length>1?1:3):blocks.length>1?3:family==="extraLarge"?7:6);
        const body=items.map(item=>'<div class="sp-preview-lesson">'+(c.fields.time?'<span>'+esc(clock(item.start))+'</span>':"")+
          '<strong style="color:'+esc(item.color||colors.title)+'">'+esc(item.title)+'</strong>'+
          (c.fields.room&&item.room?'<small>'+esc(item.room)+'</small>':"")+'</div>'+
          (details(item).length?'<small class="sp-preview-muted">'+esc(details(item).join(" · "))+'</small>':"")).join("")||
          '<div class="sp-preview-muted">Нет занятий</div>';
        return header+'<div class="sp-preview-block-body">'+body+'</div>';
      }
      let body="";
      if(kind==="next_class"||kind==="current_class"){
        const item=kind==="current_class"?(current||next):next;
        const date=item?targetDate(kind,item):null;
        body=item?'<strong class="sp-preview-current">'+esc(item.title)+'</strong><span class="sp-preview-muted">'+
          (c.fields.time?esc(clock(date))+" · "+esc(timerText(date)):"")+'</span>'+
          (details(item).length?'<small class="sp-preview-muted">'+esc(details(item).join(" · "))+'</small>':""):
          '<span class="sp-preview-muted">Нет ближайшей пары</span>';
      }else if(kind==="group_rating"){
        const rating=data.rating;
        body=rating?'<strong>Место в группе · '+esc(rating.place??"—")+'</strong>'+
          (c.fields.average?'<span class="sp-preview-muted">Средний балл · '+esc(rating.average??"—")+'</span>':"")+
          (c.fields.absences&&family!=="small"?'<span class="sp-preview-muted">Пропуски · '+esc(rating.absences??"—")+'</span>':""):
          '<span class="sp-preview-muted">Рейтинг пока недоступен</span>';
      }else if(kind==="mail")body=data.mail===null||data.mail===undefined?'<span class="sp-preview-muted">Почта не подключена</span>':'<strong>Непрочитанных · '+esc(data.mail)+'</strong>';
      else if(kind==="notifications")body=(data.notifications||[]).slice(0,family==="small"?1:family==="medium"?(blocks.length>1?1:2):blocks.length>1?2:family==="extraLarge"?4:3).map(item=>'<strong>'+esc(item.title)+'</strong>'+(c.fields.notificationBody?'<span class="sp-preview-muted">'+esc(item.body||"")+'</span>':"")).join("")||'<span class="sp-preview-muted">Новых событий нет</span>';
      return header+'<div class="sp-preview-block-body">'+body+'</div>';
    };
    const title=c.showBrand&&!accessory?'<div class="sp-preview-brand">'+(c.showLogo?'<span class="sp-preview-logo">S</span>':"")+'<span>StudPulse</span></div>':"";
    const content=blocks.map(blockHTML).join('<div class="sp-preview-separator"></div>');
    const photo=state.imageURL&&!accessory?'<img class="sp-preview-photo" src="'+esc(state.imageURL)+'" alt="">':"";
    const style=accessory?"":' style="--preview-bg:'+esc(colors.background)+';--preview-title:'+esc(colors.title)+';--preview-text:'+esc(colors.text)+';--preview-muted:'+esc(colors.muted)+';--preview-accent:'+esc(colors.accent)+';--preview-font:'+Number(c.fontSize)+'px;--overlay:'+Number(state.photoAdjust.overlay)+';--overlay-color:'+(state.photoAdjust.overlayMode==="light"?"255,255,255":"0,0,0")+';--focus-x:'+Math.round(Number(state.photoAdjust.focusX)*100)+'%;--focus-y:'+Math.round(Number(state.photoAdjust.focusY)*100)+'%"';
    return '<div class="sp-preview-shell"><div class="sp-preview '+esc(family)+(accessory?' is-accessory':'')+'"'+style+'>'+photo+(!accessory&&state.imageURL?'<div class="sp-preview-overlay"></div>':"")+'<div class="sp-preview-content">'+title+content+'</div></div></div>';
  }
  function renderPreview(state){
    const host=state.dialog.querySelector("[data-widget-preview]");
    if(host)host.innerHTML=previewMarkup(state);
    const select=state.dialog.querySelector("[data-preview-family]");
    if(select&&select.value!==state.previewFamily)select.value=state.previewFamily;
  }
  function showStatus(state,text,error){
    const node=state.dialog?.querySelector(".sp-widget-save-status");
    if(node){node.textContent=text;node.classList.toggle("error",Boolean(error));}
  }
  async function saveWidget(state){
    const button=state.dialog.querySelector('button[type="submit"]');
    button.disabled=true;showStatus(state,"Сохраняем…",false);
    try{
      let result;
      if(state.widget){
        result=await page.api("/widgets/"+state.widget.id,{method:"PATCH",body:{revision:state.widget.revision,config:state.config}});
        state.widget.revision=result.revision;
      }else{
        result=await page.api("/widgets",{method:"POST",body:{config:state.config}});
        state.widget={id:result.id,revision:result.revision};
      }
      if(state.imageDraft){
        const form=new FormData();form.append("file",state.imageDraft);
        const uploaded=await page.api("/widgets/"+state.widget.id+"/background",{method:"POST",body:form});
        state.config.background=Object.assign({},uploaded.background,state.photoAdjust);
        const updated=await page.api("/widgets/"+state.widget.id,{method:"PATCH",body:{revision:uploaded.revision,config:state.config}});
        state.widget.revision=updated.revision;state.imageDraft=null;
      }
      await refresh();
      const saved=widgets.find(item=>item.id===state.widget.id)||{id:state.widget.id,name:state.config.name,config:state.config,revision:state.widget.revision};
      try{
        const key=await ensureKey();
        const code=generateScript({id:saved.id,token:key.token,tokenVersion:key.version,userId:userId,baseUrl:location.origin});
        showSaved(state,code,saved.name);
      }catch(error){showStatus(state,"Виджет сохранён. "+error.message,true);}
    }catch(error){showStatus(state,error.message||"Не удалось сохранить виджет.",true);}
    finally{button.disabled=false;}
  }
  function showSaved(state,code,name){
    let box=state.dialog.querySelector(".sp-widget-saved-code");
    if(!box){box=document.createElement("section");box.className="sp-widget-saved-code";state.dialog.querySelector(".sp-widget-dialog-footer").before(box);}
    box.innerHTML='<h3>Виджет сохранён</h3><p>Имя скрипта в Scriptable: <strong>'+esc(name)+'</strong></p><div class="row"><button class="btn" type="button" data-copy-code>Скопировать код</button><button class="btn" type="button" data-open-scriptable>Открыть Scriptable</button></div><details class="mt"><summary>Инструкция установки</summary><ol class="sp-widget-steps"><li>Установите Scriptable из <a href="https://apps.apple.com/app/scriptable/id1405459188" target="_blank" rel="noopener">App Store</a>.</li><li>Нажмите «Скопировать код».</li><li>Откройте Scriptable.</li><li>Создайте скрипт кнопкой «+».</li><li>Вставьте скопированный JavaScript-код.</li><li>Назовите скрипт «'+esc(name)+'».</li><li>Запустите его для первоначальной проверки.</li><li>Добавьте виджет Scriptable на домашний экран или экран блокировки.</li><li>В параметрах виджета выберите созданный скрипт.</li></ol></details><textarea readonly aria-label="Код Scriptable"></textarea>';
    box.querySelector("textarea").value=code;
    box.querySelector("[data-copy-code]").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(code);page.toast("Код скопирован.");}catch(_){const input=box.querySelector("textarea");input.focus();input.select();document.execCommand("copy");page.toast("Код скопирован.");}});
    box.querySelector("[data-open-scriptable]").addEventListener("click",()=>openScriptable(name));
    box.scrollIntoView({behavior:"smooth",block:"nearest"});
  }
  function openCodeDialog(name,code){
    const dialog=document.createElement("dialog");dialog.className="sp-widget-dialog sp-widget-code-dialog";
    dialog.innerHTML='<div class="sp-widget-dialog-head"><div><h2>Код · '+esc(name)+'</h2></div><button class="icon-btn" data-close aria-label="Закрыть">×</button></div><p>Скрипт содержит общий ключ доступа к виджетам аккаунта. Scriptable сохранит его в Keychain при первом запуске.</p><textarea readonly></textarea><div class="row"><button class="btn" data-copy>Скопировать код</button><button class="btn" data-open>Открыть Scriptable</button><a class="btn" href="https://apps.apple.com/app/scriptable/id1405459188" target="_blank" rel="noopener">Установить Scriptable</a></div>';
    dialog.querySelector("textarea").value=code;document.body.append(dialog);dialog.showModal();
    dialog.querySelector("[data-close]").addEventListener("click",()=>dialog.close());
    dialog.querySelector("[data-copy]").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(code);page.toast("Код скопирован.");}catch(_){const field=dialog.querySelector("textarea");field.focus();field.select();document.execCommand("copy");page.toast("Код скопирован.");}});
    dialog.querySelector("[data-open]").addEventListener("click",()=>openScriptable(name));
  }
}

import { esc } from './dom.js?v=114';

export const field=(label,html)=>`<label class="field">${esc(label)}${html}</label>`;
export const input=(label,name,value='',attrs='')=>field(label,`<input name="${esc(name)}" value="${esc(value)}" ${attrs}>`);
export const select=(label,name,items,value)=>field(label,`<select name="${esc(name)}">${Object.entries(items).map(([key,text])=>`<option value="${esc(key)}" ${String(value)===key?'selected':''}>${esc(text)}</option>`).join('')}</select>`);
export const check=(label,name,checked)=>`<label class="check-field"><input type="checkbox" name="${esc(name)}" ${checked?'checked':''}> ${esc(label)}</label>`;
export const num=(label,name,value,min,max,step=1)=>input(label,name,value,`type="number" min="${min}" max="${max}" step="${step}" required`);
export const color=(label,name,value)=>input(label,name,value,'type="color"');
export const textarea=(label,name,value='',attrs='')=>field(label,`<textarea name="${esc(name)}" ${attrs}>${esc(value)}</textarea>`);
export const row=(...items)=>`<div class="form-row">${items.join('')}</div>`;
export const actions=items=>`<div class="action-list">${items.map(([name,label,iconHtml,cls=''])=>`<button type="button" class="${cls}" data-action="${esc(name)}">${iconHtml}${esc(label)}</button>`).join('')}</div>`;
export function readColor(hex,picker) {
  const value=String(hex??'').trim();
  if(/^#[\da-f]{6}$/i.test(value))return value.toLowerCase();
  const match=/^(?:rgb\()?\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)?$/i.exec(value);
  if(match&&match.slice(1).every(ch=>+ch<=255))return '#'+match.slice(1).map(ch=>(+ch).toString(16).padStart(2,'0')).join('');
  if(!value)return String(picker);
  throw new Error('Укажите цвет в HEX (#AABBCC) или RGB (170, 187, 204).');
}

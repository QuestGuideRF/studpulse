const paths = {
  feather: '<path d="M20.2 3.8a5 5 0 0 0-7 0L4 13v7h7l9.2-9.2a5 5 0 0 0 0-7ZM2 22l11-11m-3 3h7"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', home:'<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm6 11v-7h6v7"/>',
  history:'<path d="M3 12a9 9 0 1 1 3 6.7M3 4v8h8m1-5v5l3 2"/>', trash:'<path d="M3 6h18M8 6V3h8v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  settings:'<path d="M10 2h4l.7 2.7 1.3.5 2.4-1.4 1.8 1.8L18.8 8l.5 1.3L22 10v4l-2.7.7-.5 1.3 1.4 2.4-1.8 1.8-2.4-1.4-1.3.5L14 22h-4l-.7-2.7-1.3-.5-2.4 1.4-1.8-1.8L5.2 16l-.5-1.3L2 14v-4l2.7-.7.5-1.3-1.4-2.4 1.8-1.8L8 5.2l1.3-.5Z"/><circle cx="12" cy="12" r="3"/>',
  folders:'<path d="M3 6h6l2 2h10v11H3zM3 6V4h6l2 2h8"/>', folder:'<path d="M3 6h7l2 2h9v11H3z"/>',
  chevron:'<path d="m9 6 6 6-6 6"/>', left:'<path d="m15 6-6 6 6 6"/>', down:'<path d="m6 9 6 6 6-6"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>', upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2"/>', moon:'<path d="M20 15a8 8 0 0 1-11-11 8.5 8.5 0 1 0 11 11Z"/>',
  grid:'<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  list:'<path d="M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01"/>', book:'<path d="M6 3h13v18H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm0 0v18m3-14h7"/>',
  paper:'<path d="M5 3h9l5 5v13H5zm9 0v5h5M8 12h8m-8 4h8"/>', lines:'<path d="M5 4h14v16H5zm3 5h8m-8 3h8m-8 3h8"/>',
  square:'<rect x="4" y="4" width="16" height="16" rx="2"/>', blank:'<path d="M5 3h9l5 5v13H5zm9 0v5h5"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>', pen:'<path d="m4 20 1-5L17 3l4 4L9 19zm10-14 4 4"/>', marker:'<path d="m4 17 2-5L16 2l6 6-10 10-5 2zm3 3-3 2m10-18 6 6"/>',
  eraser:'<path d="m7 20-4-4a2 2 0 0 1 0-3l9-9a2 2 0 0 1 3 0l6 6a2 2 0 0 1 0 3l-7 7zm1-12 9 9m-3 3h8"/>',
  lasso:'<path d="M11 18c-5 0-9-3-9-7s4-7 10-7 10 3 10 7-4 7-10 7m-4-2c-4 0-4 5 0 5 3 0 5-3 4-5-1-2-2-2-4 0Z"/>',
  shape:'<circle cx="16" cy="15" r="5"/><path d="M11 16H3V5h11v5"/>',
  ruler:'<path d="m3 16 13-13 5 5L8 21zm6-6 2 2m2-6 2 2m-9 5 2 2"/>', image:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m4 18 5-5 3 3 4-5 5 6"/>',
  table:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M10 9v11M15 9v11"/>', flag:'<path d="M5 21V4h13l-3 4 3 4H5"/>',
  text:'<path d="M4 7V4h16v3m-8-3v16m-4 0h8"/>', undo:'<path d="M9 15l-5-5 5-5m-5 5h10a5 5 0 1 1 0 10h-3"/>',
  redo:'<path d="m15 15 5-5-5-5m5 5H10a5 5 0 1 0 0 10h3"/>', expand:'<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
  download:'<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>', copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  move:'<path d="M12 2v20M2 12h20m-13-7 3-3 3 3m-6 14 3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3"/>',
  check:'<path d="m4 12 5 5L20 6"/>', sort:'<path d="M6 5v14m-3-3 3 3 3-3m3-10h9m-9 5h7m-7 5h4"/>',
  cloud:'<path d="M7 19a5 5 0 1 1 .8-9.9 6 6 0 0 1 11.7 2 4 4 0 0 1-.5 7.9z"/>',
  keyboard:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 13h.1m4 2h5m3-2h.1"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>', lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  wand:'<path d="m4 20 13-13 3 3L7 23zm9-9 3 3M5 3v6M2 6h6m12-5v4m-2-2h4"/>'
};

export const icon = name => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.paper}</svg>`;
export function icons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
}
export const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export const date = value => value ? new Intl.DateTimeFormat('ru', {dateStyle:'medium'}).format(new Date(value)) : '';
export const time = value => new Intl.DateTimeFormat('ru', {dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
export function toast(message, error = false) {
  const el = document.createElement('div');
  el.className = `toast${error ? ' error' : ''}`;
  el.innerHTML = `${icon(error ? 'close' : 'check')}<span></span>`;
  el.lastChild.textContent = message;
  document.querySelector('#toasts').append(el);
  setTimeout(() => el.remove(), error ? 8500 : 4000);
}
export function dialog(title, html, submit, button = 'Сохранить', extra = '') {
  const el = document.querySelector('#dialog');
  if (el.open) el.close();
  el.innerHTML = `<header><h2>${esc(title)}</h2><button type="button" class="icon-button" data-close aria-label="Закрыть">${icon('close')}</button></header><form><div class="dialog-body">${html}</div>${submit ? `<footer>${extra}<button class="secondary" type="button" data-close>Отмена</button><button class="primary" type="submit">${esc(button)}</button></footer>` : ''}</form>`;
  el.querySelectorAll('[data-close]').forEach(button => button.onclick = () => el.close());
  el.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (!submit) return;
    const control = event.submitter;
    if (control) control.disabled = true;
    try { if (await submit(new FormData(event.currentTarget), event.currentTarget) !== false) el.close(); }
    catch (error) { toast(error.message || 'Операция не выполнена', true); }
    finally { if (control) control.disabled = false; }
  };
  el.showModal();
  return el;
}
export const confirmAction = (title, message, run, label = 'Удалить') =>
  dialog(title, `<p>${esc(message)}</p>`, run, label);
export function pickFile(accept, callback, multiple=false) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => input.files.length && Promise.resolve(callback(multiple ? Array.from(input.files) : input.files[0])).catch(error => toast(error.message, true));
  input.click();
}

import {icon} from '../js/icons.js?v=115';
import {esc, heading, empty} from '../js/ui.js?v=116';

const opac = 'https://opac.mpei.ru/OpacUnicode/index.php?url=';
const elib = 'https://elib.mpei.ru/elib/';
const ntb = 'https://ntb.mpei.ru/';
const tabs = {catalog:'Каталог', mine:'Мои книги', saved:'Избранное', info:'Информация'};
const link = (href, label, style = 'btn') =>
    `<a class="${style}" target="_blank" rel="noopener noreferrer" href="${esc(href)}">${esc(label)} ${icon('external')}</a>`;
const direct = id => `${opac}/notices/index/IdNotice:${id}/Source:default`;
const viewer = (doc, page) => `${elib}view.php?id=${doc}${page ? '#page_'+(Number(page)-1) : ''}`;
const read = book => book.doc ? link(viewer(book.doc,book.page), book.page ? `Продолжить · с. ${book.page}` : 'Читать', 'btn primary') : '';
const button = (action, text, value='', cls='btn') =>
    `<button type="button" class="${cls}" data-action="ntb${action}" data-value="${esc(value)}">${text}</button>`;
const loading = text => `<p class="ntb-note" role="status">${esc(text)}…</p>`;
const pick = (choices, placeholder='') => (placeholder ? `<option value="">${placeholder}</option>` : '') +
    Object.entries(choices).map(([v,t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
const errorBox = (e, extra='') => `<div class="ntb-stack" role="alert"><p>${esc(navigator.onLine ? e.message : 'Нет подключения к интернету.')}</p>${extra}</div>`;
const badge = (text, cls='') => `<span class="ntb-badge ${cls}">${esc(text)}</span>`;
const field = (label,html) => `<label class="field">${label}${html}</label>`;
const digits = s => /^[1-9]\d{0,11}$/.test(s);
const moreField = fields => `<div class="ntb-condition">
    <select aria-label="Оператор" name="oper">${pick({AND:'И',OR:'Или',NOT:'Кроме'})}</select>
    <select aria-label="Поле условия" name="field">${pick(fields)}</select>
    <input required name="value" aria-label="Значение условия" maxlength="180">
    <button class="icon-btn" type="button" data-action="ntbDrop" aria-label="Убрать условие">${icon('close')}</button></div>`;

function searchForm(options) {
    const {fields,types,branches} = options;
    return `<form class="card ntb-stack" data-form="ntbSearch" autocomplete="off">
        <div class="ntb-query">
            <select name="field" aria-label="Искать по">${pick(fields)}</select>
            <input type="search" aria-label="Запрос" placeholder="Введите название книги" name="value" required maxlength="180" enterkeyhint="search">
            <button type="submit" class="btn primary">${icon('search')} Найти</button>
        </div>
        <div class="ntb-line ntb-tools">
            <div class="tabs" aria-label="Формат издания">
                <label class="tab active"><input type="radio" name="format" value="all" checked>Все книги</label>
                <label class="tab"><input type="radio" name="format" value="electronic">Электронные</label>
            </div>
            <button class="btn" type="button" data-action="ntbFilters" aria-expanded="false" aria-controls="ntb-filters">
                <svg class="icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7h5m4 0h9M3 17h9m4 0h5"/><circle cx="10" cy="7" r="2"/><circle cx="14" cy="17" r="2"/></svg>Фильтры<span id="ntb-count"></span>
            </button>
        </div>
        <div id="ntb-filters" class="ntb-stack" hidden>
            <div class="ntb-grid">
                ${field('Год от','<input name="start" inputmode="numeric" placeholder="Например, 2018" pattern="[0-9]{4}" maxlength="4">')}
                ${field('Год до','<input name="end" inputmode="numeric" placeholder="Например, 2026" pattern="[0-9]{4}" maxlength="4">')}
                ${field('Тип документа',`<select name="type">${pick(types,'Все типы')}</select>`)}
                ${field('Фонд',`<select name="branch">${pick(branches,'Все фонды')}</select>`)}
            </div>
            <div id="ntb-conditions" class="ntb-stack"></div>
            <div class="ntb-line">${button('Add',icon('plus')+' Условие') }${button('Reset','Сбросить фильтры')}</div>
            <p class="ntb-note">Для поиска по дисциплине укажите её название из списка OPAC. ${link(opac+'/Matieres/disciplines','Список дисциплин OPAC','ntb-text')}</p>
        </div>
    </form>`;
}

function result(book, saved=false) {
    const details = [book.author,book.publisher,book.year].filter(Boolean).map(esc).join(' · ');
    return `<article class="ntb-result">
        <button type="button" class="ntb-title" data-action="ntbBook" data-value="${esc(book.id)}">
            <span>${esc(book.title)}</span>${details ? `<small>${details}</small>` : ''}
            <span class="ntb-line">
            ${book.doc ? badge('Электронная версия','ntb-good') : book.linked ? badge('Ссылка на текст') : ''}
            ${book.total != null ? badge('Экземпляров · '+book.total) : ''}
            ${book.type ? badge(book.type) : ''}</span>
        </button>
        <div class="ntb-line">${saved ? read(book)+button('Delete','Убрать',book.id) : ''}
        <button type="button" aria-label="Открыть карточку" class="icon-btn" data-action="ntbBook" data-value="${esc(book.id)}">${icon('chevron')}</button></div>
    </article>`;
}

function funds(rows) {
    if (!rows.length) return '<p>Сведений об экземплярах нет.</p>';
    const list = rows.map(r => `<div class="ntb-fund ntb-stack">
        <h3>${esc(r.branch)} · ${esc(r.fund)}</h3>
        <div class="ntb-stats">${[['Всего',r.total],['Для выдачи',r.issue],['Для брони',r.reserve]].map(([k,v])=>`<span>${k}<strong>${v ?? '—'}</strong></span>`).join('')}</div>
        <div class="ntb-line">
            ${r.order ? button('Order','Заказать через OPAC',r.order.branch+'-'+r.order.fund,'btn soft') : ''}
            ${r.department ? link(ntb+'about/structure/unit.php?ID='+r.department,'О подразделении','ntb-text') : ''}
        </div>
    </div>`).join('');
    return `<p class="ntb-note">Место хранения может отличаться от места выдачи. Прочерк означает, что каталог не указал количество.</p>${list}`;
}

function bookBody(book, saved, savedReady) {
    const meta = [['Издательство',book.publisher],['Год',book.year],['ISBN',book.isbn],['Шифр',book.shelf],['Тип',book.type],
        ['Экземпляры',book.total],['Полный текст',book.doc ? 'ЭБ МЭИ' : book.linked ? 'Ссылка в OPAC' : 'Ссылка не указана']];
    const reader = saved && saved.doc === book.doc ? saved : book;
    return `<div class="ntb ntb-stack" id="ntb-book">
        <div><h2>${esc(book.title)}</h2><p class="ntb-note">${esc(book.author)}</p></div>
        <dl>${meta.filter(([,v])=>v != null && v!=='').map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
        <div class="ntb-line">${read(reader)}${savedReady ? saved ? button('Delete',icon('heart')+' В избранном',book.id,'btn soft') : button('Save',icon('heart')+' В избранное') : ''}
            ${button('Share','Поделиться')}${link(direct(book.id),'Карточка OPAC')}</div>
        ${book.doc ? '<p class="ntb-note">Текст откроется в ЭБ МЭИ. Может понадобиться отдельный вход.</p>' : ''}
        ${savedReady ? '' : '<p class="ntb-note">Избранное временно недоступно.</p>'}
        ${saved?.doc && reader === saved ? bookmarks(saved) : ''}
        <section class="ntb-stack"><h3>Бумажные экземпляры</h3>
            <div id="ntb-stock" class="ntb-stack">${button('Copies','Проверить наличие по фондам')}</div>
        </section></div>`;
}

function bookmarks(book) {
    const items = Object.entries(book.marks || {}).map(([n,name])=>
        `<div class="ntb-line">${link(viewer(book.doc,n),`С. ${n}${name?' · '+name:''}`,'ntb-text')}
        <button class="icon-btn" type="button" data-action="ntbUnmark" data-value="${n}" aria-label="Удалить закладку на странице ${n}">${icon('trash')}</button></div>`).join('');
    return `<details class="ntb-marks"><summary>Страница и закладки StudPulse</summary>
        <div class="ntb-stack"><p class="ntb-note">Укажите страницу вручную. Просмотрщик МЭИ не передаёт прогресс чтения.</p>
        <form data-form="ntbMark" class="ntb-stack">
            <div class="ntb-grid">${field('Страница',`<input type="number" min="1" max="99999" required name="page" value="${book.page || 1}">`)}
            ${field('Название закладки','<input name="label" maxlength="80" placeholder="Необязательно">')}</div>
            <div class="ntb-line"><button class="btn" type="submit" value="position">Запомнить страницу</button>
            <button class="btn" type="submit" value="mark">Добавить закладку</button></div>
        </form>${items}</div></details>`;
}

function ticketPrompt(connection, user) {
    const skip = button('SkipTicket','Продолжить без билета');
    if (connection.state === 'official') {
        return `<div class="ntb ntb-stack">
            <p>Введите номер билета на сайте электронного каталога МЭИ.</p>
            <div class="ntb-line">${link(opac+'/users/login','Войти в OPAC','btn primary')}${skip}</div>
        </div>`;
    }
    const parts = (user.displayName || '').trim().split(/\s+/);
    const name = user.barsConnected ? (parts[1] || parts[0]) : '';
    return `<form id="ntb-ticket-form" class="ntb ntb-stack" method="post" action="/ntb/connect" autocomplete="off">
        <input type="hidden" name="csrf" value="${esc(connection.csrf)}">
        <label class="field">Номер читательского билета<input name="ticket" required maxlength="53" pattern="[0-9]{1,40}(/[0-9]{1,12})?" autofocus></label>
        <label class="field">Имя<input name="name" maxlength="80" value="${esc(name)}"></label>
        <details class="ntb-password">
            <summary>У меня индивидуальный пароль</summary>
            <label class="field">Пароль OPAC<input type="password" maxlength="80" name="password" autocomplete="current-password"></label>
        </details>
        ${connection.remindersAllowed ? '<label><input type="checkbox" name="reminders" value="1"> Напоминать о возврате книг</label>' : ''}
        <div class="ntb-line"><button class="btn primary" type="submit">Подключить билет</button>${skip}</div>
    </form>`;
}

function readerRows(rows, title, kind, highlight) {
    let list = '';
    if (!rows) list = '<p class="ntb-note">Формат списка не удалось подтвердить. Проверьте кабинет OPAC.</p>';
    else if (!rows.length) list = '<p class="ntb-note">Список пуст.</p>';
    else for (const b of rows) {
        const overdue = b.days != null && b.days < 0;
        const days = b.days == null ? '' : b.days === 0 ? 'Сегодня' : overdue ? `Просрочено на ${-b.days} дн.` : `Осталось ${b.days} дн.`;
        const status = kind === 'loan' ? (overdue ? 'Просрочена' : 'На руках') :
            kind === 'past-loan' ? (b.returned ? 'Возвращена' : 'Выдавалась') :
                b.status || (kind === 'order' ? 'Заказана' : 'В истории заказов');
        const lines = [b.author,b.year,b.type,b.issued && 'Выдача '+b.issued,b.returned && 'Возврат '+b.returned,b.place].filter(Boolean);
        list += `<article class="ntb-stack ntb-fund" ${b.id && b.id===highlight?'data-highlight tabindex="-1"':''}>
            <div class="ntb-line">${badge(status, overdue ? 'ntb-late' : kind==='loan' ? 'ntb-good' : '')}</div>
            <h3>${esc(b.title)}</h3>${lines.length ? `<p class="ntb-note">${lines.map(esc).join(' · ')}</p>` : ''}
            ${b.due ? `<strong>Вернуть до ${esc(b.due)} · ${days}</strong>` : ''}
            ${b.id ? button('Book','Карточка книги',b.id) : ''}</article>`;
    }
    return `<section class="card ntb-stack"><h2>${title}</h2>${list}</section>`;
}

function directory(data) {
    const note = data.exception === null ? 'Изменения графика не удалось подтвердить.' :
        data.exception === 'closed' ? 'Сегодня библиотека закрыта.' : data.exception ? 'Особый график · '+data.exception : 'По опубликованному расписанию';
    return `<p class="ntb-note">${esc(note)} · ${esc(data.time)} мск</p><div class="ntb-grid">${data.units.map(unit=>{
        const phone = unit.phone.match(/\(495\)\s*\d{3}-\d{2}-\d{2}/)?.[0];
        return `<article class="card ntb-stack"><div class="ntb-line">
            ${unit.open === null ? badge('График требует уточнения') : unit.open ? badge('Открыто','ntb-good') : badge('Закрыто')}</div>
            <h3>${link(ntb+'about/structure/unit.php?ID='+unit.id,unit.name,'ntb-text')}</h3>
            <p>${esc(unit.hours)}</p>
            ${phone ? `<a class="ntb-text" href="tel:+7${phone.replace(/\D/g,'')}">${esc(unit.phone)}</a>` : esc(unit.phone)}
            <div class="ntb-line"><a class="btn" href="/map?place=library">${icon('pin')} Показать на карте</a></div>
        </article>`;
    }).join('')}</div>`;
}

export function renderPage(ctx) {
    const owner = ctx.state.user.id;
    const url = new URL(ctx.url);
    const startTab = url.searchParams.get('tab');
    const pageSize = 12;
    const skipTicket = url.searchParams.get('skip-ticket') === '1';
    let ticketRequest;
    let active, options, found = [], page = 0, selected, stored, list, target, request;
    let pending = '', busy = false, card, modalRequest;
    const $ = sel => document.querySelector(sel);
    const delays = new Map();
    const alive = () => ctx.isCurrent() && ctx.state.user?.id === owner;
    const valid = signal => alive() && !signal.aborted;
    const signalFor = () => {
        request?.abort();
        request = new AbortController();
        return request.signal;
    };
    function closeCard() {
        modalRequest?.abort();
        card = selected = null;
    }
    ctx.cleanup = () => { request?.abort(); closeCard(); };
    ctx.onModalClose = closeCard;
    async function api(path, signal, data) {
        const source = path === 'info' ? 'info' : ['reader','history','book','copies','search'].includes(path.split('?')[0]) ? 'opac' : 'local';
        const wait = Math.ceil(((delays.get(source) || 0)-Date.now())/1000);
        if (wait > 0) throw new Error(`Повторите через ${wait} с.`);
        try {
            return await ctx.api('/ntb/'+path, {
                headers:{'X-NTB-Owner':owner}, signal, timeout:18000,
                ...(data ? {method:'POST',body:data} : {})
            });
        } catch (e) {
            if (e.status===429) {
                const delay = Math.max(1,Number(e.details?.retryAfter)||60);
                delays.set(source, Date.now()+delay*1000);
                throw new Error(`${e.message} Повторите через ${delay} с.`);
            }
            throw e;
        }
    }
    function connection() {
        ticketRequest ??= api('connection', ctx.reads.signal).catch(error => {
            ticketRequest = null;
            throw error;
        });
        return ticketRequest;
    }
    async function openTicket() {
        const data = await connection();
        if (alive() && data.state !== 'connected' && !$('#modal').open) {
            ctx.modal('Введите номер читательского билета', ticketPrompt(data, ctx.state.user));
        }
    }
    async function saved(signal) {
        const data = await api('selections',signal);
        if (valid(signal)) stored = new Map(data.map(b=>[b.id,b]));
    }
    function renderList() {
        const books = active === 'saved' ? [...(stored?.values() || [])] : found;
        if (!books.length) {
            list.innerHTML = active==='saved' ? empty('Нет избранных книг','В карточке издания нажмите «В избранное».','heart',button('Tab','В каталог','catalog')) :
                empty('Книги не найдены','Проверьте запрос или измените фильтры.','search');
            return;
        }
        const total = Math.ceil(books.length/pageSize);
        page = Math.min(page,total-1);
        list.innerHTML = `<p class="ntb-note">${active==='saved'?'В избранном':'Получено из OPAC'} · ${books.length}</p>
            <div class="card ntb-list">${books.slice(page*pageSize,(page+1)*pageSize).map(b=>result(b,active==='saved')).join('')}</div>
            ${total>1 ? `<div class="ntb-line ntb-pages">${page ? button('Page','Назад',page-1) : ''}
            <span>${page+1} из ${total}</span>${page+1<total ? button('Page','Далее',page+1) : ''}</div>` : ''}`;
    }
    function readerPanel(data) {
        if (data.state !== 'connected') {
            const note = data.state === 'official' ? 'Выдачи и возвраты можно посмотреть после входа в OPAC.' :
                'Подключите читательский билет, чтобы посмотреть выдачи и историю.';
            return `<section class="card">${empty('Мои книги',note,'book',
                button('Connect','Войти по билету','','btn primary'))}</section>`;
        }
        const highlight = url.searchParams.get('book');
        const history = data.history;
        return `${data.debt ? `<strong class="ntb-late">Задолженность · ${esc(data.debt)}</strong>` : ''}
            ${readerRows(data.loans,'Книги на руках','loan',highlight)}
            ${readerRows(data.orders,'Текущие заказы','order')}
            ${history ? readerRows(history.loans,'История выдачи','past-loan') + readerRows(history.orders,'История бронирований','past-order') :
                `<section class="card ntb-stack"><h2>История</h2><p class="ntb-note">История временно недоступна.</p>
                    <div class="ntb-line">${button('Retry','Повторить')}</div></section>`}
            <div class="ntb-line"><a class="btn" target="_self" href="/ntb/connect">Управление подключением</a></div>`;
    }
    async function show(tab) {
        if (!Object.hasOwn(tabs,tab) || tab===active) return;
        const signal = signalFor();
        if (active==='catalog') $('#ntb-catalog').dataset.page = String(page);
        active = tab;
        page = tab==='catalog' ? Number($('#ntb-catalog').dataset.page||0) : 0;
        pending = '';
        for (const el of document.querySelectorAll('.ntb-nav button')) {
            el.classList.toggle('active',el.dataset.value===tab);
            el.setAttribute('aria-pressed',String(el.dataset.value===tab));
        }
        history.replaceState(history.state,'',tab==='catalog'?'/library':'/library?tab='+tab+(tab==='mine' && digits(url.searchParams.get('book'))?'&book='+url.searchParams.get('book'):''));
        const catalog = $('#ntb-catalog');
        target = $('#ntb-pane');
        target.hidden = tab==='catalog';
        catalog.hidden = !target.hidden;
        target.replaceChildren();
        list = tab==='catalog' ? $('#ntb-results') : target;
        if (tab==='catalog' && options) {
            if (catalog.dataset.interrupted) {
                list.innerHTML = '<p class="ntb-note">Поиск остановлен. Нажмите «Найти», чтобы выполнить его снова.</p>';
                delete catalog.dataset.interrupted;
            }
            return;
        }
        const retry = button('Retry','Повторить');
        if (tab==='mine') target.innerHTML = `<div id="ntb-reader" class="ntb-stack">${loading('Загружаем книги')}</div>`;
        if (tab==='saved') target.innerHTML = loading('Загружаем избранное');
        if (tab==='info') target.innerHTML = `<h2>Отделы и часы работы</h2><div id="ntb-units" class="ntb-stack">${loading('Уточняем расписание')}</div>`;
        try {
            if (tab==='catalog') {
                const opts = await api('options',signal);
                if (!valid(signal)) return;
                options = opts;
                $('#ntb-form').innerHTML = searchForm(options);
            } else if (tab==='saved') {
                await saved(signal);
                if (valid(signal)) renderList();
            } else if (tab==='mine') {
                const status = await connection();
                if (!valid(signal)) return;
                const data = status.state === 'connected' ? await api('reader',signal) : status;
                if (!valid(signal)) return;
                if (data.state !== status.state) ticketRequest = null;
                $('#ntb-reader').innerHTML = readerPanel(data);
                $('[data-highlight]')?.focus();
            } else {
                const data = await api('info',signal);
                if (valid(signal)) $('#ntb-units').innerHTML = directory(data);
            }
        } catch(e) {
            if (!valid(signal)) return;
            if (tab==='catalog') $('#ntb-form').innerHTML = errorBox(e,retry);
            else if (tab==='mine') {
                if (e.code==='NTB_LOGIN') {
                    ticketRequest = null;
                    $('#ntb-reader').innerHTML = readerPanel({state:'login'});
                } else {
                    $('#ntb-reader').innerHTML = errorBox(e,retry);
                }
            }
            else if (tab==='info') $('#ntb-units').innerHTML = errorBox(e,retry);
            else target.innerHTML = errorBox(e,retry);
        }
    }
    function filters() {
        const form = $('#ntb-form form');
        const count = ['start','end','type','branch'].filter(k=>form.elements[k].value).length + form.querySelectorAll('.ntb-condition').length;
        $('#ntb-count').textContent = count ? ' · '+count : '';
        $('[data-action="ntbAdd"]').hidden = form.querySelectorAll('.ntb-condition').length>=4;
    }
    ctx.onChange = ({target:el}) => {
        if (!el.closest('#ntb-form')) return;
        if (el.name==='format') {
            for (const radio of el.form.querySelectorAll('[name="format"]')) radio.parentElement.classList.toggle('active',radio.checked);
        }
        if (el.matches('.ntb-query select')) {
            el.nextElementSibling.placeholder = el.value==='200_A' ? 'Введите название книги' : options.fields[el.value];
        }
        filters();
    };
    async function search(fd) {
        const values = fd.getAll('value');
        const fields = fd.getAll('field');
        if (fields[0]==='200_A' && /^(?:\d{9}[\dXx]|\d{13})$/.test(values[0].replace(/[\s-]/g,''))) fields[0]='010_A';
        const query = {
            conditions:values.map((value,i)=>({value,field:fields[i],oper:fd.getAll('oper')[i-1]||'AND'})),
            type:fd.get('type'), branch:fd.get('branch'), start:fd.get('start'), end:fd.get('end'),
            electronic:fd.get('format')==='electronic'
        };
        const key = JSON.stringify(query);
        if (key===pending) return;
        pending = key;
        const signal = signalFor();
        found = [];
        page = 0;
        $('#ntb-catalog').dataset.interrupted='1';
        list.innerHTML = loading('Ищем в каталоге');
        try {
            const books = await api('search',signal,query);
            if (!valid(signal)) return;
            found = books;
            renderList();
        } catch(e) {
            if (valid(signal)) list.innerHTML = errorBox(e,link(opac+'/SearchForms/index/2','Открыть поиск OPAC'));
        } finally {
            if (valid(signal)) {
                pending = '';
                delete $('#ntb-catalog').dataset.interrupted;
            }
        }
    }
    function paintCard(reopen=false,keepFunds=false) {
        const stock = keepFunds && $('#ntb-stock');
        const dialog = $('#modal');
        const scroll = dialog.scrollTop;
        ctx.modal('Карточка книги',bookBody(card,stored?.get(selected),!!stored));
        if (stock) $('#ntb-stock').replaceWith(stock);
        if (reopen) {
            const marks = $('.ntb-marks');
            if (marks) marks.open=true;
            dialog.scrollTop=scroll;
        }
    }
    async function open(id) {
        if (!digits(id) || busy) return;
        closeCard();
        modalRequest = new AbortController();
        const signal = modalRequest.signal;
        selected = id;
        const known = (active==='catalog' && found.find(b=>b.id===id)) || stored?.get(id);
        const loadBook = known && 'type' in known ? Promise.resolve(known) : api('book?id='+id,signal);
        ctx.modal('Карточка книги',loading('Открываем книгу'));
        const [details,choices] = await Promise.allSettled([loadBook,stored ? null : saved(signal)]);
        if (!valid(signal)) return;
        if (choices.status==='rejected') stored = null;
        if (details.status==='rejected' && !known) {
            ctx.modal('Карточка книги',errorBox(details.reason,link(direct(id),'Открыть в OPAC')));
            return;
        }
        card = details.value || known;
        paintCard();
        if (!details.value) $('#ntb-book').insertAdjacentHTML('afterbegin','<p class="ntb-note">Показана сохранённая запись. Карточка OPAC недоступна.</p>');
    }
    async function change(action, id, extra={}) {
        if (busy) return;
        busy = true;
        const signal = request.signal;
        try {
            await api('selections',undefined,{action,id,...extra});
            stored = null;
            if (!valid(signal)) return;
            await saved(signal);
            if (!valid(signal)) return;
            if (active==='saved') renderList();
            if (selected===id && card) paintCard(['mark','position','unmark'].includes(action),true);
            ctx.toast({remove:'Удалено из избранного',save:'Добавлено в избранное',mark:'Закладка добавлена',position:'Страница сохранена',unmark:'Закладка удалена'}[action]);
        } catch(e) {
            if (valid(signal)) ctx.toast(e.status===0 ? 'Проверьте результат во вкладке «Избранное».' : e.message,true);
        } finally {
            busy=false;
        }
    }
    async function copies(order) {
        const node = $('#ntb-stock');
        const signal = modalRequest.signal;
        const id = selected;
        node.innerHTML = loading('Проверяем наличие');
        try {
            const rows = await api('copies?id='+id,signal);
            if (!valid(signal) || !node.isConnected) return;
            if (!order) {
                node.innerHTML = funds(rows);
                return;
            }
            const item = rows.find(r=>r.order && r.order.branch+'-'+r.order.fund===order);
            if (!item) {
                node.innerHTML = '<p>Бронирование в выбранном фонде сейчас недоступно.</p>'+funds(rows);
                return;
            }
            const {branch,fund} = item.order;
            node.innerHTML = `<h3>${esc(item.fund)} · для брони ${item.reserve}</h3>
                <p>По правилам НТБ студенты получают заказ на абонементе старших курсов на первом этаже со следующего рабочего дня после 13:00. Срок хранения — три рабочих дня.</p>
                <p class="ntb-note">Заказ оформляется в OPAC. Проверьте филиал и условия на сайте библиотеки.</p>
                ${link(opac+'/books/reserve/'+id+'/IdAnnexe:'+branch+'/IdFonds:'+fund,'Перейти к заказу в OPAC','btn primary')}
                ${button('Copies','Другие фонды')}`;
        } catch(e) {
            if (valid(signal)) node.innerHTML = errorBox(e,button('Copies','Повторить'));
        }
    }
    Object.assign(ctx.actions,{
        ntbTab: el=>show(el.dataset.value),
        ntbConnect: openTicket,
        ntbSkipTicket: ()=>ctx.closeModal(),
        ntbRetry: ()=>{ const tab = active; active=null; return show(tab); },
        ntbFilters: el=>{
            const panel = $('#ntb-filters');
            panel.hidden = !panel.hidden;
            el.setAttribute('aria-expanded',String(!panel.hidden));
        },
        ntbAdd: ()=>{
            const box = $('#ntb-conditions');
            if (box.children.length >= 4) return;
            box.insertAdjacentHTML('beforeend',moreField(options.fields));
            box.lastElementChild.querySelector('[name="field"]').value='200_F';
            box.lastElementChild.querySelector('input').focus();
            filters();
        },
        ntbDrop: el=>{el.closest('.ntb-condition').remove(); filters();},
        ntbReset: ()=>{
            $('#ntb-conditions').replaceChildren();
            for (const input of $('#ntb-filters').querySelectorAll('input,select')) input.value='';
            filters();
        },
        'form:ntbSearch': fd=>{void search(fd);},
        ntbPage: el=>{page=Number(el.dataset.value);renderList();list.scrollIntoView({block:'start'});},
        ntbBook: el=>open(el.dataset.value),
        ntbSave: ()=>change('save',selected,{title:card.title,author:card.author,year:card.year,doc:card.doc}),
        ntbDelete: el=>{
            const id = el.dataset.value;
            const book = stored?.get(id);
            if ((book?.page || Object.keys(book?.marks||{}).length) && !confirm('Удалить книгу вместе с закладками и сохранённой страницей?')) return;
            return change('remove',id);
        },
        ntbShare: async ()=>{
            const href = direct(selected);
            try {
                await navigator.clipboard.writeText(href);
                ctx.toast('Ссылка на карточку OPAC скопирована');
            } catch {
                if ($('#ntb-share')) {
                    $('#ntb-share input').select();
                    return;
                }
                $('#ntb-book').insertAdjacentHTML('beforeend', `<label class="field" id="ntb-share">Ссылка на карточку OPAC
                    <input type="url" readonly value="${esc(href)}"></label>`);
                $('#ntb-share input').focus();
                $('#ntb-share input').select();
            }
        },
        'form:ntbMark': (fd,form,event)=>change(event.submitter?.value||'position',selected,
            {page:Number(fd.get('page')),label:fd.get('label'),doc:card.doc}),
        ntbUnmark: el=>change('unmark',selected,{page:Number(el.dataset.value),doc:card.doc}),
        ntbCopies: ()=>copies(),
        ntbOrder: el=>copies(el.dataset.value)
    });
    ctx.mounted = ()=>{
        void show(Object.hasOwn(tabs,startTab)?startTab:'catalog');
        if (!skipTicket && navigator.onLine) void openTicket().catch(()=>{});
    };
    return `<div class="ntb">${heading('НТБ МЭИ','',`<a class="btn" href="/library?section=materials">${icon('folder')} Материалы группы</a>`)}
        <div class="tabs ntb-nav" role="group" aria-label="Разделы библиотеки">${Object.entries(tabs).map(([k,t])=>button('Tab',t,k,'tab')).join('')}</div>
        <div id="ntb-catalog" class="ntb-stack" hidden>
            <div id="ntb-form">${loading('Загружаем параметры')}</div>
            <div id="ntb-results" class="ntb-stack" aria-live="polite"></div>
        </div><div id="ntb-pane" class="ntb-stack" hidden></div></div>`;
}

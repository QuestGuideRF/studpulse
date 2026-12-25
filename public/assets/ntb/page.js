import {icon} from '../js/icons.js?v=115';
import {esc, heading, empty} from '../js/ui.js?v=116';
import {submitConnection, listenConnection, connectionError} from './ticket.js?v=1';
import {paintReader, combinePages, mergeSnapshot} from './reader.js?v=2';

const opac = 'https://opac.mpei.ru/OpacUnicode/index.php?url=';
const elib = 'https://elib.mpei.ru/elib/';
const ntb = 'https://ntb.mpei.ru/';
const tabs = {catalog:'Каталог', mine:'Мои книги', saved:'Избранное', info:'Информация'};
const link = (href, label, style = 'btn') =>
    `<a class="${style}" target="_blank" rel="noopener noreferrer" href="${esc(href)}">${esc(label)} ${icon('external')}</a>`;
const direct = id => `${opac}/notices/index/IdNotice:${id}/Source:default`;
const viewer = (doc, page) => `${elib}view.php?id=${doc}${page ? '#page_'+(Number(page)-1) : ''}`;
const read = book => digits(book.doc) ? link(viewer(book.doc,book.page), book.page ? `Продолжить · с. ${book.page}` : 'Читать', 'btn primary') : '';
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

function searchForm() {
    const fields = {'200_A': 'Название'};
    const types = {}, branches = {};
    return `<form class="card ntb-stack" data-form="ntbSearch" autocomplete="off">
        <div class="ntb-query">
            <select name="field" aria-label="Искать по" disabled>${pick(fields)}</select>
            <input type="search" aria-label="Запрос" placeholder="Введите название книги" name="value" required maxlength="180" enterkeyhint="search">
            <button type="submit" class="btn primary">${icon('search')} Найти</button>
        </div>
        <div id="ntb-isbn" class="ntb-line" hidden></div>
        <div id="ntb-invalid" role="alert" hidden></div>
        <div class="ntb-line ntb-tools">
            <div class="tabs" aria-label="Формат издания">
                <label class="tab active"><input type="radio" name="format" value="all" checked>Все книги</label>
                <label class="tab"><input type="radio" name="format" value="electronic">Электронные</label>
            </div>
            <button class="btn" type="button" data-action="ntbFilters" disabled aria-expanded="false" aria-controls="ntb-filters">
                <svg class="icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7h5m4 0h9M3 17h9m4 0h5"/><circle cx="10" cy="7" r="2"/><circle cx="14" cy="17" r="2"/></svg>Фильтры<span id="ntb-count"></span>
            </button>
        </div>
        <p id="ntb-electronic" class="ntb-note" hidden>Показаны издания со ссылкой в каталоге. Условия чтения зависят от издания.</p>
        <div id="ntb-options" aria-live="polite"></div>
        <div id="ntb-filters" class="ntb-stack" hidden>
            <div class="ntb-grid">
                ${field('Год от','<input name="start" inputmode="numeric" placeholder="Например, 2018" pattern="[1-9][0-9]{3}" maxlength="4">')}
                ${field('Год до','<input name="end" inputmode="numeric" placeholder="Например, 2026" pattern="[1-9][0-9]{3}" maxlength="4">')}
                ${field('Тип документа',`<select name="type">${pick(types,'Все типы')}</select>`)}
                ${field('Фонд',`<select name="branch">${pick(branches,'Все фонды')}</select>`)}
            </div>
            <div id="ntb-conditions" class="ntb-stack"></div>
            <div class="ntb-line">${button('Add',icon('plus')+' Условие') }${button('Reset','Сбросить фильтры')}</div>
            <p class="ntb-note">Для поиска по дисциплине укажите её название из списка OPAC. ${link(opac+'/Matieres/disciplines','Список дисциплин OPAC','ntb-text')}</p>
        </div>
    </form>`;
}

function validIsbn(raw) {
    const value = raw.replace(/[\s-]/g, '').toUpperCase();
    if (/^\d{9}[\dX]$/.test(value)) {
        return [...value].reduce((sum, digit, i) => sum + (digit === 'X' ? 10 : Number(digit)) * (10 - i), 0) % 11 === 0;
    }
    return /^(978|979)\d{10}$/.test(value)
        && [...value].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10 === 0;
}

function result(book, saved = false) {
    if (book.unavailable) {
        return `<article class="ntb-result"><p>Запись временно недоступна</p>
            ${button('Delete', 'Удалить', book.id)}</article>`;
    }
    const details = [book.author, book.publisher, book.year].filter(Boolean).map(esc).join(' · ');
    const badges = [
        book.doc ? badge('Электронная версия', 'ntb-good') : book.linked ? badge('Ссылка в OPAC') : '',
        book.total != null ? badge('Экземпляров · ' + book.total) : '',
        book.type ? badge(book.type) : '',
    ].join('');
    return `<article class="ntb-result">
        <button type="button" class="ntb-title" data-action="ntbBook" data-value="${esc(book.id)}">
            <span>${esc(book.title)}</span>${details ? `<small>${details}</small>` : ''}
            ${badges ? `<span class="ntb-line">${badges}</span>` : ''}
        </button>
        <div class="ntb-line">${saved ? read(book) + button('Delete', 'Убрать', book.id) : ''}
        <button type="button" aria-label="Открыть карточку" class="icon-btn" data-action="ntbBook" data-value="${esc(book.id)}">${icon('chevron')}</button></div>
    </article>`;
}

function checkedAt(value) {
    return new Date(value).toLocaleString('ru-RU', {timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short'}) + ' мск';
}

function funds(rows) {
    if (!rows.length) return '<p>Сведений об экземплярах нет.</p>';
    const list = rows.map(r => `<div class="ntb-fund ntb-stack">
        <h3>${esc(r.branch)} · ${esc(r.fund)}</h3>
        <div class="ntb-stats">${[['Всего',r.total],['Для выдачи',r.issue],['Для брони',r.reserve]].map(([k,v])=>`<span>${k}<strong>${v ?? '—'}</strong></span>`).join('')}</div>
        <div class="ntb-line">
            ${r.order ? button('Order','Заказать',r.order.branch+'-'+r.order.fund,'btn soft') : ''}
            ${r.department ? link(ntb+'about/structure/unit.php?ID='+r.department,'О подразделении','ntb-text') : ''}
        </div>
    </div>`).join('');
    return `<p class="ntb-note">Место хранения может отличаться от места выдачи. Прочерк означает, что каталог не указал количество.</p>${list}`;
}

function metadata(book, detailed) {
    const content = book.doc ? 'ЭБ МЭИ' : book.linked ? 'Ссылка в OPAC' : detailed ? 'Ссылка не указана' : null;
    const items = [['Издательство', book.publisher], ['Год', book.year], ['ISBN', book.isbn], ['Шифр', book.shelf],
        ['Тип', book.type], ['Экземпляры', book.total], ['Полный текст', content]];
    const description = items.filter(([, value]) => value != null && value !== '')
        .map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('');
    return `<div><h2>${esc(book.title)}</h2>${book.author ? '<p class="ntb-note">' + esc(book.author) + '</p>' : ''}</div>
        ${description ? '<dl>' + description + '</dl>' : ''}
        ${book.stale ? '<p class="ntb-note">Сохранённые сведения · ' + esc(checkedAt(book.checkedAt)) + '</p>' : ''}
        ${book.doc ? '<p class="ntb-note">Чтение откроется в ЭБ МЭИ. Может понадобиться отдельный вход.</p>' : ''}`;
}

function bookBody(id, book) {
    return `<div class="ntb ntb-stack" id="ntb-book">
        <div id="ntb-meta" class="ntb-stack">${book ? metadata(book, false) : ''}</div>
        <div id="ntb-detail-status" aria-live="polite">${loading('Уточняем сведения')}</div>
        <div class="ntb-line"><span id="ntb-read">${book ? read(book) : ''}</span>
            ${button('Share', 'Поделиться')}${link(direct(id), 'Карточка OPAC')}</div>
        <div id="ntb-private" class="ntb-stack" aria-live="polite">${loading('Проверяем избранное')}</div>
        <section class="ntb-stack"><h3>Бумажные экземпляры</h3>
            <div id="ntb-stock" class="ntb-stack" aria-live="polite">${button('Copies', 'Проверить наличие по фондам')}</div>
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

function previousVersions(book) {
    const links = Object.entries(book?.previousDocs || {}).map(([doc, previous]) => {
        if (!digits(doc)) return '';
        const pages = Object.entries(previous.marks || {}).map(([page, label]) =>
            link(viewer(doc, page), 'С. ' + page + (label ? ' · ' + label : ''), 'ntb-text')).join(' ');
        return `<div class="ntb-stack">${link(viewer(doc, previous.page), 'Предыдущий документ' +
            (previous.page ? ' · с. ' + previous.page : ''), 'ntb-text')}${pages}</div>`;
    }).join('');
    return links ? `<details class="ntb-marks"><summary>Закладки прежних документов</summary>${links}</details>` : '';
}

function ticketPrompt(status, replace = false) {
    if (replace) status = {...status, state:'login', canResume:false, requiresPassword:false};
    const skip = button('SkipTicket', replace ? 'Отмена' : 'Продолжить без билета');
    if (status.state !== 'login' || !status.canSave || (!replace && status.hasSavedTicket && !status.canResume)) {
        const message = {
            disabled: 'Подключение читательского билета временно недоступно.',
            bars_required: 'Для подключения билета войдите в StudPulse через БАРС.',
        }[status.state] || (status.hasSavedTicket ? 'Сохранённый билет можно заменить или удалить.' :
            'Подключение станет доступно после обновления базы библиотеки.');
        return `<div class="ntb ntb-stack"><p>${esc(message)}</p>${skip}</div>`;
    }
    const resume = status.canResume;
    return `<form id="ntb-ticket-form" class="ntb ntb-stack" data-form="ntbTicket" method="post" autocomplete="off">
        <input type="hidden" name="revision" value="${esc(status.revision)}">
        <input type="hidden" name="action" value="${replace ? 'replace' : resume ? 'resume' : 'connect'}">
        ${resume ? '<p>Билет сохранён в аккаунте.</p>' : `<label class="field">Номер читательского билета
            <input name="ticket" inputmode="numeric" required maxlength="53" pattern="[0-9]{1,40}(/[0-9]{1,12})?" autofocus></label>`}
        <label class="field" ${status.requiresPassword ? '' : 'hidden'}>Пароль электронного каталога
            <input type="password" name="opacPassword" maxlength="256" autocomplete="off" ${status.requiresPassword ? 'autofocus required' : 'disabled'}>
        </label>
        ${replace ? '<label><input type="checkbox" name="confirmReplace" value="1" required> Заменить билет и отключить прежний на всех устройствах</label>' :
            !resume ? '<label><input type="checkbox" name="remember" value="1"> Запомнить билет в аккаунте</label>' : ''}
        ${status.remindersAllowed ? '<label><input type="checkbox" name="reminders" value="1"> Напоминать о возврате книг</label>' : ''}
        <div role="status" id="ntb-connecting"></div>
        <div class="ntb-line"><button class="btn primary" type="submit">${replace ? "Проверить и заменить" : "Подключить билет"}</button>${skip}</div>
    </form>`;
}

function directory(data) {
    const note = data.waiting ? 'Проверяем изменения графика…' : data.exception === null ? 'Изменения графика не удалось подтвердить.' :
        data.exception === 'closed' ? 'Сегодня библиотека закрыта.' : data.exception ? 'Особый график · '+data.exception : 'По опубликованному расписанию';
    return `${data.partial ? '<p class="ntb-note">Состав отделов изменился. Сверьте сведения на сайте НТБ.</p>' : ''}
        ${data.stale ? '<p class="ntb-note">Справочник из кеша · ' + esc(checkedAt(data.checkedAt)) + '</p>' : ''}
        <p class="ntb-note">${esc(note)} · ${esc(data.time)} мск</p><div class="ntb-grid">${data.units.map(unit=>{
        const phone = unit.phone.match(/\(495\)\s*\d{3}-\d{2}-\d{2}/)?.[0];
        return `<article class="card ntb-stack"><div class="ntb-line">
            ${unit.open === null ? badge('График требует уточнения') : unit.open ? badge('Открыто','ntb-good') : badge('Закрыто')}</div>
            <h3>${link(ntb+'about/structure/unit.php?ID='+unit.id,unit.name,'ntb-text')}</h3>
            <p>${esc(unit.hours)}</p>
            ${phone ? `<a class="ntb-text" href="tel:+7${phone.replace(/\D/g,'')}">${esc(unit.phone)}</a>` : esc(unit.phone)}
            <div class="ntb-line"><a class="btn" href="/map?place=library">${icon('pin')} Здание библиотеки на карте</a></div>
        </article>`;
    }).join('')}</div>`;
}


export function renderPage(ctx) {
    const owner = ctx.state.user.id;
    const url = new URL(ctx.url);
    const pageSize = 12;
    const lifetime = ctx.reads.signal;
    const $ = selector => document.querySelector(selector);
    const alive = () => !lifetime.aborted && ctx.isCurrent() && ctx.state.user?.id === owner;
    const valid = signal => alive() && !signal.aborted;
    const delays = new Map();
    const searches = new Map();
    const metadataCache = new Map();
    const choices = new Map();
    let options, active, target, request, page = 0, searchPage = 0, results, pending = '', retryQuery;
    let connectionPending, status, promptSkipped = false, autoTried = false;
    let reader, card, modalRequest, ticketRequest, mutation, privacyEpoch = 0;
    let stored = null;
    let partial = false;
    let selectedField = false;
    let refocus = false;
    let lastBlur = 0;
    let passwordRevision;
    let optionsLoading = false;
    let searchFocus = null;
    let hoursPending, resumeOrder, lastOrder;

    function startRequest() {
        request?.abort();
        request = new AbortController();
        return request.signal;
    }

    function closeCard() {
        modalRequest?.abort();
        modalRequest = null;
        card = null;
    }

    function cancelTicket() {
        ticketRequest?.abort();
        ticketRequest = null;
        const form = $('#ntb-ticket-form');
        if (form) {
            for (const field of form.querySelectorAll('input')) field.value = '';
        }
    }

    function clearPrivate() {
        privacyEpoch++;
        resumeOrder = lastOrder = null;
        passwordRevision = status = connectionPending = reader = null;
        choices.clear();
        searches.clear();
        stored = results = retryQuery = null;
        pending = '';
        closeCard();
        cancelTicket();
        if (alive()) {
            request?.abort();
            ctx.closeModal();
            $('#ntb-results')?.replaceChildren();
            $('#ntb-search-status')?.replaceChildren();
            $('#ntb-pane')?.replaceChildren();
            $('#ntb-connection')?.replaceChildren();
        }
    }

    ctx.cleanup = () => {
        const modal = $('#modal');
        if (modal?.querySelector('.ntb')) {
            cancelTicket();
            ctx.closeModal();
            modal.replaceChildren();
        }
        request?.abort();
        metadataCache.clear();
        clearPrivate();
    };
    ctx.onModalClose = () => {
        if ($('#modal')?.open) return;
        const uncertain = !!ticketRequest;
        resumeOrder = null;
        closeCard();
        cancelTicket();
        if (alive() && $('#modal .ntb')) $('#modal').replaceChildren();
        if (uncertain && alive()) {
            promptSkipped = true;
            $('#ntb-connection').innerHTML = '<p class="ntb-note">Вход прерван. Статус можно проверить в «Моих книгах».</p>'
                + button('Recheck', 'Проверить подключение');
        }
    };

    async function api(path, signal, data, key) {
        const operation = path.split('?')[0];
        const source = operation === 'info' ? 'ntb' :
            ['reader', 'history', 'book', 'copies', 'search'].includes(operation) ? 'opac' : 'local';
        const available = operation === 'ticket' ? 0 : Math.max(...['account', source, operation].map(key => delays.get(key) || 0));
        const wait = Math.ceil((available - Date.now()) / 1000);
        if (wait > 0) throw new Error(`Повторите через ${wait} с.`);
        const start = performance.now();
        try {
            return await ctx.api('/ntb/' + path, {
                headers: {'X-NTB-Owner': owner}, signal, timeout: operation === "order" ? 28000 : operation === "ticket" ? 21000 : 18000,
                ...(key ? {idempotencyKey: key} : {}),
                ...(data ? {method: 'POST', body: data} : {}),
            });
        } catch (error) {
            if (error.status === 429) {
                const delay = Math.max(1, Number(error.details?.retryAfter)
                    || Math.ceil(Number(error.details?.retryAfterMs) / 1000) || 60);
                delays.set(error.details?.scope || operation, Date.now() + delay * 1000);
                throw Object.assign(new Error(`${error.message} Повторите через ${delay} с.`),
                    {status: 429, code: error.code, retryAfter: delay, correlationId: error.correlationId});
            }
            if ((error.code === 'NTB_OWNER' || error.status === 401) && alive()) {
                clearPrivate();
                location.reload();
            }
            throw error;
        } finally {
            performance.measure?.('ntb-' + operation, {start});
        }
    }

    function connection() {
        if (connectionPending) return connectionPending;
        const epoch = privacyEpoch;
        const promise = api('connection', lifetime).then(data => {
            if (alive() && epoch === privacyEpoch) status = data;
            return data;
        }).finally(() => {
            if (connectionPending === promise) connectionPending = null;
        });
        connectionPending = promise;
        return promise;
    }

    async function openTicket(automatic = false) {
        const epoch = privacyEpoch;
        const message = $('#ntb-connection');
        try {
            const data = await connection();
            if (!alive() || privacyEpoch !== epoch || $('#modal').open || (automatic && active === 'mine')) return;
            message.replaceChildren();
            if (data.needsDisconnect || data.state === 'connected') {
                if (!automatic) manageTicket(data);
                return;
            }
            if (automatic && (promptSkipped || data.hasSavedTicket || data.needsDisconnect || data.state !== 'login' || !data.canSave)) return;
            const label = data.canResume ? 'Подключить билет' : 'Введите номер читательского билета';
            ctx.modal(label, ticketPrompt({...data, requiresPassword: data.requiresPassword ||
                (data.canResume && data.revision === passwordRevision)}));
        } catch (error) {
            if (alive() && epoch === privacyEpoch) message.innerHTML = errorBox(error, button('Connect', 'Повторить'));
        }
    }

    function manageTicket(data) {
        status = data;
        const saved = data.hasSavedTicket;
        const disconnect = data.state === 'connected' || data.needsDisconnect;
        const actions = [
            saved && ['connected','login'].includes(data.state) ? button('Replace','Сменить номер билета') : '',
            disconnect ? button('Disconnect','Отключить это устройство') : '',
            saved ? button('Forget','Удалить сохранённый билет') : '',
        ].join('');
        ctx.modal('Читательский билет', '<div class="ntb ntb-stack">' +
            (saved ? '<p>Билет сохранён в аккаунте.</p>' : '') +
            (disconnect ? '<p>Отключение устройства завершит сеанс OPAC на нём.</p>' : '') +
            actions + '<div id="ntb-connecting" role="status"></div></div>');
    }

    async function manage() {
        const epoch = privacyEpoch;
        try {
            const data = await connection();
            if (!alive() || epoch !== privacyEpoch || $('#modal').open) return;
            if (data.state === 'connected' || data.hasSavedTicket || data.needsDisconnect) manageTicket(data);
            else ctx.modal('Читательский билет', ticketPrompt(data));
        } catch (error) {
            if (alive()) ctx.toast(error.message, true);
        }
    }

    function disconnect(forget) {
        if (ticketRequest || !status) return;
        if (forget && !confirm('Удалить сохранённый билет и отключить OPAC на всех устройствах?')) return;
        const fields = new FormData();
        fields.set('action', forget ? 'forget' : 'disconnect');
        fields.set('revision', status.revision || '');
        if (forget) fields.set('confirmForget','1');
        return submitTicket(fields, $('#modal .ntb'));
    }

    function displayLogin(data, message = '') {
        const note = data.needsDisconnect ? 'Отключите недоступный сеанс и подключите билет заново.' : {
            disabled: 'Подключение билета временно недоступно.',
            bars_required: 'Для подключения билета войдите в StudPulse через БАРС.',
        }[data.state] || (data.hasSavedTicket ? 'Билет сохранён в аккаунте.' :
            data.canSave ? 'Подключите читательский билет, чтобы посмотреть выдачи и заказы.' :
                'Для подключения билета требуется обновление базы библиотеки.');
        const connect = data.state === 'login' && !data.needsDisconnect && data.canSave && (!data.hasSavedTicket || data.canResume)
            ? button('Connect', 'Подключить билет', '', 'btn primary') : '';
        const manage = data.hasSavedTicket || data.needsDisconnect ? button('Manage','Читательский билет') : '';
        $('#ntb-reader').innerHTML = `<section class="card ntb-stack"><h2>Мои книги</h2><p>${esc(note)}</p>
            ${message ? '<p role="alert">' + esc(message) + '</p>' : ''}
            <div class="ntb-line">${connect}${manage}${button('Current', 'Обновить')}</div></section>`;
    }

    function paint(focus = false) {
        if (active === 'mine' && reader && $('#ntb-reader')) {
            paintReader($('#ntb-reader'), reader, url.searchParams.get('book'), focus);
        }
    }

    function freshReader() {
        return {current:null, archive:null, pages:new Map(), failed:new Set(), limit:pageSize, activeLimit:pageSize};
    }

    function acceptGeneration(state, data) {
        if (!data.generation || (state.generation && state.generation !== data.generation)) {
            reader = status = null;
            request?.abort();
            $('#ntb-reader').innerHTML = errorBox(new Error('Подключение изменилось.'), button('Recheck','Обновить'));
            return false;
        }
        state.generation = data.generation;
        return true;
    }

    async function loadCurrent(signal, supplied) {
        const state = reader ||= freshReader();
        if (state.refreshing) return;
        state.refreshing = true;
        state.currentError = null;
        paint();
        try {
            const data = supplied || await api('reader?part=current', signal);
            if (!valid(signal) || reader !== state) return;
            if (data.state === 'connected') {
                if (lastOrder && (data.generation !== lastOrder.generation ||
                    (['empty','ok'].includes(data.sections.orders.state) &&
                    !data.sections.orders.items.some(row => row.id === lastOrder.id)))) lastOrder = null;
                if (!acceptGeneration(state, data)) return;
                state.current = mergeSnapshot(state.current, data);
                status = {state:'connected', generation:data.generation};
                return;
            }
            reader = null;
            status = data;
            if (data.canAutoResume && !autoTried && !promptSkipped && !$('#modal').open) {
                autoTried = true;
                $('#ntb-reader').innerHTML = loading('Восстанавливаем подключение');
                try {
                    const result = await submitConnection(api, null, {
                        action:'resume', automatic:'1', revision:data.revision,
                    }, signal);
                    if (valid(signal)) return show('mine', true, result.current);
                } catch (error) {
                    if (!valid(signal)) return;
                    if (error.code === 'NTB_OPAC_CREDENTIALS') passwordRevision = data.revision;
                    displayLogin(data, connectionError(error));
                }
                return;
            }
            displayLogin(data);
            if (data.state === 'login' && !data.hasSavedTicket && !data.needsDisconnect && data.canSave && !promptSkipped && !$('#modal').open) {
                ctx.modal('Введите номер читательского билета', ticketPrompt(data));
            }
        } catch (error) {
            if (!valid(signal) || reader !== state) return;
            if ([401,403,409].includes(error.status)) {
                reader = status = null;
                $('#ntb-reader').innerHTML = errorBox(error, button('Recheck', 'Обновить подключение'));
            } else state.currentError = error;
        } finally {
            state.refreshing = false;
            if (valid(signal) && reader === state) paint();
        }
    }

    async function loadHistory() {
        const signal = request.signal;
        const state = reader;
        if (!state || state.pending) return;
        state.pending = true;
        state.error = null;
        const retry = state.failed.size > 0;
        const queue = new Set(retry ? state.failed : ['']);
        const visited = new Set();
        const previous = state.pages;
        const pages = retry ? new Map(previous) : new Map();
        state.failed = new Set();
        paint();
        try {
            for (const suffix of queue) {
                if (visited.has(suffix)) continue;
                if (visited.size >= 20) {
                    state.failed.add(suffix);
                    state.error = new Error('Есть ещё страницы истории. Продолжите загрузку.');
                    continue;
                }
                visited.add(suffix);
                try {
                    const data = await api('history?view=events' + (suffix ? '&page=' + encodeURIComponent(suffix) : ''), signal);
                    if (!valid(signal) || reader !== state || !acceptGeneration(state, data)) return;
                    pages.set(suffix, mergeSnapshot(previous.get(suffix), data));
                    if (data.unsupportedPage || Object.values(data.sections).some(p => !['ok','empty'].includes(p.state))) {
                        state.failed.add(suffix);
                    }
                    for (const link of data.pages || []) {
                        if (link === '/page:1' || link === '&page=1' || (retry && pages.has(link))) continue;
                        queue.add(link);
                    }
                    if (visited.size === 1 && !previous.size && queue.size > 1) {
                        state.archive = combinePages(pages);
                        paint();
                    }
                } catch (error) {
                    if (!valid(signal) || reader !== state) return;
                    if (['NTB_READER_MISMATCH','NTB_OWNER'].includes(error.code)) {
                        reader = status = null;
                        $('#ntb-reader').innerHTML = errorBox(error, button('Recheck','Обновить подключение'));
                        return;
                    }
                    state.error = error;
                    state.failed.add(suffix);
                    if (error.code === 'NTB_LOGIN' || error.status === 429 || !navigator.onLine) {
                        for (const link of queue) if (!visited.has(link)) state.failed.add(link);
                        break;
                    }
                }
            }
            if (state.failed.size) for (const [k,v] of previous) if (!pages.has(k)) pages.set(k,v);
            state.pages = pages;
            state.archive = combinePages(pages);
        } finally {
            state.pending = false;
            if (valid(signal) && state === reader) paint();
        }
    }

    function loadMine(signal, supplied) {
        reader = freshReader();
        const result = loadCurrent(signal, supplied);
        void result.then(() => {
            if (valid(signal) && url.searchParams.has('book') && !$('#modal').open) paint(true);
        });
        if (reader && (supplied || !status || status.state === 'connected')) void loadHistory();
        else void result.then(() => {
            if (valid(signal) && reader?.current) void loadHistory();
        });
        return result;
    }

    async function submitTicket(fields, form) {
        if (ticketRequest) return;
        const attempt = new AbortController();
        ticketRequest = attempt;
        const epoch = privacyEpoch;
        const waiting = $('#ntb-connecting');
        waiting.textContent = 'Обновляем подключение…';
        try {
            const result = await submitConnection(api, form, fields, attempt.signal);
            if (!valid(attempt.signal) || !form.isConnected || epoch !== privacyEpoch || !$('#modal').open) return;
            ticketRequest = null;
            connectionPending = status = null;
            lastOrder = null;
            if (!result.connected) {
                promptSkipped = true;
                reader = resumeOrder = null;
            } else if (resumeOrder) {
                const order = resumeOrder;
                resumeOrder = null;
                status = {state:'connected', generation:result.generation};
                if (active === 'mine') void loadMine(startRequest(), result.current);
                open(order.id, order.choice);
                return;
            }
            ctx.closeModal();
            await show('mine', true, result.current);
        } catch (error) {
            if (!valid(attempt.signal) || epoch !== privacyEpoch || !form.isConnected) return;
            if (!error.status || error.status === 409) {
                // A connected device may still hold the previous ticket. Never infer a successful replacement.
                waiting.innerHTML = errorBox(error, button('Recheck', 'Обновить состояние'));
                return;
            }
            waiting.textContent = connectionError(error);
        } finally {
            fields.delete('opacPassword');
            fields.delete('ticket');
            if (ticketRequest === attempt) ticketRequest = null;
        }
    }

    async function loadOptions() {
        if (options || optionsLoading) return;
        optionsLoading = true;
        const note = $('#ntb-options');
        try {
            options = await api('options', lifetime);
            if (!alive()) return;
            const field = $('.ntb-query select');
            field.innerHTML = pick(options.fields);
            field.value = '200_A';
            field.disabled = false;
            $('[data-action="ntbFilters"]').disabled = false;
            $('#ntb-filters [name=type]').innerHTML = pick(options.types, 'Все типы');
            $('#ntb-filters [name=branch]').innerHTML = pick(options.branches, 'Все фонды');
            note.replaceChildren();
            suggestIsbn();
        } catch (error) {
            if (alive()) note.innerHTML = errorBox(error, button('Options', 'Повторить'));
        } finally {
            optionsLoading = false;
        }
    }

    function suggestIsbn() {
        const hint = $('#ntb-isbn');
        const available = options?.fields?.['010_A'] && !selectedField && validIsbn($('.ntb-query input').value);
        hint.hidden = !available;
        hint.innerHTML = available ? '<span>Похоже на ISBN.</span>' + button('Isbn', 'Искать по ISBN') : '';
    }

    function filters() {
        const form = $('#ntb-form form');
        const extra = form.querySelectorAll('.ntb-condition').length;
        const count = ['start','end','type','branch'].filter(key => form.elements[key].value).length + extra;
        $('#ntb-count').textContent = count ? ' · ' + count : '';
        $('[data-action="ntbAdd"]').hidden = extra >= 4;
        for (const radio of form.querySelectorAll('[name="format"]')) {
            radio.parentElement.classList.toggle('active', radio.checked);
        }
        $('#ntb-electronic').hidden = form.elements.format.value !== 'electronic';
    }

    function expandFilters(expand) {
        $('#ntb-filters').hidden = !expand;
        $('[data-action="ntbFilters"]').setAttribute('aria-expanded', String(expand));
    }

    function clearValidation() {
        const note = $('#ntb-invalid');
        note.hidden = true;
        $('#ntb-options').before(note);
        $('#ntb-form [aria-describedby="ntb-invalid"]')?.removeAttribute('aria-describedby');
    }

    function validation(event) {
        if (!event.target.closest('#ntb-form')) return;
        const first = $('#ntb-form input:invalid');
        if (!first || event.target !== first) return;
        if (first.closest('#ntb-filters')) expandFilters(true);
        const note = $('#ntb-invalid');
        if (first.closest('.field')) first.insertAdjacentElement('afterend', note);
        else (first.closest('.ntb-query, .ntb-condition') || first).insertAdjacentElement('afterend', note);
        first.setAttribute('aria-describedby', 'ntb-invalid');
        note.hidden = false;
        note.textContent = first.validationMessage;
        first.focus();
    }

    ctx.onInput = ({target: input}) => {
        if (!input.closest('#ntb-form')) return;
        clearValidation();
        const form = input.form;
        if (!form) return;
        if (input.name === 'value') {
            input.setCustomValidity(input.value && !/[\p{L}\d]/u.test(input.value) ? 'Введите буквы или цифры для поиска.' : '');
        }
        if (input.name === 'start' || input.name === 'end') {
            const {start, end} = form.elements;
            const reversed = start.value.length === 4 && end.value.length === 4 && end.value < start.value;
            end.setCustomValidity(reversed ? 'Год окончания раньше года начала.' : '');
        }
        if (input.matches('.ntb-query input')) suggestIsbn();
        filters();
    };
    ctx.onChange = ({target: input}) => {
        if (!input.closest('#ntb-form')) return;
        if (input.matches('.ntb-query select')) {
            selectedField = true;
            $('.ntb-query input').placeholder = options.fields[input.value];
            suggestIsbn();
        }
        filters();
    };


    function renderList() {
        const saved = active === 'saved';
        const list = saved ? target : $('#ntb-results');
        const books = saved ? [...(stored?.values() || [])] : results?.items || [];
        if (!books.length) {
            list.innerHTML = saved
                ? empty('Нет избранных книг', 'В карточке издания нажмите «В избранное».', 'heart', button('Tab', 'В каталог', 'catalog'))
                : empty('Книги не найдены', 'Проверьте запрос или измените фильтры.', 'search');
            return;
        }
        const total = Math.ceil(books.length / pageSize);
        page = Math.max(0, Math.min(page, total - 1));
        const incomplete = saved ? partial : results.state === 'partial';
        const note = saved ? 'Некоторые записи не удалось прочитать.' :
            results?.unsupportedSources ? 'Есть записи из других источников. Полную выдачу можно посмотреть в OPAC.' :
            results?.limited ? 'Показаны первые ' + books.length + ' записей. Уточните запрос.' :
                'Часть записей каталога требует уточнения. Проверьте карточку книги в OPAC.';
        list.innerHTML = `<div class="ntb-stack">
            <p class="ntb-note">${saved ? 'Избранное StudPulse' : 'Получено из OPAC'} · ${books.length}</p>
            ${incomplete ? '<p class="ntb-note" role="status">' + esc(note) + '</p>' : ''}
            <div class="card ntb-list">${books.slice(page * pageSize, (page + 1) * pageSize).map(book => result(book, saved)).join('')}</div>
            ${total > 1 ? `<div class="ntb-line ntb-pages">${page ? button('Page', 'Назад', page - 1) : ''}
                <span>${page + 1} из ${total}</span>${page + 1 < total ? button('Page', 'Далее', page + 1) : ''}</div>` : ''}
        </div>`;
    }

    async function loadSaved(signal) {
        const data = await api('selections?view=list', signal);
        if (!valid(signal)) return;
        const items = data.items || data;
        stored = new Map(items.map(book => [book.id, book]));
        partial = data.partial;
        choices.clear();
        renderList();
    }

    function queryFrom(form) {
        const fields = form.getAll('field');
        const operators = form.getAll('oper');
        const conditions = form.getAll('value').map((value, index) => ({
            value: value.trim(), field: fields[index] || '200_A', oper: operators[index - 1] || 'AND',
        }));
        return {
            conditions, type: form.get('type') || '', branch: form.get('branch') || '',
            start: form.get('start') || '', end: form.get('end') || '', electronic: form.get('format') === 'electronic',
        };
    }

    function cacheSearch(key, data) {
        const bytes = JSON.stringify(data).length * 2;
        if (bytes > 1500000) return;
        searches.delete(key);
        searches.set(key, {data, bytes, until: Date.now() + 60000});
        let total = [...searches.values()].reduce((sum, item) => sum + item.bytes, 0);
        while (searches.size > 5 || total > 2500000) {
            const oldest = searches.keys().next().value;
            total -= searches.get(oldest).bytes;
            searches.delete(oldest);
        }
    }

    async function search(query, force = false) {
        if (active !== 'catalog' || !query) return;
        const key = JSON.stringify(query);
        if (key === pending) return;
        const signal = startRequest();
        const notice = $('#ntb-search-status');
        const list = $('#ntb-results');
        const term = query.conditions.map(item => item.value).join(' · ');
        const previous = results?.items.length ? '<p class="ntb-note">Ниже показаны прежние результаты. Новый запрос «' + esc(term) + '».</p>' : '';
        const cached = searches.get(key);
        pending = key;
        retryQuery = query;
        notice.innerHTML = loading('Ищем в каталоге') + previous + button('Stop', 'Остановить поиск');
        list.setAttribute('aria-busy', 'true');
        try {
            const data = !force && cached?.until > Date.now() ? cached.data : await api('search?view=summary', signal, query);
            if (!valid(signal)) return;
            results = Array.isArray(data) ? {items: data} : data;
            if (data !== cached?.data) cacheSearch(key, data);
            notice.replaceChildren();
            page = 0;
            renderList();
        } catch (error) {
            if (valid(signal)) {
                notice.innerHTML = errorBox(error, button('RepeatSearch', 'Повторить') +
                    link(opac + '/SearchForms/index/2', 'Открыть поиск OPAC')) + previous;
            }
        } finally {
            if (valid(signal)) {
                pending = '';
                list.setAttribute('aria-busy', 'false');
            }
        }
    }

    function stopSearch() {
        if (!pending) return;
        request.abort();
        pending = '';
        $('#ntb-results').setAttribute('aria-busy', 'false');
        $('#ntb-search-status').innerHTML = '<div class="ntb-line">Поиск остановлен. ' + button('RepeatSearch', 'Повторить') + '</div>';
    }

    async function loadInfo(signal) {
        const node = $('#ntb-units');
        let data;
        const render = (hours, error) => {
            if (!valid(signal)) return;
            if (hours) {
                for (const unit of data.units) unit.open = hours.statuses[unit.id] ?? null;
                Object.assign(data, {time: hours.time, exception: hours.exception});
            }
            data.waiting = false;
            node.innerHTML = directory(data) + (error ? errorBox(error, button('RetryHours', 'Уточнить график')) : '');
        };
        hoursPending = async () => {
            try {
                const hours = await api('info?part=hours', signal);
                return {hours};
            } catch (error) {
                return {error};
            }
        };
        const change = hoursPending();
        data = await api('info?part=units', signal);
        if (!valid(signal)) return;
        node.innerHTML = directory({...data, waiting: true});
        const retry = hoursPending;
        hoursPending = async () => {
            const next = await retry();
            render(next.hours, next.error);
        };
        const overlay = await change;
        // The slow directory fetch can own the cold-cache lock until the units arrive.
        if (valid(signal) && overlay.error?.code === 'NTB_CACHE_PENDING' && overlay.error.retryAfter === 1) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (valid(signal)) return hoursPending();
            return;
        }
        render(overlay.hours, overlay.error);
    }

    async function show(tab, refresh = false, supplied = null) {
        if (!Object.hasOwn(tabs, tab) || (!refresh && active === tab)) return;
        if (active === 'catalog') {
            searchPage = page;
            stopSearch();
        }
        if (tab !== 'mine') reader = null;
        const signal = startRequest();
        active = tab;
        page = tab === 'catalog' ? searchPage : 0;
        for (const element of document.querySelectorAll('.ntb-nav button')) {
            const selected = element.dataset.value === tab;
            element.classList.toggle('active', selected);
            element.setAttribute('aria-pressed', String(selected));
        }
        const params = new URLSearchParams({section: 'ntb'});
        if (tab !== 'catalog') params.set('tab', tab);
        const book = url.searchParams.get('book');
        if (tab === 'mine' && digits(book)) params.set('book', book);
        history.replaceState(history.state, '', `/library?${params}`);

        target = $('#ntb-pane');
        target.hidden = tab === 'catalog';
        $('#ntb-catalog').hidden = !target.hidden;
        target.replaceChildren();
        if (tab === 'catalog') {
            if (!options) void loadOptions();
            if (searchFocus?.isConnected) searchFocus.focus({preventScroll: true});
            return;
        }
        if (tab === 'mine') {
            target.innerHTML = '<div id="ntb-reader" class="ntb-stack"></div>';
            await loadMine(signal, supplied);
            return;
        }
        try {
            if (tab === 'saved') {
                target.innerHTML = loading('Загружаем избранное');
                await loadSaved(signal);
            } else {
                target.innerHTML = `<h2>Отделы и часы работы</h2><div id="ntb-units" class="ntb-stack">${loading('Загружаем отделы')}</div>`;
                await loadInfo(signal);
            }
        } catch (error) {
            if (valid(signal)) target.innerHTML = errorBox(error, button('Retry', 'Повторить'));
        }
    }

    function selection(id) {
        if (choices.has(id)) return choices.get(id);
        return stored ? stored.get(id) || null : undefined;
    }

    function setSelection(id, selected, first = false) {
        choices.set(id, selected);
        if (!stored) return;
        if (selected) {
            stored.set(id, selected);
            if (first) stored = new Map([[id, selected], ...stored]);
        } else {
            stored.delete(id);
        }
        partial = [...stored.values()].some(entry => entry.unavailable);
    }

    function readyBook(id, signal) {
        return valid(signal) && card?.id === id && modalRequest?.signal === signal && $('#modal')?.open;
    }

    function paintChoice(reopen = false) {
        if (!card || !$('#ntb-private')) return;
        const selected = selection(card.id);
        const node = $('#ntb-private');
        const book = card.book;
        const current = selected?.doc && selected.doc === book?.doc ? selected : book;
        $('#ntb-read').innerHTML = current ? read(current) : '';
        if (selected === undefined) {
            node.innerHTML = loading('Проверяем избранное');
            return;
        }
        if (selected?.unavailable) {
            node.innerHTML = '<p class="ntb-note">Запись в избранном временно недоступна.</p>' + button('RetrySelection', 'Повторить');
            return;
        }
        if (!book && !selected) {
            node.replaceChildren();
            return;
        }
        const other = selected && book?.doc && selected.doc !== book.doc;
        const savedButton = selected ? button('Delete', icon('heart') + ' В избранном', card.id, 'btn soft') :
            button('Save', icon('heart') + ' В избранное');
        const mismatch = other ? `<p>В каталоге указан другой электронный документ.</p>
            <div class="ntb-line">${selected.doc ? link(viewer(selected.doc, selected.page), 'Открыть прежний документ') : ''}
            ${card.detailed ? button('Document', 'Выбрать документ из каталога') : ''}</div>` : '';
        const preserve = reopen || node.querySelector('.ntb-marks[open]');
        const scroll = $('#modal').scrollTop;
        const draft = node.querySelector('[data-form="ntbMark"]');
        const focused = draft?.contains(document.activeElement) && document.activeElement.name;
        const same = draft && !reopen && selected?.doc === draft.dataset.doc;
        const oldFields = same ? new FormData(draft) : null;
        node.innerHTML = `<div class="ntb-line">${savedButton}</div>${mismatch}
            ${selected?.doc ? bookmarks(selected) : ''}${previousVersions(selected)}`;
        const currentForm = node.querySelector('[data-form="ntbMark"]');
        if (currentForm) {
            currentForm.dataset.doc = selected.doc;
            if (oldFields) {
                for (const [name, value] of oldFields) currentForm.elements[name].value = value;
                if (focused) currentForm.elements[focused].focus({preventScroll: true});
            }
        }
        if (preserve && node.querySelector('.ntb-marks')) {
            node.querySelector('.ntb-marks').open = true;
            $('#modal').scrollTop = scroll;
        }
    }

    async function loadSelection(id, signal, refresh = false) {
        if (!refresh && selection(id) !== undefined) {
            paintChoice();
            return;
        }
        try {
            const data = await api('selections?id=' + id, signal);
            if (!readyBook(id, signal)) return;
            const selected = Array.isArray(data) ? data.find(book => book.id === id) || null : data.book;
            setSelection(id, selected);
            paintChoice();
        } catch (error) {
            if (readyBook(id, signal)) $('#ntb-private').innerHTML = errorBox(error, button('RetrySelection', 'Повторить'));
        }
    }

    async function loadDetails(id, signal) {
        const cached = metadataCache.get(id);
        try {
            const details = cached?.until > Date.now() ? cached.data : await api('book?id=' + id + '&view=metadata', signal);
            if (!readyBook(id, signal)) return;
            if (details.id !== id) throw new Error('В каталоге получена другая запись.');
            if (cached?.data !== details && !details.stale) {
                if (metadataCache.size >= 24) metadataCache.delete(metadataCache.keys().next().value);
                metadataCache.set(id, {data: details, until: Date.now() + 60000});
            }
            const known = card.book || {};
            const merged = {...known};
            for (const [field, value] of Object.entries(details)) {
                if (value !== '' && value != null) merged[field] = value;
            }
            // A saved page belongs to its original electronic document only.
            if (details.doc !== known.doc) delete merged.page;
            if (known.title?.length > details.title?.length && known.title.startsWith(details.title)) merged.title = known.title;
            if (details.linked && !details.doc) merged.doc = null;
            card.book = merged;
            card.detailed = !details.stale;
            $('#ntb-meta').innerHTML = metadata(merged, true);
            $('#ntb-detail-status').replaceChildren();
            if (selection(id) !== undefined) paintChoice();
            else $('#ntb-read').innerHTML = read(merged);
        } catch (error) {
            if (readyBook(id, signal)) {
                $('#ntb-detail-status').innerHTML = errorBox(error, button('RetryBook', 'Повторить') + link(direct(id), 'Открыть в OPAC'));
            }
        }
    }

    function open(id, choice = '') {
        if (!digits(id) || mutation) return;
        closeCard();
        modalRequest = new AbortController();
        const signal = modalRequest.signal;
        const saved = selection(id);
        const known = (active === 'catalog' && results?.items.find(row => row.id === id)) ||
            (active === 'mine' && reader?.books?.get(id)) || (saved?.unavailable ? null : saved);
        if (active === 'catalog') searchFocus = document.activeElement?.closest('.ntb-title, .ntb-result .icon-btn');
        card = {id, book: known, detailed: false};
        const start = performance.now();
        ctx.modal('Издание', bookBody(id, known));
        requestAnimationFrame(() => {
            if (readyBook(id, signal) && known) performance.measure?.('ntb-card-visible', {start});
        });
        void loadSelection(id, signal);
        void loadDetails(id, signal);
        void copies(choice);
    }


    async function change(action, id, extra = {}) {
        const previous = selection(id);
        if (!digits(id) || mutation || previous === undefined) return;
        const epoch = privacyEpoch;
        const current = () => alive() && privacyEpoch === epoch;
        const body = {id, action, view: 'record', revision: previous?.revision ?? null, ...extra};
        const messages = {
            remove: 'Удалено из избранного', save: 'Добавлено в избранное',
            mark: 'Закладка добавлена', position: 'Страница сохранена',
            unmark: 'Закладка удалена', document: 'Электронный документ обновлён',
        };
        const apply = book => {
            if (!current()) return;
            setSelection(id, book, action === 'save');
            if (active === 'saved' && stored) renderList();
            if (card?.id === id) paintChoice(['mark','unmark','position'].includes(action));
        };
        mutation = true;
        let confirmed = false;
        try {
            const receipt = await api('selections', lifetime, body);
            if (!current()) return;
            if (!receipt.saved) throw new Error('Проверьте запись в избранном.');
            confirmed = true;
            if (receipt.removed) apply(null);
            else apply((await api('selections?id=' + id, lifetime)).book);
            if (current()) ctx.toast(messages[action]);
        } catch (error) {
            if (!current()) return;
            if (confirmed || error.status === 409 || !error.status) {
                if (!confirmed) {
                    try {
                        apply((await api('selections?id=' + id, lifetime)).book);
                        if (!current()) return;
                        ctx.toast(error.status === 409 ? error.message : 'Ответ не получен. Проверьте обновлённую запись.', true);
                        return;
                    } catch { /* Leave a read-only retry if the outcome is uncertain. */ }
                }
                if (!current()) return;
                choices.delete(id);
                stored = null;
                if (active === 'saved') target.innerHTML = errorBox(error, button('Retry', 'Обновить избранное'));
                if (card?.id === id) $('#ntb-private').innerHTML = errorBox(error, button('RetrySelection', 'Проверить запись'));
            }
            ctx.toast(confirmed ? messages[action] + '. Обновите сведения о книге.' : error.message, true);
        } finally {
            mutation = false;
        }
    }

    function orderPanel(choice, data) {
        const node = $('#ntb-stock');
        const options = card.stock.filter(row => row.order && row.reserve > 0);
        const item = options.find(row => row.order.branch + '-' + row.order.fund === choice);
        if (!item || !node) return;
        card.choice = choice;
        card.generation = data.generation;
        const places = options.map(row => {
            const key = row.order.branch + '-' + row.order.fund;
            return '<option value="' + esc(key) + '"' + (choice === key ? ' selected' : '') + '>' +
                esc(row.branch + ' · ' + row.fund) + '</option>';
        }).join('');
        node.innerHTML = '<div class="ntb-stack ntb-order" tabindex="-1" aria-label="Оформление заказа">' +
            '<h3>Оформление заказа</h3><strong>' + esc(card.book?.title || 'Издание № ' + card.id) + '</strong>' +
            (options.length > 1 ? field('Подразделение и фонд','<select id="ntb-branch">' + places + '</select>') :
                '<p>' + esc(item.branch + ' · ' + item.fund) + '</p>') +
            '<p>Доступно для брони · ' + esc(item.reserve) + '</p>' +
            '<small>Место получения зависит от категории читателя. Уточните его в правилах НТБ.</small>' +
            link(ntb + 'communication/articles/index.php?article=428','Правила заказа НТБ','ntb-text') +
            '<div class="ntb-line">' + button('ConfirmOrder','Подтвердить заказ','','btn primary') +
            button('Copies','Отмена') + '</div></div>';
        $('#ntb-branch')?.addEventListener('change', event => orderPanel(event.target.value,data), {once:true});
        node.firstChild.focus();
    }

    function orderFallback(id, choice, error, uncertain = false) {
        const [branch,fund] = choice.split('-');
        const href = opac + '/books/reserve/' + id + '/IdAnnexe:' + branch + '/IdFonds:' + fund;
        return errorBox(error, (uncertain
            ? link(opac + '/user_card', 'Сверить заказы в OPAC') + button('CheckOrder','Проверить заказ')
            : link(href, 'Оформить в OPAC')) + button('Copies','Обновить наличие'));
    }

    async function prepareOrder(choice) {
        if (!card || !/^\d{1,8}-\d{1,8}$/.test(choice)) return;
        if (!navigator.onLine) return ctx.toast('Для заказа подключитесь к интернету.',true);
        if (card.ordering || card.preparing) return;
        const {id} = card;
        const signal = modalRequest.signal;
        card.preparing = true;
        try {
            let data = await connection();
            if (!readyBook(id,signal)) return;
            if (data.canAutoResume && !autoTried && !promptSkipped) {
                autoTried = true;
                try {
                    const result = await submitConnection(api,null,{action:'resume',automatic:'1',revision:data.revision}, signal);
                    if (!readyBook(id,signal)) return;
                    status = data = {state:'connected',generation:result.generation};
                } catch (error) {
                    if (!readyBook(id,signal)) return;
                    if (error.code !== 'NTB_OPAC_CREDENTIALS') throw error;
                    data = {...data,requiresPassword:true};
                }
            }
            if (data.state !== 'connected') {
                if (data.state !== 'login' || !data.canSave || data.needsDisconnect || (data.hasSavedTicket && !data.canResume)) {
                    throw new Error('Для заказа в StudPulse нужен действующий билет и подтверждённый профиль БАРС.');
                }
                resumeOrder = {id,choice};
                closeCard();
                ctx.modal('Подключить билет для заказа',ticketPrompt(data));
                return;
            }
            orderPanel(choice, data);
        } catch (error) {
            if (readyBook(id,signal)) $('#ntb-stock').innerHTML = orderFallback(id,choice,error);
        } finally {
            if (readyBook(id,signal)) card.preparing = false;
        }
    }

    function showOutcome(id,choice,outcome,current) {
        const node = $('#ntb-stock');
        if (outcome === 'unknown') {
            node.innerHTML = orderFallback(id,choice,new Error(
                'OPAC пока не подтвердил заказ. Проверьте список. Повторная отправка через StudPulse ограничена на 24 часа.'),true);
            return;
        }
        lastOrder = {id,generation:current.generation};
        const message = outcome === 'existing' ? 'Книга уже есть в заказах.' : 'Заказ подтверждён в OPAC.';
        node.innerHTML = '<strong class="ntb-good">' + message + '</strong>' + button('ShowMine','Мои книги');
        card.confirmed = current;
        if (active === 'mine' && reader?.generation === current.generation) {
            reader.current = current;
            reader.currentError = null;
            paint();
        }
    }

    async function confirmOrder(checkOnly = false) {
        if (!card || card.ordering || !card.choice) return;
        const {id,choice,generation} = card;
        const signal = modalRequest.signal;
        const [branch,fund] = choice.split('-');
        if (!navigator.onLine) {
            ctx.toast('Для заказа подключитесь к интернету.',true);
            return;
        }
        card.ordering = true;
        const node = $('#ntb-stock');
        node.querySelectorAll('button,select').forEach(el => {el.disabled = true;});
        node.innerHTML = loading(checkOnly ? 'Проверяем заказы' : 'Проверяем наличие и оформляем заказ');
        try {
            let result;
            if (!checkOnly) {
                try {
                    result = await api('order',signal,{id,branch,fund,generation,confirmed:true},crypto.randomUUID());
                } catch (error) {
                    if ((error.status && error.status < 500) || error.code === 'NTB_ORDER_UNVERIFIED') throw error;
                }
            }
            if (!readyBook(id,signal)) return;
            if (!result) {
                const current = await api('reader?part=current',signal);
                if (!readyBook(id,signal)) return;
                const found = current.generation === generation &&
                    current.sections?.orders?.items.some(row => row.id === id &&
                        !/отмен[её]н|отклон[её]н|не выполнен/iu.test(row.status || ''));
                result = {outcome:found ? 'existing' : 'unknown',current};
            }
            if (!['confirmed','existing'].includes(result.outcome) || result.current?.generation !== generation) {
                showOutcome(id,choice,'unknown');
            } else showOutcome(id,choice,result.outcome,result.current);
        } catch (error) {
            if (!readyBook(id,signal)) return;
            if (['NTB_LOGIN','NTB_CONNECTION_CHANGED'].includes(error.code)) {
                status = null;
                node.innerHTML = errorBox(error, button('Order','Проверить билет',choice));
            } else if (error.code === 'NTB_STOCK' || error.status === 429) {
                node.innerHTML = errorBox(error,button('Copies','Обновить наличие'));
            } else {
                node.innerHTML = orderFallback(id,choice,error,checkOnly || error.code !== 'NTB_ORDER_UNVERIFIED');
            }
        } finally {
            if (readyBook(id,signal)) card.ordering = false;
        }
    }

    async function copies(choice = '') {
        if (!card || card.ordering || card.loadingStock) return;
        const node = $('#ntb-stock');
        const signal = modalRequest.signal;
        const {id} = card;
        const previous = card.stock;
        card.loadingStock = true;
        node.innerHTML = loading('Проверяем наличие');
        try {
            const data = await api('copies?id=' + id + '&view=stock' + (previous || choice || lastOrder?.id === id ? '&fresh=1' : ''), signal);
            if (!readyBook(id, signal) || !node.isConnected) return;
            const rows = card.stock = data.items || data;
            const time = data.checkedAt ? '<p class="ntb-note">' + (data.stale ? 'Сохранённые данные · ' : 'Проверено · ') +
                esc(checkedAt(data.checkedAt)) + '</p>' : '';
            card.stockTime = time;
            if (lastOrder?.id === id && status?.generation === lastOrder.generation) {
                node.innerHTML = time + '<p>Книга есть в заказах.</p>' + button('ShowMine','Мои книги') + funds(rows.map(row => ({...row, order:null})));
                return;
            }
            if (choice && rows.some(r => r.order && r.order.branch + '-' + r.order.fund === choice)) {
                await prepareOrder(choice);
                return;
            }
            node.innerHTML = time + (choice ? '<p>Выбранный фонд сейчас недоступен.</p>' : '') + funds(rows) +
                button('Copies','Обновить наличие');
        } catch (error) {
            if (readyBook(id, signal)) node.innerHTML = errorBox(error,button('Copies','Проверить снова')) +
                (previous ? card.stockTime + funds(previous) : '');
        } finally {
            if (readyBook(id,signal)) card.loadingStock = false;
        }
    }

    Object.assign(ctx.actions, {
        ntbTab: el => show(el.dataset.value),
        ntbConnect: () => openTicket(),
        ntbManage: manage,
        ntbReplace: () => { if (!ticketRequest && status) ctx.modal('Сменить билет',ticketPrompt(status,true)); },
        ntbDisconnect: () => disconnect(false),
        ntbForget: () => disconnect(true),
        ntbSkipTicket: () => {
            promptSkipped = true;
            ctx.closeModal();
        },
        ntbRecheck: () => {
            cancelTicket();
            ctx.closeModal();
            return show('mine', true);
        },
        ntbRetry: () => show(active, true),
        ntbRetryHours: () => hoursPending?.(),
        ntbOptions: loadOptions,
        ntbFilters: () => expandFilters($('#ntb-filters').hidden),
        ntbAdd: () => {
            const box = $('#ntb-conditions');
            if (!options || box.children.length >= 4) return;
            box.insertAdjacentHTML('beforeend', moreField(options.fields));
            if (options.fields['200_F']) box.lastElementChild.querySelector('[name="field"]').value = '200_F';
            box.lastElementChild.querySelector('input').focus();
            filters();
        },
        ntbDrop: el => {
            clearValidation();
            el.closest('.ntb-condition').remove();
            filters();
        },
        ntbReset: () => {
            clearValidation();
            $('#ntb-conditions').replaceChildren();
            for (const input of $('#ntb-filters').querySelectorAll('input,select')) {
                input.value = '';
                input.setCustomValidity('');
            }
            $('.ntb-query select').value = '200_A';
            $('.ntb-query input').placeholder = 'Введите название книги';
            selectedField = false;
            suggestIsbn();
            $('#ntb-form [name=format][value=all]').checked = true;
            $('#ntb-invalid').hidden = true;
            filters();
        },
        ntbIsbn: () => {
            const field = $('.ntb-query select');
            field.value = '010_A';
            field.dispatchEvent(new Event('change', {bubbles: true}));
            $('.ntb-query input').focus();
        },
        'form:ntbSearch': fields => { void search(queryFrom(fields)); },
        'form:ntbTicket': submitTicket,
        ntbStop: stopSearch,
        ntbRepeatSearch: () => search(retryQuery, true),
        ntbPage: el => {
            page = Number(el.dataset.value);
            renderList();
            (active === 'saved' ? target : $('#ntb-results')).scrollIntoView({block: 'start'});
        },
        ntbBook: el => open(el.dataset.value),
        ntbSave: () => {
            const {title, author, year, doc} = card.book;
            return change('save', card.id, {title, author, year, doc});
        },
        ntbDelete: el => {
            const id = el.dataset.value;
            const book = selection(id);
            if ((book?.unavailable || book?.page || Object.keys(book?.marks || {}).length || Object.keys(book?.previousDocs || {}).length)
                && !confirm('Удалить книгу вместе со всеми закладками и сохранёнными страницами?')) return;
            return change('remove', id);
        },
        ntbDocument: () => {
            if (!card.detailed || !card.book.doc || !confirm('Использовать документ из каталога? Прежние закладки останутся у старого документа.')) return;
            return change('document', card.id, {doc: card.book.doc});
        },
        ntbRetryBook: () => loadDetails(card.id, modalRequest.signal),
        ntbRetrySelection: () => loadSelection(card.id, modalRequest.signal, true),

        ntbShare: async ()=>{
            const href = direct(card.id);
            try {
                await navigator.clipboard.writeText(href);
                ctx.toast('Ссылка на карточку OPAC скопирована');
            } catch {
                if (!alive() || !card || href !== direct(card.id)) return;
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
        'form:ntbMark': (fd, form, event) => change(event.submitter?.value || 'position', card.id,
            {page: Number(fd.get('page')), label: fd.get('label'), doc: selection(card.id).doc}),
        ntbUnmark: el => change('unmark', card.id, {page: Number(el.dataset.value), doc: selection(card.id).doc}),
        ntbCopies: () => copies(),
        ntbOrder: el => prepareOrder(el.dataset.value),
        ntbConfirmOrder: () => confirmOrder(),
        ntbCheckOrder: () => confirmOrder(true),
        ntbShowMine: () => {
            const current = card?.confirmed;
            ctx.closeModal();
            return show('mine',true,current);
        },
        ntbCurrent: () => reader ? loadCurrent(request.signal) : show('mine',true),
        ntbHistory: () => reader?.error?.code === 'NTB_LOGIN' ? show('mine',true) : loadHistory(),
        ntbMoreActive: () => {
            reader.activeLimit += pageSize;
            paint();
        },
        ntbMoreHistory: () => {
            reader.limit += pageSize;
            paint();
        },
    });

    ctx.mounted = () => {
        const startTab = url.searchParams.get('tab');
        const listen = {signal: lifetime};
        $('#ntb-form').addEventListener('invalid', validation, {...listen, capture: true});
        const reload = () => {
            if (!alive()) return;
            clearPrivate();
            promptSkipped = true;
            void show(active, true);
        };
        listenConnection(reload, lifetime);
        window.addEventListener('storage', event => {
            if (event.key !== 'sp-offline-owner-v2' && event.key !== null) return;
            let same = false;
            try {
                const before = JSON.parse(event.oldValue || 'null');
                const after = JSON.parse(event.newValue || 'null');
                same = !!before && !!after && before.owner === after.owner && before.context === after.context;
            } catch { /* Unknown account state must be rechecked. */ }
            if (!same && alive()) {
                clearPrivate();
                location.reload();
            }
        }, listen);
        window.addEventListener('blur', () => { lastBlur = Date.now(); }, listen);
        window.addEventListener('focus', async () => {
            if (!lastBlur || !alive() || ticketRequest || document.hidden || refocus || mutation) return;
            lastBlur = 0;
            const epoch = privacyEpoch;
            const oldStatus = status;
            const tab = active;
            try {
                const checked = await connection();
                if (!alive() || epoch !== privacyEpoch || tab !== active) return;
                if (oldStatus && (checked.state !== oldStatus.state ||
                    (oldStatus.generation && checked.generation !== oldStatus.generation) ||
                    (oldStatus.revision && checked.revision !== oldStatus.revision))) {
                    reload();
                    return;
                }
                if (card && modalRequest) await loadSelection(card.id, modalRequest.signal, true);
                else if (active === 'saved') await show(active, true);
                else {
                    stored = null;
                    choices.clear();
                }
            } catch (error) {
                if (alive() && epoch === privacyEpoch) $('#ntb-connection').innerHTML = errorBox(error, button('Connect', 'Повторить'));
            }
        }, listen);
        window.addEventListener('pagehide', () => { if (alive()) clearPrivate(); }, listen);
        window.addEventListener('pageshow', event => { if (event.persisted) reload(); }, listen);
        document.addEventListener('visibilitychange', () => {
            if (!alive() || active !== 'mine' || ticketRequest || $('#modal')?.open) return;
            if (document.hidden) {
                refocus = true;
                lastBlur = 0;
                request?.abort();
                reader = null;
                $('#ntb-reader')?.replaceChildren();
            } else if (refocus) {
                refocus = false;
                lastBlur = 0;
                void loadMine(startRequest());
            }
        }, listen);
        void show(Object.hasOwn(tabs, startTab) ? startTab : 'catalog');
        if (active !== 'mine' && navigator.onLine) void openTicket(true);
    };
    return `<div class="ntb">${heading('НТБ МЭИ','',`<a class="btn" href="/library">${icon('chevron')} Разделы библиотеки</a>`)}
        <div class="tabs ntb-nav" role="group" aria-label="Разделы библиотеки">${Object.entries(tabs).map(([k,t])=>button('Tab',t,k,'tab')).join('')}</div>
        <div id="ntb-connection" aria-live="polite"></div>
        <div id="ntb-catalog" class="ntb-stack" hidden>
            <div id="ntb-form">${searchForm()}</div>
            <div id="ntb-search-status" class="ntb-stack" aria-live="polite"></div>
            <div id="ntb-results" class="ntb-stack" aria-live="polite"></div>
        </div><div id="ntb-pane" class="ntb-stack" hidden></div></div>`;
}

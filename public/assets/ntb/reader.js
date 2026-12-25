import {esc} from '../js/ui.js?v=116';
import {buildCycles, displayGroups, printDay} from './cycles.js?v=4';

const action = (name, text) => '<button type="button" class="btn" data-action="ntb' + name + '">' + text + '</button>';
const complete = part => ['ok','empty'].includes(part?.state);

export function mergeSnapshot(old, data) {
    if (!old || old.generation !== data.generation) return data;
    const sections = {...data.sections};
    for (const key of ['loans','orders']) {
        const next = sections[key];
        const last = old.sections[key];
        if (!complete(next) && last?.items.length && !next?.items.length) {
            sections[key] = {...last, state: 'unavailable', previous: last.previous || old.observedAt};
        }
    }
    return {...data, sections};
}

export function combinePages(pages) {
    const snapshots = [...pages.values()];
    if (!snapshots.length) return null;
    const sections = {};
    for (const key of ['loans','orders']) {
        const items = [];
        const seen = new Map();
        let skipped = 0, incomplete = false;
        for (const snapshot of snapshots) {
            const part = snapshot.sections[key];
            if (!part || !complete(part) || snapshot.unsupportedPage) incomplete = true;
            skipped += part?.skipped || 0;
            // Keep the multiplicity on a single page, suppress overlaps between pages.
            const local = new Map();
            for (const row of part?.items || []) {
                const signature = JSON.stringify(row);
                const count = (local.get(signature) || 0) + 1;
                local.set(signature, count);
                if (count > (seen.get(signature) || 0)) items.push(row);
            }
            for (const [k,v] of local) seen.set(k, Math.max(seen.get(k) || 0, v));
        }
        sections[key] = {items, skipped, state: incomplete ? 'partial' : items.length ? 'ok' : 'empty'};
    }
    return {...snapshots[0], sections};
}

const primaryDates = {
    'дата выдачи': 'issued', 'дата возврата': 'returned', 'срок возврата': 'due',
    'дата заказа': 'ordered', 'дата бронирования': 'ordered', 'дата продления': 'renewed',
    'срок бронирования': 'reservedUntil',
};

function recordFields(fields) {
    return '<dl class="ntb-record-fields">' + fields.map(([label, value]) =>
        '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>';
}

function renderRecord(cycle, visibleStatus) {
    const fields = cycle.isOrder
        ? [['Заказана', printDay(cycle.ordered)], ['Бронь до', printDay(cycle.reservedUntil)]].filter(([, date]) => date)
        : [['Выдана', printDay(cycle.issued) || '—']];
    if (!cycle.isOrder && (!cycle.active || cycle.returned)) fields.push(['Сдана', printDay(cycle.returned) || '—']);
    if (cycle.active && cycle.due) fields.push(['Вернуть до', printDay(cycle.due)]);
    if (cycle.status !== visibleStatus && (cycle.conflict || cycle.isOrder || cycle.active)) {
        fields.push(['Статус', cycle.status]);
    }

    const extra = new Map();
    const add = (label, value) => {
        if (value) extra.set(JSON.stringify([label, value]), [label, value]);
    };
    if (!cycle.isOrder) add('Заказана', printDay(cycle.ordered));
    add('Продлена', printDay(cycle.renewed));
    for (const event of cycle.events) {
        add('Место', event.place);
        for (const [label, value] of Object.entries(event.dates || {})) {
            const date = cycle[primaryDates[label]];
            if (!Object.hasOwn(primaryDates, label) || (cycle.conflict && date && !value.startsWith(printDay(date)))) add(label, value);
        }
    }
    return (fields.length ? recordFields(fields) : '') + (extra.size ? '<details class="ntb-record-more"><summary>Дополнительно</summary>' +
        recordFields([...extra.values()]) + '</details>' : '');
}

const hasCatalogRecord = item => item.source === 'default' && /^[1-9]\d{0,11}$/.test(item.id);

function bookDetails(item) {
    const records = new Set();
    for (const cycle of item.cycles) {
        const record = renderRecord(cycle, item.active ? item.status : null);
        if (record) records.add(record);
    }
    const rows = [...records].map(record => '<li>' + record + '</li>').join('');
    const about = hasCatalogRecord(item)
        ? '<button type="button" class="btn soft" data-action="ntbBook" data-value="' + item.id + '">Об издании</button>'
        : [item.author, item.year].filter(Boolean).map(esc).join(' · ');
    return (rows ? '<ul class="ntb-records">' + rows + '</ul>' : '') +
        (about ? '<div class="ntb-reader-about">' + about + '</div>' : '');
}

function book(item, highlight) {
    const marked = hasCatalogRecord(item) && item.id === highlight;
    const deadline = item.isOrder ? item.reservedUntil : item.due;
    const hint = item.active && deadline && !item.conflict
        ? '<small>' + (item.isOrder ? 'Бронь до ' : 'Вернуть до ') + printDay(deadline) + '</small>' : '';
    return '<details class="ntb-cycle" data-cycle="' + esc(item.key) + '"' + (marked ? ' data-highlight' : '') +
        '><summary><span class="ntb-cycle-title">' + esc(item.title) + '</span>' +
        (item.active ? '<span class="ntb-cycle-status' + (item.conflict || item.late ? ' ntb-late' : '') + '">' +
            esc(item.status) + hint + '</span>' : '') + '</summary><div class="ntb-cycle-body"></div></details>';
}

function block(state, past, items, highlight) {
    const source = past ? state.archive : state.current;
    const error = past ? state.error : state.currentError;
    const pending = past ? state.pending : state.refreshing;
    const retry = past ? 'History' : 'Current';
    const limit = past ? state.limit : state.activeLimit;
    const sections = Object.values(source?.sections || {});
    const skipped = sections.reduce((n,part) => n + (part.skipped || 0), 0);
    const partial = sections.some(part => !complete(part));
    const message = error?.message || (partial ? (skipped ? 'Пропущено строк в OPAC · ' + skipped :
        'Часть записей OPAC недоступна. Ниже показаны доступные сведения.') : '');
    const observed = sections.find(s => s.previous)?.previous || source?.observedAt;
    const stamp = observed && (message || pending) ? '<small>Последняя проверка · ' +
        esc(new Date(observed).toLocaleString('ru-RU')) + '</small>' : '';
    const heading = past ? 'История' : 'Выдачи и заказы';
    const empty = past ? 'В истории пока нет книг.' : 'Сейчас нет выданных книг и заказов.';
    return '<section class="card ntb-' + (past ? 'archive' : 'current') + '" aria-live="polite" aria-busy="' + !!pending + '">' +
        '<div class="ntb-line ntb-reader-head"><h3>' + heading + (items.length ? ' <span class="ntb-badge">' + items.length + '</span>' : '') + '</h3>' +
        (pending ? '<small role="status">Загрузка…</small>' : action(retry, message ? 'Повторить' : 'Обновить')) + '</div>' +
        (message ? '<p role="alert">' + esc(message) + '</p>' : '') + stamp +
        (source && !items.length && !message && !pending ? '<p class="ntb-note">' + empty + '</p>' : '') +
        (items.length ? '<div class="ntb-reader-list">' +
            items.slice(0, limit).map(item => book(item, highlight)).join('') + '</div>' : '') +
        (items.length > limit ? action(past ? 'MoreHistory' : 'MoreActive','Показать ещё') : '') + '</section>';
}

export function paintReader(node, state, highlight, focus = false) {
    const opened = new Map([...node.querySelectorAll('[data-cycle][open]')].map(el =>
        [el.dataset.cycle, [...el.querySelectorAll('.ntb-record-more')].map(extra => extra.open)]));
    const previous = node.contains(document.activeElement) ? document.activeElement : null;
    const selected = previous?.closest('[data-cycle]')?.dataset.cycle;
    const cycles = displayGroups(buildCycles(state.current, state.archive));
    state.books = new Map(cycles.filter(c => c.id).map(c => [c.id, c]));
    const header = '<h2>Мои книги</h2>' +
        (state.current?.debt ? '<strong class="ntb-late">Задолженность · ' + esc(state.current.debt) + '</strong>' : '');
    if (!node.querySelector('.ntb-reader-summary')) node.innerHTML = '<div class="ntb-reader-summary"></div><div></div><div></div>';
    const parts = [header, block(state,false,cycles.filter(c=>c.active),highlight), block(state,true,cycles.filter(c=>!c.active),highlight)];
    for (let i=0; i<parts.length; i++) {
        const target = node.children[i];
        if (target.lastContent === parts[i]) continue;
        target.innerHTML = parts[i];
        target.lastContent = parts[i];
    }
    const groups = new Map(cycles.map(group => [group.key, group]));
    for (const item of node.querySelectorAll('[data-cycle]')) {
        const key = item.dataset.cycle;
        const extraStates = opened.get(key);
        const populate = () => {
            if (!item.open) return;
            const body = item.querySelector('.ntb-cycle-body');
            const content = bookDetails(groups.get(key));
            if (body.lastContent === content) return;
            body.innerHTML = content;
            body.lastContent = content;
            body.querySelectorAll('.ntb-record-more').forEach((extra, index) => {
                extra.open = extraStates?.[index] === true;
            });
        };
        item.ontoggle = populate;
        item.open = opened.has(key);
        populate();
        if (!previous?.isConnected && selected === key) {
            const target = previous.dataset.action === 'ntbBook' ? item.querySelector('[data-action="ntbBook"]') : null;
            (target || item.querySelector('summary')).focus({preventScroll:true});
        }
    }
    if (previous && !previous.isConnected && !selected) {
        [...node.querySelectorAll('[data-action]')].find(el => el.dataset.action === previous.dataset.action &&
            el.dataset.value === previous.dataset.value)?.focus({preventScroll:true});
    }
    if (focus && highlight) node.querySelector('[data-highlight] > summary')?.focus();
}

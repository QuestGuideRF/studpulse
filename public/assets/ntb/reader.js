import {esc} from '../js/ui.js?v=116';
import {buildCycles, displayGroups, printDay} from './cycles.js?v=2';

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
        let skipped = 0, invalidDates = 0, incomplete = false;
        for (const snapshot of snapshots) {
            const part = snapshot.sections[key];
            if (!part || !complete(part) || snapshot.unsupportedPage) incomplete = true;
            skipped += part?.skipped || 0;
            invalidDates += part?.invalidDates || 0;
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
        sections[key] = {items, skipped, invalidDates, state: incomplete ? 'partial' : items.length ? 'ok' : 'empty'};
    }
    return {...snapshots[0], sections};
}

function dates(cycle) {
    return [['Заказ',cycle.ordered],['Выдача',cycle.issued],['Продление',cycle.renewed],
        ['Возврат',cycle.returned],['Вернуть до',cycle.active && cycle.due]]
        .filter(([,date]) => date).map(([label,date]) => label + ' ' + printDay(date)).join(' · ');
}

function renderCycle(cycle) {
    const notes = new Set();
    const known = dates(cycle);
    for (const event of cycle.events) {
        if (event.place) notes.add(event.place);
        if (event.status && event.status !== cycle.status) notes.add(event.status);
        for (const [name,value] of Object.entries(event.dates || {})) {
            if (!known.includes(value)) notes.add(name + ' ' + value);
        }
    }
    return '<li><b>' + esc(cycle.status) + '</b> ' + esc([known, ...notes].filter(Boolean).join(' · ')) + '</li>';
}

function book(item, highlight) {
    const valid = item.source === 'default' && /^[1-9]\d{0,11}$/.test(item.id);
    const info = [item.author, item.year].filter(Boolean).join(' · ');
    const title = '<span class="ntb-cycle-title">' + esc(item.title) + '</span>';
    const status = item.conflict || item.late ? 'ntb-late' : item.active ? 'ntb-good' : '';
    const count = item.cycles.length;
    const summary = title + (info ? '<small>' + esc(info) + '</small>' : '') +
        '<span class="ntb-line"><span class="ntb-badge ' + status + '">' + esc(item.status) + '</span>' +
        '<small>' + esc(dates(item)) + '</small></span>';
    const main = valid ? '<button type="button" class="ntb-title" data-action="ntbBook" data-value="' +
        item.id + '">' + summary + '</button>' : summary;
    return '<article class="ntb-cycle"' + (valid && item.id === highlight ? ' data-highlight' : '') + '>' +
        main + '<details data-cycle="' + esc(item.key) + '"><summary>' + (count > 1 ? 'Записи · ' + count : 'Подробнее') +
        '</summary><p>' + esc(item.title) + '</p><ul></ul></details></article>';
}

function block(state, past, items, highlight) {
    const source = past ? state.archive : state.current;
    const error = past ? state.error : state.currentError;
    const pending = past ? state.pending : state.refreshing;
    const retry = past ? 'History' : 'Current';
    const limit = past ? state.limit : state.activeLimit;
    const sections = Object.values(source?.sections || {});
    const skipped = sections.reduce((n,part) => n + (part.skipped || 0), 0);
    const invalid = sections.some(part => part.invalidDates);
    const partial = sections.some(part => !complete(part));
    const message = error?.message || (partial ? (skipped ? 'Пропущено строк в OPAC · ' + skipped :
        'Часть записей OPAC недоступна. Ниже показаны доступные сведения.') : '');
    const observed = sections.find(s => s.previous)?.previous || source?.observedAt;
    const stamp = observed && (message || pending) ? '<small>Последняя проверка · ' +
        esc(new Date(observed).toLocaleString('ru-RU')) + '</small>' : '';
    const heading = past ? 'История' : 'Активные книги';
    const empty = past ? 'В истории пока нет книг.' : 'Сейчас нет выданных книг и заказов.';
    return '<section class="card ntb-' + (past ? 'archive' : 'current') + '" aria-live="polite" aria-busy="' + !!pending + '">' +
        '<div class="ntb-line ntb-reader-head"><h3>' + heading + '</h3>' +
        (pending ? '<small role="status">Загрузка…</small>' : action(retry, message ? 'Повторить' : 'Обновить')) + '</div>' +
        (message ? '<p role="alert">' + esc(message) + '</p>' : '') + stamp +
        (invalid ? '<small>Часть дат OPAC не удалось прочитать.</small>' : '') +
        (source && !items.length && !message && !pending ? '<p class="ntb-note">' + empty + '</p>' : '') +
        items.slice(0, limit).map(item => book(item, highlight)).join('') +
        (items.length > limit ? action(past ? 'MoreHistory' : 'MoreActive','Показать ещё') : '') + '</section>';
}

export function paintReader(node, state, highlight, focus = false) {
    const opened = new Set([...node.querySelectorAll('details[open]')].map(el => el.dataset.cycle));
    const previous = node.contains(document.activeElement) ? document.activeElement : null;
    const selected = previous?.closest('[data-cycle]')?.dataset.cycle;
    const cycles = displayGroups(buildCycles(state.current, state.archive));
    state.books = new Map(cycles.filter(c => c.id).map(c => [c.id, c]));
    const header = '<div class="ntb-line ntb-reader-head"><h2>Мои книги</h2>' + action('Manage','Читательский билет') + '</div>' +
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
        const populate = () => {
            if (!item.open) return;
            const list = item.querySelector('ul');
            if (!list.childElementCount) list.innerHTML = groups.get(item.dataset.cycle).cycles.map(renderCycle).join('');
        };
        item.ontoggle = populate;
        item.open = opened.has(item.dataset.cycle);
        populate();
        if (selected === item.dataset.cycle) item.querySelector('summary').focus({preventScroll:true});
    }
    if (previous && !previous.isConnected && !selected) {
        [...node.querySelectorAll('[data-action]')].find(el => el.dataset.action === previous.dataset.action &&
            el.dataset.value === previous.dataset.value)?.focus({preventScroll:true});
    }
    if (focus && highlight) node.querySelector('[data-highlight] button')?.focus();
}

import {esc} from '../js/ui.js?v=116';
import {buildCycles, displayGroups, printDay} from './cycles.js?v=1';

const names = {loans: 'выдачи', orders: 'заказы'};
const eventLabels = {
    currentLoan: 'Текущая выдача', pastLoan: 'История выдачи',
    currentOrder: 'Текущий заказ', pastOrder: 'История заказа',
};
const manage = '<a class="btn" target="_self" href="/ntb/connect">Управление билетом</a>';

function action(name, text) {
    return `<button type="button" class="btn" data-action="ntb${name}">${text}</button>`;
}

function sections(data) {
    return Object.entries(data?.sections || {}).filter(([, part]) => !['ok', 'empty'].includes(part.state));
}

function sectionNote(data, retry) {
    const failed = sections(data);
    if (!failed.length) return '';
    const labels = failed.map(([key]) => names[key] || 'данные').join(', ');
    return `<div class="ntb-line" role="status"><span>Не удалось полностью проверить ${esc(labels)}.</span>
        ${action(retry, 'Повторить')}</div>`;
}

function details(row) {
    const fields = [row.year, row.type, row.status, row.place];
    if (row.isOrder) {
        for (const [label, value] of Object.entries(row.dates || {})) {
            fields.push(label + ' · ' + value);
        }
    } else {
        if (row.issuedAt) fields.push('Получена ' + printDay(row.issuedAt));
        if (row.returnedAt) fields.push('Сдана ' + printDay(row.returnedAt));
        if (row.dueAt) fields.push('Срок возврата ' + printDay(row.dueAt));
    }
    const lines = fields.filter(Boolean).map(esc);
    return `<li><strong>${eventLabels[row.kind]}</strong>${lines.length ? ' · ' + lines.join(' · ') : ''}</li>`;
}

function renderCycle(item, highlight) {
    const status = item.conflict ? 'ntb-late' : item.late ? 'ntb-late' : item.active ? 'ntb-good' : '';
    const book = item.source === 'default' && /^[1-9]\d{0,11}$/.test(item.id);
    return `<article class="ntb-cycle"${book && item.id === highlight ? ' data-highlight' : ''}>
        <details data-cycle="${esc(item.key)}">
            <summary>
                <span class="ntb-cycle-title">${esc(item.title)}${item.author ? ' <small>— ' + esc(item.author) + '</small>' : ''}</span>
                <span class="ntb-badge ${status}">${esc(item.status)}</span>
                ${item.grouped ? '<small>Несколько записей · ' + item.events.length + '</small>' : ''}
                ${item.active && item.place ? '<small>' + esc(item.place) + '</small>' : ''}
            </summary>
            ${item.grouped ? '<p class="ntb-note">У этих записей нет общего номера операции. Ниже показана каждая из них.</p>' : ''}
            <ul>${item.events.map(details).join('')}</ul>
            ${book ? `<button class="btn" type="button" data-action="ntbBook" data-value="${esc(item.id)}">Карточка книги</button>` : ''}
        </details>
    </article>`;
}

function cycleList(items, highlight) {
    return items.map(item => renderCycle(item, highlight)).join('');
}

function historyBody(state, past, highlight) {
    const {archive, pending, error, limit} = state;
    const message = error ? `<div role="alert" class="ntb-line">${esc(error.message)} ${action('History', 'Повторить')}</div>` : '';
    const wait = pending ? '<p class="ntb-note" role="status">Загружаем историю…</p>' : '';
    if (!archive && !message && !wait) return action('History', 'Показать историю');
    if (!archive) return message + wait;
    const more = past.length > limit ? action('MoreHistory', 'Показать ещё') : '';
    const note = pending || error ? '' : sectionNote(archive, 'History') || action('History', 'Обновить историю');
    const empty = !past.length && !sections(archive).length ? '<p class="ntb-note">В истории пока нет книг.</p>' : '';
    const timestamp = (pending || error) && archive.observedAt
        ? `<p class="ntb-note">Последняя проверка · ${esc(new Date(archive.observedAt).toLocaleString('ru-RU'))}</p>` : '';
    return message + wait + timestamp + note + empty + cycleList(past.slice(0, limit), highlight) + more;
}

export function paintReader(node, state, highlight, focus = false) {
    const {current, archive} = state;
    const opened = new Set([...node.querySelectorAll('details[open]')].map(el => el.dataset.cycle));
    const selected = document.activeElement?.closest('[data-cycle]')?.dataset.cycle;
    const oldFocus = node.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    const cycles = displayGroups(buildCycles(current, archive));
    const active = cycles.filter(item => item.active);
    const past = cycles.filter(item => !item.active);
    const empty = !active.length && !sections(current).length ? '<p class="ntb-note">Сейчас нет выданных книг и заказов.</p>' : '';
    const refresh = state.refreshing ? '<p role="status">Обновляем книги…</p>' : '';
    const failure = state.currentError ? `<div class="ntb-line" role="alert">${esc(state.currentError.message)}
        ${action('Current', 'Повторить')}</div>` : '';
    const note = state.refreshing || failure ? '' : sectionNote(current, 'Current') || action('Current', 'Обновить');
    const conflict = cycles.some(item => item.conflict)
        ? `<div class="ntb-line">Сведения в кабинете и истории расходятся. ${action('Reconcile', 'Обновить данные')}</div>` : '';
    node.innerHTML = `<div class="ntb-line ntb-reader-head"><h2>Мои книги</h2>${manage}</div>
        ${current.debt ? '<strong class="ntb-late">Задолженность · ' + esc(current.debt) + '</strong>' : ''}
        ${conflict}
        <section class="card ntb-current" aria-live="polite" aria-busy="${!!state.refreshing}">
            <h3>Выдачи и заказы</h3>${refresh}${failure}${note}${empty}${cycleList(active, highlight)}
        </section>
        <section class="card ntb-archive" aria-live="polite" aria-busy="${!!state.pending}">
            <h3>История</h3>${historyBody(state, past, highlight)}
        </section>`;
    for (const details of node.querySelectorAll('[data-cycle]')) {
        if (opened.has(details.dataset.cycle)) details.open = true;
        if (selected === details.dataset.cycle) details.querySelector('summary').focus({preventScroll: true});
    }
    if (!selected && oldFocus) {
        const previous = [...node.querySelectorAll('[data-action]')].find(el => el.dataset.action === oldFocus);
        if (previous) previous.focus({preventScroll: true});
        else {
            const heading = node.querySelector('.ntb-archive h3');
            heading.tabIndex = -1;
            heading.focus({preventScroll: true});
        }
    }
    if (focus && highlight) {
        const matching = node.querySelectorAll('[data-highlight]');
        if (matching.length === 1) matching[0].querySelector('summary').focus();
        if (matching.length > 1) matching[0].closest('section').scrollIntoView({block: 'nearest'});
    }
}

import {icon} from '../js/icons.js?v=115';
import {heading} from '../js/ui.js?v=116';

function choice(section, symbol, title, note) {
    return `<a class="card ntb-choice" href="/library?section=${section}"
        aria-labelledby="library-title-${section}" aria-describedby="library-note-${section}">
        <span class="icon-box">${icon(symbol)}</span>
        <span class="list-item-main">
            <strong id="library-title-${section}">${title}</strong>
            <span class="ntb-note" id="library-note-${section}">${note}</span>
        </span>
        ${icon('chevron')}
    </a>`;
}

export function renderPage() {
    return `<div class="ntb">
        ${heading('Библиотека')}
        <nav class="ntb-grid" aria-label="Разделы библиотеки">
            ${choice('materials', 'folder', 'Материалы группы', 'Учебные файлы и общие папки')}
            ${choice('ntb', 'book', 'НТБ МЭИ', 'Каталог, выдачи и избранное')}
        </nav>
    </div>`;
}

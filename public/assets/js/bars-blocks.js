import {empty, esc} from "./ui.js?v=113";

function weeklyTable(rows) {
    const numeric = cell => /^\d{1,2}$/.test(cell.text);
    const weeks = rows.findIndex(row => row.filter(numeric).length >= 6 && row.every(cell => cell.header || numeric(cell)));
    if (weeks < 1) return "";
    const columns = rows[0].reduce((count, cell) => count + Number(cell.colspan || 1), 0);
    if (columns < 8) return "";

    const subject = text => text.replace(/\s*получить оценку ПА\s*$/iu, "").trim();
    const renderRow = (row, index) => `<tr>${row.map((cell, column) => {
        const first = column === 0 && index !== weeks && Number(cell.colspan) === 1 && cell.text.trim();
        const tag = index <= weeks || first ? "th" : "td";
        const scope = tag === "th" ? ` scope="${index <= weeks ? "col" : "row"}"` : "";
        return `<${tag}${scope}${first ? ' class="summary-subject"' : ""} colspan="${Number(cell.colspan)||1}" rowspan="${Number(cell.rowspan)||1}">${esc(first ? subject(cell.text) : cell.text)}</${tag}>`;
    }).join("")}</tr>`;
    const head = rows.slice(0, weeks + 1).map(renderRow).join("");
    const body = rows.slice(weeks + 1).map((row, index) => {
        const filled = row.filter(cell => cell.text.trim());
        const next = rows[weeks + 2 + index]?.[0]?.text;
        if (filled.length === 1 && Number(filled[0].colspan) > 1 && next && subject(filled[0].text) === subject(next)) return "";
        return renderRow(row, weeks + 1 + index);
    }).join("");
    return `<div class="table-wrap summary-scroll" tabindex="0" role="region" aria-label="Оценки по неделям"><table class="data-table bars-table summary-table"><colgroup><col class="summary-subject-col"><col span="${columns - 1}"></colgroup><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

export function renderBarsBlocks(data, title, renderTable = weeklyTable) {
    const blocks = data.details?.blocks || [];
    if (!blocks.length) return `<section class="card">${empty("Записей пока нет", "", "file")}</section>`;
    const html = blocks.map(block => {
        if (block.kind === "heading") return `<h3>${esc(block.text)}</h3>`;
        if (block.kind === "text") return `<p>${esc(block.text)}</p>`;
        if (block.kind !== "table") return "";
        const summary = renderTable(block.rows);
        if (summary) return summary;
        const body = block.rows.map(row => `<tr>${row.map(cell => {
            const tag = cell.header ? "th" : "td";
            const css = cell.text.length > 24 && Number(cell.colspan) === 1 ? ' class="bars-cell-long"' : "";
            return `<${tag}${css} colspan="${Number(cell.colspan)||1}" rowspan="${Number(cell.rowspan)||1}">${esc(cell.text)}</${tag}>`;
        }).join("")}</tr>`).join("");
        return `<div class="table-wrap" tabindex="0" role="region" aria-label="${esc(title)}"><table class="data-table bars-table"><tbody>${body}</tbody></table></div>`;
    }).join("");
    return `<section class="card card-pad bars-content">${html}</section>`;
}

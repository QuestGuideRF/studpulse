// Keys for loans, copies and orders must come from a verified source adapter.
// Existing OPAC HTML often identifies only the publication.
export function calendarDay(value) {
    if (!value) return null;
    const local = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(value);
    const iso = local ? local[3] + '-' + local[2] + '-' + local[1] : value;
    if (!/^\d{4}-\d\d-\d\d$/.test(iso)) return null;
    const date = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

export function printDay(iso) {
    return iso ? iso.split('-').reverse().join('.') : '';
}

function normalize(row, kind, ordinal) {
    const isOrder = kind.endsWith('Order');
    const active = kind.startsWith('current');
    return {
        ...row, kind, active, isOrder, ordinal,
        source: row.source || 'default',
        id: row.noticeId || row.id || null,
        operation: (isOrder ? row.orderKey : row.loanKey) || null,
        issuedAt: isOrder ? null : calendarDay(row.issuedAt || row.issued),
        dueAt: isOrder || !active ? null : calendarDay(row.dueAt || row.due),
        returnedAt: isOrder || active ? null : calendarDay(row.returnedAt || row.returned),
        eventDate: calendarDay(row.eventDate),
    };
}

function inconsistent(rows, key) {
    return new Set(rows.map(row => row[key]).filter(Boolean)).size > 1;
}

function incompatible(rows) {
    if (['id', 'copyKey', 'source'].some(key => inconsistent(rows, key))) return true;
    const loans = rows.filter(row => !row.isOrder);
    return ['loanKey', 'issuedAt', 'issuedInstant', 'returnedAt', 'orderRef'].some(key => inconsistent(loans, key));
}

function lastKnown(rows, key) {
    const values = rows.map(row => row[key]).filter(Boolean);
    return values.sort().at(-1) || null;
}

function summary(group, today) {
    const rows = group.events;
    const loans = rows.filter(row => !row.isOrder);
    const relevant = loans.length ? loans : rows;
    const current = relevant.filter(row => row.active);
    const main = current[0] || relevant[0];
    const issued = lastKnown(loans, 'issuedAt');
    const returned = lastKnown(loans, 'returnedAt');
    const due = lastKnown(current, 'dueAt');
    const last = lastKnown(relevant, 'eventDate') || returned || issued;
    let active = current.length > 0;
    let status;
    let late = false;
    let conflict = group.conflict || (issued && returned && returned < issued)
        || (issued && due && due < issued) || inconsistent(current, 'dueAt');
    if (returned && active) {
        const observed = current.map(row => row.eventDate);
        if (observed.every(day => day && day < returned)) active = false;
        else conflict = true;
    }
    if (conflict) {
        status = 'Данные расходятся';
    } else if (returned) {
        status = 'Сдана';
    } else if (!loans.length) {
        // Keep unknown OPAC labels as supplied. Never derive order state from dates.
        const terminal = ['Заказ отменён', 'Заказ отклонён'];
        if (!active && !main.status) status = 'В истории заказов';
        else status = main.status || 'Заказана';
        if (terminal.includes(status)) active = false;
    } else if (!active) {
        status = 'Выдавалась';
    } else {
        late = !!(today && due && due < today);
        status = late ? 'Просрочена' : 'Получена';
        if (due) status += due === today ? ' · вернуть сегодня' : ' · до ' + printDay(due);
    }
    return {
        ...group, active, status, late, due, last, conflict: !!conflict,
        id: main.id || rows.find(row => row.id)?.id || null, source: main.source,
        title: main.title, author: main.author, place: main.place, isOrder: main.isOrder,
    };
}

function collect(snapshot, prefix) {
    return ['loans', 'orders'].flatMap(name => {
        const part = snapshot?.sections?.[name] ?? snapshot?.sections?.[prefix + (name === 'loans' ? 'Loans' : 'Orders')];
        const rows = part ? part.items : snapshot?.[name];
        const kind = prefix + (name === 'loans' ? 'Loan' : 'Order');
        return Array.isArray(rows) ? rows.map((row, index) => normalize(row, kind, index)) : [];
    });
}

function addIndex(index, key, value) {
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(value);
}

function eventSignature(row) {
    return JSON.stringify([row.kind, row.id, row.operation, row.copyKey, row.issuedAt,
        row.dueAt, row.returnedAt, row.eventDate, row.status, row.orderRef]);
}

function operationGroups(rows) {
    const groups = new Map();
    const seen = new Map();
    for (const row of rows) {
        const base = [row.source, row.isOrder ? 'order' : 'loan'];
        const key = JSON.stringify(row.operation ? [...base, row.operation] : [...base, row.kind, row.ordinal]);
        if (row.eventKey) {
            const event = JSON.stringify([...base, row.eventKey]);
            const previous = seen.get(event);
            if (previous && eventSignature(previous.row) === eventSignature(row)) continue;
            if (previous) {
                groups.get(previous.key).conflict = true;
                row.conflict = true;
            }
            seen.set(event, {key, row});
        }
        if (!groups.has(key)) groups.set(key, {key, events: [], conflict: false});
        const group = groups.get(key);
        group.events.push(row);
        if (row.conflict) group.conflict = true;
    }
    for (const group of groups.values()) {
        if (incompatible(group.events)) group.conflict = true;
    }
    return groups;
}

function joinCopies(groups) {
    const candidates = new Map();
    for (const group of groups.values()) {
        const row = group.events[0];
        if (row.isOrder || group.conflict || !row.id || !row.copyKey || !row.issuedInstant) continue;
        // A date alone cannot distinguish a return and a new loan on the same day.
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(row.issuedInstant)
            || !Number.isFinite(Date.parse(row.issuedInstant))) continue;
        const key = JSON.stringify([row.source, row.id, row.copyKey, row.issuedInstant]);
        addIndex(candidates, key, group);
    }
    for (const pair of candidates.values()) {
        if (pair.length !== 2) continue;
        const [first, second] = pair;
        if (first.events[0].active === second.events[0].active || incompatible([...first.events, ...second.events])) continue;
        const [keep, drop] = second.events[0].operation ? [second, first] : pair;
        keep.events.push(...drop.events);
        groups.delete(drop.key);
    }
}

function joinOrders(groups) {
    const orders = new Map();
    const references = new Map();
    for (const group of groups.values()) {
        if (group.conflict) continue;
        const row = group.events[0];
        const reference = row.isOrder ? row.orderKey : group.events.find(item => item.orderRef)?.orderRef;
        if (!reference) continue;
        const key = JSON.stringify([row.source, reference]);
        if (row.isOrder) orders.set(key, group);
        else addIndex(references, key, group);
    }
    for (const [key, linked] of references) {
        const order = orders.get(key);
        if (!order || linked.length !== 1) continue;
        const [loan] = linked;
        if (incompatible([...order.events, ...loan.events])) continue;
        if (order.events.some(row => ['Заказ отменён', 'Заказ отклонён'].includes(row.status))) {
            order.conflict = loan.conflict = true;
            continue;
        }
        loan.events.unshift(...order.events);
        groups.delete(order.key);
    }
}

export function buildCycles(current, history, asOfMoscow = current?.today) {
    if (!current) return [];
    if (history && (current.generation !== history.generation || current.owner !== history.owner)) {
        throw new Error('Подключение библиотеки изменилось.');
    }
    const rows = [...collect(current, 'current'), ...collect(history, 'past')];
    const groups = operationGroups(rows);
    joinCopies(groups);
    joinOrders(groups);
    const today = calendarDay(asOfMoscow);
    return Array.from(groups.values(), group => summary(group, today)).sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        if (a.active) {
            if (a.late !== b.late) return a.late ? -1 : 1;
            const order = (a.due || '9999-12-31').localeCompare(b.due || '9999-12-31');
            if (order) return order;
        }
        return (b.last || '').localeCompare(a.last || '') || a.key.localeCompare(b.key);
    });
}

// A collapsed group keeps every unidentified source row available for inspection.
export function displayGroups(cycles) {
    const anonymous = new Map();
    const visible = [];
    for (const item of cycles) {
        const row = item.events[0];
        if (!item.id || item.conflict || row.operation || row.copyKey || row.eventKey || item.events.length > 1) {
            visible.push(item);
            continue;
        }
        const key = JSON.stringify([item.source, item.id, row.kind, item.title, item.author,
            item.status, item.place, row.issuedAt, row.returnedAt, row.dueAt]);
        if (anonymous.has(key)) {
            const group = anonymous.get(key);
            group.events.push(...item.events);
            group.grouped = true;
        } else {
            const group = {...item, events: [...item.events]};
            anonymous.set(key, group);
            visible.push(group);
        }
    }
    return visible;
}

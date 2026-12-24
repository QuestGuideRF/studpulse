const failure = 'Не удалось сохранить подключение к каталогу МЭИ. Проверьте его состояние перед повтором.';
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('studpulse-ntb-connection') : null;

export function listenConnection(listener, signal) {
    channel?.addEventListener('message', listener, {signal});
}

export function reportConnectionChange() {
    channel?.postMessage('changed');
}

export function connectionError(error) {
    return error.correlationId ? error.message + ' · Код: ' + error.correlationId : error.message;
}

export async function submitConnection(form, fields, signal) {
    const body = new URLSearchParams(fields);
    const password = form?.elements.namedItem('opacPassword');
    if (password) password.value = '';
    let response, result;
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timeout = setTimeout(abort, 21000);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, {once: true});
    try {
        response = await fetch('/ntb/connect', {
            method: 'POST',
            mode: 'same-origin',
            credentials: 'same-origin',
            referrerPolicy: 'same-origin',
            redirect: 'error',
            cache: 'no-store',
            headers: {Accept: 'application/json'},
            body,
            signal: controller.signal,
        });
        result = await response.json();
    } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error(failure);
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        body.delete('opacPassword');
        body.delete('ticket');
    }

    if (!response.ok || typeof result?.data?.connected !== 'boolean') {
        const code = result?.error?.code;
        if (code === 'NTB_OPAC_CREDENTIALS' && password && form.isConnected) {
            const field = password.closest('label');
            if (field) field.hidden = false;
            password.disabled = false;
            password.required = true;
            password.focus();
        }
        const message = code === 'ORIGIN'
            ? 'Не удалось подтвердить адрес StudPulse. Обновите страницу библиотеки и попробуйте ещё раз.'
            : result?.error?.message;
        const id = result?.error?.correlationId || result?.meta?.correlationId || response.headers.get('X-Request-ID');
        throw Object.assign(new Error(message || failure), {
            code, status: response.status, correlationId: typeof id === 'string' && /^[a-z0-9-]{1,64}$/i.test(id) ? id : null,
        });
    }

    if (form?.elements.namedItem('ticket')) form.elements.namedItem('ticket').value = '';
    reportConnectionChange();
    return result.data;
}

const forms = document.querySelectorAll('form[data-ntb-connect]');
if (forms.length) {
    const message = document.getElementById('ntb-connect-error');
    let waiting = false;
    for (const form of forms) {
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (waiting) return;
            waiting = true;
            const fields = new FormData(form, event.submitter);
            const buttons = [...document.querySelectorAll('form[data-ntb-connect] button[type="submit"]')];
            for (const button of buttons) button.disabled = true;
            message.hidden = true;
            try {
                const result = await submitConnection(form, fields);
                const next = new URL('/library?section=ntb&tab=mine', location.origin);
                if (!result.connected) next.searchParams.set('skip-ticket', '1');
                location.replace(next);
            } catch (error) {
                message.textContent = connectionError(error);
                message.hidden = false;
                if (!error.status || error.code === 'NTB_CONNECTION_CHANGED' || error.code === 'NTB_CARD_UNAVAILABLE') {
                    const reload = document.createElement('a');
                    reload.textContent = 'Обновить состояние';
                    reload.href = '/ntb/connect';
                    message.append(' ', reload);
                }
            } finally {
                fields.delete('opacPassword');
                fields.delete('ticket');
                for (const button of buttons) button.disabled = false;
                waiting = false;
            }
        });
    }
}

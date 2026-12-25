const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('studpulse-ntb-connection') : null;

export function listenConnection(listener, signal) {
    channel?.addEventListener('message', listener, {signal});
}

function reportConnectionChange() {
    channel?.postMessage('changed');
}

export function connectionError(error) {
    return error.correlationId ? error.message + ' · Код: ' + error.correlationId : error.message;
}

export async function submitConnection(api, form, fields, signal) {
    const body = fields instanceof FormData ? Object.fromEntries(fields) : fields;
    const password = form?.elements?.namedItem('opacPassword');
    if (password) password.value = '';
    try {
        const result = await api('ticket', signal, body);
        if (result?.connected !== true) throw new Error('Проверьте состояние билета.');
        if (form?.elements?.namedItem('ticket')) form.elements.namedItem('ticket').value = '';
        reportConnectionChange();
        return result;
    } catch (error) {
        if (error.code === 'NTB_TICKET_INVALID' && form?.isConnected) {
            const ticket = form.elements.namedItem('ticket');
            ticket?.focus();
            ticket?.select();
            if (password) {
                password.closest('label').hidden = false;
                password.disabled = false;
            }
        } else if (error.code === 'NTB_OPAC_CREDENTIALS' && password && form.isConnected) {
            password.closest('label').hidden = false;
            password.disabled = false;
            password.required = true;
            password.focus();
        }
        throw error;
    } finally {
        delete body.opacPassword;
        delete body.ticket;
    }
}

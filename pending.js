import { store } from './state.js';
import { escapeHtml } from './utils.js';
import { t } from './i18n.js';

export function pendingItemIcon(type) {
    switch (type) {
        case 'food': return 'fa-utensils';
        case 'consumable': return 'fa-flask';
        case 'weapon': return 'fa-khanda';
        case 'armor': return 'fa-shield-halved';
        case 'clothing': return 'fa-shirt';
        case 'material': return 'fa-gem';
        default: return 'fa-box-open';
    }
}

export function formatPendingTokens(list) {
    return (list || []).map(p => p.kind === 'roll'
        ? `*Uses: ${p.name}* [RPG_ITEM_ROLL:${p.id}]`
        : `*${t('use_verb', { name: p.name })}${p.extra ? ` (${p.extra})` : ''}*`
    ).join(' ');
}

export function renderPendingBar() {
    const form = document.getElementById('send_form');
    let bar = document.getElementById('rpg-pending-bar');
    if (form && !bar) {
        bar = document.createElement('div');
        bar.id = 'rpg-pending-bar';
        bar.className = 'rpg-pending-bar';
        bar.setAttribute('aria-live', 'polite');
        bar.hidden = true;
        const anchor = document.getElementById('nonQRFormItems');
        form.insertBefore(bar, anchor || null);
        bar.addEventListener('click', (e) => {
            const btn = e.target.closest('.rpg-pending-x');
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();
            const chip = btn.closest('.rpg-pending-chip');
            if (chip) removePendingByKey(chip.dataset.key);
        });
    }
    if (bar) {
        if (!store.pendingItems.length) {
            bar.innerHTML = '';
            bar.hidden = true;
        } else {
            bar.innerHTML = store.pendingItems.map(p => {
                const icon = pendingItemIcon(p.type);
                const tip = p.kind === 'roll' && typeof p.chance === 'number'
                    ? `${p.name} (${t('item_success', { chance: p.chance })})`
                    : p.name;
                return `<span class="rpg-pending-chip rpg-pkind-${escapeHtml(p.type || 'misc')}" data-key="${escapeHtml(p.key)}" title="${escapeHtml(tip)}"><i class="fa-solid ${icon}" aria-hidden="true"></i><span class="rpg-pending-name">${escapeHtml(p.name)}</span><button type="button" class="rpg-pending-x" title="${escapeHtml(t('pending_remove'))}" aria-label="${escapeHtml(t('pending_remove'))}: ${escapeHtml(p.name)}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></span>`;
            }).join('');
            bar.hidden = false;
        }
    }
    window.dispatchEvent(new CustomEvent('rpg:pending-items'));
}

export function removePendingByKey(key) {
    const prev = store.pendingItems.length;
    store.pendingItems = store.pendingItems.filter(p => p.key !== key);
    if (store.pendingItems.length !== prev) renderPendingBar();
}

export function clearPending() {
    if (!store.pendingItems.length) return;
    store.pendingItems = [];
    renderPendingBar();
}

export function consumePendingText() {
    if (!store.pendingItems.length) return '';
    const taken = store.pendingItems.slice();
    store.pendingItems = [];
    renderPendingBar();
    return formatPendingTokens(taken);
}

export function flushPendingToTextarea() {
    if (!store.pendingItems.length) return false;
    const tok = consumePendingText();
    if (!tok) return false;
    const ta = $('#send_textarea');
    if (!ta.length) return false;
    const cur = String(ta.val() || '').trimEnd();
    ta.val(cur ? `${cur}\n${tok}` : tok).trigger('input');
    return true;
}

export function announceUseInChat(name, did) {
    if (store.settings.announceUse === false) return;
    const nm = String(name || '').trim();
    if (!nm) return;
    store.pendingItems.push({
        key: 'eat:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        kind: 'eat',
        name: nm,
        type: 'food',
        extra: (did && did.length) ? did.join(' ') : ''
    });
    renderPendingBar();
}

export function useItemInChat(item) {
    if (!item || !item.id || !store.settings.enabled) return;
    const nm = String(item.name || '').trim();
    if (!nm) return;
    const key = 'roll:' + item.id;
    if (store.pendingItems.some(p => p.key === key)) {
        toastr.info(t('pending_already', { name: nm }));
        renderPendingBar();
        return;
    }
    store.pendingItems.push({ key, kind: 'roll', id: item.id, name: nm, type: item.type || 'misc', chance: item.chance });
    renderPendingBar();
    toastr.info(t('pending_added', { name: nm }));
}

export function syncPendingWithInventory() {
    if (store.pendingItems.some(p => p.kind === 'roll' && !(store.gameState.inventory || []).some(i => i.id === p.id))) {
        store.pendingItems = store.pendingItems.filter(p => p.kind !== 'roll' || (store.gameState.inventory || []).some(i => i.id === p.id));
        renderPendingBar();
    }
}

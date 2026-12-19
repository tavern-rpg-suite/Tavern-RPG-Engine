import { store, hooks, ownsChat, saveGameState } from './state.js';
import { escapeHtml, normItem } from './utils.js';
import { genLang, t, typeLabel } from './i18n.js';
import { consumablePrompt, convertCoinsPrompt, craftPrompt } from './prompts.js';
import { hasApiAccess, callAI } from './api.js';
import { announceUseInChat, useItemInChat, syncPendingWithInventory } from './pending.js';
import { grabEngScroll, restoreEngScroll } from './ui-helpers.js';

export function applyConsumable(item, eff) {
    let v = (window.RPG && window.RPG.vitals && window.RPG.vitals.available) ? window.RPG.vitals : null;
    if (v && typeof v.isEnabled === 'function' && !v.isEnabled()) v = null;
    const did = [];
    if (v) {
        let fed = 0;
        if (eff.food > 0 && typeof v.feed === 'function') fed = v.feed(eff.food) || 0;
        if (fed > 0) did.push(t('used_fed', { n: fed }));
        if (eff.heal > 0) { v.heal(eff.heal); did.push(t('used_heal', { n: eff.heal })); }
        if (eff.buff && eff.buff.name) { v.addBuff(eff.buff); did.push(t('used_buff', { name: eff.buff.name })); }
    }
    return did;
}

export async function useConsumable(item, index) {
    // fast path: the item already carries effect data
    if ((typeof item.heal === 'number' && item.heal > 0) || (typeof item.food === 'number' && item.food > 0) || (item.buff && item.buff.name) || item.type === 'food' || item.type === 'consumable') {
        const eff = {
            heal: (typeof item.heal === 'number') ? item.heal : 0,
            food: (typeof item.food === 'number') ? item.food : (item.type === 'food' ? 20 : 0),
            buff: (item.buff && item.buff.name) ? item.buff : null
        };
        if (item.type === 'food' && eff.food === 0 && eff.heal === 0) eff.heal = 15;
        const did = applyConsumable(item, eff);
        announceUseInChat(item.name, did);
        if (did.length) toastr.success(t('used', { name: item.name }) + ' ' + did.join(' '));
        else toastr.info(t('used', { name: item.name }));
        const i = store.gameState.inventory.findIndex(x => x.id === item.id);
        if (i >= 0) store.gameState.inventory.splice(i, 1);
        saveGameState(); updateInventoryGrid();
        return;
    }
    // otherwise ask the model whether it can be eaten/drunk and what it does
    if (!hasApiAccess()) { toastr.warning(t('tc_err')); return; }
    const myChat = store.currentChatId;
    toastr.info(t('uc_checking'));
    try {
        const sys = consumablePrompt(item, genLang());
        const res = await callAI(sys, 'Judge the item.');
        if (!ownsChat(myChat)) return;
        if (!res || !res.is_consumable) { toastr.warning(t('uc_no', { name: item.name, reason: (res && res.reason) || '' })); return; }
        const eff = {
            heal: Math.max(0, parseInt(res.heal) || 0),
            food: Math.max(0, parseInt(res.food) || 0),
            buff: (res.buff && res.buff.name) ? { name: String(res.buff.name), effect: String(res.buff.effect || ''), kind: 'buff', duration: (typeof res.buff.duration === 'number' && res.buff.duration > 0) ? res.buff.duration : null } : null
        };
        const did = applyConsumable(item, eff);
        announceUseInChat(item.name, did);
        toastr.success(t('used', { name: item.name }) + (did.length ? ' ' + did.join(' ') : '') + (res.reason ? ' ' + res.reason : ''));
        const i = store.gameState.inventory.findIndex(x => x.id === item.id);
        if (i >= 0) store.gameState.inventory.splice(i, 1);
        saveGameState(); updateInventoryGrid();
    } catch (e) { toastr.error(t('tc_err')); }
}

export async function convertToCoins(item, index) {
    if (!hasApiAccess()) { toastr.warning(t('tc_err')); return; }
    const myChat = store.currentChatId;
    toastr.info(t('tc_checking'));
    try {
        const sys = convertCoinsPrompt(item, genLang());
        const res = await callAI(sys, 'Judge the item.');
        if (!ownsChat(myChat)) return;
        if (res && res.is_money) {
            const n = Math.max(1, parseInt(res.coins) || 1);
            store.gameState.coins = Math.max(0, (store.gameState.coins || 0) + n);
            const idx = store.gameState.inventory.findIndex(i => i.id === item.id);
            if (idx >= 0) store.gameState.inventory.splice(idx, 1);
            saveGameState(); updateInventoryGrid();
            toastr.success(t('tc_yes', { name: item.name, n: n, reason: res.reason || '' }));
        } else {
            toastr.warning(t('tc_no', { name: item.name, reason: (res && res.reason) || '' }));
        }
    } catch (e) { toastr.error(t('tc_err')); }
}

/* Manual item entry, GM mode only.

   Everything the player normally finds comes in through normItem — loot, rewards, the
   starting kit, gifts from other extensions — so this goes through the same door.
   Weight, stacking and the bridges to Equipment and Vendors then work on a hand-made
   item exactly as they do on a found one, with nothing to keep in sync.

   Deliberately short: name, description, weight, count. Armour and attack belong to
   the Equipment extension's own GM mode, which already knows how to set them. */
export function openAddItem() {
    const old = document.getElementById('rpg-additem');
    if (old) old.remove();

    const box = document.createElement('div');
    box.id = 'rpg-additem';
    box.innerHTML = `
        <div class="ai-dim"></div>
        <div class="ai-card">
            <div class="ai-title">${escapeHtml(t('add_item_title'))}</div>
            <label>${escapeHtml(t('add_item_name'))}</label>
            <input type="text" class="text_pole" id="ai-name" maxlength="80" autocomplete="off">
            <label>${escapeHtml(t('add_item_desc'))}</label>
            <textarea class="text_pole" id="ai-desc" rows="3" maxlength="400"></textarea>
            <div class="ai-row">
                <div><label>${escapeHtml(t('add_item_weight'))}</label>
                    <input type="number" class="text_pole" id="ai-weight" value="1" min="0" max="99" step="0.1"></div>
                <div><label>${escapeHtml(t('add_item_count'))}</label>
                    <input type="number" class="text_pole" id="ai-count" value="1" min="1" max="99" step="1"></div>
            </div>
            <label class="checkbox_label ai-check"><input type="checkbox" id="ai-usable"> <span>${escapeHtml(t('add_item_usable'))}</span></label>
            <div class="ai-actions">
                <div class="menu_button" id="ai-cancel">${escapeHtml(t('add_item_cancel'))}</div>
                <div class="menu_button ai-go" id="ai-ok">${escapeHtml(t('add_item_ok'))}</div>
            </div>
        </div>`;
    document.body.appendChild(box);

    const close = () => box.remove();
    box.querySelector('.ai-dim').addEventListener('click', close);
    box.querySelector('#ai-cancel').addEventListener('click', close);
    box.querySelector('#ai-ok').addEventListener('click', () => {
        const name = String(box.querySelector('#ai-name').value || '').trim();
        if (!name) { toastr.warning(t('add_item_need_name')); return; }

        const weight = Math.max(0, Math.min(99, parseFloat(box.querySelector('#ai-weight').value) || 0));
        const count = Math.max(1, Math.min(99, parseInt(box.querySelector('#ai-count').value, 10) || 1));
        const item = {
            name,
            description: String(box.querySelector('#ai-desc').value || '').trim(),
            weight,
            usable: !!box.querySelector('#ai-usable').checked
        };

        // Locked while it works: the button used to stay live and the card used to
        // vanish at once, so a slow save looked like nothing had happened and the
        // obvious response was to press again. Ten times, in this case.
        const okBtn = box.querySelector('#ai-ok');
        if (okBtn.classList.contains('ai-busy')) return;
        okBtn.classList.add('ai-busy');
        okBtn.textContent = t('add_item_working');

        for (let i = 0; i < count; i++) store.gameState.inventory.push(normItem(item));

        /* The card is dismissed BEFORE the redraw, not after. It used to close last,
           so anything that threw while rebuilding the backpack left the form sitting
           there looking as though nothing had happened — and the natural response is
           to press the button again. The items are already in the array by this point;
           the rest is presentation and is allowed to fail without hiding that. */
        close();

        try {
            saveGameState();
            updateInventoryGrid();
            hooks.onContextInjection?.();
        } catch (e) {
            console.error('[RPG Engine] add item: redraw failed', e);
        }
        toastr.success(t('add_item_done', { name: escapeHtml(name), n: count }));
    });

    // Enter in the name field is the same as pressing the button.
    box.querySelector('#ai-name').addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); box.querySelector('#ai-ok').click(); }
    });
    setTimeout(() => { try { box.querySelector('#ai-name').focus(); } catch (e) { } }, 30);
}

export function updateInventoryGrid() {
    const keepScroll = grabEngScroll();
    const grid = $('#rpg-inv-grid');
    grid.empty();
    const totalW = store.gameState.inventory.reduce((sum, i) => sum + ((typeof i.weight === 'number') ? i.weight : 1), 0);
    const cap = store.settings.carryCapacity || 50;
    const gm = !!store.settings.gmMode;
    const coinsEditor = gm ? `<input type="number" class="text_pole rpg-coins-in" value="10" min="1"><i class="fa-solid fa-plus rpg-coins-add" title="${escapeHtml(t('coins_add'))}"></i><i class="fa-solid fa-minus rpg-coins-sub" title="${escapeHtml(t('coins_sub'))}"></i>` : '';
    const head = $(`<div class="rpg-inv-head">
        <span class="rpg-coins-ctrl"><i class="fa-solid fa-coins"></i> <b>${store.gameState.coins || 0}</b> ${coinsEditor}</span>
        <span class="${totalW > cap ? 'over' : ''}"><i class="fa-solid fa-weight-hanging"></i> ${Math.round(totalW * 10) / 10} / ${cap}</span>
        ${gm ? `<span class="rpg-add-ctrl" title="${escapeHtml(t('add_item_title'))}"><i class="fa-solid fa-plus rpg-item-add"></i></span>` : ''}
    </div>`);
    if (gm) {
        head.find('.rpg-coins-add').on('click', () => { const n = parseInt(head.find('.rpg-coins-in').val()) || 0; store.gameState.coins = Math.max(0, (store.gameState.coins || 0) + n); saveGameState(); updateInventoryGrid(); });
        head.find('.rpg-coins-sub').on('click', () => { const n = parseInt(head.find('.rpg-coins-in').val()) || 0; store.gameState.coins = Math.max(0, (store.gameState.coins || 0) - n); saveGameState(); updateInventoryGrid(); });
        head.find('.rpg-item-add').on('click', openAddItem);
    }
    grid.append(head);

    /* Was one insert and five listeners PER CARD. At forty items that is forty
       separate layout passes and two hundred listeners, rebuilt from scratch every
       time anything changed — which is why adding one item took long enough to walk
       away from. Built as a single string and handled by one delegated listener; the
       item's index rides on the card, so every action resolves to the same call. */
    // RPG Status Bar + Bonds' Character tab keeps the characters' pockets: a thing can be handed over
    const body = (window.RPG && window.RPG.body && window.RPG.body.available && window.RPG.body.isEnabled && window.RPG.body.isEnabled()) ? window.RPG.body : null;
    const giveOn = !!body;
    const cards = store.gameState.inventory.map((item, index) => `
        <div class="rpg-item-card" data-id="${escapeHtml(item.id)}" data-idx="${index}" draggable="true" title="${t('card_title')}">
                <i class="fa-solid fa-trash rpg-item-delete" title="${t('discard')}"></i>
                <span class="rpg-item-name">${escapeHtml(item.name)}</span>
                <span class="rpg-item-desc">${escapeHtml(item.desc)}</span>
                <span class="rpg-item-chance">${t('item_success', {chance: item.chance})}</span>
                <span class="rpg-item-tag rpg-tag-${item.type || 'misc'}">${escapeHtml(typeLabel(item.type))}${(typeof item.weight === 'number') ? ` · ⚖${item.weight}` : ''}</span>
                <i class="fa-solid fa-mug-hot rpg-item-eat" title="${escapeHtml(t('use_item'))}"></i>
                <i class="fa-solid fa-coins rpg-item-tocoins" title="${escapeHtml(t('to_coins'))}"></i>
                ${giveOn ? `<i class="fa-solid fa-gift rpg-item-give" title="${escapeHtml(t('give_to'))}" role="button" tabindex="0"></i>` : ''}
            </div>`).join('');
    grid.append(cards);

    const at = (el) => {
        const card = el.closest('.rpg-item-card');
        if (!card) return null;
        const index = parseInt(card.dataset.idx, 10);
        const item = store.gameState.inventory[index];
        return item ? { card, index, item } : null;
    };

    grid.off('.rpginv').on('click.rpginv', '.rpg-item-card', function (e) {
        const hit = at(e.target); if (!hit) return;
        if (e.target.closest('.rpg-item-tocoins')) { e.stopPropagation(); return convertToCoins(hit.item, hit.index); }
        if (e.target.closest('.rpg-item-eat')) { e.stopPropagation(); return useConsumable(hit.item, hit.index); }
        if (e.target.closest('.rpg-item-give')) { e.stopPropagation(); return openGive(hit.card, hit.item); }
        if (e.target.closest('.rpg-item-delete')) {
            e.stopPropagation();
            store.gameState.inventory.splice(hit.index, 1); saveGameState(); updateInventoryGrid();
            return;
        }
        if (e.shiftKey) {
            if (!store.craftSlotBase) store.craftSlotBase = hit.item;
            else if (!store.craftSlotMaterial && hit.item.id !== store.craftSlotBase.id) store.craftSlotMaterial = hit.item;
            updateCraftZone();
        } else {
            useItemInChat(hit.item);
            $('#rpg-inventory-modal').removeClass('visible');
        }
    });
    grid.on('dragstart.rpginv', '.rpg-item-card', function (e) {
        const ev = e.originalEvent || e;
        ev.dataTransfer.setData('text/plain', this.dataset.id);
        ev.dataTransfer.effectAllowed = 'copy';
        this.classList.add('dragging');
    });
    grid.on('dragend.rpginv', '.rpg-item-card', function () { this.classList.remove('dragging'); });
    restoreEngScroll(keepScroll);
    syncPendingWithInventory();
}

// "give to…": a small list of the characters under the card; one click hands the thing over
export function openGive(card, item) {
    $('.rpg-give-pop').remove();
    const body = (window.RPG && window.RPG.body && window.RPG.body.available) ? window.RPG.body : null;
    const who = body ? (body.cast() || []) : [];
    const pop = $(`<div class="rpg-give-pop" role="menu"><div class="rpg-give-h">${escapeHtml(t('give_who'))}</div>${who.length
        ? who.map(n => `<button type="button" class="rpg-give-i" data-who="${escapeHtml(n)}">${escapeHtml(n)}</button>`).join('')
        : `<div class="rpg-give-note">${escapeHtml(t('give_none'))}</div>`}</div>`);
    $(card).append(pop);
    pop.on('click', '.rpg-give-i', function (e) {
        e.stopPropagation();
        const name = this.getAttribute('data-who');
        const idx = store.gameState.inventory.findIndex(i => i.id === item.id);
        if (idx < 0) { pop.remove(); return; }
        const it = store.gameState.inventory[idx];
        // taken out of the backpack only once the pocket has said yes
        if (body.give(name, it)) { store.gameState.inventory.splice(idx, 1); saveGameState(); updateInventoryGrid(); }   // (a full pocket says so itself)
        pop.remove();
    });
    pop.on('click', e => e.stopPropagation());
    setTimeout(() => $(document).one('click.rpggive', () => pop.remove()), 0);
}

export function updateCraftZone() {
    if (store.craftSlotBase) $('#rpg-slot-base').addClass('filled').html(`<b>${escapeHtml(store.craftSlotBase.name)}</b><br>${store.craftSlotBase.chance}%<br><span style="font-size:10px; color:#ff5252">${t('click_remove')}</span>`);
    else $('#rpg-slot-base').removeClass('filled').html(t('slot_hint_base'));

    if (store.craftSlotMaterial) $('#rpg-slot-mat').addClass('filled').html(`<b>${escapeHtml(store.craftSlotMaterial.name)}</b><br>${store.craftSlotMaterial.chance}%<br><span style="font-size:10px; color:#ff5252">${t('click_remove')}</span>`);
    else $('#rpg-slot-mat').removeClass('filled').html(t('slot_hint_material'));

    $('#rpg-craft-action').prop('disabled', !(store.craftSlotBase && store.craftSlotMaterial));
}

export async function processCraft() {
    if (!store.craftSlotBase || !store.craftSlotMaterial) return;
    const myChat = store.currentChatId;
    $('#rpg-craft-action').prop('disabled', true).text(t('ai_analysis'));

    try {
        const sysPrompt = craftPrompt(store.craftSlotBase, store.craftSlotMaterial, genLang());
        const result = await callAI(sysPrompt, "Is this craft logical? Provide new name and desc.", 2000);
        if (!ownsChat(myChat)) { store.craftSlotBase = null; store.craftSlotMaterial = null; updateCraftZone(); $('#rpg-craft-action').text(t('upgrade_item')); return; }

        if (!result.logical) {
            toastr.error(t('toast_craft_impossible', {reason: result.reason}));
            $('#rpg-craft-action').prop('disabled', false).text(t('upgrade_item'));
            return;
        }

        const roll = Math.random() * 100;
        if (roll <= store.craftSlotMaterial.chance) {
            store.craftSlotBase.name = result.newName || store.craftSlotBase.name;
            store.craftSlotBase.desc = result.newDesc || store.craftSlotBase.desc;
            const boost = Math.floor(Math.random() * 15) + 5;
            store.craftSlotBase.chance = Math.min(100, store.craftSlotBase.chance + boost);
            toastr.success(t('toast_craft_ok', {name: store.craftSlotBase.name, chance: store.craftSlotBase.chance}));
        } else {
            const penalty = Math.floor(Math.random() * 7) + 2;
            store.craftSlotBase.chance = Math.max(5, store.craftSlotBase.chance - penalty);
            toastr.error(t('toast_craft_fail', {chance: store.craftSlotBase.chance}));
        }

        store.gameState.inventory = store.gameState.inventory.filter(i => i.id !== store.craftSlotMaterial.id);
        store.craftSlotBase = null; store.craftSlotMaterial = null;
        updateCraftZone();
        $('#rpg-craft-action').text(t('upgrade_item'));
        saveGameState(); updateInventoryGrid();
    } catch (e) { toastr.error(t('toast_craft_err')); $('#rpg-craft-action').prop('disabled', false).text(t('upgrade_item')); }
}

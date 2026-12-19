import { getContext } from '../../../extensions.js';
import { saveChatDebounced, characters } from '../../../../script.js';
import { store, hooks, ownsChat, saveGameState } from './state.js';
import { aiName, calculateChance, escapeHtml, ingKey, normItem, sameIng } from './utils.js';
import { genLang, t } from './i18n.js';
import { scanLootPrompt, startingLootPrompt } from './prompts.js';
import { callAI } from './api.js';

// Chat with a starting-loot request currently in flight. loadGameState can run twice in
// quick succession for a brand-new chat (syncChat from the bridge + the CHAT_CHANGED timeout),
// and lootGenerated only turns true AFTER the AI reply — without this guard both calls
// generated loot and every starting item appeared twice.
let lootGenChatId = null;

export async function generateStartingLoot() {
    if (!store.settings.enabled || store.gameState.lootGenerated || store.gameState.inventory.length > 0) return;
    const context = getContext();
    const myChat = store.currentChatId;                  // chat this loot is rolled for
    if (!myChat || lootGenChatId === myChat) return;     // a request for this chat is already running
    lootGenChatId = myChat;
    let lore = context.characterId !== undefined && characters[context.characterId] ? characters[context.characterId].description || "" : "";
    const firstMessage = context.chat[0]?.mes || "";

    try {
        const sysPrompt = startingLootPrompt(lore, firstMessage, genLang());
        const result = await callAI(sysPrompt, `Give me 3 starting items in ${genLang()}.`, 3000);
        if (!ownsChat(myChat)) return;                   // chat changed during the request
        if (store.gameState.lootGenerated) return;       // someone else already filled the backpack meanwhile
        (Array.isArray(result.items) ? result.items : []).forEach(item => {
            const nm = aiName(item && item.name);
            if (!nm) return;                             // skip junk entries from the model
            item.name = nm;
            store.gameState.inventory.push(normItem(item));
        });

        store.gameState.lootGenerated = true;
        saveGameState();
        toastr.success(t('toast_starting'));
        hooks.onInventoryChanged?.();
    } catch (e) {}
    finally { if (lootGenChatId === myChat) lootGenChatId = null; }
}

// MAGNIFIER
export function addMagnifyingGlass() {
    if (!store.settings.enabled) return;
    $('.mes').each(function() {
        const mesId = $(this).attr('mesid');
        const msg = getContext().chat[mesId];
        if (!msg || msg.is_user || msg.is_system) return;

        let scanCount = msg.extra?.rpg_scans || 0;
        if ($(this).find('.rpg-loot-btn').length === 0) {
            const btn = $(`<div class="rpg-loot-btn ${scanCount >= 1 ? 'exhausted' : ''}" title="${t('btn_search')}"><i class="fa-solid fa-magnifying-glass"></i></div>`);
            btn.on('click', async () => {
                if (scanCount >= 1) { toastr.warning(t('toast_nothing_here')); return; }
                if (btn.hasClass('busy')) return;          // ignore double-clicks mid-search
                btn.addClass('busy');
                toastr.info(t('toast_searching'));
                const ok = await scanMessageForLoot(msg.mes);
                btn.removeClass('busy');
                if (ok) {                                   // only spend the search if it actually ran
                    scanCount++;
                    if (!msg.extra) msg.extra = {};
                    msg.extra.rpg_scans = scanCount;
                    saveChatDebounced();
                    btn.addClass('exhausted'); btn.off('click');
                }
            });
            $(this).find('.mes_buttons').prepend(btn);
        }
    });
}

export function restoreMagnifyingGlasses() {
    $('.rpg-loot-btn').remove();
    addMagnifyingGlass();
}

export async function scanMessageForLoot(messageText) {
    const myChat = store.currentChatId;
    try {
        const owned = (store.gameState.inventory || []).map(i => i.name).filter(Boolean);
        const ownedList = owned.length ? owned.slice(0, 80).join(', ') : '—';
        const hunted = forageNeededNames();
        // Give the model the exact wording of the hunted ingredients; left unconstrained it
        // returns near-synonyms that no longer line up with the recipes.
        const huntBlock = hunted.length
            ? `\nThe player is currently hunting these ingredients: ${hunted.join(', ')}.\nIf an item you find is essentially one of them, you MUST copy that name CHARACTER FOR CHARACTER — do not rephrase, re-order or re-decline it.`
            : '';
        const sysPrompt = scanLootPrompt(genLang(), huntBlock);
        const result = await callAI(sysPrompt, `Items the player ALREADY OWNS (do not offer these again): ${ownedList}\n\nMessage:\n${messageText}`, 3000);
        if (!ownsChat(myChat)) return false;            // chat changed during the request
        let items = Array.isArray(result.items) ? result.items : [];
        // If a hunted ingredient still came back reworded, snap it to its catalogued spelling.
        items.forEach(it => { if (it && it.name) { const c = forageCanonName(it.name); if (c) it.name = c; } });
        // Drop anything already owned (matched tolerantly, not literally).
        const ownedKeys = new Set(owned.map(ingKey));
        // junk names ("-1", bare numbers) never make it into the backpack
        items = items.filter(it => { if (!it) return false; const n = aiName(it.name); if (!n) return false; it.name = n; return true; });
        items = items.filter(it => !ownedKeys.has(ingKey(it.name)));
        if (items.length === 0) { toastr.info(t('toast_found_nothing')); return true; }
        // BONUS layer: the loupe still finds normal loot above — here it may ALSO turn up one
        // ingredient you're currently hunting (biased by the room/scene). Never replaces normal loot.
        try {
            const forg = rollForageIngredient(messageText);
            if (forg && !items.some(it => sameIng(it.name, forg.name))) items.push(forg);
        } catch (e) { /* ignore */ }
        showLootPopup(items);
        return true;
    } catch (e) { console.error('Loot scan error:', e); toastr.error(t('toast_search_err')); return false; }
}

// remove a finished/again-unwanted forage quest
export function removeForageQuest(id) {
    store.gameState.forageQuests = (store.gameState.forageQuests || []).filter(q => q.id !== id);
    saveGameState();
}

// ---- forage helpers (name comparisons go through ingKey) ----
export function forageNeededNames() {
    const out = [];
    (store.gameState.forageQuests || []).forEach(q => (q.ingredients || []).forEach(i => { if (!i.got) out.push(i.name); }));
    return out;
}

// Returns the catalogued spelling of a hunted ingredient matching `name`, or null.
export function forageCanonName(name) {
    if (!name) return null;
    const k = ingKey(name);
    let hit = null;
    (store.gameState.forageQuests || []).forEach(q => (q.ingredients || []).forEach(i => {
        if (!hit && !i.got && ingKey(i.name) === k) hit = i.name;
    }));
    return hit;
}

// Marks a hunted ingredient as obtained. Called once the item is actually taken.
export function markForageFound(name) {
    const k = ingKey(name);
    let changed = false;
    (store.gameState.forageQuests || []).forEach(q => (q.ingredients || []).forEach(i => {
        if (!i.got && ingKey(i.name) === k) { i.got = true; changed = true; }
    }));
    if (changed) {
        store.gameState.forageQuests = (store.gameState.forageQuests || []).filter(q => (q.ingredients || []).some(i => !i.got));
        saveGameState();
    }
    return changed;
}

// Roll whether THIS scan turns up a needed ingredient. Returns a loot item or null.
// With the map on, being in (or the scene naming) the ingredient's room greatly raises the odds;
// with no map, it falls back to base skill chance + whether the scene names the ingredient.
export function rollForageIngredient(messageText) {
    const quests = store.gameState.forageQuests || [];
    if (!quests.length) return null;
    const pending = [];
    quests.forEach(q => (q.ingredients || []).forEach(ing => { if (!ing.got) pending.push({ q, ing }); }));
    if (!pending.length) return null;
    const map = (window.RPG && window.RPG.map && window.RPG.map.available && window.RPG.map.isEnabled()) ? window.RPG.map : null;
    const cur = map ? map.getCurrent() : null;
    const txt = String(messageText || '').toLowerCase();
    let best = null, bestChance = -1;
    pending.forEach(p => {
        let chance = p.q.chance || 25;
        const rk = String(p.ing.roomKey || '').toLowerCase();
        if (rk) {
            if (cur && cur.room && cur.room.toLowerCase() === rk) chance += 45;   // standing in the right room
            else if (txt.includes(rk)) chance += 22;                              // the scene names the room
            else chance = Math.max(6, chance - 18);                               // wrong place → slim
        }
        if (p.ing.name && txt.includes(String(p.ing.name).toLowerCase())) chance += 30; // scene names the item itself
        if (chance > bestChance) { bestChance = chance; best = p; }
    });
    if (!best) return null;
    if (Math.random() * 100 >= Math.min(92, bestChance)) return null; // this scan missed
    // The ingredient is not ticked off here: it counts only once taken from the loot popup
    // (see showLootPopup), so declining the find does not consume it.
    return { name: best.ing.name, desc: best.ing.desc || t('forage_found_desc'), type: 'material', weight: 0.2 };
}

export function showLootPopup(items) {
    let popup = $('#rpg-loot-popup');
    if (popup.length === 0) {
        $('body').append(`<div id="rpg-loot-popup">
            <h3><i class="fa-solid fa-box-open"></i> ${t('loot_found')}</h3>
            <div class="rpg-loot-items" id="rpg-loot-list"></div>
            <button id="rpg-loot-take" style="background:#2e7d32; color:white; padding:8px; border:none; border-radius:4px; cursor:pointer; margin-right:10px;">${t('take_selected')}</button>
            <button id="rpg-loot-leave" style="background:#c62828; color:white; padding:8px; border:none; border-radius:4px; cursor:pointer;">${t('leave')}</button>
        </div>`);
        popup = $('#rpg-loot-popup');
    }
    let html = '';
    const generatedItems = [];
    items.forEach((item, i) => {
        const chance = calculateChance();
        generatedItems.push(normItem(item, chance));
        html += `<div class="rpg-loot-card selected" data-idx="${i}">
            <span class="rpg-loot-check"><i class="fa-solid fa-check"></i></span>
            <span class="rpg-item-name">${escapeHtml(item.name)}</span>
            <span class="rpg-item-chance">${chance}%</span>
        </div>`;
    });
    $('#rpg-loot-list').html(html);
    popup.fadeIn();

    // tap a card to include/exclude it
    $('#rpg-loot-list .rpg-loot-card').off('click').on('click', function () { $(this).toggleClass('selected'); });

    const myChat = store.currentChatId;
    $('#rpg-loot-take').off('click').on('click', () => {
        if (!ownsChat(myChat)) { popup.fadeOut(); return; }   // loot belongs to the chat it was found in
        const chosen = [];
        $('#rpg-loot-list .rpg-loot-card.selected').each(function () { chosen.push(generatedItems[parseInt($(this).data('idx'))]); });
        if (chosen.length === 0) { popup.fadeOut(); return; }
        store.gameState.inventory.push(...chosen);
        chosen.forEach(it => markForageFound(it.name));   // tick off any hunt this satisfies
        saveGameState(); hooks.onInventoryChanged?.(); popup.fadeOut(); toastr.success(t('toast_items_added'));
    });
    $('#rpg-loot-leave').off('click').on('click', () => popup.fadeOut());
}

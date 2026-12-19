import { getContext } from '../../../extensions.js';
import { store, syncChat, loadGameState, saveGameState } from './state.js';
import { ITEM_TYPES, defaultWeight, genId, ingKey, normItem, sameIng } from './utils.js';
import { t } from './i18n.js';
import { clearPending, consumePendingText, pendingItemIcon, removePendingByKey } from './pending.js';
import { forageCanonName, forageNeededNames, markForageFound, removeForageQuest } from './loot.js';
import { clearEvent } from './quests.js';
import { updateInventoryGrid } from './inventory-ui.js';

// ============================================================
// CROSS-EXTENSION BRIDGE — lets Vendors (and others) read/modify the backpack.
// Safe no-op for anyone who doesn't use it.
// ============================================================
export function installBridge() {
    window.RPG = window.RPG || {};
    // Shared name matcher, so dependent modules apply identical rules.
    window.RPG.match = { key: (n) => ingKey(n), same: (a, b) => sameIng(a, b) };
    window.RPG.inventory = {
        available: true,
        isEnabled: () => !!store.settings.enabled,
        list: () => (syncChat(), Array.isArray(store.gameState.inventory)) ? store.gameState.inventory.map(i => ({ id: i.id, name: i.name, desc: i.desc, chance: i.chance, type: i.type, weight: i.weight, heal: i.heal, food: i.food, buff: i.buff, dur: i.dur, max: i.max, broken: i.broken, cond: i.cond, grade: i.grade, armor: i.armor, attack: i.attack, patchesLeft: i.patchesLeft })) : [],
        get: (id) => { syncChat(); return (store.gameState.inventory || []).find(i => i.id === id) || null; },
        remove: (id) => {
            syncChat();
            const idx = (store.gameState.inventory || []).findIndex(i => i.id === id);
            if (idx < 0) return null;
            const removed = store.gameState.inventory.splice(idx, 1)[0];
            saveGameState(); updateInventoryGrid();
            return removed;
        },
        add: (item) => {
            syncChat();
            const it = { id: genId(), name: item.name, desc: item.desc || '', chance: typeof item.chance === 'number' ? item.chance : undefined, type: ITEM_TYPES.includes(item.type) ? item.type : 'misc', weight: (typeof item.weight === 'number' && item.weight > 0) ? item.weight : defaultWeight(ITEM_TYPES.includes(item.type) ? item.type : 'misc') };
            const out = normItem(it, it.chance);
            if (typeof item.heal === 'number' && item.heal > 0) out.heal = item.heal;
            if (typeof item.food === 'number' && item.food > 0) out.food = item.food;
            if (item.buff && item.buff.name) out.buff = { name: String(item.buff.name), effect: String(item.buff.effect || ''), kind: item.buff.kind === 'debuff' ? 'debuff' : 'buff', duration: (typeof item.buff.duration === 'number' && item.buff.duration > 0) ? item.buff.duration : null };
            if (typeof item.dur === 'number') { out.dur = item.dur; out.max = (typeof item.max === 'number') ? item.max : item.dur; out.broken = !!item.broken; }
            // preserve equipment-only fields so gear keeps its quality/stats through a backpack round-trip
            if (typeof item.grade === 'number') out.grade = item.grade;
            if (typeof item.armor === 'number') out.armor = item.armor;
            if (typeof item.attack === 'number') out.attack = item.attack;
            if (typeof item.patchesLeft === 'number') out.patchesLeft = item.patchesLeft;
            store.gameState.inventory.push(out);
            saveGameState(); updateInventoryGrid();
            return out;
        },
        // raise an inventory item's durability (amount = percent of max; null = full)
        repair: (id, amount) => {
            syncChat();
            const it = (store.gameState.inventory || []).find(i => i.id === id);
            if (!it || typeof it.dur !== 'number') return false;
            const max = it.max || 100;
            if (amount == null) it.dur = max;
            else it.dur = Math.min(max, it.dur + Math.round(max * (amount / 100)));
            if (it.dur > 0) it.broken = false;
            saveGameState(); updateInventoryGrid();
            return true;
        },
        // patch arbitrary fields on an item (used by repair tools to track their own condition)
        update: (id, fields) => {
            syncChat();
            const it = (store.gameState.inventory || []).find(i => i.id === id);
            if (!it || !fields) return false;
            Object.assign(it, fields);
            saveGameState(); updateInventoryGrid();
            return true;
        },
        // wear down a repair material by `amount` condition points; delete it when it hits 0.
        // returns { left, consumed } — left = remaining condition (0 if gone), consumed = was it deleted
        consumeAsMaterial: (id, amount) => {
            syncChat();
            const it = (store.gameState.inventory || []).find(i => i.id === id);
            if (!it) return { left: 0, consumed: true };
            const cur = (typeof it.cond === 'number') ? it.cond : 100;
            const left = Math.max(0, cur - Math.abs(amount || 0));
            if (left <= 0) {
                const idx = store.gameState.inventory.findIndex(i => i.id === id);
                if (idx >= 0) store.gameState.inventory.splice(idx, 1);
                saveGameState(); updateInventoryGrid();
                return { left: 0, consumed: true };
            }
            it.cond = left;
            if (typeof it.chance === 'number') it.chance = Math.max(5, it.chance - 4);
            saveGameState(); updateInventoryGrid();
            return { left, consumed: false };
        },
        getCoins: () => (syncChat(), store.gameState.coins || 0),
        addCoins: (n) => { syncChat(); store.gameState.coins = Math.max(0, (store.gameState.coins || 0) + Math.round(n || 0)); saveGameState(); updateInventoryGrid(); return store.gameState.coins; },
        spendCoins: (n) => { syncChat(); n = Math.round(n || 0); if ((store.gameState.coins || 0) < n) return false; store.gameState.coins -= n; saveGameState(); updateInventoryGrid(); return true; },
        refresh: () => { loadGameState(getContext().chatId); updateInventoryGrid(); },
        pending: () => store.pendingItems.map(p => ({ ...p })),
        removePending: (key) => removePendingByKey(key),
        consumePendingText: () => consumePendingText(),
        clearPending: () => clearPending(),
        itemIcon: (type) => pendingItemIcon(type)
    };

    // ------------------------------------------------------------
    // Foraging quests — Vendors starts an ingredient hunt; the loupe (scanMessageForLoot)
    // can then turn those ingredients up while you search messages. The loupe keeps finding
    // normal loot too — ingredients are only an added chance on top.
    // ------------------------------------------------------------
    window.RPG.quest = {
        available: true,
        isEnabled: () => !!store.settings.enabled,
        listForage: () => (syncChat(), (store.gameState.forageQuests || []).map(q => ({ id: q.id, vendorName: q.vendorName, skill: q.skill, chance: q.chance, ingredients: (q.ingredients || []).map(i => ({ name: i.name, where: i.where, roomKey: i.roomKey, got: !!i.got })) }))),
        neededNames: () => { syncChat(); return forageNeededNames(); },
        canonName: (name) => { syncChat(); return forageCanonName(name); },
        addForage: (q) => {
            syncChat();
            if (!q || !Array.isArray(q.ingredients) || !q.ingredients.length) return null;
            if (!Array.isArray(store.gameState.forageQuests)) store.gameState.forageQuests = [];
            const ings = q.ingredients
                .map(i => ({ name: String(i.name || '').slice(0, 50), where: String(i.where || '').slice(0, 80), roomKey: String(i.roomKey || '').slice(0, 50), desc: String(i.desc || '').slice(0, 120), got: false }))
                .filter(i => i.name);
            if (!ings.length) return null;
            const quest = { id: genId(), vendorName: String(q.vendorName || '').slice(0, 40), skill: String(q.skill || '').slice(0, 40), chance: Math.max(6, Math.min(80, parseInt(q.chance) || 25)), ingredients: ings };
            // merge into an existing hunt from the same vendor instead of stacking duplicates
            const prev = store.gameState.forageQuests.find(x => x.vendorName === quest.vendorName && x.skill === quest.skill);
            if (prev) { const have = new Set(prev.ingredients.map(i => ingKey(i.name))); ings.forEach(i => { if (!have.has(ingKey(i.name))) prev.ingredients.push(i); }); prev.chance = quest.chance; saveGameState(); return { id: prev.id, count: prev.ingredients.filter(i => !i.got).length }; }
            store.gameState.forageQuests.push(quest); saveGameState();
            return { id: quest.id, count: ings.length };
        },
        removeForage: (id) => { syncChat(); return removeForageQuest(id); },
        markFound: (name) => { syncChat(); return markForageFound(name); }
    };
    // (Codex investigation) the event card for other extensions: a copy, read-only — and "won", which does
    // exactly what the letter's own "Complete" button does (the reward goes to the backpack, the card closes).
    window.RPG.quest.event = () => { try { syncChat(); const e = store.gameState.activeEvent; return e ? { title: e.title, desc: e.desc, status: e.status, reward: e.reward ? { name: e.reward.name, desc: e.reward.desc || '' } : null } : null; } catch (err) { return null; } };
    window.RPG.quest.completeEvent = (title) => {
        syncChat();
        const e = store.gameState.activeEvent;
        if (!e || e.status !== 'accepted' || (title && e.title !== title)) return false;
        if (e.reward) { store.gameState.inventory.push(normItem(e.reward)); toastr.success(t('toast_reward', { name: e.reward.name })); }
        clearEvent(); $('#rpg-quest-modal').removeClass('visible');
        return true;
    };
}

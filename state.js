import { getContext, extension_settings } from '../../../extensions.js';
import { eventSource, event_types, saveChatDebounced, saveSettingsDebounced, saveSettings as stSaveSettings } from '../../../../script.js';
import { genId } from './utils.js';

export const MODULE_NAME = 'tavern_rpg_engine';
/* RPG Status Bar & Bonds writes under 'rpg_status_injection' too: whichever wrote last erased
   the other — an accepted event vanished from what the model is told the moment the status bar
   updated (or cleared its own slot). A key of its own; it sorts right after the old one, so the
   injections keep their order. The text that goes to the model is unchanged. */
export const PROMPT_KEY = 'rpg_status_injection_engine';

// Old per-chat states used to live in settings forever, bloating settings.json.
// States untouched for STATE_TTL days are dropped; they are still recoverable
// from the rpg_inventory_checkpoint backup written into the chat itself.
export const STATE_TTL_MS = 60 * 24 * 60 * 60 * 1000; // 60 days

export const defaultSettings = {
    enabled: false,
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    model: 'google/gemma-4-31b-it',
    temperature: 0.7,
    strictJson: true,        // send response_format to cloud providers; never to local backends
    eventMinMessages: 10,
    eventMaxMessages: 30,
    injectDepth: 1,
    inChat: false,          // off: the note goes to the top of the prompt, as always; on: into the chat at the depth (a local model then re-reads only the end)
    language: 'en',
    carryCapacity: 50,
    gmMode: false,
    announceUse: true,
    chatStates: {},
    chatStamps: {}   // chatId -> last-used timestamp, lets stale states be pruned
};

export const store = {
    settings: {},
    gameState: {
        inventory: [],
        coins: 0,
        messagesUntilEvent: 15,
        activeEvent: null,
        activeDebuff: null,
        lootGenerated: false,
        forageQuests: [] // ingredient hunts taken from vendors; the loupe can turn these up while foraging
    },
    craftSlotBase: null,
    craftSlotMaterial: null,
    // ============================================================
    // CHAT OWNERSHIP
    // The backpack belongs to exactly one chat. A save issued while SillyTavern is still
    // swapping chats would otherwise write the previous chat's state under the new chat id
    // (and into the new chat's checkpoint), leaking items between chats.
    // ============================================================
    currentChatId: null,   // the chat gameState in memory actually belongs to
    pendingChatId: null,   // id handed to us by CHAT_CHANGED, before we (re)load
    stateReady: false,     // false while switching chats — nothing may be saved
    pendingItems: []
};

export const hooks = {
    onRestored: null,
    onLoad: null,
    onSave: null,
    onInventoryChanged: null,
    onMainUI: null,
    onQuestRender: null,
    onContextInjection: null,
    onCraftUpdate: null,
    onRelabel: null,
    onStatusPaint: null
};

// Single safe source for the event interval. Survives NaN/garbage in settings
// (an empty number input saves NaN, which used to kill the event system forever).
export function evtRange() {
    const lo = Math.max(1, parseInt(store.settings.eventMinMessages) || 10);
    const hi = Math.max(lo + 1, parseInt(store.settings.eventMaxMessages) || 30);
    return { lo, hi };
}

export function rollEventCounter() {
    const { lo, hi } = evtRange();
    return Math.floor(Math.random() * (hi - lo)) + lo;
}

export function freshGameState() {
    const { lo, hi } = evtRange();
    return {
        inventory: [],
        coins: 0,
        messagesUntilEvent: Math.floor(Math.random() * (hi - lo)) + lo,
        activeEvent: null,
        activeDebuff: null,
        lootGenerated: false,
        forageQuests: []
    };
}

export function cloneState(s) {
    try { return JSON.parse(JSON.stringify(s)); } catch (e) { return s; }
}

export function sanitizeState(s) {
    if (!s || typeof s !== 'object') return freshGameState();
    if (!Array.isArray(s.inventory)) s.inventory = [];
    if (!Array.isArray(s.forageQuests)) s.forageQuests = [];
    if (typeof s.coins !== 'number') s.coins = 0;
    const seen = new Set();               // drop duplicate ids
    s.inventory = s.inventory.filter(it => {
        if (!it || typeof it !== 'object' || !it.name) return false;
        if (!it.id) it.id = genId();
        if (seen.has(it.id)) return false;
        seen.add(it.id); return true;
    });
    return s;
}

// True while the loaded state still belongs to the active chat. Guards async work.
export function ownsChat(id) {
    return !!(store.stateReady && id && store.currentChatId === id && getContext().chatId === id);
}

// Other modules may call the bridge before CHAT_CHANGED has switched the state over.
export function syncChat() {
    const id = store.pendingChatId || getContext().chatId;
    if (!id) return;
    if (!store.stateReady || id !== store.currentChatId) loadGameState(id);
}

export function loadSettings() {
    if (!extension_settings[MODULE_NAME]) extension_settings[MODULE_NAME] = {};
    store.settings = Object.assign({}, defaultSettings, extension_settings[MODULE_NAME]);
    if (!store.settings.chatStates) store.settings.chatStates = {};
    if (!store.settings.chatStamps) store.settings.chatStamps = {};
    // heal NaN/garbage that older builds could have saved from empty inputs
    if (!Number.isFinite(store.settings.eventMinMessages)) store.settings.eventMinMessages = defaultSettings.eventMinMessages;
    if (!Number.isFinite(store.settings.eventMaxMessages)) store.settings.eventMaxMessages = defaultSettings.eventMaxMessages;
    if (!Number.isFinite(store.settings.injectDepth)) store.settings.injectDepth = defaultSettings.injectDepth;
    if (!Number.isFinite(store.settings.carryCapacity)) store.settings.carryCapacity = defaultSettings.carryCapacity;
    // The Suite Hub writes the shared connection into this same object. Kept as a copy until the first save, what the
    // hub wrote meanwhile was overwritten by that save (a model chosen there came back as the old one).
    extension_settings[MODULE_NAME] = store.settings;
}

export function pruneOldStates() {
    const now = Date.now();
    let changed = false;
    for (const id of Object.keys(store.settings.chatStates)) {
        if (!store.settings.chatStamps[id]) { store.settings.chatStamps[id] = now; changed = true; continue; } // migrate
        if (now - store.settings.chatStamps[id] > STATE_TTL_MS) {
            delete store.settings.chatStates[id];
            delete store.settings.chatStamps[id];
            changed = true;
        }
    }
    for (const id of Object.keys(store.settings.chatStamps)) {
        if (!store.settings.chatStates[id]) { delete store.settings.chatStamps[id]; changed = true; }
    }
    if (changed) saveSettings();
}

/* Every discrete change flushed the whole settings file to the server, on the main
   thread. With a suite this size that is a visible pause — and adding ten items meant
   ten of them, one after another, which is why the panel seemed to do nothing and
   invited another click.

   The write still happens, it is merely coalesced: a burst of changes costs one write,
   and anything pending is flushed before the page closes or the chat changes. */
let engSaveTimer = 0, engSavePending = false;

export function engFlushSettings() {
    if (engSaveTimer) { clearTimeout(engSaveTimer); engSaveTimer = 0; }
    if (!engSavePending) return;
    engSavePending = false;
    if (typeof stSaveSettings === 'function') {
        try { const p = stSaveSettings(); if (p && typeof p.catch === 'function') p.catch(() => { }); return; }
        catch (e) { /* fall through */ }
    }
    if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
}

export function saveSettings(immediate = true) {
    extension_settings[MODULE_NAME] = store.settings;
    if (immediate) {
        engSavePending = true;
        if (engSaveTimer) clearTimeout(engSaveTimer);
        engSaveTimer = setTimeout(engFlushSettings, 400);
        return;
    }
    if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
}

window.addEventListener('beforeunload', engFlushSettings);
try { eventSource.on(event_types.CHAT_CHANGED, engFlushSettings); } catch (e) { }

export function loadGameState(explicitId) {
    const context = getContext();
    const chatId = explicitId || store.pendingChatId || context.chatId;
    if (!chatId) {
        // No chat open: hold no state, so nothing can be written into the next chat.
        store.currentChatId = null; store.pendingChatId = null; store.stateReady = false;
        store.gameState = freshGameState();
        return;
    }

    // Claim the chat before anything can save, so a stale state cannot be written here.
    store.currentChatId = chatId; store.pendingChatId = null; store.stateReady = true;
    if (!store.settings.chatStamps) store.settings.chatStamps = {};
    store.settings.chatStamps[chatId] = Date.now();   // touch: keeps this chat's state from being pruned

    if (store.settings.chatStates[chatId]) {
        store.gameState = sanitizeState(store.settings.chatStates[chatId]);
        store.settings.chatStates[chatId] = store.gameState;
    } else {
        // Restore the backpack from the in-chat backup (group conversion, branching).
        // A chat holding only the greeting is not a copy of anything, so it is never restored
        // into: that guard keeps a fresh chat from inheriting a previous chat's backpack.
        const chat = context.chat;
        let restored = false;
        if (chat && chat.length > 1) {
            for (let i = chat.length - 1; i >= 0; i--) {
                const cp = chat[i].extra && chat[i].extra.rpg_inventory_checkpoint;
                if (cp) {
                    store.gameState = sanitizeState(cloneState(cp));   // copy: never share objects with the chat file
                    store.settings.chatStates[chatId] = store.gameState;
                    saveSettings();
                    restored = true;
                    hooks.onRestored?.();
                    break;
                }
            }
        }
        if (!restored) {
            store.gameState = freshGameState();
            store.settings.chatStates[chatId] = store.gameState;
        }
    }
    hooks.onLoad?.(context);
}

export function saveGameState(immediate = true) {
    if (!store.stateReady || !store.currentChatId) return;                       // mid-switch: do not write
    const context = getContext();
    if (context.chatId && context.chatId !== store.currentChatId) return;  // state belongs to a chat we left
    store.settings.chatStates[store.currentChatId] = store.gameState;
    if (!store.settings.chatStamps) store.settings.chatStamps = {};
    store.settings.chatStamps[store.currentChatId] = Date.now();
    saveSettings(immediate);
    hooks.onSave?.();

    // Backup into the last message, as a copy rather than a live reference.
    const chat = context.chat;
    if (chat && chat.length > 0) {
        const lastMsg = chat[chat.length - 1];
        if (!lastMsg.extra) lastMsg.extra = {};
        lastMsg.extra.rpg_inventory_checkpoint = cloneState(store.gameState);
        saveChatDebounced();
    }
}

import { getContext } from '../../../extensions.js';
import { eventSource, event_types, saveChatDebounced } from '../../../../script.js';
import './suite-core.js';   // the suite's shared core: one seal for the floating buttons, the request queue, one "when and where"
import { store, hooks, freshGameState, loadSettings, pruneOldStates, loadGameState, saveGameState, syncChat } from './state.js';
import { t } from './i18n.js';
import { makeModalDraggable } from './ui-helpers.js';
import { clearPending, flushPendingToTextarea } from './pending.js';
import { generateStartingLoot, restoreMagnifyingGlasses } from './loot.js';
import { checkEventTrigger, fitLetter, renderQuestPanelContent, updateContextInjection } from './quests.js';
import { processCraft, updateCraftZone, updateInventoryGrid } from './inventory-ui.js';
import { paintEngStatus, setupUI } from './settings-ui.js';
import { installBridge } from './bridge.js';

function renderMainUI() {
    let container = $('#rpg-buttons-container');
    if (container.length === 0) {
        container = $('<div id="rpg-buttons-container" style="position:fixed; bottom:20px; right:20px; display:flex; gap:15px; z-index:3000;"></div>');
        $('body').append(container);
    }

    if ($('#rpg-inventory-btn').length === 0) {
        container.append(`
            <div class="rpg-floating-btn" id="rpg-quest-toggle-btn" title="${t('btn_quests')}" style="position:relative; width:50px; height:50px; margin:0; display:flex;">
                <i class="fa-solid fa-clipboard-question"></i><div class="rpg-quest-badge" id="rpg-quest-badge"></div>
            </div>
            <div class="rpg-floating-btn" id="rpg-inventory-btn" title="${t('btn_backpack')}" style="position:static; width:50px; height:50px; margin:0; display:flex;"><i class="fa-solid fa-suitcase"></i></div>
        `);
    }

    if ($('#rpg-inventory-modal').length === 0) {
        $('body').append(`
            <div class="rpg-modal" id="rpg-inventory-modal">
                <div class="rpg-modal-header" id="rpg-inv-drag"><span><i class="fa-solid fa-suitcase"></i> ${t('inv_title')}</span> <i class="fa-solid fa-xmark rpg-modal-close"></i></div>
                <div class="rpg-inv-body">
                    <div class="rpg-items-grid" id="rpg-inv-grid"></div>
                    <div class="rpg-craft-zone">
                        <div class="rpg-craft-title"><i class="fa-solid fa-hammer"></i> ${t('workbench')}</div>
                        <div class="rpg-craft-slot" id="rpg-slot-base" title="${t('click_to_remove')}">${t('slot_base')}</div>
                        <div class="rpg-craft-plus"><i class="fa-solid fa-plus"></i></div>
                        <div class="rpg-craft-slot" id="rpg-slot-mat" title="${t('click_to_remove')}">${t('slot_material')}</div>
                        <button class="rpg-craft-btn" id="rpg-craft-action" disabled>${t('upgrade_item')}</button>
                    </div>
                </div>
            </div>

            <div class="rpg-modal" id="rpg-quest-modal">
                <div class="rpg-modal-header" id="rpg-quest-drag"><span><i class="fa-solid fa-envelope-open-text"></i> ${t('letter')}</span> <i class="fa-solid fa-xmark rpg-modal-close"></i></div>
                <div class="rpg-quest-body" id="rpg-quest-content"></div>
            </div>
        `);
        makeModalDraggable(document.getElementById('rpg-inventory-modal'), document.getElementById('rpg-inv-drag'));
        makeModalDraggable(document.getElementById('rpg-quest-modal'), document.getElementById('rpg-quest-drag'));
        window.addEventListener('resize', () => { if ($('#rpg-quest-modal').hasClass('visible')) fitLetter(); });
        // drag an item from the grid straight onto a workbench slot (click / Shift+click still work)
        [['#rpg-slot-base', 'base'], ['#rpg-slot-mat', 'mat']].forEach(([sel, which]) => {
            const el = document.querySelector(sel); if (!el) return;
            el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop-hover'); });
            el.addEventListener('dragleave', () => el.classList.remove('drop-hover'));
            el.addEventListener('drop', (e) => {
                e.preventDefault(); el.classList.remove('drop-hover');
                const id = e.dataTransfer.getData('text/plain'); if (!id) return;
                const item = (store.gameState.inventory || []).find(i => i.id === id); if (!item) return;
                if (which === 'base') { store.craftSlotBase = item; if (store.craftSlotMaterial && store.craftSlotMaterial.id === item.id) store.craftSlotMaterial = null; }
                else { if (store.craftSlotBase && store.craftSlotBase.id === item.id) return; store.craftSlotMaterial = item; }
                updateCraftZone();
            });
        });
    }

    if (!store.settings.enabled) {
        $('#rpg-inventory-btn').hide();
        $('#rpg-quest-toggle-btn').hide();
        return;
    } else {
        $('#rpg-inventory-btn').show();
        $('#rpg-quest-toggle-btn').show();
    }

    $('#rpg-inventory-btn').off('click').on('click', () => { updateInventoryGrid(); $('#rpg-inventory-modal').toggleClass('visible'); });
    $('#rpg-quest-toggle-btn').off('click').on('click', () => { renderQuestPanelContent(); $('#rpg-quest-modal').toggleClass('visible'); $('#rpg-quest-badge').removeClass('active'); });
    // Delegated + namespaced, and scoped to OUR modals only: a blanket
    // $('.rpg-modal-close').off('click') here used to strip the Map extension's
    // close handlers too (and vice versa) — they only worked by luck.
    $(document).off('click.rpgEngineClose').on('click.rpgEngineClose', '#rpg-inventory-modal .rpg-modal-close, #rpg-quest-modal .rpg-modal-close', function() { $(this).closest('.rpg-modal').removeClass('visible'); });
    $('#rpg-craft-action').off('click').on('click', processCraft);
    $('#rpg-slot-base').off('click').on('click', () => { store.craftSlotBase = null; updateCraftZone(); });
    $('#rpg-slot-mat').off('click').on('click', () => { store.craftSlotMaterial = null; updateCraftZone(); });
}

hooks.onRestored = () => toastr.success(t('toast_restore'));
hooks.onLoad = (context) => {
    if (!store.gameState.lootGenerated && context.chat && context.chat.length > 0) {
        generateStartingLoot();
    }
    renderQuestPanelContent();
    updateContextInjection();
    restoreMagnifyingGlasses();
    updateInventoryGrid();
    paintEngStatus();
};
hooks.onSave = paintEngStatus;
hooks.onInventoryChanged = updateInventoryGrid;
hooks.onMainUI = renderMainUI;
hooks.onQuestRender = renderQuestPanelContent;
hooks.onContextInjection = updateContextInjection;
hooks.onCraftUpdate = updateCraftZone;
hooks.onStatusPaint = paintEngStatus;

// === REMOVING ITEMS FROM INVENTORY ===
eventSource.on(event_types.MESSAGE_SENT, (messageId) => {
    if (!store.settings.enabled) return;
    syncChat();   // item rolls must resolve against the chat the message was sent in
    const msg = getContext().chat[messageId];
    if (!msg || !msg.is_user) return;

    // IMPORTANT: use string IDs (letters+digits)
    const rollRegex = /\[RPG_ITEM_ROLL:([a-zA-Z0-9]+)\]/g;
    let match;
    let modifiedText = msg.mes;
    let usedItems = [];

    while ((match = rollRegex.exec(msg.mes)) !== null) {
        const itemId = match[1];
        const itemIndex = store.gameState.inventory.findIndex(i => i.id === itemId);
        if (itemIndex !== -1) {
            const item = store.gameState.inventory[itemIndex];
            const isSuccess = (Math.random() * 100) <= item.chance;
            /* These two go into the CHAT MESSAGE, so the main model reads them as part of
               the scene. "The player" reads as a third party standing next to the
               character, and the model starts mixing the two up. {{user}} is the macro
               SillyTavern replaces with the actual persona name, so the sentence names
               the same person the rest of the message is about.

               The other "The player" lines in this file are prompts for the SECOND
               model — an analyst that is being told about the player — and are left
               alone on purpose. */
            const resultText = isSuccess ?
                `\n[{{user}} successfully used the item "${item.name}". Describe the positive consequences for {{user}}.]` :
                `\n[{{user}} tried to use "${item.name}" but FAILED. Describe the negative consequences or a counter-attack.]`;
            modifiedText = modifiedText.replace(match[0], resultText);
            usedItems.push(item.id);
        } else {
            modifiedText = modifiedText.replace(match[0], '');
        }
    }

    if (modifiedText !== msg.mes) {
        msg.mes = modifiedText;
        if (usedItems.length > 0) {
            // Remove items from inventory PERMANENTLY
            store.gameState.inventory = store.gameState.inventory.filter(i => !usedItems.includes(i.id));
        }
        try {
            const mesTextEl = document.querySelector(`#chat .mes[mesid="${messageId}"] .mes_text`);
            if (mesTextEl) {
                const walker = document.createTreeWalker(mesTextEl, NodeFilter.SHOW_TEXT);
                const nodes = [];
                while (walker.nextNode()) nodes.push(walker.currentNode);
                nodes.forEach(n => {
                    if (/\[RPG_ITEM_ROLL:[a-zA-Z0-9]+\]/.test(n.nodeValue)) {
                        n.nodeValue = n.nodeValue.replace(/\s*\[RPG_ITEM_ROLL:[a-zA-Z0-9]+\]/g, '');
                    }
                });
            }
        } catch (e) { /* non-fatal visual strip */ }
        saveChatDebounced();
        saveGameState();
        updateInventoryGrid();
    }
});

installBridge();

jQuery(() => {
    loadSettings();
    pruneOldStates();
    setupUI();

    // Load state on startup
    if (getContext().chatId) {
        loadGameState();
        renderMainUI();
    }

    eventSource.on(event_types.CHAT_CHANGED, (chatIdArg) => {
        // Release the previous chat's state at once: other modules react to this event too, and a
        // bridge call made before the switch completes must not save into the new chat.
        clearPending();
        store.stateReady = false;
        store.currentChatId = null;
        store.pendingChatId = chatIdArg || null;
        store.gameState = freshGameState();
        // wait until ST switches chatId, otherwise the previous chat state is loaded
        setTimeout(() => {
            loadGameState(store.pendingChatId || getContext().chatId);
            renderMainUI();
        }, 100);
    });

    if (!document.documentElement.dataset.rpgEngPendingBound) {
        document.documentElement.dataset.rpgEngPendingBound = '1';
        document.addEventListener('click', (e) => {
            if (!store.settings.enabled || !store.pendingItems.length) return;
            if (e.target && e.target.closest && e.target.closest('#send_but')) flushPendingToTextarea();
        }, true);
        document.addEventListener('keydown', (e) => {
            if (!store.settings.enabled || !store.pendingItems.length) return;
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing && e.target && e.target.id === 'send_textarea') {
                flushPendingToTextarea();
            }
        }, true);
    }

    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, () => { restoreMagnifyingGlasses(); });
    eventSource.on(event_types.MESSAGE_EDITED, () => { restoreMagnifyingGlasses(); });
    eventSource.on(event_types.MESSAGE_RECEIVED, async (id) => { await checkEventTrigger(Number(id)); });
});

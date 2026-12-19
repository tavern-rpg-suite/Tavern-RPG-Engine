import { store, hooks, saveSettings, loadGameState } from './state.js';
import { escapeHtml } from './utils.js';
import { LANGUAGES, t } from './i18n.js';

// === SETTINGS MENU ===
export function settingsHtml() {
    // open groups in frames, an emoji each, as RPG Map and Character Lens have them
    const sub = (title, body) => `<div class="rpg-eng-sub"><div class="rpg-eng-subhead">${title}</div>${body}</div>`;
    const row = (id, label, attrs) => `<div class="rpg-eng-srow"><label for="${id}">${label.replace(/:\s*$/, '')}</label><input type="number" id="${id}" class="text_pole" ${attrs}></div>`;
    const langOptions = LANGUAGES.map(l => `<option value="${escapeHtml(l.code)}">${escapeHtml(l.label)}</option>`).join('\n                    ');
    return `
<div class="extension_settings rpg-engine-settings">
    <div class="inline-drawer">
        <div class="rpg-engine-toggle inline-drawer-header" style="cursor: pointer;">
            <b><i class="fa-solid fa-dice-d20"></i> ${t('set_title')}</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content" style="display: none; padding-top: 6px;">
            <div class="rpg-eng-top">
                <label class="checkbox_label"><input type="checkbox" id="rpg-eng-enabled"> ${t('set_enable')}</label>
                <select id="rpg-eng-lang" class="text_pole" title="${escapeHtml(t('set_lang'))}" aria-label="${escapeHtml(t('set_lang'))}">
                    ${langOptions}
                </select>
            </div>
            <div id="rpg-eng-status" class="rpg-eng-status" role="status" aria-live="polite"></div>
            ${sub(`🔌 ${t('sec_api')}`, `
                <small id="rpg-eng-via" style="display:none; margin: 2px 0 6px; font-size: .8rem; opacity: .85;">${escapeHtml(t('set_via_hub'))}</small>
                <input type="text" id="rpg-eng-base" class="text_pole" placeholder="${t('set_url')}" aria-label="${escapeHtml(t('set_url'))}">
                <input type="password" id="rpg-eng-key" class="text_pole" placeholder="${t('set_key')}" aria-label="${escapeHtml(t('set_key'))}">
                <input type="text" id="rpg-eng-model" class="text_pole" placeholder="${t('set_model')}" aria-label="${escapeHtml(t('set_model'))}">`)}
            ${sub(`✉️ ${t('sec_events')}`, `
                <div class="rpg-eng-srow"><label for="rpg-eng-min">${t('set_event_every')}</label><span class="rpg-eng-pair"><input type="number" id="rpg-eng-min" class="text_pole" min="1"> ${t('set_to')} <input type="number" id="rpg-eng-max" class="text_pole" min="2"></span></div>
                ${row('rpg-eng-depth', t('set_depth'), 'min="0"')}
                <label class="checkbox_label"><input type="checkbox" id="rpg-eng-inchat"> <span>${t('set_inchat')}</span></label>`)}
            ${sub(`🎒 ${t('sec_bag')}`, `
                ${row('rpg-eng-cap', t('set_capacity'), 'min="1"')}
                <label class="checkbox_label"><input type="checkbox" id="rpg-eng-gm"> <span>${t('set_gm')}</span></label>`)}
            ${sub(`💬 ${t('sec_chat')}`, `
                <label class="checkbox_label"><input type="checkbox" id="rpg-eng-announce"> <span>${t('set_announce')}</span></label>`)}
        </div>
    </div>
</div>
`;
}

/* (1.15.0) What the engine is doing, said in its own settings: the backpack, the coins, the next event.
   Only reads the chat's state — nothing is asked of a model or changed. */
export function paintEngStatus() {
    const el = document.getElementById('rpg-eng-status');
    if (!el) return;
    let html;
    if (!store.settings.enabled) html = escapeHtml(t('st_off'));
    else if (!store.stateReady || !store.currentChatId) html = escapeHtml(t('st_nochat'));
    else {
        const inv = Array.isArray(store.gameState.inventory) ? store.gameState.inventory : [];
        const w = Math.round(inv.reduce((a, i) => a + ((typeof i.weight === 'number') ? i.weight : 1), 0) * 10) / 10;
        const parts = [t('st_bag', { n: inv.length, w, cap: store.settings.carryCapacity || 50 }), t('st_coins', { n: Math.max(0, Math.round(Number(store.gameState.coins) || 0)) })];
        parts.push(store.gameState.activeEvent ? t('st_letter') : t('st_next', { n: Math.max(1, Number(store.gameState.messagesUntilEvent) || 1) }));
        html = `<b>${escapeHtml(t('st_now'))}:</b> ${parts.map(escapeHtml).join(' · ')}`;
    }
    el.innerHTML = html;
}

export function setupUI() {
    $('#extensions_settings').append(settingsHtml());
    $('.rpg-engine-settings .rpg-engine-toggle').on('click', function() {
        $(this).next('.inline-drawer-content').slideToggle();
        $(this).find('.inline-drawer-icon').toggleClass('down up');
    });

    $('#rpg-eng-enabled').prop('checked', store.settings.enabled).on('change', function() {
        store.settings.enabled = this.checked; saveSettings();
        hooks.onMainUI?.(); loadGameState(); paintEngStatus();
    });
    $('#rpg-eng-base').val(store.settings.baseUrl).on('change', function() { store.settings.baseUrl = $(this).val(); saveSettings(); });
    // (1.14.8) the Suite Hub's «Tavern's model» writes a placeholder address here: said in words, not left as a riddle
    const viaNote = () => $('#rpg-eng-via').css('display', /^https:\/\/tavern-suite\.invalid\b/.test(String(store.settings.baseUrl || '')) ? 'block' : 'none');
    viaNote();
    window.removeEventListener('rpg:hub-conn', window.__rpgEngVia || (() => { }));
    window.__rpgEngVia = () => { $('#rpg-eng-base').val(store.settings.baseUrl); $('#rpg-eng-key').val(store.settings.apiKey); $('#rpg-eng-model').val(store.settings.model); viaNote(); };
    window.addEventListener('rpg:hub-conn', window.__rpgEngVia);
    $('#rpg-eng-key').val(store.settings.apiKey).on('change', function() { store.settings.apiKey = $(this).val(); saveSettings(); });
    $('#rpg-eng-model').val(store.settings.model).on('change', function() { store.settings.model = $(this).val(); saveSettings(); });
    $('#rpg-eng-min').val(store.settings.eventMinMessages).on('change', function() { store.settings.eventMinMessages = Math.max(1, parseInt($(this).val()) || 10); $(this).val(store.settings.eventMinMessages); saveSettings(); });
    $('#rpg-eng-max').val(store.settings.eventMaxMessages).on('change', function() { store.settings.eventMaxMessages = Math.max(2, parseInt($(this).val()) || 30); $(this).val(store.settings.eventMaxMessages); saveSettings(); });
    $('#rpg-eng-depth').val(store.settings.injectDepth).on('change', function() { store.settings.injectDepth = Math.max(0, parseInt($(this).val()) || 0); $(this).val(store.settings.injectDepth); saveSettings(); });
    // the depth only means something in the chat: at the top of the prompt SillyTavern ignores it
    const depthLock = () => $('#rpg-eng-depth').css('opacity', store.settings.inChat ? '' : '0.55').attr('title', store.settings.inChat ? '' : t('set_depth_off'));
    $('#rpg-eng-inchat').prop('checked', !!store.settings.inChat).on('change', function() { store.settings.inChat = this.checked; saveSettings(); depthLock(); hooks.onContextInjection?.(); });
    depthLock();
    $('#rpg-eng-cap').val(store.settings.carryCapacity).on('change', function() { store.settings.carryCapacity = Math.max(1, parseInt($(this).val()) || 50); saveSettings(); hooks.onContextInjection?.(); });
    $('#rpg-eng-gm').prop('checked', store.settings.gmMode).on('change', function() { store.settings.gmMode = this.checked; saveSettings(); hooks.onInventoryChanged?.(); });
    $('#rpg-eng-announce').prop('checked', store.settings.announceUse !== false).on('change', function() { store.settings.announceUse = this.checked; saveSettings(); });
    $('#rpg-eng-lang').val(store.settings.language || 'en').on('change', function() {
        store.settings.language = $(this).val(); saveSettings();
        // rebuilt where it was, not at the end of the list
        const mark = $('<div class="rpg-eng-mark"></div>').insertBefore($('.rpg-engine-settings').first());
        $('.rpg-engine-settings').remove();
        setupUI();
        mark.replaceWith($('.rpg-engine-settings').detach());
        $('.rpg-engine-settings .inline-drawer-content').show();
        $('.rpg-engine-settings .inline-drawer-icon').removeClass('down').addClass('up');
        hooks.onMainUI?.();
        relabelEngine();
        hooks.onQuestRender?.();
        hooks.onInventoryChanged?.();
        paintEngStatus();
    });
    paintEngStatus();
}

/* The backpack and the letter windows are built once; a language switch left their fixed words
   (title, workbench, slots, buttons) in the old language. They follow it now. */
export function relabelEngine() {
    $('#rpg-inv-drag > span').html(`<i class="fa-solid fa-suitcase"></i> ${escapeHtml(t('inv_title'))}`);
    $('#rpg-quest-drag > span').html(`<i class="fa-solid fa-envelope-open-text"></i> ${escapeHtml(t('letter'))}`);
    $('#rpg-inventory-modal .rpg-craft-title').html(`<i class="fa-solid fa-hammer"></i> ${escapeHtml(t('workbench'))}`);
    $('#rpg-slot-base, #rpg-slot-mat').attr('title', t('click_to_remove'));
    $('#rpg-craft-action').text(t('upgrade_item'));
    $('#rpg-inventory-btn').attr('title', t('btn_backpack'));
    $('#rpg-quest-toggle-btn').attr('title', t('btn_quests'));
    hooks.onCraftUpdate?.();
}

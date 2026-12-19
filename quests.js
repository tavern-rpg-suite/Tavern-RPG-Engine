import { getContext } from '../../../extensions.js';
import { setExtensionPrompt, extension_prompt_roles } from '../../../../script.js';
import { PROMPT_KEY, store, evtRange, rollEventCounter, ownsChat, syncChat, saveGameState } from './state.js';
import { aiName, escapeHtml, normItem } from './utils.js';
import { genLang, t } from './i18n.js';
import { randomEventPrompt } from './prompts.js';
import { callAI } from './api.js';
import { grabEngScroll, restoreEngScroll, makeModalDraggable } from './ui-helpers.js';

// === EVENT SYSTEM (PLAYER-FOCUSED) ===
export async function checkEventTrigger(messageId) {
    if (!store.settings.enabled) return;
    syncChat();                       // make sure we count against the chat that is actually open
    if (store.gameState.activeEvent) return;
    // one reply counts once: a swipe or a regeneration of the same reply fires this again
    if (Number.isInteger(messageId)) { if (store.gameState.evtTickId === messageId) return; store.gameState.evtTickId = messageId; }

    // self-heal: empty/broken counter or above the new max -> recompute by the current interval
    if (!Number.isFinite(store.gameState.messagesUntilEvent) || store.gameState.messagesUntilEvent > evtRange().hi) {
        store.gameState.messagesUntilEvent = rollEventCounter();
    }

    store.gameState.messagesUntilEvent--;
    if (store.gameState.messagesUntilEvent <= 0) {
        await generateRandomEvent();
    }
    saveGameState(false);   // fires every message — keep it debounced, don't hammer the server
}

export async function generateRandomEvent() {
    const myChat = store.currentChatId;
    try {
        const context = getContext();
        const chat = context.chat;
        const recentHistory = chat.slice(-10).map(m => `${m.name}: ${m.mes}`).join('\n\n');

        // Event must target the PLAYER!
        const sysPrompt = randomEventPrompt(genLang());
        const result = await callAI(sysPrompt, `History:\n${recentHistory}`, 4000);
        if (!ownsChat(myChat)) return;

        const title = aiName(result && result.title, null, 80);
        // the whole description: it used to be cut at 600 characters, mid-word — a long event lost its end
        const desc = aiName(result && result.desc, null, 6000);
        if (!title || !desc) { // empty OR junk ("-1", numbers) — don't show a broken card, retry soon
            store.gameState.messagesUntilEvent = 2; saveGameState();
            return;
        }
        const rw = result.reward_item;
        const rwName = rw ? aiName(rw.name, null, 50) : null;
        store.gameState.activeEvent = {
            title,
            desc,
            reward: rwName ? { name: rwName, desc: aiName(rw.desc, '', 140) || '' } : null,
            status: 'new'
        };

        store.gameState.messagesUntilEvent = rollEventCounter();
        saveGameState(); renderQuestPanelContent();
        $('#rpg-quest-badge').addClass('active'); toastr.info(t('toast_new_event'));
    } catch (e) {
        console.error('[RPG Engine] Event generation error:', e);
        toastr.error(t('toast_event_err'));
        store.gameState.messagesUntilEvent = 3; // do not spam: retry in a couple of messages
        saveGameState();
    }
}

export function waxSealSvg() {
    return `<svg class="rpg-wax-svg" viewBox="0 0 100 126" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="wax seal">
        <defs>
            <radialGradient id="rpgWaxG" cx="38%" cy="30%" r="78%">
                <stop offset="0%" stop-color="#dc6155"/><stop offset="45%" stop-color="#b3413a"/><stop offset="100%" stop-color="#6c1d19"/>
            </radialGradient>
            <linearGradient id="rpgRibG" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#8f2a24"/><stop offset="100%" stop-color="#5d1613"/>
            </linearGradient>
            <filter id="rpgWaxEdge"><feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="2" seed="11" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="5"/></filter>
        </defs>
        <g class="rpg-wax-rib"><path d="M40 62 L28 114 L41 105 L50 117 L49 66 Z" fill="url(#rpgRibG)"/><path d="M60 62 L72 114 L59 105 L50 117 L51 66 Z" fill="url(#rpgRibG)"/></g>
        <g filter="url(#rpgWaxEdge)"><circle cx="50" cy="48" r="33" fill="#591815"/><circle cx="50" cy="48" r="31" fill="url(#rpgWaxG)"/></g>
        <ellipse cx="40" cy="35" rx="11" ry="7" fill="rgba(255,196,178,0.28)"/>
        <circle cx="50" cy="48" r="25" fill="none" stroke="rgba(66,14,12,0.55)" stroke-width="2"/>
        <circle cx="50" cy="48" r="28.5" fill="none" stroke="rgba(60,14,12,0.5)" stroke-width="2.6" stroke-dasharray="1.6 3.5"/>
        <path transform="translate(50,48)" d="M0,-15 L4.3,-4.6 L15.2,-4.6 L6.5,2.2 L9.5,12.8 L0,6.4 L-9.5,12.8 L-6.5,2.2 L-15.2,-4.6 L-4.3,-4.6 Z"
            fill="#7a221d" stroke="rgba(255,196,176,0.4)" stroke-width="0.8" stroke-linejoin="round"/>
    </svg>`;
}

export function dispatchSealSvg() {
    return `<svg class="dsp-seal" viewBox="0 0 70 96" xmlns="http://www.w3.org/2000/svg">
        <path d="M26 52 L20 92 L30 80 L35 92 L40 80 L50 92 L44 52 Z" fill="#8a1f15"/>
        <circle cx="35" cy="34" r="30" fill="none" stroke="#7a1a12" stroke-width="7" stroke-dasharray="2.5 4.5"/>
        <circle cx="35" cy="34" r="27" fill="#a82a1e"/>
        <circle cx="35" cy="34" r="27" fill="none" stroke="#6f160d" stroke-width="2"/>
        <circle cx="35" cy="34" r="19" fill="none" stroke="#cf5142" stroke-width="1.5" opacity=".7"/>
        <path d="M35 18 l4.6 9.6 10.4 1.3 -7.7 7.2 2 10.3 -9.3-5.1 -9.3 5.1 2-10.3 -7.7-7.2 10.4-1.3Z" fill="#f0d9a0"/>
    </svg>`;
}

export function dispatchClosedSealSvg() {
    return `<svg class="dsp-seal-c" viewBox="0 0 70 70" xmlns="http://www.w3.org/2000/svg">
        <circle cx="35" cy="35" r="30" fill="none" stroke="#7a1a12" stroke-width="7" stroke-dasharray="2.5 4.5"/>
        <circle cx="35" cy="35" r="27" fill="#a82a1e"/>
        <circle cx="35" cy="35" r="27" fill="none" stroke="#6f160d" stroke-width="2"/>
        <path d="M35 19 l4.6 9.6 10.4 1.3 -7.7 7.2 2 10.3 -9.3-5.1 -9.3 5.1 2-10.3 -7.7-7.2 10.4-1.3Z" fill="#f0d9a0"/>
    </svg>`;
}

export function renderQuestPanelContent() {
    const content = $('#rpg-quest-content');
    if (content.length === 0) return;
    const keepScroll = grabEngScroll();

    const FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7h6l2 2h10v10H3z"/></svg>';
    const CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    const GIFT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 9h16v11H4zM4 9l1-4h14l1 4M12 5v15"/></svg>';
    const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    const XC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/></svg>';
    const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 13l4 4L19 7"/></svg>';
    const ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 12h13M11 6l6 6-6 6M20 5v14"/></svg>';

    if (!store.gameState.activeEvent) {
        content.removeData('evKey');
        content.html(`<div class="dsp-fit"><div class="dsp dsp-empty">
            <div class="dsp-empty-card">
                <div class="dsp-empty-stamp">${escapeHtml(t('no_mail'))}</div>
                <div class="dsp-env-closed">${dispatchClosedSealSvg()}</div>
                <h2>${escapeHtml(t('q_quiet_h'))}</h2>
                <p>${escapeHtml(t('q_quiet_p'))}</p>
            </div>
        </div></div>`);
        fitLetter();

        const emptyDrag = content.find('.dsp-empty-card')[0];
        if (emptyDrag) makeModalDraggable(document.getElementById('rpg-quest-modal'), emptyDrag);
        return;
    }

    const e = store.gameState.activeEvent;
    const isNew = e.status === 'new';
    const descHtml = String(e.desc || '').split(/\n\s*\n/).map(p => `<p>${escapeHtml(p.trim())}</p>`).join('') || `<p>${escapeHtml(e.desc || '')}</p>`;
    const rewardName = e.reward ? escapeHtml(e.reward.name) : escapeHtml(t('experience'));
    const badge = isNew
        ? `<div class="dsp-badge">${FOLDER}${escapeHtml(t('new_case'))}</div>`
        : `<div class="dsp-badge prog">${CLOCK}${escapeHtml(t('in_progress'))}</div>`;
    const actions = isNew
        ? `<button class="dsp-btn dsp-accept" id="rpg-q-accept">${PLAY}${escapeHtml(t('accept'))}</button>
           <button class="dsp-btn dsp-ignore" id="rpg-q-reject">${XC}${escapeHtml(t('ignore'))}</button>`
        : `<button class="dsp-btn dsp-accept" id="rpg-q-win">${CHECK}${escapeHtml(t('complete'))}</button>
           <button class="dsp-btn dsp-ignore" id="rpg-q-fail">${XC}${escapeHtml(t('fail'))}</button>`;

    /* The same letter drawn again (accepted, language switched, panel reopened while open): it
       stays where it is. Playing the arrival again made it slide back into its envelope and out —
       the event seemed to vanish and come back. A new event still arrives with the whole show. */
    const evKey = `${e.title}\u0001${e.desc}`;
    const still = content.data('evKey') === evKey && content.find('.dsp-letter').length > 0;
    content.data('evKey', evKey);
    content.html(`<div class="dsp-fit"><div class="dsp${still ? ' dsp-still' : ''}">
        <div class="dsp-stack">
            <div class="dsp-envelope"></div>
            ${dispatchSealSvg()}
            <div class="dsp-letter" id="rpg-q-drag">
                <button class="dsp-close" id="rpg-q-close" aria-label="${escapeHtml(t('close_lbl'))}">✕</button>
                ${badge}
                <div class="dsp-title-wrap"><span class="dsp-title">${escapeHtml(e.title)}<span class="dsp-hl"></span></span></div>
                <div class="dsp-body">${descHtml}</div>
                ${isNew ? '' : `<div class="dsp-hint">${escapeHtml(t('play_hint'))}</div>`}
                <div class="dsp-reward">
                    <div class="dsp-gift">${GIFT}</div>
                    <div><div class="dsp-k">${escapeHtml(t('reward'))}</div><div class="dsp-n">${rewardName}</div></div>
                </div>
                <div class="dsp-actions">${actions}</div>
                <button class="dsp-insert" id="rpg-q-insert" title="${escapeHtml(t('insert_title'))}">${ARROW}${escapeHtml(t('insert_event'))}</button>
            </div>
        </div>
    </div></div>`);

    if (isNew) {
        $('#rpg-q-accept').on('click', () => {
            store.gameState.activeEvent.status = 'accepted';
            saveGameState(); renderQuestPanelContent(); updateContextInjection();
            toastr.info(t('toast_event_started'));
        });
        $('#rpg-q-reject').on('click', () => {
            toastr.warning(t('toast_event_ignored'));
            clearEvent(); $('#rpg-quest-modal').removeClass('visible');
        });
    } else {
        $('#rpg-q-win').on('click', () => {
            if (store.gameState.activeEvent.reward) {
                store.gameState.inventory.push(normItem(store.gameState.activeEvent.reward));
                toastr.success(t('toast_reward', { name: store.gameState.activeEvent.reward.name }));
            }
            clearEvent(); $('#rpg-quest-modal').removeClass('visible');
        });
        $('#rpg-q-fail').on('click', () => {
            toastr.error(t('toast_failed'));
            const v = (window.RPG && window.RPG.vitals && window.RPG.vitals.available) ? window.RPG.vitals : null;
            if (v && typeof v.addBuff === 'function') {
                v.addBuff({ name: t('event_fail_debuff_name'), effect: t('event_fail_debuff_eff'), kind: 'debuff', duration: 4 });
                toastr.info(t('toast_fail_debuff'));
            } else {
                store.gameState.activeDebuff = `Player failed the current event and is suffering a minor setback or bad luck in the current situation.`;
            }
            clearEvent(); $('#rpg-quest-modal').removeClass('visible');
        });
    }

    $('#rpg-q-insert').off('click').on('click', insertEventToChat);
    $('#rpg-q-close').off('click').on('click', () => $('#rpg-quest-modal').removeClass('visible'));
    fitLetter();
    const dragEl = document.getElementById('rpg-q-drag') || content.find('.dsp-empty-card')[0];
    if (dragEl) makeModalDraggable(document.getElementById('rpg-quest-modal'), dragEl);
    restoreEngScroll(keepScroll);
}

export function fitLetter() {
    const fit = document.querySelector('#rpg-quest-content .dsp-fit');
    const card = document.querySelector('#rpg-quest-content .dsp');
    if (!fit || !card) return;
    // Resetting the transform made the browser lay the letter out unscaled, and that
    // intermediate state gets painted — the card jumps to full size and back on every
    // redraw. Measured before anything is written instead: getBoundingClientRect
    // reports the SCALED height, so the previous scale is divided back out.
    const prev = fit.dataset.scale ? parseFloat(fit.dataset.scale) : 1;
    const naturalH = card.getBoundingClientRect().height / (prev || 1) + 30;
    const availW = Math.min(420, window.innerWidth * 0.96) - 4;
    const availH = window.innerHeight - 64;
    const s = Math.min(1, availW / 410, availH / naturalH);
    fit.style.transformOrigin = 'top center';
    fit.style.transform = 'scale(' + s + ')';
    fit.style.height = (naturalH * s) + 'px';
    fit.dataset.scale = String(s);
}

export function insertEventToChat() {
    if (!store.gameState.activeEvent) return;
    const e = store.gameState.activeEvent;
    const ta = $('#send_textarea');
    ta.val(`*${e.title}*\n\n${e.desc}`).trigger('input');
    ta.focus();
    toastr.success(t('toast_event_inserted'));
}

export function clearEvent() {
    store.gameState.activeEvent = null; saveGameState(); renderQuestPanelContent(); updateContextInjection();
}

// where the note goes: the top of the prompt (as always), or the chat at its depth
export function injPos() { return store.settings.inChat ? 1 : 2; }

export function updateContextInjection() {
    if (!store.settings.enabled || store.settings.injectDepth < 0) return;
    let text = "";
    if (store.gameState.activeEvent && store.gameState.activeEvent.status === 'accepted') {
        text += `\n[Event currently happening: ${store.gameState.activeEvent.desc}]\n`;
    }
    if (store.gameState.activeDebuff) {
        text += `\n[Ongoing situation: ${store.gameState.activeDebuff}]\n`;
        store.gameState.activeDebuff = null; saveGameState();
    }
    const totalW = store.gameState.inventory.reduce((sum, i) => sum + ((typeof i.weight === 'number') ? i.weight : 1), 0);
    const cap = store.settings.carryCapacity || 50;
    if (totalW > cap) text += `\n[${t('inject_encumbered', { w: Math.round(totalW * 10) / 10, cap: cap })}]\n`;
    setExtensionPrompt(PROMPT_KEY, text, injPos(), store.settings.injectDepth, false, extension_prompt_roles.SYSTEM);
}

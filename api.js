import { extension_settings } from '../../../extensions.js';
import { MODULE_NAME, store } from './state.js';

/* ------------------------------------------------------------
   ENDPOINT HANDLING
   Two things only, both about reaching the server — nothing about what is sent
   or how a reply is read.

   normalizeBase: OpenAI-style backends live under /v1. Leave that off —
   "http://localhost:1234" — and the request goes to /chat/completions, which
   LM Studio and KoboldCpp answer with "Unexpected endpoint or method". The
   segment is added only when the address carries no version at all, so
   ".../api/v1" is left exactly as typed.

   wantsStrictJson: response_format is an OpenAI parameter, not a standard one.
   KoboldCpp turns it into a grammar constraint that forbids anything but an
   object — a model that opens with "[" then cannot finish and bails out with
   EOS after a few tokens. Local backends do not get it. Nothing is lost:
   parseLenientJSON already pulls the object out of whatever comes back.
   ------------------------------------------------------------ */
export function normalizeBase(url) {
    let u = String(url || '').trim().replace(/\s+/g, '');
    if (!u) return u;
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/(chat\/completions|completions|images|images\/generations|embeddings)$/i, '');
    if (!/\/v\d+($|\/)/i.test(u)) u += '/v1';
    return u;
}

export function isLocalEndpoint(url) {
    const u = String(url || '').toLowerCase();
    if (!u) return false;
    return /(^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)([:/]|$)/.test(u)
        || /:(5001|5000|8080|8000|1234|11434|5002)(\/|$)/.test(u)
        || /192\.168\.|10\.\d+\.|172\.(1[6-9]|2\d|3[01])\./.test(u);
}

export function wantsStrictJson(url) {
    if (store.settings.strictJson === false) return false;
    return !isLocalEndpoint(url);
}

export const KEY_SOURCES = ['rpg_info_box', 'rpg_status_bar', 'tavern_bonds_engine', 'rpg_living_scene', 'rpg_phone', 'rpg_diary', 'rpg_map_engine', 'rpg_map', 'rpg_dungeons', 'rpg_codex', 'tavern_doors'];

export function isViaEndpoint(url) {
    return /^https:\/\/tavern-suite\.invalid\b/i.test(String(url || '').trim());
}

export function borrowedApi() {
    for (const src of KEY_SOURCES) {
        if (src === MODULE_NAME) continue;
        try {
            const x = extension_settings[src];
            if (!x) continue;
            const u = String(x.baseUrl || '').trim();
            const k = String(x.apiKey || '').trim();
            const m = String(x.model || '').trim();
            if (u && (isLocalEndpoint(u) || isViaEndpoint(u))) {
                return { url: normalizeBase(u), key: k || (isViaEndpoint(u) ? 'tavern-suite' : 'local'), model: m };
            }
            if (k && m) {
                return { url: normalizeBase(u) || 'https://openrouter.ai/api/v1', key: k, model: m };
            }
        } catch (e) { /* broken neighbour settings must not break us */ }
    }
    return { url: '', key: '', model: '' };
}

export function apiConf() {
    const ownUrl = String(store.settings.baseUrl || '').trim();
    const ownKey = String(store.settings.apiKey || '').trim();
    const ownModel = String(store.settings.model || '').trim();
    const isDefaultCloud = !ownUrl || normalizeBase(ownUrl).toLowerCase() === 'https://openrouter.ai/api/v1';
    if (ownUrl && (isLocalEndpoint(ownUrl) || isViaEndpoint(ownUrl))) {
        return { url: normalizeBase(ownUrl), key: ownKey || (isViaEndpoint(ownUrl) ? 'tavern-suite' : 'local'), model: ownModel };
    }
    if (ownKey) {
        return { url: normalizeBase(ownUrl) || 'https://openrouter.ai/api/v1', key: ownKey, model: ownModel };
    }
    if (isDefaultCloud) {
        const b = borrowedApi();
        if (b.key) return b;
    }
    return { url: normalizeBase(ownUrl) || 'https://openrouter.ai/api/v1', key: '', model: ownModel };
}

export function hasApiAccess() { return !!apiConf().key; }

/* Raised across the board. Reasoning models spend part of the budget thinking before
   they write anything, so a limit that used to be comfortable now cuts the answer in
   half — the event text arrives without its ending. Unused budget costs nothing: only
   what is actually generated is billed, so a ceiling that is never reached is free. */
export async function callAI(systemPrompt, userPrompt, maxTokens = 3000) {
    const conf = apiConf();
    if (!conf.key) throw new Error("API key is not set!");
    let endpointUrl = conf.url + '/chat/completions';

    for (let i=0; i<2; i++) {
        try {
            const response = await fetch(endpointUrl, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${conf.key.trim()}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: conf.model,
                    messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
                    temperature: store.settings.temperature,
                    // Without an explicit cap many providers (OpenRouter, free models) apply a tiny
                    // default and CUT the reply mid-sentence — that was the "events arrive truncated"
                    // bug, and a chopped JSON then failed to parse or came back empty.
                    max_tokens: maxTokens,
                    ...(wantsStrictJson(endpointUrl) ? { response_format: { type: "json_object" } } : {})
                })
            });
            if (response.status === 429 && i===0) { await new Promise(r=>setTimeout(r,2000)); continue; }
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const data = await response.json();
            const finish = data.choices?.[0]?.finish_reason;
            let content = (data.choices?.[0]?.message?.content || '').trim();
            const parsed = parseLenientJSON(content);
            if (parsed === null) {
                // The lenient parser already tries to salvage a cut-off reply; reaching
                // here means even that failed, so say which of the two it was.
                console.warn('[RPG Engine] unusable reply (' + (finish || 'no finish_reason') + '):', content.slice(0, 500));
                throw new Error(finish === 'length' ? 'reply truncated' : 'bad JSON');
            }

            /* THE CUT-OFF EVENT TEXT.

               finish_reason "length" means the model ran out of room mid-sentence — the
               answer ends on a half-written word. parseLenientJSON repairs the JSON
               around it and hands back a perfectly valid object, so a truncated event
               was being SAVED as if it were finished. Nothing downstream could tell,
               and it looked like the panel was clipping the text.

               Asked again once, with more room. If it is cut off a second time the
               salvaged text is used rather than nothing, because half an event still
               beats no event. */
            if (finish === 'length' && i === 0) {
                console.warn('[RPG Engine] reply hit the token ceiling; asking again with more room');
                maxTokens = Math.min(8000, Math.round(maxTokens * 1.8));
                continue;
            }
            return parsed;
        } catch(e) { if(i===1) throw e; }
    }
}

// Tolerates a reply that got cut off: closes dangling strings/braces so a truncated
// but mostly-complete event still yields usable data instead of throwing.
export function parseLenientJSON(content) {
    if (!content) return null;
    const start = content.indexOf('{');
    if (start < 0) return null;
    let frag = content.slice(start);
    try { return JSON.parse(frag); } catch (e) { /* try to repair a truncated tail */ }
    // strip a trailing partial token, balance quotes and brackets
    let inStr = false, esc = false, depth = 0, lastSafe = -1;
    const stack = [];
    for (let k = 0; k < frag.length; k++) {
        const ch = frag[k];
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; if (!inStr) lastSafe = k; continue; }
        if (inStr) continue;
        if (ch === '{' || ch === '[') { stack.push(ch === '{' ? '}' : ']'); depth++; }
        else if (ch === '}' || ch === ']') { stack.pop(); depth--; if (depth === 0) lastSafe = k; }
        else if (ch === ',' || /\s/.test(ch)) { if (depth > 0) lastSafe = k; }
    }
    let repaired = frag;
    if (inStr) repaired += '"';                       // close a dangling string
    repaired = repaired.replace(/,\s*$/, '');          // drop a trailing comma
    while (stack.length) repaired += stack.pop();     // close open braces/brackets
    try { return JSON.parse(repaired); } catch (e) { }
    // last resort: parse up to the last balanced point
    if (lastSafe > 0) {
        let head = frag.slice(0, lastSafe + 1);
        const st2 = [];
        let is2 = false, es2 = false;
        for (const ch of head) {
            if (es2) { es2 = false; continue; }
            if (ch === '\\') { es2 = true; continue; }
            if (ch === '"') { is2 = !is2; continue; }
            if (is2) continue;
            if (ch === '{' || ch === '[') st2.push(ch === '{' ? '}' : ']');
            else if (ch === '}' || ch === ']') st2.pop();
        }
        if (is2) head += '"';
        head = head.replace(/,\s*$/, '');
        while (st2.length) head += st2.pop();
        try { return JSON.parse(head); } catch (e) { }
    }
    return null;
}

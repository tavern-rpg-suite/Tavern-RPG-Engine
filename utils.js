// Leaf utilities: item normalisation, string escaping, ingredient matching.

// The model sometimes returns junk instead of a string (-1, 0, "null", bare numbers…).
// String(x || fallback) let it through because -1 is truthy — that is how "-1" events
// and "-1" items were born. A usable AI name must contain at least one letter.
export function aiName(x, fallback = null, maxLen = 60) {
    const s = String(x == null ? '' : x).trim();
    if (s.length < 2 || !/\p{L}/u.test(s)) return fallback;
    if (/^(null|undefined|n\/?a|none|нет|-?\d+)$/i.test(s)) return fallback;
    return s.slice(0, maxLen);
}

export function escapeHtml(x) {
    return String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Unique item ID generator (avoids deletion bugs)
export function genId() { return Math.random().toString(36).substr(2, 9); }

export function calculateChance() {
    const roll = Math.random();
    if (roll > 0.90) return Math.floor(Math.random() * 20) + 80;
    if (roll > 0.60) return Math.floor(Math.random() * 30) + 50;
    return Math.floor(Math.random() * 40) + 10;
}

export const ITEM_TYPES = ['weapon', 'armor', 'clothing', 'material', 'food', 'consumable', 'misc'];
export const TYPE_WEIGHT = { weapon: 1.5, armor: 8, clothing: 1, material: 0.5, food: 0.3, consumable: 0.2, misc: 0.5 };
export function defaultWeight(type) { return (TYPE_WEIGHT[type] != null) ? TYPE_WEIGHT[type] : 0.5; }

export function normItem(item, chance) {
    const type = ITEM_TYPES.includes(item.type) ? item.type : 'misc';
    const out = {
        id: genId(), name: item.name, desc: item.desc || '',
        chance: (typeof chance === 'number') ? chance : calculateChance(),
        type: type,
        weight: (typeof item.weight === 'number' && item.weight > 0) ? item.weight : defaultWeight(type)
    };
    if (typeof item.heal === 'number' && item.heal > 0) out.heal = item.heal;
    if (typeof item.food === 'number' && item.food > 0) out.food = item.food;
    if (item.buff && item.buff.name) out.buff = { name: String(item.buff.name), effect: String(item.buff.effect || ''), kind: item.buff.kind === 'debuff' ? 'debuff' : 'buff', duration: (typeof item.buff.duration === 'number' && item.buff.duration > 0) ? item.buff.duration : null };
    if (typeof item.dur === 'number') { out.dur = item.dur; out.max = (typeof item.max === 'number') ? item.max : item.dur; out.broken = !!item.broken; }
    if (typeof item.grade === 'number') out.grade = item.grade;
    if (typeof item.armor === 'number') out.armor = item.armor;
    if (typeof item.attack === 'number') out.attack = item.attack;
    if (typeof item.patchesLeft === 'number') out.patchesLeft = item.patchesLeft;
    return out;
}

// ============================================================
// INGREDIENT NAME MATCHING
// Generated item names vary in wording and inflection ("sulfur alloy" / "alloy of sulfur"),
// so a literal comparison rejects ingredients the player actually holds. Names are compared
// through a normalised, stemmed, order-independent key instead.
// ============================================================
export const ING_STOP = new Set([
    'of', 'the', 'a', 'an', 'and', 'with', 'from', 'for',
    'из', 'для', 'и', 'с', 'со', 'на', 'в', 'от',
    // generic packaging / portion words that carry no identity
    'кусок', 'кусочек', 'обломок', 'осколок', 'щепотка', 'горсть', 'немного', 'штука', 'порция', 'пучок',
    'piece', 'chunk', 'bit', 'pinch', 'handful', 'portion', 'bunch', 'lump'
]);
export const ING_GRAM = ['ического', 'ическая', 'ически', 'ами', 'ями', 'ого', 'ему', 'ому', 'ыми', 'ими', 'ies', 'ах', 'ях', 'ов', 'ев', 'ей', 'ой', 'ый', 'ий', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ым', 'им', 'ых', 'их', 'ом', 'ем', 'ую', 'юю', 'ся', 'es', 'а', 'я', 'ы', 'и', 'у', 'ю', 'е', 'о', 'ь', 'й', 's'];
export const ING_DERIV = ['ическ', 'енн', 'инн', 'ян', 'ан', 'ск', 'ов', 'ев', 'н'];

export function ingCut(w, list) {
    for (const s of list) if (w.length - s.length >= 3 && w.endsWith(s)) return w.slice(0, -s.length);
    return w;
}
export function ingStem(w) {
    if (w.length <= 3) return w;
    let x = ingCut(w, ING_GRAM);
    x = ingCut(x, ING_DERIV);
    x = ingCut(x, ING_GRAM);
    return x;
}
// "Sulfur alloy" and "alloy of sulfur (piece)" collapse to the same key.
export function ingKey(name) {
    const words = String(name || '')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/\(.*?\)/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter(w => w && !ING_STOP.has(w))
        .map(ingStem)
        .filter(Boolean);
    if (!words.length) return String(name || '').trim().toLowerCase();
    return words.sort().join('|');
}
export function sameIng(a, b) { return !!a && !!b && ingKey(a) === ingKey(b); }

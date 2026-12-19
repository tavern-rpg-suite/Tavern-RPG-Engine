// Prompts sent to the secondary model — keep exact wording untouched.

export function consumablePrompt(item, lang) {
    return `You decide whether an item could be EATEN or DRUNK by a person right now, and its effect.
Item: "${item.name}" (${item.desc || 'no description'}), type "${item.type || 'misc'}".
Only food, drink, medicine, potions, tonics and the like are consumable. A tool, weapon, coin or piece of clothing is NOT.
If consumable, give effects: "heal" (HP restored, 0-60), "food" (satiety restored, 0-50), and optionally a "buff" {"name","effect","duration" in turns}. Use what fits (bread feeds, a potion heals, a tonic buffs). Use 0 where not applicable.
Respond strictly JSON: {"is_consumable": true/false, "heal": 0, "food": 0, "buff": null, "reason": "<one short sentence in ${lang}>"}`;
}

export function convertCoinsPrompt(item, lang) {
    return `You decide whether an item a player holds IS money — currency or a direct store of monetary value they could simply pocket as coins WITHOUT needing a buyer (coins, banknotes, a coin purse, loose gold/silver, gems, bullion, a valuable ring). A regular tool, weapon, food or piece of clothing is NOT money — those must be sold to a vendor, not converted.
Item: "${item.name}" (${item.desc || 'no description'}), type "${item.type || 'misc'}".
If it is money/valuables, give how many coins it becomes (be reasonable: a few loose coins ~1-15, a fat purse ~30-80, a gem ~20-120). If it is not money, set is_money false.
Respond strictly JSON: {"is_money": true/false, "coins": <integer>, "reason": "<one short sentence in ${lang}>"}`;
}

export function startingLootPrompt(lore, firstMessage, lang) {
    return `You are a Game Master. Generate 3 basic starting items for the player.
CRITICAL RULES:
1. The items MUST perfectly fit the setting and time period (based on lore/story).
2. To encourage crafting, make 1 or 2 of the items "broken", "damaged", or "empty" (e.g., "Broken knife", "Dead flashlight").
3. ALL item names and descriptions MUST be in ${lang}.
4. Give each item a "type" (weapon, armor, clothing, material, food, consumable, misc) and a REALISTIC "weight" in kg for that exact real object (a coin ~0.01, a dagger ~0.4, a sword ~1.5, an iron poker/crowbar ~2-3, a thick coat ~2, plate armor ~10-20). Never default everything to 1 — weigh each object realistically.
5. For "food" items add a "food" number (satiety restored, ~10-40). For "food"/"consumable" you MAY also add "heal" (HP restored) and/or a "buff": {"name":"","effect":"","duration":turns}. Use what fits (bread feeds, a potion heals, a stimulant buffs).

Lore Context: ${lore.substring(0, 500)}
Story Start: ${firstMessage.substring(0, 500)}

Output strictly JSON: {"items": [{"name": "Name", "desc": "Description", "type": "misc", "weight": 1}]}`;
}

export function scanLootPrompt(lang, huntBlock) {
    return `Analyze the provided text. Find 1 or 2 small, logical items the player could pick up. 
Some items can be broken, dirty, or damaged to encourage crafting. 
Do NOT make up impossible items. All names and descriptions MUST be in ${lang}. If nothing logical exists, return an empty array.
IMPORTANT: Do NOT offer items the player ALREADY HAS or has already picked up — avoid duplicates of the owned items listed below (skip anything with the same or an obviously equivalent name).${huntBlock}
Give each item a "type" (weapon, armor, clothing, material, food, consumable, misc) and a REALISTIC "weight" in kg for that exact real object (a coin ~0.01, a knife ~0.3, an iron poker ~2-3, armor ~10+). Do not just use 1 for everything.
Output JSON: {"items": [{"name": "Item name", "desc": "Description", "type": "misc", "weight": 1}]}`;
}

export function craftPrompt(baseItem, matItem, lang) {
    return `You are a realistic game logic arbiter. The player is crafting/combining items.
Base Item: "${baseItem.name}" (${baseItem.desc})
Material to apply: "${matItem.name}" (${matItem.desc})

Determine if combining these makes logical sense in reality.
If it IS logical, invent a new name and description for the Base Item to reflect the upgrade/repair. All output MUST be in ${lang}.
Output strictly JSON: 
{ "logical": true/false, "reason": "Short explanation", "newName": "New improved name", "newDesc": "New description" }`;
}

export function randomEventPrompt(lang) {
    return `You are a Game Master. Based on the recent story, create a short, unexpected, but highly logical random EVENT or QUEST.
CRITICAL RULE: The event MUST directly target the PLAYER (user). It must present a problem, challenge, or choice specifically for the player to solve. Do NOT just describe the AI character doing things. Write the title and description in ${lang}.
Output strictly JSON:
{
  "title": "Event title",
  "desc": "Detailed description of what suddenly happened to the PLAYER so they can react in chat.",
  "reward_item": {"name": "Reward name", "desc": "Reward description"}
}`;
}

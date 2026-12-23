// GM Core's base road maps (p. 116), as the engine names them. The Gamemastery Guide's (p. 57) are the same.
export const ROAD_MAPS = [
  ['brute', 'Brute', 'High Strength, Hit Points and damage; low Reflex and Perception'],
  ['soldier', 'Soldier', 'High AC, Fortitude, attack and damage'],
  ['skill_paragon', 'Skill paragon', 'High Reflex; low Fortitude; add its skills yourself'],
  ['skirmisher', 'Skirmisher', 'High Dexterity and Reflex; low Fortitude'],
  ['sniper', 'Sniper', 'High ranged attack and damage; low Fortitude'],
  ['magical_striker', 'Magical striker', 'High attack and damage, with moderate spells'],
  ['spellcaster', 'Spellcaster', 'High spell DC and Will; low Hit Points and attack'],
]
export const EDITIONS = [['remastered', 'Remastered (ORC)'], ['legacy', 'Legacy (OGL)']]
// The edition of a creature built from scratch, by its steps.
export const editionOf = (steps) => steps[0]?.params.edition ?? 'remastered'
export const newName = (key) => `New ${roadMapName(key).toLowerCase()}`
export const roadMapName = (key) => ROAD_MAPS.find(([k]) => k === key)?.[1] ?? (key[0].toUpperCase() + key.slice(1)).replaceAll('_', ' ')

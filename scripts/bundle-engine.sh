#!/usr/bin/env bash
# Rebuilds the copies of 521-engine that the API (service/internal/engine/engine.js)
# and the web app (web/src/engine.js) run, from a checkout's origin/main. CI can't read that private repo, so the copy is
# checked in. Needs `npm ci` in web/ for esbuild.
#   scripts/bundle-engine.sh [path to 521-engine]
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
engine="${1:-../521-engine}"
ref="${ENGINE_REF:-origin/main}"
git -C "$engine" fetch -q origin
sha="$(git -C "$engine" rev-parse "$ref^{commit}")"
src="$(mktemp -d)"
trap 'rm -rf "${src:?}"' EXIT
git -C "$engine" archive "$sha" package.json src pf2e | tar -x -C "$src"

cat > "$src/lab.js" <<'JS'
import { diff } from './src/index.js';
import { applyStep, tagItems } from './pf2e/apply.js';
export { diff };
export { damageWordsSpan, moveItem, proseSpan, untagItems } from './pf2e/apply.js';
export { levelInputs, calculatedLevel, defaultRank } from './pf2e/level.js';
export { RANKS, RUNE_CHOICES, SKILL_ATTRIBUTES } from './pf2e/rules.js';
export { TABLES } from './pf2e/tables.js';

// tagItems for a creature that may hold copies: a template can add a Strike by
// copying one, lab_id and all. The later of two gets an id of its own.
export function tag(doc, origin) {
  const out = JSON.parse(JSON.stringify(doc));
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      const seen = new Set();
      for (const item of v) {
        if (seen.has(item?.lab_id)) delete item.lab_id;
        else if (item?.lab_id !== undefined) seen.add(item.lab_id);
      }
    }
    Object.values(v).forEach(walk);
  };
  walk(out);
  return tagItems(out, origin);
}

// What a creature built from scratch is before its road map: a fully custom block
// (521-architect content-ref.md), so it has no game-id and no sources. The road maps
// leave out Speed and size: 25 feet and Medium are the usual ones, for the GM to change.
// The Gamemastery Guide's road maps and tables (legacy) are the same as GM Core's.
const blank = (edition = 'remastered') => ({
  name: 'New creature', 'game-obj': 'Monsters', type: 'creature', schema_version: 1.4, edition, sources: [],
  stat_block: { name: 'New creature', type: 'stat_block', creature_type: { name: 'creature_type', subtype: 'creature_type', type: 'stat_block_section', size: 'Medium', traits: [{ name: 'Medium', classes: ['size'], type: 'trait', 'game-obj': 'Traits' }] },
    offense: { speed: { subtype: 'speeds', type: 'stat_block_section', movement: [{ name: '25 feet', movement_type: 'walk', value: 25, subtype: 'speed', type: 'stat_block_section' }] } } },
});

// What /templates/apply takes for an option step (521-architect monster-lab.md section 1): { template, selections }, or
// { reason } if the option or a pick isn't there. entry is the published creature, without lab_ids. The step
// has the ids of its picks; the rules API wants places.
export function option(entry, { option: id, picks }) {
  const found = entry?.options?.find((o) => o.id === id);
  if (!found) return { reason: `the published creature has no option “${id}”` };
  const left = new Map(Object.entries(picks ?? {}).filter(([, ids]) => ids));
  const selections = [];
  for (const [c, change] of (found.changes ?? []).entries()) for (const [e, { operation, selection }] of (change.effects ?? []).entries()) {
    if (operation !== 'select' || !left.has(selection?.id)) continue;
    const option_indices = left.get(selection.id).map((pick) => selection.options.findIndex((o) => o.id === pick));
    if (option_indices.includes(-1)) break; // it stays in left
    left.delete(selection.id);
    if (option_indices.length || selection.options.some((o) => o.default)) selections.push({ id: `c${c}/e${e}`, option_indices });
  }
  if (left.size) return { reason: `${found.name} has no such choice: ${[...left].flat(2).join(', ')}` };
  return { template: { name: found.name, monster_template: { name: found.name, changes: found.changes ?? [] } }, selections };
}

// One bonus, set, level, training or roadmap step on a tagged creature, which is null for a
// roadmap: { status, reason } or { status,
// creature, patches, notes? }, with notes sentences on what else it did, and patches shaped like the rules API's. Items the step
// adds are tagged with its id.
export function apply(doc, step) {
  if (doc === null && step.kind === 'roadmap') doc = blank(step.params?.edition);
  const { doc: after, status, reason, notes } = applyStep(doc, step);
  if (status !== 'applied') return { status, reason };
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isObject(after?.stat_block)) return { status: 'failed', reason: 'it would leave no stat block' };
  const type = after.stat_block.creature_type ?? {};
  if (!isObject(type) || !Number.isInteger(type.level ?? 0)) return { status: 'failed', reason: 'the level must be a whole number' };
  if (type.level == null && doc.stat_block?.creature_type?.level != null) return { status: 'failed', reason: 'it would leave the creature without a level' };
  const creature = tag(after, step.id);
  return { status, creature, patches: { applied_patches: [{ change_category: step.kind, operations: diff(doc, creature) }] }, ...(notes ? { notes } : {}) };
}
JS

# From inside $src, so its path isn't in the output.
bundle() { # <output> <esbuild options>
  local out="$1"
  shift
  (cd "$src" && "$root/web/node_modules/.bin/esbuild" lab.js --bundle "$@" \
    --target=es2022 --charset=utf8 --log-level=warning \
    --banner:js="// Generated by scripts/bundle-engine.sh from 521-engine $sha. Don't edit." \
    --outfile="$root/$out")
  echo "$out: 521-engine $sha"
}
bundle service/internal/engine/engine.js --format=iife --global-name=engine
bundle web/src/engine.js --format=esm

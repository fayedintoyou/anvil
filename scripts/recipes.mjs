// Builds src/core/recipes.json, the recipe list anvil searches and reasons about, from two MIT-licensed
// WoW Forever addons (credited in NOTICE.md), pinned to commits so a rebuild gives the same list:
//
// - Recipe Registry's generated metadata: each recipe's profession, required skill, and how it's learned
//   (`sourceKind`, filled in by hand), plus which recipes are in the game files but not the game.
// - LibProfessionDB's English names, which recipes come free with the profession, and which need a
//   specialty (Elemental Leatherworking, Gnomish Engineering…).
//
// Run `npm run recipes` after moving the pins in scripts/sources.mjs to newer commits.

import { writeFileSync } from 'node:fs';

import { LEARNED, NAMES, PROFESSIONS, SPECIALTIES, SPECIALTY_TRAINERS, UNNAMED_TRAINERS, fetchText, loadRegistry, tableAfter } from './sources.mjs';

// Forever recipes LibProfessionDB has no English name for yet. Each is in Recipe Registry, not removed,
// and its teaching item is in Wowhead's WoW Forever database with the same skill (scripts/audit.mjs).
const MISSING_NAMES = {
  11447: 'Draught of Water Walking',
  1294289: 'Centaur Hoofwarmers',
};
const MAX_SKILL = 300;
// A profession's first camp item (skill 20) is taught by its trainer, and is also a quest reward, so it counts
// from skill like any trainer recipe: in Recipe Registry it's the only camp recipe no item teaches. The camp
// items further up are blueprints from dungeon bosses or other players, so they stay logged. Mana Well is the
// Alchemy one.
const firstCampItem = (learned, r) => learned === 'campsite' && !r.recipeItemId;

/** The specialty whose trainers alone teach a recipe, if they do. Recipe Registry's trainers are Forever's,
 *  so one listing specialty and ordinary trainers alike would be a surprise worth a look: it stops the build. */
function trainerSpecialty(name, id, trainers) {
  const specs = new Set(trainers.map((t) => SPECIALTY_TRAINERS[t]));
  if (!specs.size || (specs.size === 1 && specs.has(undefined))) return undefined;
  if (specs.size > 1) throw new Error(`${name} (${id}): taught by ${trainers.join(', ')}`);
  return [...specs][0];
}

/** The same from LibProfessionDB's trainer lists, which come from later expansions' data, where ordinary
 *  trainers teach the Gnomish and Goblin devices too: there, every trainer listed must be a specialty's. */
function libTrainerSpecialty(trainers) {
  const specs = new Set(trainers.map((t) => SPECIALTY_TRAINERS[t]));
  return specs.size === 1 && !specs.has(undefined) ? [...specs][0] : undefined;
}

const registry = await loadRegistry();
const names = new Map();
const professionOf = new Map();
const requiredSpec = new Map();
for (const [file, prof] of Object.entries(PROFESSIONS)) {
  const table = tableAfter(await fetchText(NAMES, `${NAMES.dir}/enUS/${file}.lua`), 'lib:LoadNames(');
  for (const [id, entry] of Object.entries(table)) {
    names.set(Number(id), entry.name);
    professionOf.set(Number(id), prof);
  }
  const core = tableAfter(await fetchText(NAMES, `${NAMES.dir}/_core/${file}.lua`), 'lib:LoadCore(');
  for (const [id, entry] of Object.entries(core)) {
    if (!entry.requiredSpec) continue;
    const spec = SPECIALTIES[entry.requiredSpec];
    if (!spec) throw new Error(`${file} ${id}: unknown specialty ${entry.requiredSpec}`);
    requiredSpec.set(Number(id), spec);
  }
}
const npcNames = tableAfter(await fetchText(NAMES, `${NAMES.dir}/_core/SourceNames.lua`), 'lib:LoadSourceNames(');
const libSources = tableAfter(await fetchText(NAMES, `${NAMES.dir}/_core/Sources.lua`), 'lib:LoadSources(');
const libTrainers = (id) => (libSources[id]?.t ?? []).map((npc) => npcNames[npc] ?? UNNAMED_TRAINERS[npc] ?? `npc ${npc}`);
const automatic = new Set(
  Object.entries(tableAfter(await fetchText(NAMES, `${NAMES.dir}/_core/AcquireMethods.lua`), 'lib:LoadAcquireMethods('))
    .filter(([, method]) => method === 1)
    .map(([id]) => Number(id)),
);

const rows = [];
const crafting = {};
const skipped = { removed: 0, unnamed: 0, noSkill: 0, beyondCap: 0 };
const counts = {};
for (const [key, r] of Object.entries(registry)) {
  const id = Number(key);
  if (r.removed) {
    skipped.removed++;
    continue;
  }
  const name = names.get(id) ?? MISSING_NAMES[id];
  if (!name) {
    skipped.unnamed++;
    continue;
  }
  const prof = r.profession === 'first_aid' ? 'firstaid' : r.profession;
  if (!Object.values(PROFESSIONS).includes(prof)) throw new Error(`Unknown profession ${r.profession}`);
  // Required skill: Recipe Registry's, else the lowest difficulty threshold, which is the same number.
  // Without requiredSkill, a few recipes' thresholds start at a placeholder 1 (Runecloth Bandage:
  // 1/260/290/320, really learned at 260). Every recipe truly learned at 1 has requiredSkill, so a
  // leading 1 there means the next threshold is the real one.
  const levels = r.skillLevels ?? [];
  const skill = r.requiredSkill ?? (levels[0] === 1 && levels[1] ? levels[1] : levels[0]);
  if (!skill) {
    skipped.noSkill++;
    continue;
  }
  // Past Forever's skill cap: leftovers from later expansions in the game files (Smelt Elementium).
  if (skill > MAX_SKILL) {
    skipped.beyondCap++;
    continue;
  }
  // Recipes that come with the profession count as taught. With no sourceKind, a recipe that no item
  // teaches is a trainer's; one an item teaches is unknown, so it must be logged like any other.
  const source = LEARNED[r.sourceKind] ?? (r.sourceKind ? 'other' : r.recipeItemId ? 'other' : 'trainer');
  const taught = automatic.has(id) || firstCampItem(source, r) ? 'trainer' : source;
  // A specialty's recipe: LibProfessionDB's requiredSpec, or a trainer recipe only specialty trainers teach,
  // in either addon's list. The skill can't imply one (nobody records which specialty a character took), so
  // it's logged. Recipe Registry often names no trainers, so a trainer recipe that a known specialty trainer
  // teaches in LibProfessionDB's list (cut at 12 names), and isn't caught here, stops the build for a look.
  // That can't catch everything: src/core/core.test.ts pins the full list, so a rebuild that changes it is seen.
  const trainers = taught === 'trainer' ? libTrainers(id) : [];
  const spec =
    requiredSpec.get(id) ??
    (taught === 'trainer'
      ? trainerSpecialty(name, id, (r.sourcePlaces ?? []).map((p) => p.name)) ?? libTrainerSpecialty(trainers)
      : undefined);
  if (taught === 'trainer' && !spec && trainers.some((t) => SPECIALTY_TRAINERS[t])) {
    throw new Error(`${name} (${id}): a trainer recipe that specialty trainers teach: ${trainers.join(', ')}`);
  }
  const learned = spec && taught === 'trainer' ? 'specialty' : taught;
  // When unsure, a recipe is logged: a camp item no item teaches, anywhere but the first tier, needs a look.
  if (firstCampItem(source, r) && skill > 20) throw new Error(`${name} (${id}): a camp item at ${skill} with no teaching item`);
  counts[learned] = (counts[learned] ?? 0) + 1;
  rows.push(spec ? [id, name, prof, skill, learned, spec] : [id, name, prof, skill, learned]);
  // Difficulty: the skills where it turns orange, yellow, green and grey. A placeholder 1 (see above) is
  // dropped, and grey is then as far past green as green is past yellow.
  let difficulty = levels.length === 4 && levels[0] === 1 && !r.requiredSkill ? levels.slice(1) : levels.slice(0, 4);
  if (difficulty.length === 3) difficulty = [...difficulty, difficulty[2] + (difficulty[2] - difficulty[1])];
  crafting[id] = {
    reagents: (r.reagents ?? []).map((g) => [g.itemId, g.count]),
    difficulty,
    makes: r.createdItemId ?? 0,
    count: r.createdCount ?? 1,
    taughtBy: r.recipeItemId ?? 0,
  };
}
rows.sort((a, b) => a[0] - b[0]);
writeFileSync(new URL('../src/core/recipes.json', import.meta.url), `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
// Per recipe: reagents as [item id, count], difficulty (orange, yellow, green, grey), the item it makes
// and how many, and the item that teaches it (0 for none). Item names come from `npm run wowhead`.
writeFileSync(
  new URL('../src/core/crafting.json', import.meta.url),
  `{\n${Object.entries(crafting)
    .map(([id, c]) => `"${id}":${JSON.stringify([c.reagents, c.difficulty, c.makes, c.count, c.taughtBy])}`)
    .join(',\n')}\n}\n`,
);
console.log(`${rows.length} recipes`, counts, 'skipped', skipped);

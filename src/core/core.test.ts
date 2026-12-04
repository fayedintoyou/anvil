import { describe, expect, it } from 'vitest';
import { PROFESSIONS, MAX_SKILL } from './types';
import { RECIPES, searchRecipes } from './recipes';
import { RAIDS } from './raids';
import { ESSENTIAL_NAMES } from './essentials';

// The recipe list is generated (scripts/recipes.mjs) from two addons' data; these checks catch a source
// changing shape under a rebuild. Behaviour is covered end to end in e2e/run.mjs.
describe('recipe list', () => {
  it('has every recipe once, in a known profession, at a reachable skill', () => {
    expect(RECIPES.length).toBeGreaterThan(2000);
    expect(new Set(RECIPES.map((r) => r.id)).size).toBe(RECIPES.length);
    const ids = new Set<string>(PROFESSIONS.map((p) => p.id));
    for (const r of RECIPES) {
      expect(ids.has(r.prof), `${r.name}: ${r.prof}`).toBe(true);
      expect(r.skill >= 1 && r.skill <= MAX_SKILL, `${r.name}: ${r.skill}`).toBe(true);
    }
  });

  it('knows trainer recipes from the rest', () => {
    const silk = RECIPES.find((r) => r.name === 'Bolt of Silk Cloth');
    const mooncloth = RECIPES.find((r) => r.name === 'Mooncloth');
    expect(silk?.learned).toBe('trainer');
    expect(mooncloth?.learned).not.toBe('trainer');
    expect(RECIPES.filter((r) => r.learned === 'campsite').length).toBeGreaterThanOrEqual(20);
  });

  it('keeps a specialty’s trainer recipes from counting for everyone', () => {
    // Helm of Fire's trainers teach it only to Elemental leatherworkers (scripts/sources.mjs).
    expect(RECIPES.find((r) => r.name === 'Helm of Fire')).toMatchObject({ learned: 'specialty', spec: 'Elemental' });
    expect(RECIPES.find((r) => r.name === 'Gnomish Death Ray')).toMatchObject({ learned: 'specialty', spec: 'Gnomish' });
    // Recipe Registry names no trainers for this one; LibProfessionDB's list has only Weaponsmith trainers.
    expect(RECIPES.find((r) => r.name === 'Truesilver Champion')).toMatchObject({ learned: 'specialty', spec: 'Weaponsmith' });
    expect(RECIPES.find((r) => r.name === 'Lionheart Helm')).toMatchObject({ learned: 'drop', spec: 'Armorsmith' });
    expect(RECIPES.find((r) => r.name === 'Thick Armor Kit')?.spec).toBeUndefined();
    // The whole list, so a rebuild that loses one (back to counting from skill) or adds one is noticed.
    expect(RECIPES.filter((r) => r.learned === 'specialty').map((r) => r.id)).toEqual([
      9954, 9974, 10003, 10007, 10011, 10015, 10619, 10621, 10630, 10632, 10647, 10650, 12715, 12716, 12717, 12718,
      12754, 12755, 12758, 12759, 12760, 12895, 12897, 12899, 12902, 12903, 12905, 12906, 12907, 12908, 13240, 23486,
      23489, 24654, 24655,
    ]);
  });

  it('takes the real skill where the source has a placeholder 1', () => {
    // Recipe Registry gives these thresholds of 1/260/290/320 and 1/280/282/285 (see scripts/recipes.mjs).
    expect(RECIPES.find((r) => r.name === 'Runecloth Bandage')?.skill).toBe(260);
    expect(RECIPES.find((r) => r.name === 'Tinker: Teleport')?.skill).toBe(280);
  });

  it('counts each profession’s first camp item from skill, and leaves the blueprints logged', () => {
    expect(RECIPES.find((r) => r.name === 'Mana Well')?.learned).toBe('trainer');
    expect(RECIPES.find((r) => r.name === 'Anvil')?.learned).toBe('campsite');
    expect(RECIPES.find((r) => r.name === 'Master Forge')?.learned).toBe('campsite');
  });

  it('has every recipe the raid table names', () => {
    const names = new Set(RECIPES.map((r) => r.name));
    for (const r of RAIDS) for (const name of [...r.needs.map((n) => n.recipe), ...r.gear]) expect(names.has(name), name).toBe(true);
  });

  it('has every essential recipe by name', () => {
    const names = new Set(RECIPES.map((r) => r.name));
    for (const name of ESSENTIAL_NAMES) expect(names.has(name), name).toBe(true);
  });

  it('puts names that start with the search first', () => {
    expect(searchRecipes('mooncl')[0].name).toBe('Mooncloth');
    expect(searchRecipes('titans flask')[0].name).toBe('Flask of the Titans');
  });
});

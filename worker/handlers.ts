import type { ProfessionId, Recipe } from '../src/core/types';
import { isProfessionId, professionName } from '../src/core/professions';
import { isNotable, matchRecipeLines, recipe as recipeById, recipeLabel, searchRecipes } from '../src/core/recipes';
import { checkCharacterName, checkSkill, nameKey } from '../src/core/validate';
import { whoCan } from '../src/core/whocan';
import {
  actorOf,
  choices,
  commandOptions,
  followUp,
  memberOf,
  message,
  modal,
  MOVING,
  modalText,
  updateMessage,
  type Interaction,
  type Option,
} from './discord';
import {
  helpText,
  altText,
  bountiesText,
  changesText,
  cooldownsText,
  craftersText,
  levelText,
  mineText,
  requestMessage,
  wantText,
  whoCanText,
} from './format';
import { COOLDOWNS, recipeFromLink } from '../src/core/crafting';
import type { RequestAction } from './guild-object';
import { raid as raidByKey } from '../src/core/raids';
import { raidPrep, readMuster, type Muster } from './raid';
import { HELP_TOPICS } from './commands';

const get = (options: Option[], name: string) => options.find((o) => o.name === name)?.value;

/** What someone picked from a recipe autocomplete is its id; if they typed a name and sent it instead,
 *  take the best match. */
function pickRecipe(value: unknown, filter?: (r: Recipe) => boolean): Recipe | undefined {
  if (typeof value !== 'string') return undefined;
  const linked = recipeFromLink(value);
  if (linked && (!filter || filter(linked))) return linked;
  if (/^\d+$/.test(value)) {
    const r = recipeById(Number(value));
    if (r && (!filter || filter(r))) return r;
  }
  return searchRecipes(value, filter, 1)[0];
}

function guild(env: Env, i: Interaction) {
  return env.GUILDS.getByName(i.guild_id!);
}

/** A server whose crafting has moved to muster answers everything with one private line. Asked of the
 *  object each time: the flag is never kept here, since a retire can land between two interactions. */
async function moved(env: Env, i: Interaction): Promise<boolean> {
  return Boolean(i.guild_id) && (await guild(env, i).isRetired());
}

export async function autocomplete(env: Env, i: Interaction) {
  if (await moved(env, i)) return choices([]);
  const { sub, options } = commandOptions(i);
  const focused = options.find((o) => o.focused);
  const typed = String(focused?.value ?? '');
  const actor = actorOf(i);
  if (!focused || !i.guild_id || !actor) return choices([]);

  if (focused.name === 'character') {
    const roster = await guild(env, i).roster();
    const typedKey = nameKey(typed.trim());
    return choices(
      roster.characters
        .filter((c) => (c.owner === actor.id || actor.manager) && nameKey(c.name).startsWith(typedKey))
        .sort((a, b) => Number(b.owner === actor.id) - Number(a.owner === actor.id) || a.name.localeCompare(b.name))
        .map((c) => ({ name: c.owner === actor.id ? c.name : `${c.name} (${c.ownerName})`, value: c.name })),
    );
  }

  if (focused.name === 'cooldown') {
    const typedKey = typed.trim().toLowerCase();
    return choices(
      COOLDOWNS.filter((c) => c.name.toLowerCase().includes(typedKey)).map((c) => ({
        name: `${c.name} · ${Math.round(c.seconds / 3600)} h`,
        value: c.key,
      })),
    );
  }

  if (focused.name === 'recipe') {
    const toChoice = (r: Recipe) => ({
      name: `${recipeLabel(r)} · ${professionName(r.prof)} ${r.skill}${r.spec ? ` · ${r.spec}` : ''}`,
      value: String(r.id),
    });
    if (i.data?.name === 'whocan' || i.data?.name === 'want' || i.data?.name === 'bounty') {
      // A pasted Wowhead or game link: offer the recipe it points at.
      const linked = recipeFromLink(typed);
      return choices(linked ? [toChoice(linked)] : searchRecipes(typed).map(toChoice));
    }

    // Adding or removing: only what makes sense for the character named so far, or the one it'll default to.
    const g = guild(env, i);
    const name = checkCharacterName(get(options, 'character') ?? (await g.lastUsed(actor.id)));
    const roster = await g.roster();
    const c = name.ok ? roster.characters.find((x) => nameKey(x.name) === nameKey(name.value)) : undefined;
    if (sub === 'remove') {
      return choices(searchRecipes(typed, (r) => Boolean(c?.recipes.includes(r.id))).map(toChoice));
    }
    const filter = (r: Recipe) =>
      isNotable(r) && (!c || (c.skills[r.prof] !== undefined && c.skills[r.prof]! >= r.skill && !c.recipes.includes(r.id)));
    // Trainer recipes don't need logging, but people look for them anyway: list them after the rest, saying
    // so, rather than leave them out and look as if anvil doesn't know them.
    const trainer = (r: Recipe) => !isNotable(r) && (!c || c.skills[r.prof] !== undefined);
    const trainerChoice = (r: Recipe) => {
      const has = c?.skills[r.prof];
      const why = has !== undefined && has >= r.skill ? 'counted from your skill' : `trainer, at ${professionName(r.prof)} ${r.skill}`;
      return { name: `${recipeLabel(r)} · ${why}, nothing to log`, value: String(r.id) };
    };
    // Recipes the character can't add yet: listed last with the reason, so a skill that's out of date
    // doesn't look like anvil missing the recipe.
    const blocked = (r: Recipe) =>
      Boolean(c) && isNotable(r) && !c!.recipes.includes(r.id) && !(c!.skills[r.prof]! >= r.skill);
    const blockedChoice = (r: Recipe) => {
      const has = c!.skills[r.prof];
      const why = has === undefined ? `${c!.name} has no ${professionName(r.prof)}` : `${c!.name} has ${has}`;
      const reason = ` · needs ${professionName(r.prof)} ${r.skill}, ${why}: /prof set`;
      // Discord cuts names at 100: trim the recipe's label rather than the reason.
      const label = recipeLabel(r);
      const room = 100 - reason.length;
      return { name: (label.length > room ? `${label.slice(0, room - 1)}…` : label) + reason, value: String(r.id) };
    };
    const found = searchRecipes(typed, filter).map(toChoice);
    const counted = searchRecipes(typed, trainer, 25 - found.length).map(trainerChoice);
    // Short of skill in a profession the character has comes before a profession it doesn't have.
    const shown = [...found, ...counted];
    const short = searchRecipes(typed, (r) => blocked(r) && c!.skills[r.prof] !== undefined, 25 - shown.length);
    const missing = searchRecipes(typed, (r) => blocked(r) && c!.skills[r.prof] === undefined, 25 - shown.length - short.length);
    return choices([...shown, ...[...short, ...missing].map(blockedChoice)]);
  }
  return choices([]);
}

export async function command(env: Env, i: Interaction, origin: string) {
  if (await moved(env, i)) return message(MOVING);
  const actor = actorOf(i);
  if (!i.guild_id || !actor) return message('Use anvil in your guild’s Discord server, not in a direct message.');
  const name = i.data?.name;
  const { sub, options } = commandOptions(i);
  const g = guild(env, i);

  if (name === 'whocan') {
    const r = pickRecipe(get(options, 'recipe'));
    if (!r) return message('I couldn’t find that recipe. Pick one from the list as you type.');
    return message(whoCanText(r, whoCan(r, (await g.roster()).characters)), { ephemeral: false });
  }

  if (name === 'want') {
    const r = pickRecipe(get(options, 'recipe'));
    if (!r) return message('I couldn’t find that recipe. Pick one from the list as you type.');
    const note = String(get(options, 'note') ?? '').trim();
    const quantity = Number(get(options, 'quantity') ?? 1) || 1;
    const { text, mention } = wantText(r, whoCan(r, (await g.roster()).characters), actor.id, note, quantity);
    const made = await g.openRequest(actor, r.id, text, quantity);
    if (!made.ok) return message(made.error);
    const { content, components } = requestMessage(made.row);
    const reply = message(content, { ephemeral: false, mention });
    return { ...reply, data: { ...reply.data, components } };
  }

  if (name === 'crafters') {
    const prof = get(options, 'profession');
    if (!isProfessionId(prof)) return message('Pick a profession from the list.');
    return message(craftersText(prof, await g.roster()), { ephemeral: false });
  }

  if (name === 'bounty') {
    if (sub === 'list') return message(bountiesText(await g.bounties()), { ephemeral: false });
    const r = pickRecipe(get(options, 'recipe'));
    if (!r) return message('I couldn’t find that recipe. Pick one from the list as you type.');
    if (sub === 'add') return reply(await g.setBounty(actor, r.id, String(get(options, 'reward') ?? '').trim()));
    if (sub === 'remove') return reply(await g.removeBounty(actor, r.id));
  }

  if (name === 'raid') {
    const raid = raidByKey(String(get(options, 'raid') ?? ''));
    if (!raid) return message('Pick a raid from the list.');
    const link = get(options, 'muster');
    let from: Muster | undefined;
    if (typeof link === 'string' && link.trim()) {
      const read = await readMuster(env, link);
      if ('error' in read) return message(read.error);
      from = read;
    }
    const heads = Number(get(options, 'raiders') ?? 0) || from?.people || raid.size;
    const { content, components } = raidPrep(raid, (await g.roster()).characters, heads, from);
    const posted = message(content, { ephemeral: false });
    return { ...posted, data: { ...posted.data, components } };
  }

  if (name === 'alt') return message(altText(await g.roster()), { ephemeral: false });

  if (name === 'cooldown' && sub === 'list') return message(cooldownsText(await g.cooldownList()), { ephemeral: false });

  if (name === 'mine') {
    const reminders = get(options, 'reminders');
    if (typeof reminders === 'boolean') return reply(await g.setReminders(actor, reminders));
    const roster = await g.roster();
    return message(mineText(roster.characters.filter((c) => c.owner === actor.id)));
  }

  if (name === 'board') {
    if (get(options, 'stop') === true) return reply(await g.stopBoard(actor));
    if (!i.channel_id) return message('Run /board in the channel the board should go in.');
    return reply(await g.setBoard(actor, i.guild_id, i.channel_id, origin));
  }

  if (name === 'page') {
    const title = get(options, 'title');
    let named = '';
    if (typeof title === 'string' && title.trim()) {
      const value = title.trim().slice(0, 60);
      const result = await g.setTitle(actor, value);
      if (!result.ok) return message(result.error);
      named = `The page is now called **${value}**.\n\n`;
    }
    const key = await g.pageKey();
    if (!key) return message(MOVING);
    return message(`${named}The guild page: ${origin}/g/${i.guild_id}/${key}\nNew to anvil? \`/help\` explains how it works.`);
  }

  if (name === 'help') {
    const topic = HELP_TOPICS.find((t) => t.key === get(options, 'topic'))?.key ?? 'start';
    const key = await g.pageKey();
    if (!key) return message(MOVING);
    const page = `${origin}/g/${i.guild_id}/${key}`;
    return message(helpText(topic, page), { ephemeral: get(options, 'share') !== true });
  }

  const named = get(options, 'character') ?? (sub === 'forget' || sub === 'give' ? undefined : await g.lastUsed(actor.id));
  if (named === undefined) return message('Which character? Add `character:` with its name this once (like `character:Thalia`), and I’ll use it after that.');
  const character = checkCharacterName(named);
  if (!character.ok) return message(character.error);

  if (name === 'level') {
    const prof = get(options, 'profession');
    if (!isProfessionId(prof)) return message('Pick a profession from the list.');
    const roster = await g.roster();
    const c = roster.characters.find((x) => nameKey(x.name) === nameKey(character.value));
    if (!c) return message(`Nobody’s logged a character called ${character.value} here yet.`);
    return message(levelText(c, prof, await g.openRequests()));
  }

  if (name === 'cooldown' && sub === 'used') {
    const hours = get(options, 'hours_left');
    return reply(await g.useCooldown(actor, character.value, String(get(options, 'cooldown') ?? ''), typeof hours === 'number' ? hours : undefined));
  }

  if (name === 'prof') {
    if (sub === 'forget') return reply(await g.forget(actor, character.value));
    if (sub === 'give') {
      const to = memberOf(i, get(options, 'to'));
      if (!to) return message('Pick someone in this server for `to:`.');
      if (to.bot) return message('Characters belong to people, not bots.');
      return reply(await g.give(actor, character.value, to));
    }
    const prof = get(options, 'profession');
    if (!isProfessionId(prof)) return message('Pick a profession from the list.');
    if (sub === 'drop') return reply(await g.dropProfession(actor, character.value, prof as ProfessionId));
    if (sub === 'set') {
      const skill = checkSkill(get(options, 'skill'));
      if (!skill.ok) return message(skill.error);
      return reply(await g.setSkill(actor, character.value, prof, skill.value));
    }
  }

  // /recipe add with no recipe: the box to paste a list into.
  if (name === 'recipe' && sub === 'add' && get(options, 'recipe') === undefined) {
    const c = (await g.roster()).characters.find((x) => nameKey(x.name) === nameKey(character.value));
    if (!c) return message(`Log ${character.value}’s professions first with /prof set.`);
    // Checked again when the list comes back; this just saves pasting one that would be turned away.
    if (c.owner !== actor.id && !actor.manager) {
      return message(`${c.name} belongs to ${c.ownerName}. Only they, or someone with Manage Server, can change it.`);
    }
    return modal(`bulk:${c.name}`, `Recipes for ${c.name}`, 'One recipe per line', 'Mooncloth\nPattern: Runecloth Bag\nFlask of the Titans');
  }

  if (name === 'recipe' && sub === 'edit') {
    const link = await g.editLink(actor, character.value);
    if (!link.ok) return message(link.error);
    return message(
      `Tick off ${link.character}’s recipes here: ${origin}/e/${i.guild_id}/${link.token}\nThe link is just for you and works for two hours.`,
    );
  }

  if (name === 'recipe') {
    const r = pickRecipe(get(options, 'recipe'));
    if (!r) return message('I couldn’t find that recipe. Pick one from the list as you type.');
    if (sub === 'add') return reply(await g.addRecipe(actor, character.value, r.id));
    if (sub === 'remove') return reply(await g.removeRecipe(actor, character.value, r.id));
  }

  return message('I don’t know that command. Try /help.');
}

function reply(outcome: { ok: true; message: string } | { ok: false; error: string }) {
  return message(outcome.ok ? outcome.message : outcome.error);
}

/** The paste box's answer: every line matched to a recipe the character could have, then logged. Or
 *  the note a crafter puts on a request they've taken. */
export async function modalSubmit(env: Env, i: Interaction) {
  if (await moved(env, i)) return message(MOVING);
  const actor = actorOf(i);
  const id = i.data?.custom_id ?? '';
  const noteFor = /^reqnote:(\d+)$/.exec(id);
  if (noteFor && i.guild_id && actor) {
    const result = await guild(env, i).noteRequest(actor, Number(noteFor[1]), modalText(i).trim().slice(0, 200));
    if (!result.ok) return message(result.error);
    const { content, components } = requestMessage(result.row);
    return updateMessage(content, components);
  }
  if (!i.guild_id || !actor || !id.startsWith('bulk:')) return message('That form has expired. Run the command again.');
  const name = id.slice('bulk:'.length);
  const { matched, unknown } = matchRecipeLines(modalText(i));
  // Trainer recipes come with the skill, so they're said to be counted already rather than logged.
  const result = await guild(env, i).changeRecipes(actor, name, matched.filter(isNotable).map((r) => r.id));
  if (!result.ok) return message(result.error);
  return message(changesText(result, unknown, matched.filter((r) => !isNotable(r)).map((r) => r.name)));
}

const ACTIONS: RequestAction[] = ['claim', 'unclaim', 'done', 'cancel'];
const NOTE = 'note';

/** A button on a /want post. The post is rewritten to match; finishing one also pings the asker, in a
 *  message of its own, since edits don't ping. That ping goes out after the reply, through `later`. */
export async function component(env: Env, i: Interaction, later: (work: Promise<unknown>) => void) {
  if (await moved(env, i)) return message(MOVING);
  const actor = actorOf(i);
  const m = /^req:(\d+):(\w+)$/.exec(i.data?.custom_id ?? '');
  // A raid prep's button: post a request for that many, as if they'd run /want.
  const prep = /^prep:(\d+):(\d+)$/.exec(i.data?.custom_id ?? '');
  if (prep && i.guild_id && actor) {
    const r = recipeById(Number(prep[1]));
    if (!r) return message('That recipe isn’t known any more.');
    const g = guild(env, i);
    const quantity = Math.min(Number(prep[2]), 200);
    const { text, mention } = wantText(r, whoCan(r, (await g.roster()).characters), actor.id, 'for the raid', quantity);
    const made = await g.openRequest(actor, r.id, text, quantity);
    if (!made.ok) return message(made.error);
    const { content, components } = requestMessage(made.row);
    const posted = message(content, { ephemeral: false, mention });
    return { ...posted, data: { ...posted.data, components } };
  }
  if (m?.[2] === NOTE) {
    return modal(`reqnote:${m[1]}`, 'A note on your request', 'Like “free for guild” or “bring the mats”', 'Free for guild');
  }
  if (!i.guild_id || !actor || !m || !ACTIONS.includes(m[2] as RequestAction)) return message('That button doesn’t work any more.');
  const result = await guild(env, i).requestAction(actor, Number(m[1]), m[2] as RequestAction);
  if (!result.ok) return message(result.error);
  const q = result.row;
  if (q.status === 'done' && q.asker !== q.claimer) {
    const what = recipeById(q.recipe)?.name ?? 'request';
    later(followUp(env, i, `<@${q.asker}> your **${what}** is ready, from <@${q.claimer}>.`, [q.asker]));
  }
  const { content, components } = requestMessage(q);
  return updateMessage(content, components);
}


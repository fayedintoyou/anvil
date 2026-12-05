// anvil's slash commands, as Discord registers them. `npm run register` sends this list to Discord
// (scripts/register.ts), so it imports nothing that Node can't load on its own.

import { MAX_NAME, MAX_SKILL, PROFESSIONS } from '../src/core/types.ts';
import { RAIDS } from '../src/core/raids.ts';

const STRING = 3;
const INTEGER = 4;
const SUBCOMMAND = 1;
const BOOLEAN = 5;
const USER = 6;
/** Manage Server: commands with this are hidden from everyone else (the Worker checks again). */
const MANAGE_GUILD = String(1 << 5);

/** Left out, anvil uses the character this person last changed, so most people name it once. Discord
 *  wants optional options after the required ones, which is why it comes last where it's optional. */
const character = (required = false) => ({
  name: 'character',
  description: required ? 'Your character’s name' : 'Your character’s name; needed once, then your last one is used',
  type: STRING,
  required,
  autocomplete: true,
  min_length: 2,
  max_length: MAX_NAME,
});

const professionChoice = {
  name: 'profession',
  description: 'Which profession',
  type: STRING,
  required: true,
  choices: PROFESSIONS.map((p) => ({ name: p.name, value: p.id })),
};

const recipe = (description: string) => ({
  name: 'recipe',
  description,
  type: STRING,
  required: true,
  autocomplete: true,
});

/** /help's topics. The text for each is in format.ts. */
export const HELP_TOPICS = [
  { key: 'start', name: 'How it works' },
  { key: 'logging', name: 'Logging recipes' },
  { key: 'asking', name: 'Asking for things' },
  { key: 'raids', name: 'Raids and cooldowns' },
  { key: 'officers', name: 'For officers' },
] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number]['key'];

export const COMMANDS = [
  {
    name: 'help',
    description: 'New here? How anvil works and what each command does',
    options: [
      { name: 'topic', description: 'Leave it out for the basics', type: STRING, required: false, choices: HELP_TOPICS.map((t) => ({ name: t.name, value: t.key })) },
      { name: 'share', description: 'Post it in the channel for everyone, not just you', type: BOOLEAN, required: false },
    ],
  },
  {
    name: 'whocan',
    description: 'Who in the guild can make something',
    options: [recipe('What you want made (a Wowhead link works too)')],
  },
  {
    name: 'prof',
    description: 'Start here: your characters’ professions and skill levels',
    options: [
      {
        name: 'set',
        description: 'Your skill in a profession; adds the character if it’s new',
        type: SUBCOMMAND,
        options: [
          professionChoice,
          { name: 'skill', description: `Skill level, 1 to ${MAX_SKILL}`, type: INTEGER, required: true, min_value: 1, max_value: MAX_SKILL },
          character(),
        ],
      },
      {
        name: 'drop',
        description: 'Remove a profession from a character',
        type: SUBCOMMAND,
        options: [professionChoice, character()],
      },
      {
        name: 'forget',
        description: 'Remove a character and everything logged for it',
        type: SUBCOMMAND,
        options: [character(true)],
      },
      {
        name: 'give',
        description: 'Hand a character, with everything logged for it, to someone else',
        type: SUBCOMMAND,
        options: [character(true), { name: 'to', description: 'Who it belongs to now', type: USER, required: true }],
      },
    ],
  },
  {
    name: 'recipe',
    description: 'Recipes a skill doesn’t cover: drops, vendor patterns, reputation, campsites, specialties',
    options: [
      {
        name: 'add',
        description: 'Log a drop or vendor recipe; leave it blank to paste a list',
        type: SUBCOMMAND,
        options: [{ ...recipe('The recipe; leave it out to paste a list, one per line'), required: false }, character()],
      },
      {
        name: 'remove',
        description: 'Take a logged recipe off a character',
        type: SUBCOMMAND,
        options: [recipe('The recipe'), character()],
      },
      {
        name: 'edit',
        description: 'A private web checklist of a character’s recipes',
        type: SUBCOMMAND,
        options: [character()],
      },
    ],
  },
  {
    name: 'want',
    description: 'Ask for something made; pings who can craft it',
    options: [
      recipe('What you want made (a Wowhead link works too)'),
      { name: 'quantity', description: 'How many', type: INTEGER, required: false, min_value: 1, max_value: 200 },
      { name: 'note', description: 'Anything to add, like “I have the mats”', type: STRING, required: false, max_length: 200 },
    ],
  },
  {
    name: 'crafters',
    description: 'Everyone with a profession, highest skill first',
    options: [professionChoice],
  },
  {
    name: 'mine',
    description: 'What you’ve logged for your characters',
    options: [
      {
        name: 'reminders',
        description: 'A message if your entries go a month without an update: on or off',
        type: BOOLEAN,
        required: false,
      },
    ],
  },
  {
    name: 'bounty',
    description: 'Recipes the guild wants found',
    options: [
      {
        name: 'add',
        description: 'Put a bounty on a recipe nobody has (needs Manage Server)',
        type: SUBCOMMAND,
        options: [
          recipe('The recipe the guild wants'),
          { name: 'reward', description: 'Like “50g from the guild bank”', type: STRING, required: false, max_length: 80 },
        ],
      },
      { name: 'remove', description: 'Take a bounty down (needs Manage Server)', type: SUBCOMMAND, options: [recipe('The recipe')] },
      { name: 'list', description: 'Open bounties, and who found the rest', type: SUBCOMMAND },
    ],
  },
  {
    name: 'raid',
    description: 'What a raid needs from the crafters, with buttons to ask',
    options: [
      { name: 'raid', description: 'Which raid', type: STRING, required: true, choices: RAIDS.map((r) => ({ name: r.name, value: r.key })) },
      { name: 'muster', description: 'The muster poll for it, to count who’s coming', type: STRING, required: false, max_length: 200 },
      { name: 'raiders', description: 'How many are coming, if there’s no muster poll', type: INTEGER, required: false, min_value: 5, max_value: 40 },
    ],
  },
  {
    name: 'level',
    description: 'Recipes that still give you skill-ups, guild requests first',
    options: [professionChoice, character()],
  },
  {
    name: 'alt',
    description: 'Professions the guild is short of, for a new alt',
  },
  {
    name: 'cooldown',
    description: 'When Mooncloth, transmutes and the Salt Shaker are ready again',
    options: [
      {
        name: 'used',
        description: 'You just used one: anvil messages you when it’s ready',
        type: SUBCOMMAND,
        options: [
          { name: 'cooldown', description: 'Which one', type: STRING, required: true, autocomplete: true },
          { name: 'hours_left', description: 'If it wasn’t just now: hours until it’s ready, as the game shows', type: INTEGER, required: false, min_value: 1, max_value: 120 },
          character(),
        ],
      },
      { name: 'list', description: 'Everyone’s cooldowns, and when they’re ready', type: SUBCOMMAND },
    ],
  },
  {
    name: 'board',
    description: 'Post the self-updating crafting board here (officers)',
    default_member_permissions: MANAGE_GUILD,
    options: [{ name: 'stop', description: 'Take the board down instead', type: BOOLEAN, required: false }],
  },
  {
    name: 'page',
    description: 'The guild’s crafting page, with every crafter and a search',
    options: [
      { name: 'title', description: 'Name the guild page (needs Manage Server)', type: STRING, required: false, max_length: 60 },
    ],
  },
];

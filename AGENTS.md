# Working on anvil

- `src/core/` stays free of React, the DOM and Worker APIs: the page and the Worker both import it.
  `worker/commands.ts` and `src/core/types.ts` are also loaded by plain Node (`npm run register`), so they
  import only each other, with `.ts` extensions.
- A recipe's id is the crafting spell's id, and logged recipes are stored by it. Don't renumber, and keep
  `scripts/recipes.mjs` producing spell ids. Profession ids (`firstaid`, …) are stored too.
- `src/core/recipes.json` is generated: change `scripts/recipes.mjs` and run `npm run recipes`, never edit
  it by hand. Moving the pinned commits there is how the list gets updated for a new game patch.
- Only `trainer` recipes are assumed known from a skill level. A specialty's recipes (Elemental
  Leatherworking, Gnomish Engineering…) are `specialty` even when a trainer teaches them, since anvil
  doesn't know who took which; `SPECIALTY_TRAINERS` in `scripts/sources.mjs` names those trainers. When
  unsure how a recipe is learned, leave it not `trainer`: then it must be logged, which is better than
  claiming someone can make it.
- The Worker's rules are the real ones: Discord's options are suggestions, so everything is checked again
  in `worker/handlers.ts` and `worker/guild-object.ts`. In the Durable Object, keep each change's reads and
  writes free of any `await` between them, so two people at once can't lose a change.
- Every request to `/interactions` must pass the Ed25519 signature check before anything else; Discord
  tests this when the endpoint is saved and disables endpoints that don't refuse bad signatures.
- anvil is retired (README). Nothing registers its commands: the deploy no longer runs `npm run register`, and
  running it by hand would bring them back in every server.
- Calls to Discord as the bot (`discordApi`, with `DISCORD_BOT_TOKEN`) all happen in the Durable Object's
  alarm: board edits (a burst of changes is one edit), cooldown messages, posts, and the daily stale
  check. Requests bring the alarm earlier with `wake()`; each run then sets its own next run outright from
  everything due (`nextAlarm`), rather than trusting `getAlarm` from inside a run. The exceptions: `/board`
  posts and takes down boards itself, and two admin routes (`guilds`, which asks Discord for
  `users/@me/guilds`, and `commands/clear`, which empties the app's global commands) call it from the Worker.
- A server can be retired (docs/moving-to-muster.md): the `retired` setting, read from the object each time
  and never cached. Every method of the object that writes refuses first when `this.retired` (most with `return MOVED`), and
  the alarm and `setBoard` look again after each wait on Discord, before the next write or send. A new method
  that writes needs the same line, and a new wait in the alarm needs the same look after it.
- The `/api/admin/` routes (guilds, export, retire, board-down, commands/clear) exist only while the Worker
  secret `MIGRATE_KEY` is set, and answer a plain 404 to everything else; delete the secret when the move is over.
- `src/core/crafting.json` and `src/core/wowhead.json` are generated: `npm run recipes`, then `npm run
  wowhead` (item names and cooldown lengths from Wowhead's Forever tooltips). `npm run audit` checks the list.
- `/recipe edit` links (`/e/<server>/<token>`) act as the person who asked, for two hours. Treat the token
  like a password: no-store, noindex, no referrer, and every save goes through the same ownership checks.
- `/raid` reads muster's public poll API through the `MUSTER` service binding (muster is its own
  repo and Worker). The raid table is `src/core/raids.ts`; the unit test checks its recipe names.
- Renaming or replacing the Durable Object class needs a new entry in `migrations` in `wrangler.jsonc`.
  After changing bindings, run `npm run types`.
- Before pushing: `npm test`, `npm run typecheck`, and `npm run test:e2e`. For any change to how the page
  looks, look at the screenshots in `e2e/shots/` at phone and desktop sizes, and put taste calls in the
  pull request for Faye rather than settling them.
- The look follows the room (fayelore.com) and muster: `--night`, `--lamp`, `--moon`, Fraunces and IBM
  Plex Mono, lowercase controls.
- Dependencies earn their way in; add one only when a change needs it.

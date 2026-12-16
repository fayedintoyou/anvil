# Moving a guild's crafting from anvil to muster

`docs/crafting-port.md` brought anvil's features into muster and left the move for later. This is the
move: a server's crafting data is copied from anvil's Worker to muster's, `/craft` is switched on for that
server, its board goes up again from muster's bot, and anvil stops answering for it. Faye said to go ahead
with all of it on 2026-12-16.

## Where things stand (checked 2026-12-16)

- muster's bot is in one server, Lava Lash (`1181781000641056908`). `/craft` is registered nowhere: the
  global list is `muster`, `raider`, `raider-help`, `raider-menu`, `away`, and the server has no commands of
  its own.
- anvil (`~/anvil`, commit `d916665`, the commit the port was taken from) is live at anvil.fayelore.com with
  its own Discord app (`1575223128731418746`). Its bot token exists only as that repository's secret and the
  Worker's secret, so nothing on the Mac can ask Discord which servers anvil is in.
- Worker secrets: muster has the bot's token; `muster-preview` has no secrets at all, so nothing imported
  there can send a message.
- Neither repository can read or write a server's crafting data from outside Discord.

## What must hold

1. Nothing logged is lost or changed: characters, skills, recipes, requests, cooldowns, bounties, events,
   people's reminder choices, last-used characters, the page's key and title, and the weekly digest's clock.
2. Nobody hears twice. At every moment exactly one bot may send for a server (cooldown-ready messages, the
   stale reminder, the digest, board edits), or neither.
3. No write lands in anvil after its data was read, and none in muster before the copy.
4. The move can be undone cleanly until `/craft` is switched on for the server.
5. A guild page link already shared (`anvil.fayelore.com/g/<server>/<key>`) keeps working, for as long as
   anvil's Worker stays deployed.

## The order, for one server

0. **Which servers.** anvil's list of servers (its admin route) against muster's (its bot token is in the
   Mac's Keychain). A server is moved only if muster's bot is in it.
1. **Rehearse.** Export from live anvil (reading only), import into `muster-preview`, compare counts, open
   the page there, note the dump's size and the import's CPU time from the Worker's logs, then clear the
   preview's copy. anvil is untouched.
2. **Retire the server in anvil.** From then on anvil answers every command, button, form and autocomplete
   from that server with a short private message (crafting is moving to muster; `/craft` will be there in a
   few minutes), no method writes, and its alarm sends nothing and sets no next run. Its board message stays
   up for now, no longer edited.
3. **Export** from anvil again (it can no longer change).
4. **Import** into live muster, asking for the board. Refused if that server has any crafting data there.
   The import's own answer carries the counts, taken inside the same transaction as the write.
5. **Compare counts**, table by table, between the export and the import's answer.
6. **Register `/craft`** in that server (`scripts/discord-setup.mjs --craft <server id>`).
7. **Take anvil's board down**, only once muster's is up. If muster could not post (permissions are per
   bot), anvil's old board stays, and the script says so and what to grant.

Between 2 and 6 nobody can log anything in either place. For one guild that is a few minutes.

Undo is clean until step 6: clear the server in muster (which also stops its alarm), then un-retire it in
anvil, in that order, so there is never a moment with two senders. After people have used `/craft`,
un-retiring anvil would lose what they logged in muster, so from step 6 on the way out is forwards.

When every server that used anvil has moved, in this order: a last small anvil pull request stops its
deploy registering commands, redirects the site's front page to muster and marks the repository retired;
then anvil's global commands are cleared (its admin route, since only its Worker holds its token). The
other order would let any deploy of anvil's main put the commands back. anvil's Worker and its objects stay
deployed afterwards: the old page links redirect through them. A server that uses anvil but has not added
muster's bot blocks this last part; what to do about one is Faye's call.

## anvil: one pull request

All routes are under `/api/admin/`. They answer an explicit 404 (today an unmatched `/api/admin/…` falls
through to the app's page with a 200) unless the Worker secret `MIGRATE_KEY` is set and the request carries
`Authorization: Bearer <it>`. Both sides are hashed with SHA-256 and the digests compared in constant time
(`timingSafeEqual` throws on unequal lengths). The key is checked before any body is read. The secret is
deleted when the move is over, which closes the routes. The builder checks Cloudflare's documentation for
whether Workers Logs keeps request headers, and says what it found.

- `GET /api/admin/guilds`: the servers the anvil bot is in (id and name), from Discord's
  `users/@me/guilds` with the Worker's bot token.
- `GET /api/admin/export/<server>`: `{ version: 1, server, exportedAt, retired, tables: {…}, settings:
  { name: value } }` with every row of `characters`, `skills`, `recipes`, `last_used`, `requests`,
  `cooldowns`, `people`, `events`, `outbox` and `bounties`. `edit_links` is left out (two-hour passwords).
- `POST /api/admin/retire/<server>`: sets the setting `retired` and deletes the alarm, synchronously, before
  any `await`. It does not touch the board. `POST /api/admin/unretire/<server>` clears it and wakes the
  alarm as a change does. Both answer with the server's state and are safe to repeat.
- `POST /api/admin/board-down/<server>`: only for a retired server. Deletes the board message through the
  bot. `boardMessage` is cleared only after Discord answers 2xx or 404; any other answer is returned as an
  error and `boardMessage` is kept, so a repeat tries again. `boardChannel` is kept either way.
- `POST /api/admin/commands/clear`: replaces the app's global command list with an empty one.
- While `retired` is set:
  - the handlers answer every interaction with the moving message, and autocomplete with no choices;
  - every method of the object that writes refuses at its top, as a backstop for an interaction that passed
    the handlers just before: `setTitle`, `setSkill`, `dropProfession`, `forget`, `give`, `addRecipe`,
    `removeRecipe`, `changeRecipes`, `setBounty`, `removeBounty`, `editLink`, `editSave`, `setBoard`,
    `stopBoard`, `openRequest`, `requestAction`, `noteRequest`, `useCooldown`, `setReminders`, `pageKey`,
    and any other the builder finds (it lists them). A checklist save answers as an expired link does;
  - the alarm returns at once, and, because a run already under way waits on Discord with the object open to
    other calls, it checks `retired` again before each write-then-send (each owner in `cooldownsReady` and
    `nudgeStale`, each post in `sendPosts`, before `editBoard`) and in its `finally` before setting the next
    run. `cooldownsReady` marks `notified` owner by owner, not all at once, so a retire in the middle leaves
    the unsent ones unsent and still due;
  - `setBoard` checks again after its post returns: if the server was retired meanwhile it deletes what it
    just posted and answers with the moving message;
  - `roster()` no longer restarts the alarm.
- `/g/<server>/<key>`: when the key is right and the server is retired, a 302 to
  `https://muster.fayelore.com/craft/<server>/<key>` (302, so un-retiring is not defeated by a cached
  redirect). `/api/g/…` for a retired server answers as it does for a wrong key.
- Tests: in `e2e/run.mjs`, one new section: export a seeded server and check a row of each table is there;
  retire it; a command, a button and a checklist save get the moving answer and write nothing; an overdue
  cooldown sends nothing; the page redirects; the admin routes answer 404 without the key and with a wrong
  one; un-retire and a command works again. No other new tests: the in-flight races above are closed in the
  code and by review, not by tests.

## muster: one pull request

Same gate, same way: `/api/craft/admin/…` answers 404 unless the Worker secret `CRAFT_MIGRATE_KEY` is set
and the bearer matches. Matched in `craftApi` before the page-key and token routes. The admin routes and
the secret's code are removed in a follow-up once the move is over.

- `POST /api/craft/admin/import/<server>`: the export's JSON, up to 1 MB on this route only (raised only
  if the rehearsal's real size says so). `?board=1` posts the board. The route passes the raw text and
  muster's `origin()` to the object, which parses it once.
  `CraftingObject.importFromAnvil(text, options)`:
  - validates the whole dump before writing anything: the version, the server id against the address, each
    of anvil's ten tables present, every row's columns and types, text lengths bounded, ids integers. One
    schema, in one place. A dump that fails is refused whole, naming the table and row.
  - refuses if any table it would write has a row, or `pageKey` is set.
  - writes inside `this.ctx.storage.transactionSync(…)`, so a throw partway rolls everything back. Ids go in
    as exported (`requests.id` and `events.id` included; `sqlite_sequence` follows the largest explicit id,
    so new ones do not collide).
  - settings by allow-list: `pageKey`, `title`, `digestAt`, `lastDigest`, `boardSince`, `boardChannel` are
    copied. `boardMessage`, `boardDirty`, `nudgeCheck` and `retired` are not; `guildId` and `origin` are set
    to this server and muster's origin; anything else in the dump is reported back as skipped.
  - counts every table inside the same transaction, for the answer.
  - then wakes the alarm the way a change does.
  - with `board=1` and a `boardChannel`: posts the board through `Calls` exactly as `setBoard` does (the
    same guards, the same stale handling), sharing that code rather than copying it. If Discord refuses, the
    import still stands, `boardChannel` is kept, and the answer says the board did not go up and why.
  - answers with the counts, the skipped settings, and the board's outcome.
- `POST /api/craft/admin/clear/<server>`: deletes the alarm and everything the object stores. For undoing
  a move before step 6 and for emptying the preview after a rehearsal.
- `scripts/crafting/migrate.mjs`, plain Node, no dependencies. Keys from the environment
  (`ANVIL_MIGRATE_KEY`, `MUSTER_MIGRATE_KEY`), never from arguments or files. Subcommands: `guilds`;
  `rehearse <server> --to <preview origin>` (export, import without the board, compare, print the dump's
  bytes and row counts, then wait for a keypress or `--clear` to clear); `retire`, `unretire`;
  `move <server>` (refuses unless the export says `retired: true`; export, import with `board=1`, compare,
  print how many requests are open and whether the board went up); `board-down <server>`; `clear <server>
  --to <origin>`. It prints counts side by side and exits non-zero on any difference. It writes no file:
  the dump holds Discord ids and names and passes from one Worker to the other in memory.
- `docs/crafting-migration.md` (this file) gains the commands as run; `AGENTS.md` gains one line: the
  admin routes exist only while `CRAFT_MIGRATE_KEY` is set.
- Tests: one section in `e2e/craft.mjs`: import a fixture dump (fictional names) into an empty server; the
  page opens at the dump's key; a new request gets an id above the imported ones; a second import is
  refused and changes nothing; a dump with one bad row late in its last table is refused and nothing of it
  is stored; clear empties it; 404 without the key. Add nothing else, and say the seconds it added.

## What is deliberately not done

- Open requests keep their rows and ids, but the buttons on anvil's old messages belong to anvil's app and
  will answer "moved". The script prints how many requests are open so that can be said in the channel.
- Checklist links made in the last two hours before the move stop working.
- `/craft` is registered per moved server, not globally. Making it global is a one-line change to the setup
  script and a separate decision.
- A crafting tab in the hub, and tying crafting characters to hub people.

## What a review will check

- The gate: every admin route 404s without the secret set, without the header, and with a wrong key; the
  key never appears in a URL, a log line or an error.
- A retired server in anvil cannot be written to by any path, including a checklist link's save and a
  button on an old message, and its alarm cannot send.
- The import is all-or-nothing, and a second import cannot overwrite a server.
- A retire that lands while anvil's alarm or `/board` is waiting on Discord: nothing is sent or recorded
  after it that the export does not already hold.
- Counts match for every table, and a request made after the import does not reuse an id.
- No bare call to Discord in muster's new code; the board post carries `allowed_mentions`.
- Existing `/craft` behaviour and anvil's un-retired behaviour are unchanged.

## Plan review

A fresh reviewer read this against both repositories on 2026-12-16 before anything was built: not ready,
4 blockers and 5 majors, all taken in above. The blockers: anvil's alarm and `/board` wait on Discord with
the object open, so a retire or export could land in the middle and a message go out twice or a second
board be left up; retire forgot the board's message even when Discord had not deleted it; and the undo ran
two senders at once. Not checked by it, and measured in the rehearsal instead: the import's CPU time at
the guild's real size.

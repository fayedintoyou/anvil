import { GuildObject } from './guild-object';
import { discordApi, InteractionType, ResponseType, verify, type Interaction } from './discord';
import { autocomplete, command, component, modalSubmit } from './handlers';

export { GuildObject };

const MAX_BODY = 64 * 1024;
const GUILD_ID = /^\d{5,25}$/;
const PAGE_KEY = /^[a-z0-9]{12}$/;
const EDIT_TOKEN = /^[a-z0-9]{24}$/;
/** anvil's Discord application, whose global commands /api/admin/commands/clear empties. */
const APP_ID = '1575223128731418746';
const MUSTER = 'https://muster.fayelore.com';

function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

/** Discord's interactions endpoint: slash commands and their autocomplete, each signed by Discord. */
async function interactions(request: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed.', { status: 405 });
  const body = await request.text();
  if (body.length > MAX_BODY) return new Response('Too large.', { status: 413 });
  if (!(await verify(request, body, env.DISCORD_PUBLIC_KEY ?? ''))) {
    return new Response('Bad signature.', { status: 401 });
  }
  const interaction = JSON.parse(body) as Interaction;
  if (interaction.type === InteractionType.Ping) return json({ type: ResponseType.Pong });
  if (interaction.type === InteractionType.Autocomplete) return json(await autocomplete(env, interaction));
  if (interaction.type === InteractionType.Command) return json(await command(env, interaction, url.origin));
  if (interaction.type === InteractionType.ModalSubmit) return json(await modalSubmit(env, interaction));
  if (interaction.type === InteractionType.Component) return json(await component(env, interaction, (work) => ctx.waitUntil(work)));
  return new Response('Unknown interaction.', { status: 400 });
}

/** /g/<server>/<key>, the guild page's address. The key is made by /page and keeps the page unlisted. */
async function guildFor(env: Env, parts: string[]) {
  const [id, key] = parts;
  if (!GUILD_ID.test(id ?? '') || !PAGE_KEY.test(key ?? '')) return undefined;
  const g = env.GUILDS.getByName(id);
  const access = await g.pageAccess(key);
  return access === 'no' ? undefined : { g, id, key, moved: access === 'moved' };
}

/** /api/e/<server>/<token>: one character's recipes, read and saved through a private link from
 *  /recipe edit. The token stands in for the person who asked for it, until it expires. */
async function editApi(request: Request, env: Env, url: URL): Promise<Response> {
  const [id, token] = url.pathname.split('/').slice(3);
  if (!GUILD_ID.test(id ?? '') || !EDIT_TOKEN.test(token ?? '')) return json({ error: 'expired' }, 404);
  const g = env.GUILDS.getByName(id);
  if (request.method === 'GET') {
    const view = await g.editView(token);
    return view ? json(view) : json({ error: 'expired' }, 404);
  }
  if (request.method !== 'POST') return new Response('Method not allowed.', { status: 405 });
  const body = (await request.json().catch(() => null)) as { add?: unknown; remove?: unknown } | null;
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)).slice(0, 3000) : []);
  if (!body) return json({ error: 'Bad request.' }, 400);
  const result = await g.editSave(token, ids(body.add), ids(body.remove));
  if (!result.ok) return json({ error: result.error }, result.error === 'expired' ? 404 : 403);
  return json({ ...result, view: await g.editView(token) });
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The guild page: the app's own HTML, with the guild's name and counts so its link unfurls in Discord. */
async function guildPage(request: Request, env: Env, url: URL): Promise<Response> {
  const shell = await env.ASSETS.fetch(new Request(new URL('/', url), request));
  const headers = new Headers(shell.headers);
  headers.set('cache-control', 'no-store');
  headers.set('x-robots-tag', 'noindex');
  const found = await guildFor(env, url.pathname.split('/').slice(2));
  if (!found) return new Response(shell.body, { status: 404, headers });
  if (found.moved) {
    // A 302, not a 301, so that un-retiring isn't defeated by a cached redirect.
    return new Response(null, {
      status: 302,
      headers: { location: `${MUSTER}/craft/${found.id}/${found.key}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' },
    });
  }
  const roster = await found.g.roster();
  const title = roster.guildName || 'Guild crafters';
  const people = roster.characters.length;
  const description = `${people} character${people === 1 ? '' : 's'} logged. Who can craft what, and which recipes nobody has yet.`;
  const setContent = (value: string) => ({
    element(el: Element) {
      el.setAttribute('content', escapeAttr(value));
    },
  });
  return new HTMLRewriter()
    .on('title', { element: (el) => void el.setInnerContent(`${title} · anvil`) })
    .on('meta[name="description"]', setContent(description))
    .on('meta[property="og:title"]', setContent(title))
    .on('meta[property="og:description"]', setContent(description))
    .on('meta[property="og:url"]', setContent(url.href))
    .transform(new Response(shell.body, { status: 200, headers }));
}

const sha256 = async (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));

/** Whether the request carries `Authorization: Bearer <MIGRATE_KEY>`. Both sides are hashed, so the two are
 *  the same length and the comparison takes the same time wherever they differ. Nothing here reads a body,
 *  and the key goes nowhere but into the hash. */
async function authorised(request: Request, env: Env): Promise<boolean> {
  const stored = env.MIGRATE_KEY;
  const presented = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!stored || !presented) return false;
  const [a, b] = await Promise.all([sha256(presented), sha256(stored)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/** Everything under /api/admin/, for moving a server's crafting to muster (docs/moving-to-muster.md). Without
 *  the secret MIGRATE_KEY set, with a wrong key, and for any route that isn't one of these, it's a plain 404,
 *  the same as if the routes weren't there. */
async function admin(request: Request, env: Env, url: URL): Promise<Response> {
  const notFound = () => json({ error: 'Not found.' }, 404);
  if (!(await authorised(request, env))) return notFound();
  const parts = url.pathname.split('/').slice(3);
  const [route, server] = parts;
  const post = request.method === 'POST';
  const read = request.method === 'GET';
  const wrongMethod = () => json({ error: 'Method not allowed.' }, 405);
  const guildStub = () => env.GUILDS.getByName(server);

  if (route === 'guilds' && parts.length === 1) {
    if (!read) return wrongMethod();
    if (!env.DISCORD_BOT_TOKEN) return json({ error: 'The bot token isn’t set.' }, 503);
    // Discord pages this at 200 a time; anvil's bot is in a handful of servers, so one page or two.
    const guilds: { id: string; name: string }[] = [];
    for (let page = 0; page < 10; page++) {
      const after = guilds.length ? `&after=${guilds[guilds.length - 1].id}` : '';
      const response = await discordApi(env, 'GET', `/users/@me/guilds?limit=200${after}`);
      if (!response.ok) return json({ error: `Discord answered ${response.status}.` }, 502);
      const batch = await response.json<{ id: string; name: string }[]>();
      guilds.push(...batch.map((g) => ({ id: g.id, name: g.name })));
      if (batch.length < 200) break;
    }
    return json({ guilds });
  }

  if (route === 'commands' && parts.length === 2 && server === 'clear') {
    if (!post) return wrongMethod();
    if (!env.DISCORD_BOT_TOKEN) return json({ error: 'The bot token isn’t set.' }, 503);
    const response = await discordApi(env, 'PUT', `/applications/${APP_ID}/commands`, []);
    return response.ok ? json({ ok: true }) : json({ error: `Discord answered ${response.status}.` }, 502);
  }

  if (parts.length === 2 && (route === 'export' || route === 'retire' || route === 'unretire' || route === 'board-down')) {
    if (route === 'export' ? !read : !post) return wrongMethod();
    if (!GUILD_ID.test(server ?? '')) return json({ error: 'That isn’t a server id.' }, 400);
    if (route === 'export') return json(await guildStub().exportData(server));
    if (route === 'retire') return json(await guildStub().retire());
    if (route === 'unretire') return json(await guildStub().unretire());
    const result = await guildStub().boardDown();
    return json(result, result.ok ? 200 : 'retired' in result ? 409 : 502);
  }

  return notFound();
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/interactions') return await interactions(request, env, url, ctx);
      if (url.pathname === '/api/admin' || url.pathname.startsWith('/api/admin/')) return await admin(request, env, url);
      if (url.pathname.startsWith('/api/g/') && request.method === 'GET') {
        const found = await guildFor(env, url.pathname.split('/').slice(3));
        return found && !found.moved ? json(await found.g.roster()) : json({ error: 'This page doesn’t exist.' }, 404);
      }
      if (url.pathname.startsWith('/api/e/')) return await editApi(request, env, url);
      if (url.pathname.startsWith('/e/')) {
        // A private link: the app's own page, never indexed or kept by a cache.
        const shell = await env.ASSETS.fetch(new Request(new URL('/', url), request));
        const headers = new Headers(shell.headers);
        headers.set('cache-control', 'no-store');
        headers.set('x-robots-tag', 'noindex');
        headers.set('referrer-policy', 'no-referrer');
        return new Response(shell.body, { status: shell.status, headers });
      }
      if (url.pathname.startsWith('/g/') && (request.method === 'GET' || request.method === 'HEAD')) {
        return await guildPage(request, env, url);
      }
      // anvil is retired: its front page sends people on to muster, where crafting lives now (`/craft`).
      if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
        return new Response(null, { status: 302, headers: { location: 'https://muster.fayelore.com/', 'cache-control': 'no-store' } });
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      console.error(e);
      return json({ error: 'Something went wrong. Try again in a moment.' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

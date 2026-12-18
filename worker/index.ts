// Worker that adds a tiny JSON API on top of the static Astro site.
// Everything except /api/* is served from the prebuilt ./dist assets.

import { buildPass, type PassEnv } from './pass'
import { listWishes, postWish, type D1Database } from './wishes'
import { fetchAllGuests, GUEST_CODE, lookupGuest, postToSheet, sheetConfigured, type SheetEnv, type SheetGroup, type SheetGuest } from './sheet'

interface KVNamespace {
  get(key: string): Promise<string | null>
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void
}

// the Workers runtime's streaming HTML editor (only the parts used here)
type HtmlElement = { setAttribute(name: string, value: string): void; setInnerContent(content: string): void }
declare class HTMLRewriter {
  on(selector: string, handlers: { element(el: HtmlElement): void }): HTMLRewriter
  transform(response: Response): Response
}

interface Env extends PassEnv, SheetEnv {
  AQILAH_DB: D1Database
  ATTIRE_KV: KVNamespace
  ASSETS: { fetch(request: Request): Promise<Response> }
}

// one KV key holds the whole collection as a JSON array
// /aqilah RSVPs are taken until the end of 30 May 2027, Singapore time (the page shows the same date)
const RSVP_CLOSES = Date.parse('2027-05-30T23:59:59+08:00')
const KEY = 'attires'

type SavedAttire = {
  id: string
  name: string // who saved it
  colors: Record<string, string>
  createdAt: number
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })

// The whole guest list is kept in KV, so a guest's first visit is answered
// instantly instead of waiting seconds for Apps Script to wake up.
// Stale copies are served immediately and refreshed in the background.
// A code is either one guest or a group (members listed); both have a name and version.
async function findGuest(env: Env, ctx: ExecutionContext, code: string): Promise<SheetGuest | SheetGroup | null> {
  const LIST = 'aqilah-guests'
  type List = { at: number; guests: Record<string, SheetGuest>; groups?: Record<string, SheetGroup> }
  const refresh = async (): Promise<List | null> => {
    const all = await fetchAllGuests(env)
    if (!all) return null // script not updated yet: fall back to one-by-one lookups
    const list = { at: Date.now(), ...all }
    await env.ATTIRE_KV.put(LIST, JSON.stringify(list))
    return list
  }
  let list = JSON.parse((await env.ATTIRE_KV.get(LIST)) ?? 'null') as List | null
  const age = list ? Date.now() - list.at : Infinity
  // no copy yet, or an unknown code and the copy isn't brand new (a guest was just added)
  const known = (l: List) => l.guests[code] ?? l.groups?.[code]
  if (!list || (!known(list) && age > 30_000)) list = (await refresh()) ?? list
  else if (age > 5 * 60_000) ctx.waitUntil(refresh().catch((err) => console.error('guest list refresh failed', err)))
  if (list) return known(list) ?? null
  return lookupGuest(env, code)
}

// Link previews (WhatsApp etc.) read the page's meta tags without running its
// scripts, so the title and image for ?en and personal ?g= links are set here.
async function personalisePreview(request: Request, url: URL, env: Env, ctx: ExecutionContext) {
  const page = await env.ASSETS.fetch(request)
  const q = url.searchParams
  const code = (q.get('g') ?? '').toLowerCase()
  let en = q.has('en') || q.get('lang') === 'en'
  if (!page.ok || (!en && !code)) return page

  let guest: SheetGuest | null = null
  if (GUEST_CODE.test(code) && sheetConfigured(env)) {
    try {
      guest = await findGuest(env, ctx, code)
    } catch (err) {
      console.error('preview guest lookup failed', err)
    }
  }
  if (guest?.version === 'en') en = true

  const couple = "Irsyad & 'Aqilah"
  const title = guest
    ? en
      ? `${guest.name}, you're invited · Wedding Reception of ${couple}`
      : `Jemputan buat ${guest.name} · Walimatul Urus ${couple}`
    : `${en ? 'Wedding Reception' : 'Walimatul Urus'} · ${couple}`
  const origin = `https://${url.host}` // previews need absolute https links
  // the guest's own image once generate.ts has made it; until then the general one
  const version = guest ? await env.ATTIRE_KV.get(`aqilah-og-v:${code}`) : null
  const image = version ? `${origin}/aqilah/og/${code}.jpg?v=${version}` : null
  // og:url is how WhatsApp groups previews: give each link its own, or they all share one
  const pageUrl = origin + url.pathname + url.search

  const attr = (selector: string, name: string, value: string) => ({ selector, handler: { element: (el: HtmlElement) => el.setAttribute(name, value) } })
  const edits = [
    { selector: 'title', handler: { element: (el: HtmlElement) => el.setInnerContent(title) } },
    attr('meta[property="og:title"]', 'content', title),
    attr('meta[property="og:url"]', 'content', pageUrl),
    // Telegram follows the canonical link and previews that page instead, so it must match too
    attr('link[rel="canonical"]', 'href', pageUrl),
    ...(image ? [attr('meta[property="og:image"]', 'content', image), attr('meta[name="twitter:image"]', 'content', image)] : []),
  ]
  const rewriter = edits.reduce((r, e) => r.on(e.selector, e.handler), new HTMLRewriter())
  const res = rewriter.transform(page)
  const headers = new Headers(res.headers)
  headers.delete('etag') // the body differs per link now
  return new Response(res.body, { status: res.status, headers })
}

async function readAll(env: Env): Promise<SavedAttire[]> {
  const raw = await env.ATTIRE_KV.get(KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/api/attires') {
      // list — newest first
      if (request.method === 'GET') {
        const all = await readAll(env)
        all.sort((a, b) => b.createdAt - a.createdAt)
        return json(all)
      }

      // save a new palette
      if (request.method === 'POST') {
        let body: { name?: string; colors?: Record<string, string> }
        try {
          body = await request.json()
        } catch {
          return json({ error: 'invalid json' }, 400)
        }

        const name = (body.name ?? '').toString().trim().slice(0, 40)
        const colors = body.colors
        if (!name) return json({ error: 'name required' }, 400)
        if (!colors || typeof colors !== 'object')
          return json({ error: 'colors required' }, 400)

        const entry: SavedAttire = {
          id: crypto.randomUUID(),
          name,
          colors,
          createdAt: Date.now(),
        }

        const all = await readAll(env)
        all.push(entry)
        await env.ATTIRE_KV.put(KEY, JSON.stringify(all))
        return json(entry, 201)
      }

      // delete by id
      if (request.method === 'DELETE') {
        const id = url.searchParams.get('id')
        if (!id) return json({ error: 'id required' }, 400)
        const all = await readAll(env)
        const next = all.filter((a) => a.id !== id)
        await env.ATTIRE_KV.put(KEY, JSON.stringify(next))
        return json({ ok: true })
      }

      return json({ error: 'method not allowed' }, 405)
    }

    // ── /aqilah RSVP + Apple Wallet pass ──
    if (url.pathname === '/api/aqilah/rsvp' && request.method === 'POST') {
      if (Date.now() > RSVP_CLOSES) return json({ error: 'rsvp closed' }, 403)
      let body: { name?: string; pax?: unknown; code?: unknown; lang?: unknown }
      try {
        body = await request.json()
      } catch {
        return json({ error: 'invalid json' }, 400)
      }
      const name = (body.name ?? '').toString().trim().slice(0, 60)
      if (!name) return json({ error: 'name required' }, 400)
      // the party's total size: the guest plus their "+N" (a couple is 2)
      const pax = Math.min(10, Math.max(1, Math.round(Number(body.pax) || 1)))
      const guest = { id: crypto.randomUUID(), name, pax, createdAt: Date.now() }
      await env.ATTIRE_KV.put(`aqilah-rsvp:${guest.id}`, JSON.stringify(guest))
      // copy it into the RSVPs tab of the guest sheet, without making the guest wait
      if (sheetConfigured(env)) {
        const code = String(body.code ?? '').toLowerCase()
        ctx.waitUntil(
          postToSheet(env, {
            action: 'rsvp',
            code: GUEST_CODE.test(code) ? code : '',
            name,
            plus: pax - 1,
            total: pax,
            version: body.lang === 'en' ? 'en' : 'ms',
            id: guest.id,
          }).catch((err) => console.error('sheet rsvp failed', err)),
        )
      }
      return json(guest, 201)
    }

    // the public wishes wall
    if (url.pathname === '/api/aqilah/wishes') {
      if (request.method === 'GET') {
        const before = Number(url.searchParams.get('before')) || null
        return listWishes(env.AQILAH_DB, before)
      }
      if (request.method === 'POST') return postWish(env.AQILAH_DB, request)
    }

    // personal links (?g=code): who the envelope is addressed to
    const guestMatch = url.pathname.match(/^\/api\/aqilah\/guest\/([a-z0-9]{4,12})$/)
    if (guestMatch && request.method === 'GET') {
      if (!sheetConfigured(env)) return json({ error: 'guest list not connected' }, 503)
      const code = guestMatch[1]
      let found: SheetGuest | SheetGroup | null
      try {
        found = await findGuest(env, ctx, code)
      } catch (err) {
        console.error('guest lookup failed', err)
        return json({ error: 'lookup failed' }, 502)
      }
      if (!found) return json({ error: 'not found' }, 404)

      // stamp "Opened" in the sheet the first time this code is seen
      const openedKey = `aqilah-opened:${code}`
      if (!(await env.ATTIRE_KV.get(openedKey))) {
        await env.ATTIRE_KV.put(openedKey, String(Date.now()))
        ctx.waitUntil(postToSheet(env, { action: 'opened', code }).catch((err) => console.error('sheet opened failed', err)))
      }
      return new Response(JSON.stringify(found), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
    }

    // a guest's link preview image (made by scripts/aqilah-og/generate.ts)
    const ogMatch = url.pathname.match(/^\/aqilah\/og\/([a-z0-9]{4,12})\.jpg$/)
    if (ogMatch && request.method === 'GET') {
      const jpg = await env.ATTIRE_KV.get(`aqilah-og:${ogMatch[1]}`, 'arrayBuffer')
      if (jpg) return new Response(jpg, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=3600' } })
      // not drawn yet: the general preview, cached briefly so the personal one takes over soon
      const general = await env.ASSETS.fetch(new Request(new URL('/wedding/aqilah/og.jpg', url)))
      return new Response(general.body, { status: general.status, headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=300' } })
    }

    if (url.pathname === '/aqilah' && request.method === 'GET') return personalisePreview(request, url, env, ctx)

    const passMatch = url.pathname.match(/^\/api\/aqilah\/pass\/([0-9a-f-]{36})(?:\.pkpass)?$/)
    if (passMatch && request.method === 'GET') {
      const raw = await env.ATTIRE_KV.get(`aqilah-rsvp:${passMatch[1]}`)
      if (!raw) return json({ error: 'rsvp not found' }, 404)
      const guest = JSON.parse(raw) as { id: string; name: string; pax?: number }
      try {
        const pkpass = buildPass(env, guest, url.searchParams.get('lang') === 'en')
        return new Response(pkpass as unknown as BodyInit, {
          headers: {
            'content-type': 'application/vnd.apple.pkpass',
            'content-disposition': `attachment; filename="aqilah-walimah.pkpass"`,
            'cache-control': 'no-store',
          },
        })
      } catch (err) {
        console.error('pass build failed', err)
        return json({ error: 'pass signing failed — are the PASS_* secrets set?' }, 500)
      }
    }

    // open-slide is a client-routed SPA under /slides — unknown paths
    // there (e.g. /slides/my-deck) fall back to its index page
    if (url.pathname === '/slides' || url.pathname.startsWith('/slides/')) {
      const res = await env.ASSETS.fetch(request)
      if (res.status !== 404 || url.pathname.startsWith('/slides/assets/')) return res
      return env.ASSETS.fetch(new Request(new URL('/slides', url), request))
    }

    // anything else → static site
    return env.ASSETS.fetch(request)
  },
}

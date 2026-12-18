// The public wishes wall for /aqilah, stored in D1 (schema: worker/migrations).
//   GET  /api/aqilah/wishes?before=<id>  → newest 30 visible wishes (older ones with ?before)
//   POST /api/aqilah/wishes { name, message, code?, lang? } → the saved wish

interface D1Result<T> {
  results: T[]
}
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  all<T>(): Promise<D1Result<T>>
  first<T>(): Promise<T | null>
  run(): Promise<unknown>
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement
}

export type Wish = { id: number; name: string; message: string; createdAt: number }

const PAGE = 30
const MAX_NAME = 60
const MAX_MESSAGE = 300
const PER_HOUR = 5 // wishes one visitor can post in an hour

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

// links are the usual spam payload; drop them, and tidy whitespace
const clean = (s: string, max: number) =>
  s
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max)

async function hashIp(ip: string) {
  const bytes = new TextEncoder().encode(`aqilah-wishes:${ip}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}

export async function listWishes(db: D1Database, before: number | null): Promise<Response> {
  const query = before
    ? db.prepare('SELECT id, name, message, created_at AS createdAt FROM wishes WHERE hidden = 0 AND id < ? ORDER BY id DESC LIMIT ?').bind(before, PAGE)
    : db.prepare('SELECT id, name, message, created_at AS createdAt FROM wishes WHERE hidden = 0 ORDER BY id DESC LIMIT ?').bind(PAGE)
  const { results } = await query.all<Wish>()
  return json({ wishes: results, more: results.length === PAGE })
}

export async function postWish(db: D1Database, request: Request): Promise<Response> {
  let body: { name?: unknown; message?: unknown; code?: unknown; lang?: unknown }
  try {
    body = await request.json()
  } catch {
    return json({ error: 'invalid json' }, 400)
  }
  const name = clean(String(body.name ?? '').replace(/\n/g, ' '), MAX_NAME)
  const message = clean(String(body.message ?? ''), MAX_MESSAGE)
  if (!name) return json({ error: 'name required' }, 400)
  if (!message) return json({ error: 'message required' }, 400)

  const ipHash = await hashIp(request.headers.get('cf-connecting-ip') ?? 'unknown')
  const recent = await db
    .prepare('SELECT COUNT(*) AS n FROM wishes WHERE ip_hash = ? AND created_at > ?')
    .bind(ipHash, Date.now() - 3600_000)
    .first<{ n: number }>()
  if ((recent?.n ?? 0) >= PER_HOUR) return json({ error: 'too many wishes, try again later' }, 429)

  const code = String(body.code ?? '').toLowerCase()
  const wish = {
    name,
    message,
    code: /^[a-z0-9]{4,12}$/.test(code) ? code : null,
    lang: body.lang === 'en' ? 'en' : 'ms',
    createdAt: Date.now(),
  }
  const row = await db
    .prepare('INSERT INTO wishes (name, message, code, lang, created_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(wish.name, wish.message, wish.code, wish.lang, wish.createdAt, ipHash)
    .first<{ id: number }>()
  return json({ id: row!.id, name: wish.name, message: wish.message, createdAt: wish.createdAt } satisfies Wish, 201)
}

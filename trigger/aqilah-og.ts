// Link previews for /aqilah guest links, made without anyone running a script.
//
//   aqilah-og        started by the sheet: Wedding → Generate missing codes, or
//                    Wedding → Update link previews (scripts/aqilah-sheet.gs)
//   aqilah-og-sweep  every 6 hours, to catch names edited in the sheet afterwards
//
// Both draw a card for every guest and group that has none yet, or whose name
// changed since theirs was drawn, and store it in KV the way generate.ts does
// (aqilah-og:<code> + aqilah-og-v:<code>). Payload { force: true } redraws all.
//
// Environment variables (Trigger.dev dashboard → Environment Variables → Production):
//   AQILAH_SHEET_URL, AQILAH_SHEET_SECRET   same values as .dev.vars
//   CLOUDFLARE_ACCOUNT_ID
//   CLOUDFLARE_API_TOKEN                    a token with "Workers KV Storage: Edit"

import { logger, schedules, task } from '@trigger.dev/sdk'
import { join } from 'node:path'
import { loadGuests, makeDrawer, versionOf } from '../scripts/aqilah-og/render'

// ATTIRE_KV in wrangler.toml
const KV_NAMESPACE = '1e55c51c3897457ab72a294b2125cb9f'

function env(name: string) {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set in Trigger.dev's environment variables`)
  return v
}

async function cf(path: string, init: RequestInit = {}) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env('CLOUDFLARE_ACCOUNT_ID')}/storage/kv/namespaces/${KV_NAMESPACE}${path}`,
    { ...init, headers: { authorization: `Bearer ${env('CLOUDFLARE_API_TOKEN')}`, ...init.headers } },
  )
  if (!res.ok) throw new Error(`Cloudflare KV ${init.method ?? 'GET'} ${path.split('?')[0]}: ${res.status} ${await res.text()}`)
  return res
}

// code → the name its current preview was drawn with
async function existingPreviews() {
  const map = new Map<string, string>()
  let cursor = ''
  do {
    const res = await cf(`/keys?prefix=aqilah-og:&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    const body = (await res.json()) as { result: { name: string; metadata?: { name?: string } }[]; result_info?: { cursor?: string } }
    for (const k of body.result) map.set(k.name.slice('aqilah-og:'.length), k.metadata?.name ?? '')
    cursor = body.result_info?.cursor ?? ''
  } while (cursor)
  return map
}

async function makePreviews(force = false) {
  const guests = await loadGuests(env('AQILAH_SHEET_URL'), env('AQILAH_SHEET_SECRET'))
  const existing = await existingPreviews()
  const todo = Object.entries(guests).filter(([code, g]) => force || existing.get(code) !== g.name)
  logger.info(`${Object.keys(guests).length} guests and groups, ${todo.length} need a preview`)
  if (!todo.length) return { drawn: 0 }

  // base.png and the font are copied next to the build (additionalFiles in trigger.config.ts)
  const draw = makeDrawer(join(process.cwd(), 'scripts/aqilah-og'))
  for (const [code, g] of todo) {
    const jpg = draw(g.name)
    const form = new FormData()
    form.append('value', new Blob([new Uint8Array(jpg)], { type: 'image/jpeg' }))
    form.append('metadata', JSON.stringify({ name: g.name }))
    await cf(`/values/${encodeURIComponent(`aqilah-og:${code}`)}`, { method: 'PUT', body: form })
    // the page only links a preview once its version exists, so this goes second
    await cf(`/values/${encodeURIComponent(`aqilah-og-v:${code}`)}`, { method: 'PUT', body: versionOf(jpg) })
    logger.info(`${code}  ${g.name}`)
  }
  return { drawn: todo.length }
}

export const aqilahOg = task({
  id: 'aqilah-og',
  // clicking the menu twice in a row shouldn't draw everything twice at once
  concurrency: { total: 1 },
  run: async (payload: { force?: boolean } = {}) => makePreviews(!!payload?.force),
})

export const aqilahOgSweep = schedules.task({
  id: 'aqilah-og-sweep',
  cron: { pattern: '0 */6 * * *', timezone: 'Asia/Singapore', environments: ['PRODUCTION'] },
  run: async () => makePreviews(),
})

// Talks to the Apps Script web app behind the "e-wedding guest list" sheet
// (source: scripts/aqilah-sheet.gs). The sheet is the guest list; the Worker
// only reads one guest at a time and appends RSVPs.

export interface SheetEnv {
  AQILAH_SHEET_URL?: string // the Apps Script web app's /exec URL
  AQILAH_SHEET_SECRET?: string // must match SECRET in the script
}

export type SheetGuest = { name: string; version: string }
// a group-chat link: one envelope per member, each with their own code
export type SheetGroup = SheetGuest & { members: { code: string; name: string }[] }

export const GUEST_CODE = /^[a-z0-9]{4,12}$/

export const sheetConfigured = (env: SheetEnv) => Boolean(env.AQILAH_SHEET_URL && env.AQILAH_SHEET_SECRET)

export async function lookupGuest(env: SheetEnv, code: string): Promise<SheetGuest | null> {
  const url = new URL(env.AQILAH_SHEET_URL!)
  url.searchParams.set('secret', env.AQILAH_SHEET_SECRET!)
  url.searchParams.set('action', 'guest')
  url.searchParams.set('code', code)
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`sheet lookup HTTP ${res.status}`)
  const data = (await res.json()) as Partial<SheetGuest> & { error?: string }
  if (data.error === 'not found') return null
  if (data.error || !data.name) throw new Error(`sheet lookup: ${data.error ?? 'no name'}`)
  return { name: data.name, version: data.version === 'en' ? 'en' : 'ms' }
}

// The whole guest list in one call (null if the deployed script predates it).
export async function fetchAllGuests(
  env: SheetEnv,
): Promise<{ guests: Record<string, SheetGuest>; groups: Record<string, SheetGroup> } | null> {
  const url = new URL(env.AQILAH_SHEET_URL!)
  url.searchParams.set('secret', env.AQILAH_SHEET_SECRET!)
  url.searchParams.set('action', 'guests')
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`sheet list HTTP ${res.status}`)
  const data = (await res.json()) as { guests?: Record<string, SheetGuest>; groups?: Record<string, SheetGroup>; error?: string }
  if (data.error === 'unknown action') return null
  if (!data.guests) throw new Error(`sheet list: ${data.error ?? 'no guests'}`)
  return { guests: data.guests, groups: data.groups ?? {} }
}

// Apps Script answers a POST with a redirect to the result; following it as a
// GET (fetch's default) is what the platform expects.
export async function postToSheet(env: SheetEnv, body: Record<string, unknown>) {
  const res = await fetch(env.AQILAH_SHEET_URL!, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, secret: env.AQILAH_SHEET_SECRET }),
    redirect: 'follow',
  })
  if (!res.ok) throw new Error(`sheet post HTTP ${res.status}`)
}

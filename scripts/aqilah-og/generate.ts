// Personal link previews for /aqilah?g=<code>: the card with an envelope addressed
// to the guest (or, for a group-chat link, to the group: "Keluarga Harun"). Draws each guest's name onto base.png and uploads the JPEGs to KV
// (aqilah-og:<code>), where the Worker serves them at /aqilah/og/<code>.jpg.
//
//   bun scripts/aqilah-og/generate.ts            new guests + guests whose name changed
//   bun scripts/aqilah-og/generate.ts --force    every guest
//   bun scripts/aqilah-og/generate.ts --only f97vf,kee3p
//   bun scripts/aqilah-og/generate.ts --out /some/dir   write files only, no upload
//   bun scripts/aqilah-og/generate.ts --local    upload to the local (wrangler dev) KV
//   bun scripts/aqilah-og/generate.ts --try "Encik Ahmad & Family" --out /some/dir   preview any name
//
// Reads AQILAH_SHEET_URL / AQILAH_SHEET_SECRET from .dev.vars.
// Trigger.dev runs the same drawing (render.ts) by itself: see trigger/aqilah-og.ts.
//
// To change the design: edit base.html, open it at 1200×630 with #name hidden and
// screenshot it over base.png. If the envelope moves, update NAME in render.ts to match
// (the name's centre and baseline, measured with the envelope's rotation removed).

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadGuests, makeDrawer, versionOf } from './render'

const DIR = import.meta.dir

const args = process.argv.slice(2)
const flag = (f: string) => args.includes(f)
const opt = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined)
const force = flag('--force')
const local = flag('--local')
const out = opt('--out')
const tryName = opt('--try')
const only = opt('--only')?.split(',').map((c) => c.trim().toLowerCase())

// ── guest list, straight from the sheet ──
const vars = tryName
  ? {}
  : Object.fromEntries(
      readFileSync(join(DIR, '../../.dev.vars'), 'utf8')
        .split('\n')
        .map((l) => l.match(/^([A-Z_]+)=(.*)$/))
        .filter((m): m is RegExpMatchArray => !!m)
        .map(([, k, v]) => [k, v.replace(/^"|"$/g, '')]),
    )
if (!tryName && (!vars.AQILAH_SHEET_URL || !vars.AQILAH_SHEET_SECRET)) throw new Error('AQILAH_SHEET_URL / AQILAH_SHEET_SECRET missing from .dev.vars')
const guests = tryName ? { try: { name: tryName, version: 'ms' } } : await loadGuests(vars.AQILAH_SHEET_URL, vars.AQILAH_SHEET_SECRET)
if (tryName && !out) throw new Error('--try needs --out <dir>')

// ── which ones need an image: missing, or drawn with an older name ──
const wrangler = (...a: string[]) => {
  const p = Bun.spawnSync(['bunx', 'wrangler', ...a, '--binding', 'ATTIRE_KV', local ? '--local' : '--remote'], { cwd: join(DIR, '../..') })
  if (p.exitCode !== 0) throw new Error(`wrangler ${a[0]} ${a[1]}: ${p.stderr.toString()}`)
  return p.stdout.toString()
}
let existing = new Map<string, string>()
if (!out) {
  const listed = wrangler('kv', 'key', 'list', '--prefix', 'aqilah-og:')
  const keys = JSON.parse(listed.slice(listed.indexOf('['))) as { name: string; metadata?: { name?: string } }[]
  existing = new Map(keys.map((k) => [k.name.slice('aqilah-og:'.length), k.metadata?.name ?? '']))
}
const todo = Object.entries(guests).filter(([code, g]) => (only ? only.includes(code) : force || existing.get(code) !== g.name))
if (!todo.length) {
  console.log(`All ${Object.keys(guests).length} guests already have a preview. Use --force to redraw them.`)
  process.exit(0)
}

const draw = makeDrawer(DIR)

const tmp = out ?? mkdtempSync(join(tmpdir(), 'aqilah-og-'))
for (const [code, g] of todo) {
  const jpg = draw(g.name)
  const file = join(tmp, `${code}.jpg`)
  writeFileSync(file, jpg)
  // one put per file: `kv bulk put` stores base64 values as text and corrupts them
  if (!out) {
    wrangler('kv', 'key', 'put', `aqilah-og:${code}`, '--path', file, '--metadata', JSON.stringify({ name: g.name }))
    // the page links to /aqilah/og/<code>.jpg?v=<version>: only once the image exists (so a
    // personal URL never serves the general card), and a redraw gets a URL apps haven't cached
    const version = versionOf(jpg)
    wrangler('kv', 'key', 'put', `aqilah-og-v:${code}`, version)
  }
  console.log(`${code}  ${g.name}  (${Math.round(jpg.length / 1024)} KB)`)
}
if (out) console.log(`\nWrote ${todo.length} previews to ${out} (not uploaded).`)
else {
  rmSync(tmp, { recursive: true, force: true })
  console.log(`\nUploaded ${todo.length} previews to ${local ? 'local' : 'live'} KV.`)
}

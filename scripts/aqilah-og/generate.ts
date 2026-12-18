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
//
// To change the design: edit base.html, open it at 1200×630 with #name hidden and
// screenshot it over base.png. If the envelope moves, update NAME below to match
// (the name's centre and baseline, measured with the envelope's rotation removed).

import { Resvg } from '@resvg/resvg-js'
import jpeg from 'jpeg-js'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DIR = import.meta.dir
const FONT = join(DIR, 'cormorant-garamond-500.ttf')
const W = 1200
const H = 630
// where base.html puts the name: centre x and baseline y in the envelope's frame,
// turned 3° about the envelope's centre like the envelope itself
const NAME = { x: 659.2, y: 400.5, size: 60, minSize: 30, maxWidth: 440, wrapBelow: 46, rotate: 3, cx: 760, cy: 345, color: '#5b4636' }

const args = process.argv.slice(2)
const flag = (f: string) => args.includes(f)
const opt = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined)
const force = flag('--force')
const local = flag('--local')
const out = opt('--out')
const tryName = opt('--try')
const only = opt('--only')?.split(',').map((c) => c.trim().toLowerCase())

// ── guest list, straight from the sheet ──
const sheetGuests = tryName ? { try: { name: tryName, version: 'ms' } } : await loadGuests()
async function loadGuests() {
const vars = Object.fromEntries(
  readFileSync(join(DIR, '../../.dev.vars'), 'utf8')
    .split('\n')
    .map((l) => l.match(/^([A-Z_]+)=(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map(([, k, v]) => [k, v.replace(/^"|"$/g, '')]),
)
if (!vars.AQILAH_SHEET_URL || !vars.AQILAH_SHEET_SECRET) throw new Error('AQILAH_SHEET_URL / AQILAH_SHEET_SECRET missing from .dev.vars')
const listUrl = new URL(vars.AQILAH_SHEET_URL)
listUrl.searchParams.set('secret', vars.AQILAH_SHEET_SECRET)
listUrl.searchParams.set('action', 'guests')
const res = await fetch(listUrl, { redirect: 'follow' })
type Entry = { name: string; version: string }
const { guests, groups, error } = (await res.json()) as { guests?: Record<string, Entry>; groups?: Record<string, Entry>; error?: string }
if (!guests) throw new Error(`guest list: ${error ?? res.status}`)
// group-chat links get a preview too, addressed with the group's name
return { ...guests, ...groups }
}
const guests = sheetGuests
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

// ── drawing ──
const base = readFileSync(join(DIR, 'base.png')).toString('base64')
const font = { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: 'Cormorant Garamond' }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const text = (name: string, size: number, x = NAME.x, y = NAME.y, extra = '') =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-family="Cormorant Garamond" font-weight="500" font-size="${size}" ` +
  `letter-spacing="${(size * 0.02).toFixed(2)}" fill="${NAME.color}" ${extra}>${esc(name)}</text>`

function widthAt(name: string, size: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * 2}" height="${H}">${text(name, size, W, H / 2)}</svg>`
  return new Resvg(svg, { font }).getBBox()?.width ?? 0
}

// fit one line to the envelope: the font size that makes it maxWidth wide, capped at NAME.size
const fit = (line: string) => Math.min(NAME.size, (NAME.size * NAME.maxWidth) / (widthAt(line, NAME.size) || 1))

// split a long name in two near the middle, breaking before "&" when there is one
function split(name: string): [string, string] {
  const words = name.split(/\s+/)
  let best: [string, string] = [name, '']
  let bestScore = Infinity
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ')
    const b = words.slice(i).join(' ')
    const score = Math.abs(a.length - b.length) - (b.startsWith('&') ? 6 : 0)
    if (score < bestScore) [best, bestScore] = [[a, b], score]
  }
  return best
}

function draw(name: string) {
  // short names: one line at full size. Long ones shrink to fit, and if that
  // would make them small ("Encik Ahmad bin Abdullah & Family"), wrap to two lines.
  let lines = [{ text: name, size: fit(name) }]
  if (lines[0].size < NAME.wrapBelow && /\s/.test(name)) {
    const two = split(name)
    const size = Math.min(...two.map(fit))
    lines = two.map((text) => ({ text, size }))
  }
  const sizes = lines.map((l) => Math.max(NAME.minSize, +l.size.toFixed(1)))
  const lead = sizes[0] * 1.1
  const top = NAME.y - (lead * (lines.length - 1)) / 2 // keep the block centred where one line sits
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}">` +
    `<image width="${W}" height="${H}" xlink:href="data:image/png;base64,${base}"/>` +
    `<g transform="rotate(${NAME.rotate} ${NAME.cx} ${NAME.cy})">` +
    lines.map((l, i) => text(l.text, sizes[i], NAME.x, +(top + i * lead).toFixed(1))).join('') +
    `</g></svg>`
  const img = new Resvg(svg, { font, fitTo: { mode: 'original' } }).render()
  return jpeg.encode({ data: img.pixels, width: img.width, height: img.height }, 86).data
}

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
    const version = new Bun.CryptoHasher('sha1').update(jpg).digest('hex').slice(0, 8)
    wrangler('kv', 'key', 'put', `aqilah-og-v:${code}`, version)
  }
  console.log(`${code}  ${g.name}  (${Math.round(jpg.length / 1024)} KB)`)
}
if (out) console.log(`\nWrote ${todo.length} previews to ${out} (not uploaded).`)
else {
  rmSync(tmp, { recursive: true, force: true })
  console.log(`\nUploaded ${todo.length} previews to ${local ? 'local' : 'live'} KV.`)
}

// Shared by generate.ts (run by hand) and trigger/aqilah-og.ts (run by Trigger.dev):
// reads the guest list from the sheet and draws each link-preview card.
// Plain Node APIs only, so it runs under Bun and on Trigger.dev's Node runtime.

import { Resvg } from '@resvg/resvg-js'
import jpeg from 'jpeg-js'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Entry = { name: string; version: string }

const W = 1200
const H = 630
// where base.html puts the name: centre x and baseline y in the envelope's frame,
// turned 3° about the envelope's centre like the envelope itself
const NAME = { x: 659.2, y: 400.5, size: 60, minSize: 30, maxWidth: 440, wrapBelow: 46, rotate: 3, cx: 760, cy: 345, color: '#5b4636' }

// every guest and group-chat link (groups are addressed with the group's name)
export async function loadGuests(sheetUrl: string, secret: string): Promise<Record<string, Entry>> {
  const url = new URL(sheetUrl)
  url.searchParams.set('secret', secret)
  url.searchParams.set('action', 'guests')
  const res = await fetch(url, { redirect: 'follow' })
  const { guests, groups, error } = (await res.json()) as { guests?: Record<string, Entry>; groups?: Record<string, Entry>; error?: string }
  if (!guests) throw new Error(`guest list: ${error ?? res.status}`)
  return { ...guests, ...groups }
}

// short hash of an image, used as ?v= so a redrawn preview gets a URL apps haven't cached
export const versionOf = (jpg: Uint8Array) => createHash('sha1').update(jpg).digest('hex').slice(0, 8)

// assetDir holds base.png and the font (this folder)
export function makeDrawer(assetDir: string) {
  const base = readFileSync(join(assetDir, 'base.png')).toString('base64')
  const font = { fontFiles: [join(assetDir, 'cormorant-garamond-500.ttf')], loadSystemFonts: false, defaultFontFamily: 'Cormorant Garamond' }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const text = (name: string, size: number, x = NAME.x, y = NAME.y) =>
    `<text x="${x}" y="${y}" text-anchor="middle" font-family="Cormorant Garamond" font-weight="500" font-size="${size}" ` +
    `letter-spacing="${(size * 0.02).toFixed(2)}" fill="${NAME.color}">${esc(name)}</text>`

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

  // the card as a JPEG
  return function draw(name: string): Uint8Array {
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
}

/**
 * Apps Script for the "e-wedding guest list" sheet (irsyad.dev/aqilah).
 * Paste into the sheet via Extensions → Apps Script, set SECRET, then
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 *
 * The website's Worker is the only caller; every request must carry SECRET.
 *   GET  ?secret=…&action=guest&code=k7q2m   → { name, version } or { error }
 *   GET  ?secret=…&action=guests              → { guests: { code: { name, version } } }
 *   POST { secret, action: 'opened', code }   → stamps Guests!Opened once
 *   POST { secret, action: 'rsvp', code, name, plus, total, version, id }
 *                                             → appends a row to RSVPs
 *
 * Guests tab columns: B Name · C Phone · D Address as · E Version · F Code
 *                     · G Link · H Send · I Opened · J RSVP
 */

const SECRET = 'REPLACE_WITH_SECRET'

const GUESTS = 'Guests'
const RSVPS = 'RSVPs'
const COL = { name: 2, addressAs: 4, version: 5, code: 6, opened: 9 } // 1-based

function doGet(e) {
  const p = e.parameter || {}
  if (p.secret !== SECRET) return json({ error: 'forbidden' })
  if (p.action === 'guest') return json(findGuest(p.code) || { error: 'not found' })
  if (p.action === 'guests') return json({ guests: allGuests() })
  return json({ error: 'unknown action' })
}

function doPost(e) {
  let body
  try {
    body = JSON.parse(e.postData.contents)
  } catch (err) {
    return json({ error: 'bad json' })
  }
  if (body.secret !== SECRET) return json({ error: 'forbidden' })

  if (body.action === 'opened') {
    const row = rowForCode(body.code)
    if (!row) return json({ error: 'not found' })
    const cell = sheet(GUESTS).getRange(row, COL.opened)
    if (!cell.getValue()) cell.setValue(new Date())
    return json({ ok: true })
  }

  if (body.action === 'rsvp') {
    // a new row for every submission; the Guests tab shows each code's latest
    sheet(RSVPS).appendRow([
      new Date(),
      String(body.code || ''),
      String(body.name || ''),
      Number(body.plus) || 0,
      Number(body.total) || 1,
      String(body.version || 'ms'),
      String(body.id || ''),
    ])
    return json({ ok: true })
  }

  return json({ error: 'unknown action' })
}

// ── guests ────────────────────────────────────────────────────────────

function findGuest(code) {
  const row = rowForCode(code)
  if (!row) return null
  const values = sheet(GUESTS).getRange(row, 1, 1, COL.opened).getValues()[0]
  const addressAs = String(values[COL.addressAs - 1] || '').trim()
  const name = String(values[COL.name - 1] || '').trim()
  return {
    name: addressAs || titleCase(name),
    version: String(values[COL.version - 1] || 'ms').trim() || 'ms',
  }
}

// every guest with a code, so the website can answer lookups without asking the sheet each time
function allGuests() {
  const s = sheet(GUESTS)
  const last = s.getLastRow()
  const out = {}
  if (last < 2) return out
  const rows = s.getRange(2, 1, last - 1, COL.opened).getValues()
  for (const r of rows) {
    const code = String(r[COL.code - 1] || '').trim().toLowerCase()
    if (!code) continue
    const addressAs = String(r[COL.addressAs - 1] || '').trim()
    out[code] = {
      name: addressAs || titleCase(String(r[COL.name - 1] || '').trim()),
      version: String(r[COL.version - 1] || 'ms').trim() || 'ms',
    }
  }
  return out
}

function rowForCode(code) {
  code = String(code || '').trim().toLowerCase()
  if (!/^[a-z0-9]{4,12}$/.test(code)) return null
  const s = sheet(GUESTS)
  const last = s.getLastRow()
  if (last < 2) return null
  const codes = s.getRange(2, COL.code, last - 1, 1).getValues()
  for (let i = 0; i < codes.length; i++) {
    if (String(codes[i][0]).trim().toLowerCase() === code) return i + 2
  }
  return null
}

// ── menu: give every named guest without a code a fresh random one ────

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Wedding').addItem('Generate missing codes', 'generateMissingCodes').addToUi()
}

function generateMissingCodes() {
  const s = sheet(GUESTS)
  const last = s.getLastRow()
  if (last < 2) return
  const names = s.getRange(2, COL.name, last - 1, 1).getValues()
  const codeRange = s.getRange(2, COL.code, last - 1, 1)
  const codes = codeRange.getValues()
  const used = new Set(codes.map((r) => String(r[0]).trim()).filter(Boolean))
  let added = 0
  for (let i = 0; i < codes.length; i++) {
    if (String(names[i][0]).trim() && !String(codes[i][0]).trim()) {
      let c
      do c = randomCode()
      while (used.has(c))
      used.add(c)
      codes[i][0] = c
      added++
    }
  }
  codeRange.setNumberFormat('@').setValues(codes)
  SpreadsheetApp.getActive().toast(added ? `Added ${added} code(s)` : 'Every guest already has a code')
}

function randomCode() {
  const alphabet = '23456789abcdefghjkmnpqrstuvwxyz' // no 0/o, 1/l/i look-alikes
  let c = ''
  for (let i = 0; i < 5; i++) c += alphabet[Math.floor(Math.random() * alphabet.length)]
  return c
}

// ── helpers ───────────────────────────────────────────────────────────

function sheet(name) {
  return SpreadsheetApp.getActive().getSheetByName(name)
}

function titleCase(s) {
  return s.toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase())
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON)
}

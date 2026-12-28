/**
 * Apps Script for the "e-wedding guest list" sheet (irsyad.dev/aqilah).
 * Paste into the sheet via Extensions → Apps Script, set SECRET, then
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 *
 * The website's Worker is the only caller; every request must carry SECRET.
 *   GET  ?secret=…&action=guest&code=k7q2m   → { name, version } or { error }
 *   GET  ?secret=…&action=guests              → { guests: { code: { name, version } },
 *                                                 groups: { code: { name, version, members: [{ code, name }] } } }
 *   POST { secret, action: 'opened', code }   → stamps Guests!Opened once
 *   POST { secret, action: 'rsvp', code, name, plus, total, version, id }
 *                                             → appends a row to RSVPs
 *
 * Guests tab columns: B Name · C Phone · D Address as · E Version · F Code
 *                     · G Link · H Send · I Telegram · J Opened · K RSVP · L Group · M Group code
 * (the script finds columns by position: moving one means updating COL below)
 *
 * Groups: guests with the same Group name share one link for the group chat
 * (?g=<group code>, repeated on each of their rows). It opens on a stack of
 * envelopes, one per guest, and each picks their own; their own code (F) still
 * records who opened it and whose RSVP it is. The group name is what the link
 * preview's envelope says ("Keluarga Harun"); the first member's Version is the group's.
 *
 * Link previews: the menu asks Trigger.dev to draw them (trigger/aqilah-og.ts).
 * Needs the script property TRIGGER_SECRET_KEY (Project Settings → Script
 * Properties): a Trigger.dev Production secret key, tr_prod_…
 */

const SECRET = 'REPLACE_WITH_SECRET'

const GUESTS = 'Guests'
const RSVPS = 'RSVPs'
const COL = { name: 2, addressAs: 4, version: 5, code: 6, opened: 10, group: 12, groupCode: 13 } // 1-based

function doGet(e) {
  const p = e.parameter || {}
  if (p.secret !== SECRET) return json({ error: 'forbidden' })
  if (p.action === 'guest') return json(findGuest(p.code) || { error: 'not found' })
  if (p.action === 'guests') return json({ guests: allGuests(), groups: allGroups() })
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
    const row = rowForCode(body.code) // a group code has no row of its own: nothing to stamp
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

// every group code, with its guests (in sheet order)
function allGroups() {
  const s = sheet(GUESTS)
  const out = {}
  if (s.getLastRow() < 2) return out
  const rows = s.getRange(2, 1, s.getLastRow() - 1, COL.groupCode).getValues()
  for (const r of rows) {
    const groupCode = String(r[COL.groupCode - 1] || '').trim().toLowerCase()
    const code = String(r[COL.code - 1] || '').trim().toLowerCase()
    if (!groupCode || !code) continue
    const g = (out[groupCode] = out[groupCode] || {
      name: String(r[COL.group - 1] || '').trim(),
      version: String(r[COL.version - 1] || 'ms').trim() || 'ms',
      members: [],
    })
    const addressAs = String(r[COL.addressAs - 1] || '').trim()
    g.members.push({ code, name: addressAs || titleCase(String(r[COL.name - 1] || '').trim()) })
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
  SpreadsheetApp.getUi()
    .createMenu('Wedding')
    .addItem('Generate missing codes', 'generateMissingCodes')
    .addItem('Update link previews', 'updateLinkPreviews')
    .addToUi()
}

// Every named guest gets their own code; every group gets one code, written on
// all its members' rows (a guest added to a group later gets the code it already has).
// Guests and groups share one pool, so a code never means two things.
function generateMissingCodes() {
  const s = sheet(GUESTS)
  const last = s.getLastRow()
  if (last < 2) return
  const n = last - 1
  const names = s.getRange(2, COL.name, n, 1).getValues()
  const codeRange = s.getRange(2, COL.code, n, 1)
  const codes = codeRange.getValues()
  const groups = s.getRange(2, COL.group, n, 1).getValues()
  const groupRange = s.getRange(2, COL.groupCode, n, 1)
  const groupCodes = groupRange.getValues()

  const used = new Set()
  for (let i = 0; i < n; i++) {
    if (String(codes[i][0]).trim()) used.add(String(codes[i][0]).trim())
    if (String(groupCodes[i][0]).trim()) used.add(String(groupCodes[i][0]).trim())
  }
  const fresh = () => {
    let c
    do c = randomCode()
    while (used.has(c))
    used.add(c)
    return c
  }

  // each group's existing code, if any of its rows has one
  const byGroup = {}
  for (let i = 0; i < n; i++) {
    const g = String(groups[i][0]).trim().toLowerCase()
    const gc = String(groupCodes[i][0]).trim()
    if (g && gc && !byGroup[g]) byGroup[g] = gc
  }

  let added = 0
  for (let i = 0; i < n; i++) {
    if (!String(names[i][0]).trim()) continue
    if (!String(codes[i][0]).trim()) {
      codes[i][0] = fresh()
      added++
    }
    const g = String(groups[i][0]).trim().toLowerCase()
    if (!g) groupCodes[i][0] = '' // left the group: back to their own link
    else {
      if (!byGroup[g]) {
        byGroup[g] = fresh()
        added++
      }
      groupCodes[i][0] = byGroup[g]
    }
  }
  codeRange.setNumberFormat('@').setValues(codes)
  groupRange.setNumberFormat('@').setValues(groupCodes)
  const previews = requestPreviews()
  SpreadsheetApp.getActive().toast((added ? `Added ${added} code(s)` : 'Every guest and group already has a code') + '. ' + previews)
}

// ── link previews: Trigger.dev draws any that are missing or show an old name ──

function updateLinkPreviews() {
  SpreadsheetApp.getActive().toast(requestPreviews())
}

function requestPreviews() {
  const key = PropertiesService.getScriptProperties().getProperty('TRIGGER_SECRET_KEY')
  if (!key) return 'Link previews not started: TRIGGER_SECRET_KEY is not set'
  SpreadsheetApp.flush() // the task reads the sheet, so write any new codes first
  const res = UrlFetchApp.fetch('https://api.trigger.dev/api/v1/tasks/aqilah-og/trigger', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify({ payload: {} }),
    muteHttpExceptions: true,
  })
  return res.getResponseCode() === 200
    ? 'Link previews will be ready in about a minute'
    : 'Link previews failed to start (' + res.getResponseCode() + ')'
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

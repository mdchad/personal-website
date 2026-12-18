# /aqilah guest list: personal links and codes

How the wedding invitation at `irsyad.dev/aqilah` gets each guest's name, and
what to do when the guest list is filled in.

## Where things live

| What | Where |
|---|---|
| Guest list (source of truth) | Google Sheet **e-wedding guest list**: https://docs.google.com/spreadsheets/d/19OVyhaQrupXqcdmpHwQ13pZViPugKWy3p3uQRRuYD2I/edit |
| Sheet script (lookup, Opened, RSVP rows, code menu) | `scripts/aqilah-sheet.gs`, pasted into the sheet under Extensions → Apps Script and deployed as a web app |
| Worker side | `worker/sheet.ts`, and the `/api/aqilah/guest/<code>` route in `worker/index.ts` |
| Script URL and shared secret | Cloudflare secrets `AQILAH_SHEET_URL`, `AQILAH_SHEET_SECRET`; locally in `.dev.vars` (git-ignored). Never put either in a committed file. |
| Wishes wall | Cloudflare D1 database `aqilah`, table `wishes` (`worker/wishes.ts`, `worker/migrations/`) |

## The Guests tab

Row 1 is the header. Column A is empty.

| Col | Header | Who fills it | Notes |
|---|---|---|---|
| B | Name | you | Any case; it's tidied to Title Case if "Address as" is blank |
| C | Phone | you | 8-digit SG numbers get 65 added in the Send link; blank opens WhatsApp's contact picker |
| D | Address as | you, optional | What the envelope shows, e.g. "Encik Ahmad & Family" |
| E | Version | you | Dropdown `ms` (default) or `en` (English-only invitation, `?en`) |
| F | Code | generated | 5 characters from `23456789abcdefghjkmnpqrstuvwxyz` (no 0/o, 1/l/i look-alikes), unique, stored as **text** |
| G | Link | formula | `https://irsyad.dev/aqilah?g=<code>`, or `?en&g=<code>` for `en` |
| H | Send | formula | WhatsApp link with the message template filled in |
| I | Opened | the website | Date of the guest's first visit |
| J | RSVP | formula | Latest "N pax" from the RSVPs tab, matched by code |

Formulas in G, H and J are filled down to row 60. If the list grows past
row 59, copy row 2's G, H and J down further.

Message templates (`{name}` and `{link}` placeholders): **L2** for `ms`,
**L15** for `en`. These are merged cells beside the table.

The **RSVPs** tab gets one row per submission (resubmits are new rows):
Time · Code · Name · Plus · Total pax · Version · RSVP ID.

## Generating codes once the list is filled in

Either way works; both only fill rows that have a Name and no Code, and never
change an existing code (links already sent must keep working).

1. **In the sheet:** menu **Wedding → Generate missing codes** (from the Apps
   Script; reload the sheet if the menu isn't there).
2. **Via Claude:** read `Guests!B:F`, then for each row with a Name and an
   empty Code, write a new random 5-character code from the alphabet above,
   unique against every existing code, with a leading `'` so Sheets keeps it
   as text (e.g. `'k7q2m`). Default empty Version cells to `ms`. Then read back
   `Guests!B:H` and check every named row has a Code, a Link and a Send.

Afterwards nothing needs deploying. The Worker keeps a copy of the whole list
in KV (`aqilah-guests`), refreshes it every 5 minutes, and refreshes straight
away when it sees an unknown code, so new links work immediately.

**Then make their link previews** (the card with an envelope addressed to the
guest, shown when the link is pasted into WhatsApp):

```
bun scripts/aqilah-og/generate.ts
```

It draws an image for every guest who doesn't have one yet, or whose name
("Address as", else Name) changed, and uploads it to KV as `aqilah-og:<code>`.
The Worker serves it at `/aqilah/og/<code>.jpg`. No deploy needed. Until a
guest's image exists, their link shows the general preview image.

Do this **before** sending the links: WhatsApp keeps the first preview it
fetches for a link, so a name fixed after sending needs a new code to show.

## Link preview titles

Set by the Worker (`personalisePreview` in `worker/index.ts`), not the page,
because WhatsApp reads them without running the page's scripts:

| Link | Title |
|---|---|
| `/aqilah` | Walimatul Urus · Irsyad & 'Aqilah |
| `/aqilah?en` | Wedding Reception · Irsyad & 'Aqilah |
| `?g=<code>`, ms guest | Jemputan buat <name> · Walimatul Urus Irsyad & 'Aqilah |
| `?en&g=<code>` or en guest | <name>, you're invited · Wedding Reception of Irsyad & 'Aqilah |

Fetching a link for its preview doesn't stamp **Opened**; only the page's
own name lookup does.

The preview design is `scripts/aqilah-og/base.html` → `base.png`. Try any name
without uploading: `bun scripts/aqilah-og/generate.ts --try "Encik Ahmad & Family" --out <dir>`.

## Testing a link without spoiling "Opened"

Opening a guest's link stamps **Opened** in the sheet and sets a KV marker
`aqilah-opened:<code>` so it's only stamped once. After testing with a real
guest's code, clear both, or that guest's real first visit won't be recorded:

```
bunx wrangler kv key delete --binding ATTIRE_KV --remote "aqilah-opened:<code>"
```

and empty that guest's cell in column I.

## If the Apps Script changes

Paste the new `scripts/aqilah-sheet.gs`, put the secret back on the `SECRET`
line, then Deploy → Manage deployments → edit → **Version: New version** →
Deploy. The URL stays the same, so nothing changes on the Cloudflare side.

## Hiding a wish from the wall

Cloudflare dashboard → D1 → `aqilah` → Console:

```sql
UPDATE wishes SET hidden = 1 WHERE id = <id>;
```

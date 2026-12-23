# Client portal parts

Clients see the parts they have ordered, with their drawings. Both routes accept a client token only. The company always comes from the token, never from the query.

## Ownership

A part belongs to a company through part -> job_part -> job.company_id. A part shared across companies shows each company only its own jobs. A part the company has never ordered is a 404, the same as a part that does not exist.

## GET /api/portal/parts

Lists the company's parts, ordered by part number. Optional search params, both partial and case-insensitive matches, trimmed and cut to 100 characters:

- `number`: matches the part number.
- `description`: matches the part description.

The list has no prices. Each row has:

- `part_id`: the part id.
- `part_number`: the part number.
- `part_description`: the part description.
- `jobs`: the company's own jobs using the part, newest first, each with `id` and `job_number`.
- `drawing_count`: number of PDF drawings on the part.
- `latest_drawing`: `{ id, filename, mimetype }` of the newest PDF, or `null` when there is none.

## GET /api/portal/parts/:id

Returns one part, or 404 when the company does not own it or the id is invalid. Fields:

- `part_id`, `part_number`, `part_description`: as in the list.
- `jobs`: the company's own jobs only, each with `id` and `job_number`.
- `drawings`: every PDF on the part, newest first, each with `id`, `filename`, `mimetype`, `size` and `uploaded_at`.

## Drawings

Drawings are part-level PDFs: files on the part that belong to no job and no note. The newest PDF is the most recently uploaded one. Previews fetch the file through `/api/portal/files/:id`.

## Admin: /api/internal/part/getparts

Staff list parts with `GET /api/internal/part/getparts` (behind normal staff auth), one page at a time, newest part first (`id` descending). The reply is `{ parts, pagination: { total, limit, offset, hasMore } }`. Each part row has `id`, `number`, `description`, and the same `drawing_count` and `latest_drawing` as above.

All params are optional and combine:

- `number`, `description`: partial match across all parts. A typed `%`, `_` or `!` matches only that character.
- `limit`: page size, 40 by default, capped at 100.
- `offset`: rows to skip, 0 by default.
- `beforeId`: only parts with a smaller id.
- `inList`: only parts on this admin part list. An unknown list id gives an empty page.
- `notInList`: only parts not on this admin part list.

`total` counts the parts matching every filter, `beforeId` included. A `limit`, `beforeId`, `inList` or `notInList` that is not a whole number of at least 1, or an `offset` that is not a whole number of at least 0, answers 400.

## Pages

The redesign (pages, deploy order and manual checks) is described in [client-portal-redesign.md](client-portal-redesign.md).

- The Parts link in the top nav (and on `/client-home`) goes to `/client-parts`.
- `/client-parts` shows the company's parts as a `PartWall`: a grid of drawing cards, each showing its drawing first. Search by number or description; the search is remembered for the browser session under `clientPartListSearch`.
- The lists rail (`PartListsPanel`) sits beside the wall. Pick a list to filter the wall to its parts, then select parts to add them to a list or remove them.
- Clicking a part, on the wall or in the rail, opens a drawing window (`DrawingWindows`). Up to 6 windows stay open and tile side by side; opening a 7th closes the oldest. Esc closes the focused window; the dark area or Close all closes every window.
- Under 768px the wall and rail are replaced by a Parts | Lists switch, and the windows become a swipeable viewer.
- `/client-part/:id` shows one part with its jobs and all of its drawings.
- The admin part list (`/partlist`) is a grid of drawing cards, newest part first, loaded in pages on scroll. Each card shows the latest drawing (`DrawingTile`, fetched through `GET /api/internal/part/blob/download`), the number and the description. Clicking a card opens `/part/:id`, which has every drawing.
- Clicking a list's Request opens Request mode, which clears the part selection and shows every part on the list with its drawings on file. The client edits description, rev, material, finish and quantity; parts left without a quantity are skipped, and Submit sends it as a request (see `docs/quote-requests.md`, Part lists).

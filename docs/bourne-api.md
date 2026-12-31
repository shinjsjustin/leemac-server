# Bourne API

HTTP API for the Bourne agent to read LEEMAC data, plus a separate write API (see Write API below).

## Endpoints

Paths are relative to `/api/bourne`.

- `GET /docs`: this document.
- `GET /starred`: starred jobs.
- `GET /jobs`: list jobs.
- `GET /jobs/:id`: one job with its detail.
- `GET /parts`: search parts.
- `GET /parts/:id`: one part with its detail.
- `GET /jobs/:id/emails`: emails linked to one job.
- `GET /parts/:id/emails`: emails linked to one part.
- `GET /files/:id`: raw bytes of one file.
- `GET /invoices/:number/pdf`: the saved site invoice PDF for one invoice number.
- `GET /finances`: finances overview.
- `GET /finances/periods/:id`: detail for one finance period.
- `GET /companies`: list companies.
- `GET /vendors`: expense vendor names with usage counts.
- `GET /quote-requests`: submitted client quote requests.
- `GET /quote-requests/:id`: one quote request with lines and files.
- `GET /quote-requests/:id/files/:fileId`: raw bytes of one quote request file.

## Base URL

`/api/bourne`

## Authentication

Send the shared secret in the `X-Bourne-Key` header. The server compares it to the `BOURNE_READ_KEY` environment variable. JWTs are not accepted here, and the Bourne key is not accepted on `/api/internal` or `/api/jarvis`.

## Methods

GET (and HEAD) only. Every other method returns 405.

## Rate limit

120 requests per minute per client IP. Exceeding it returns 429.

## Status codes

- 401: missing or wrong `X-Bourne-Key`.
- 405: method other than GET or HEAD.
- 429: rate limit exceeded.
- 503: `BOURNE_READ_KEY` is not configured on the server.
- 404: unknown path (JSON `{ "error": ... }`).

## Paging

List endpoints accept `limit` and `offset` and return:

```json
{ "total": 0, "limit": 50, "offset": 0, "hasMore": false }
```

alongside the result rows.

## GET /starred

Every starred part, in any status (open, done, delivered, invoiced, ...), grouped by job. Not paged. File entries are metadata only; file content is never returned.

Example response:

```json
{
  "jobs": [
    {
      "job_id": 1,
      "job_number": "J-1",
      "client": "Acme",
      "attention": "Bob",
      "po_number": "PO1",
      "po_date": "2026-01-01",
      "due_date": "2026-02-01",
      "ship_date": null,
      "created_at": "2026-01-01T00:00:00Z",
      "invoice_number": "INV1",
      "invoice_date": null,
      "invoice_status": "waiting",
      "notes": [
        {
          "id": 7,
          "content": "call client",
          "created_at": "2026-01-02T00:00:00Z",
          "author": "Sam",
          "is_client": false,
          "shared": false,
          "files": [
            { "id": 51, "filename": "n.png", "mimetype": "image/png", "size": 9, "uploaded_at": "2026-01-04T00:00:00Z" }
          ]
        }
      ],
      "parts": [
        {
          "job_part_id": 10,
          "part_id": 100,
          "number": "P-100",
          "description": "Bracket",
          "quantity": 5,
          "price": 20,
          "rev": "A",
          "details": "anodize",
          "note": "rush",
          "star": { "status": "done", "attention": "Bob", "nfc_tag_id": "nfc1" },
          "files": [
            { "id": 50, "filename": "a.pdf", "mimetype": "application/pdf", "size": 123, "uploaded_at": "2026-01-03T00:00:00Z" }
          ]
        }
      ]
    }
  ]
}
```

## GET /jobs

Paged index of jobs, newest first (`created_at` descending, then job id descending). Returns `{ jobs, pagination }` where `pagination` is `{ total, limit, offset, hasMore }`.

Query params (all optional):

- `since`: `YYYY-MM-DD`. Only jobs with `created_at` on or after this date.
- `client`: substring match on company name or attention.
- `from`, `to`: non-negative integers. Inclusive range on the numeric value of `job_number`.
- `limit`: integer, default 50, clamped to 1..200.
- `offset`: non-negative integer, default 0.

A malformed `since`, `from`, `to`, `limit` or `offset` returns 400 `{ "error": ... }`.

Example response:

```json
{
  "jobs": [
    {
      "id": 2,
      "job_number": "102",
      "client": "Acme",
      "attention": "Bob",
      "po_number": "PO1",
      "po_date": "2026-01-01",
      "due_date": "2026-02-01",
      "created_at": "2026-01-01T00:00:00Z",
      "invoice_number": "INV1",
      "invoice_status": "waiting"
    }
  ],
  "pagination": { "total": 120, "limit": 50, "offset": 0, "hasMore": true }
}
```

## GET /jobs/:id

One job in full. `id` must be a non-negative integer, otherwise 400 `{ "error": ... }`; an unknown id returns 404 `{ "error": ... }`.

Returns `{ job }` with the job fields, `client` (company name), totals (`subtotal`, `tax`, `tax_percent`, `total_cost`), and:

- `parts`: every part on the job. `star` is `{ status, attention, nfc_tag_id }`, or `null` when the part is not starred.
- `notes`: with `author` (the client name for client notes, else the admin name), `is_client` and `shared`. Note status is not returned.
- `expenses`: expenses linked to the job.
- `files` on parts and notes are metadata only (no content).

Example response:

```json
{
  "job": {
    "id": 3,
    "job_number": "103",
    "client": "Acme",
    "attention": "Bob",
    "po_number": "PO1",
    "po_date": "2026-01-01",
    "due_date": "2026-02-01",
    "ship_date": null,
    "created_at": "2026-01-01T00:00:00Z",
    "invoice_number": "INV1",
    "invoice_date": null,
    "invoice_status": "waiting",
    "subtotal": 100,
    "tax": "8.00",
    "tax_percent": "8.00",
    "total_cost": 108,
    "parts": [
      {
        "job_part_id": 10,
        "part_id": 100,
        "number": "P-100",
        "description": "Bracket",
        "quantity": 5,
        "price": 20,
        "rev": "A",
        "details": "anodize",
        "note": "rush",
        "star": { "status": "done", "attention": "Bob", "nfc_tag_id": "nfc1" },
        "files": [{ "id": 50, "filename": "a.pdf", "mimetype": "application/pdf", "size": 123, "uploaded_at": "2026-01-03T00:00:00Z" }]
      }
    ],
    "notes": [
      {
        "id": 7,
        "content": "call client",
        "created_at": "2026-01-02T00:00:00Z",
        "author": "Sam",
        "is_client": false,
        "shared": false,
        "files": []
      }
    ],
    "expenses": [
      { "id": 4, "description": "Anodizing", "vendor": "AnoCo", "amount": "55.00", "expense_date": "2026-01-10", "category": "outside" }
    ]
  }
}
```

## GET /parts

Searches parts. All filters are optional and combined with AND; each is a substring (`LIKE`) match.

| Param | Matches |
| --- | --- |
| `q` | part number or description |
| `number` | part number |
| `description` | part description |
| `limit`, `offset` | see Paging |

Parts are ordered by number, then id. A bad `limit` or `offset` returns 400.

```json
{
  "parts": [{ "id": 100, "number": "P-100", "description": "Bracket" }],
  "pagination": { "total": 1, "limit": 50, "offset": 0, "hasMore": false }
}
```

## GET /parts/:id

Returns one part with every job that used it (newest job first) and its file metadata. A non-integer `id` returns 400; an unknown id returns 404.

```json
{
  "part": {
    "id": 100,
    "number": "P-100",
    "description": "Bracket",
    "jobs": [
      {
        "job_id": 9,
        "job_number": "109",
        "client": "Acme",
        "po_number": "PO1",
        "po_date": "2026-01-01",
        "due_date": "2026-02-01",
        "created_at": "2026-01-01T00:00:00Z",
        "invoice_status": "waiting",
        "job_part_id": 10,
        "quantity": 5,
        "price": 20,
        "rev": "A",
        "details": "anodize",
        "star_status": null
      }
    ],
    "files": [{ "id": 50, "filename": "a.pdf", "mimetype": "application/pdf", "size": 123, "uploaded_at": "2026-01-03T00:00:00Z" }]
  }
}
```

`star_status` is `null` when the job part is not starred. File content is never returned.

## GET /jobs/:id/emails

Returns the emails linked to one job, newest `date` first. Each entry is a pointer to an email, not its content. A non-integer `id` returns 400 and an unknown job returns 404, both as `{ "error": "..." }`.

```json
{
  "emails": [
    {
      "id": 5,
      "message_id": "abc123@mail.example.com",
      "subject": "PO attached",
      "from": "bob@acme.com",
      "date": "2026-01-05T14:30:00.000Z",
      "created_by": "bourne"
    }
  ]
}
```

## GET /parts/:id/emails

Returns the emails linked to one part, in the same shape and order as `GET /jobs/:id/emails`. A non-integer `id` returns 400 and an unknown part returns 404, both as `{ "error": "..." }`.

```json
{
  "emails": [
    {
      "id": 6,
      "message_id": "def456@mail.example.com",
      "subject": "Drawing revision",
      "from": "bob@acme.com",
      "date": "2026-01-06T09:00:00.000Z",
      "created_by": "bourne"
    }
  ]
}
```

## GET /files/:id

Returns the raw bytes of one stored file, such as a drawing. Use the file ids listed by the other endpoints.

The body is the stored content unchanged, not JSON or base64. `Content-Type` is the stored mimetype (`application/octet-stream` when none), `Content-Length` is the byte length, and `Content-Disposition` is `inline; filename="<name>"` with quotes, backslashes and control characters removed from the name.

A non-integer `id` returns `400` and an unknown `id` returns `404`, both as `{ "error": "..." }`.

## GET /invoices/:number/pdf

Matches the trimmed invoice number to one job and returns that job's newest saved site invoice PDF as raw PDF bytes. The PDF exists once someone used Save or Make PDF on the job's Documents panel. The body is not JSON or base64. `Content-Type` is `application/pdf`, `Content-Length` is the byte length, and `Content-Disposition` is `inline; filename="<name>"`.

- `400`: the number is blank or longer than 50 characters after trimming.
- `404`: no job has that invoice number, or the job has no saved site invoice PDF yet.

Errors are `{ "error": "..." }`.

```sh
curl -H "X-Bourne-Key: $BOURNE_READ_KEY" -o invoice.pdf "$HOST/api/bourne/invoices/1042/pdf"
```

## GET /finances

Returns what the Finances page shows: the current period, invoice totals and every financial period with its summary.

Response:

```json
{
  "current_period_id": "2",
  "invoices": {
    "waiting": { "count": 3, "total_amount": 300.5 },
    "paid": { "count": 5, "total_amount": 900 }
  },
  "periods": [
    {
      "id": 2, "label": "Q2 2026", "quarter": 2, "year": 2026,
      "start_date": "2026-04-01", "end_date": "2026-06-30",
      "summary": {
        "waiting": { "count": 2, "total_amount": 100.25 },
        "paid": { "count": 1, "total_amount": 50 },
        "combined": { "count": 3, "total_amount": 150.25 },
        "expenses": { "count": 4, "total_amount": 75.5 }
      }
    }
  ]
}
```

`current_period_id` is `null` when no current period is set. `invoices` counts jobs that have an invoice number. `periods` are newest first (year, then quarter). An expense linked to a period through both a job and the period itself is counted once.

## GET /finances/periods/:id

Returns one financial period with its summary, jobs and expenses.

Response:

```json
{
  "period": { "id": 1, "label": "Q1 2026", "quarter": 1, "year": 2026, "start_date": "2026-01-01", "end_date": "2026-03-31" },
  "summary": {
    "waiting": { "count": 1, "total_amount": 100.5 },
    "paid": { "count": 1, "total_amount": 200 },
    "combined": { "count": 2, "total_amount": 300.5 },
    "expenses": { "count": 2, "total_amount": 30.25 }
  },
  "jobs": [
    { "id": 9, "job_number": "109", "client": "Acme", "po_number": "PO1", "invoice_number": "INV1", "invoice_date": "2026-02-01", "invoice_status": "waiting", "total_cost": "100.50" }
  ],
  "expenses": [
    { "id": 3, "description": "Tooling", "vendor": "Acme Tools", "amount": "10.25", "expense_date": "2026-02-03", "category": "tools" }
  ]
}
```

`jobs` are the jobs assigned to the period, newest invoice first. `expenses` are linked through those jobs or directly to the period. A non-integer `id` returns `400` and an unknown `id` returns `404`, both as `{ "error": "..." }`.

## GET /companies

Lists companies.

| Param | Matches |
| --- | --- |
| `q` | company name, any case, substring |
| `limit`, `offset` | see Paging |

Companies are ordered by name, then id. A bad `limit` or `offset` returns 400.

```json
{
  "companies": [{ "id": 1, "name": "Acme", "code": "ACM", "address_line1": "1 Main St", "address_line2": null, "bill_to_name": "Acme Accounts Payable", "bill_to_line1": "PO Box 9", "bill_to_line2": null, "bill_to_line3": null, "bill_to_line4": null, "bill_to_line5": null }],
  "pagination": { "total": 1, "limit": 50, "offset": 0, "hasMore": false }
}
```

`bill_to_name` and `bill_to_line1` to `bill_to_line5` are the invoice-only bill-to. Invoices print them under Bill to when `bill_to_name` is set; each is `null` when unset. Ship to and every other document use `name` and the address lines.

## GET /vendors

Lists the vendor names already used on expenses, to pick the exact spelling before `POST /expenses`. Not paged. Names are grouped ignoring case and spacing (`acme  tools` and `Acme Tools` are one vendor); `name` is the spelling used most often in the group (ties go to the lower sort order), `expenses` is the total count and `last_used` is the latest `expense_date`. Vendors are sorted by `name`.

```json
{
  "vendors": [{ "name": "Acme Tools", "expenses": 12, "last_used": "2026-02-03" }]
}
```

## GET /quote-requests

Lists quote requests that clients have submitted, newest submission first. Drafts are hidden. No prices are returned. `status` is one of `sent`, `in_review` or `job_created`.

```json
{
  "quoteRequests": [{
    "id": 3, "company": "Acme", "client_name": "Pat", "name": "Bracket run", "need_by": "2026-11-15",
    "status": "sent", "submitted_at": "2026-10-20T14:00:00.000Z", "line_count": 2
  }]
}
```

## GET /quote-requests/:id

One submitted quote request with its lines and file list. A draft or an unknown `id` returns `404`, and a non-integer `id` returns `400`, both as `{ "error": "..." }`. Prices are never returned. `bourne_suggestion` is `null` or an object with any of `part_number`, `rev`, `material`, `finish`, `description`.

```json
{
  "quoteRequest": {
    "id": 3, "company": "Acme", "client_name": "Pat", "name": "Bracket run", "need_by": "2026-11-15",
    "note": null, "status": "sent", "job_id": null,
    "submitted_at": "2026-10-20T14:00:00.000Z", "reviewed_at": null,
    "lines": [{
      "id": 7, "position": 1, "part_number": "BR-100", "description": "Bracket", "rev": "A",
      "material": "6061", "finish": null, "quantity": 50, "part_id": null,
      "bourne_suggestion": { "rev": "B" }
    }],
    "files": [{ "id": 4, "line_id": 7, "filename": "br-100.pdf", "mimetype": "application/pdf", "size": 20480 }]
  }
}
```

## GET /quote-requests/:id/files/:fileId

Raw bytes of one file attached to a submitted quote request, with its stored `Content-Type`. A file of a draft, a file that belongs to another request, or an unknown id returns `404`; a non-integer id returns `400`.

## Write API

Base URL: `/api/bourne/write`

Authentication: send the shared secret in the `X-Bourne-Key` header. The server compares it to the `BOURNE_WRITE_KEY` environment variable. The read key (`BOURNE_READ_KEY`) never works here. If `BOURNE_WRITE_KEY` is unset, or equal to `BOURNE_READ_KEY`, every request returns 503.

Methods: POST only. Any other method returns 405 with an `Allow: POST` header.

Rate limit: 30 requests per minute per client IP. Exceeding it returns 429. The limit is applied before the key check, so requests with a bad key count too.

Status codes:

- 400: invalid body, form data or file type.
- 401: missing or wrong `X-Bourne-Key`.
- 404: unknown path, or the job or part in `:id` does not exist.
- 405: method other than POST.
- 409: the request conflicts with current data (for expenses, a duplicate expense). The 409 for another company's part (see Parts of other companies) carries `code` and `lines` beside `error`.
- 413: an uploaded file is over 20 MB.
- 429: rate limit exceeded.
- 500: unexpected server error.

Errors are JSON `{ "error": "..." }`.

Audit log: every request to this base URL, including rejected ones, is recorded in the `bourne_write_log` table with the actor, method, path, status, whether it was accepted, the client IP and a JSON summary of the request body (at most 4000 characters, shortened to a wrapper with a preview when longer). Uploaded files are logged by filename, mimetype and size only, never content. A failed audit insert is logged on the server and does not change the response.

### Parts of other companies

`POST /jobs/quote`, `POST /jobs/:id/parts` and `POST /jobs/:id/drawings` refuse with 409 a line on a part that another company has on a job or a part list. Nothing is saved. Send `join_existing` to join that part anyway, or use a different number. Ask the user before sending the flag. Only `true`, or the text `"true"` in a form, counts. It covers only its own line.

No question is asked when:

- only the job's own company uses the part;
- the part is unused (a new number, or one on no job and no part list);
- the line is a fee line: it and every other company's job line for the part are charge lines (details such as `*Fee`, `*Expedite` or `*Setup`, or a part description containing `fee` or `expedite`), the part is on no other company's list and has no files, and the line attaches none.

In the 409 body, `lines` holds every refused line and no others, `index` is the line's place in the request (from 0), `companies` are names, sorted, and `error` is one sentence for each number and its companies, then what to do.

A joined or reused part keeps its description; a blank one is filled from the request.

### POST /jobs/quote

Creates a job from a list of parts and allocates the next job number. Send a JSON body:

- `company_id`: required.
- `attention`: optional string.
- `parts`: required non-empty array. Each part has `part_number` (required), `quantity` (integer, 1 or more, required), and optional `description`, `price` (defaults to 1), `rev`, `material`, `finish`, `stock_size`, and `join_existing` (see Parts of other companies).

`details` on each job part is built from `material` then `finish`, each prefixed with `*`. Parts that do not exist yet are created by part number. The job, its number and its parts are written in one transaction.

Example response (201):

```json
{ "id": 12, "job_number": "1043", "job_part_ids": [31, 32] }
```

Errors: 400 for a missing `company_id`, an empty or missing `parts`, a part without `part_number`, a bad quantity or a bad price.

409 when a part belongs to another company and its entry in `parts` has no `join_existing`. Ask the user before sending the flag.

```json
{
  "error": "Part A-1 belongs to Acme. Part B-2 belongs to Bolt Co. Use a different number or join anyway.",
  "code": "part_belongs_to_other_company",
  "lines": [ { "index": 0, "part_number": "A-1", "part_id": 18, "companies": ["Acme"] },
             { "index": 2, "part_number": "B-2", "part_id": 40, "companies": ["Bolt Co"] } ]
}
```

### POST /jobs/:id/files

Attaches files to an existing job. Send `multipart/form-data` with one or more `files` fields.

Limits: 20 MB per file and 10 files per request. Allowed extensions: .pdf, .png, .jpg, .jpeg, .gif, .step, .stp, .igs, .iges, .dxf, .dwg, .x_t, .sldprt, .nc, .slddrw, .stl, .sldasm, .x_b, .xlsx, .xls, .docx, .doc, .txt, .csv.

Example response (201):

```json
{ "ids": [60, 61] }
```

Errors: 404 for an unknown job, 400 when no file is sent, a file type is not allowed or the file count is exceeded, 413 when a file is over 20 MB.

### POST /parts/:id/files

Attaches files to an existing part so they show on the part details page and in `GET /parts/:id`. Send `multipart/form-data` with one or more `files` fields. Every file is saved.

Limits and allowed extensions are the same as for job files: 20 MB per file and 10 files per request; .pdf, .png, .jpg, .jpeg, .gif, .step, .stp, .igs, .iges, .dxf, .dwg, .x_t, .sldprt, .nc, .slddrw, .stl, .sldasm, .x_b, .xlsx, .xls, .docx, .doc, .txt, .csv. A missing or `application/octet-stream` mimetype is set from the file extension.

Example response (201):

```json
{ "ids": [70, 71] }
```

Errors: 404 for an unknown part, 400 when no file is sent, a file type is not allowed or the file count is exceeded, 413 when a file is over 20 MB.

### POST /jobs/:id/po

Updates the purchase order fields of an existing job. Send a JSON body with any of these fields; only the fields present are changed and at least one is required:

- `po_number`: string, 1 to 50 characters after trimming (stored trimmed).
- `po_date`, `due_date`: `YYYY-MM-DD` or `null`.
- `tax_code`: `0` or `1`.
- `tax`, `tax_percent`: numbers, 0 or more.

Example response (200):

```json
{ "id": "12" }
```

Errors: 404 for an unknown job, 400 for an invalid field or when no PO field is sent.

Job parts are addressed by `job_part_id`, the `id` of each entry in the job's parts from `GET /jobs/:id`, not by part id. To find a job id from its number, use `GET /jobs?from=N&to=N`.

### POST /jobs/:id/parts

Adds a part to an existing job. Send a JSON body:

- `part_id`: an existing part, or `part_number`: a part number (the part is created when new). One of the two is required.
- `quantity`: integer, 1 or more, required.
- Optional `description`, `price` (defaults to 1), `rev`, `material`, `finish`, `stock_size`.
- `join_existing`: optional; `true` joins another company's part. Ask the user before sending the flag.

`details` is built from `material` then `finish`, each prefixed with `*`.

Example response (201):

```json
{ "job_part_id": 33, "part_id": 18 }
```

Errors: 404 for an unknown job or `part_id`, 400 for neither `part_id` nor `part_number`, a bad quantity or a bad price.

409 when the part belongs to another company and `join_existing` is not sent:

```json
{
  "error": "Part A-1 belongs to Acme. Use a different number or join anyway.",
  "code": "part_belongs_to_other_company",
  "lines": [ { "index": 0, "part_number": "A-1", "part_id": 18, "companies": ["Acme"] } ]
}
```

### POST /jobs/:id/parts/:jobPartId

Updates a job part of this job. Send a JSON body with any of `quantity`, `price`, `rev`, `details`, `note`, `material`, `finish`, `stock_size`; only the fields present are changed and at least one is required. Empty text is stored as `null`.

Example response (200):

```json
{ "id": "33" }
```

Errors: 404 for an unknown job or a job part not on this job, 400 for a bad quantity, a bad price, a non-numeric `jobPartId` or when no field is sent.

### POST /jobs/:id/parts/:jobPartId/remove

Removes a job part from the job. No request body is needed. Removal deletes the part's star too, but keeps the part and its files. It is refused with 409 when the job has an invoice number.

Example response (200):

```json
{ "id": "33" }
```

Errors: 404 for an unknown job or a job part not on this job, 409 for a job with an invoice number, 400 for a non-numeric `jobPartId`.

### POST /jobs/:id/parts/:jobPartId/star

Stars a job part. Send an optional JSON body:

- `status`: one of the star statuses (`open`, `urgent`, `waiting`, `done`, `quoted`, `checking_stock`, `waiting_material`, `at_subvendor`, and the others the app allows); defaults to `open`.
- `attention`: optional string. When omitted it defaults to the job's attention, then to the company name.

A part that is already starred is left unchanged.

Example response (201 when the star is created, 200 when it already existed):

```json
{ "starred": true, "created": true }
```

Errors: 404 for an unknown job or a job part not on this job, 400 for an invalid `status` or a non-numeric `jobPartId`.

### POST /jobs/:id/parts/:jobPartId/unstar

Removes the star from a job part. No request body is needed. Unstarring a part that is not starred succeeds.

Example response (200):

```json
{ "starred": false }
```

Errors: 404 for an unknown job or a job part not on this job, 400 for a non-numeric `jobPartId`.

### POST /jobs/:id/details

Updates job fields. Send a JSON body with any of these; only the fields present are changed and at least one is required:

- `attention`: string of at most 100 characters; an empty string clears it.
- `company_id`: positive integer.
- `due_date`, `ship_date`: `YYYY-MM-DD` or `null`.

Example response (200):

```json
{ "id": "12" }
```

Errors: 404 for an unknown job, 400 for an invalid field or when no field is sent.

### POST /jobs/:id/notes

Adds a note to the job. Send a JSON body with `content`, 1 to 255 characters after trimming. Notes are authored by Bourne, so they show author Bourne in the app and in `GET /jobs/:id`. Notes cannot be edited or deleted through the API.

Example response (201):

```json
{ "id": 88 }
```

Errors: 404 for an unknown job, 400 for missing, empty or over-long `content`, 503 when migration 007 has not been applied.

### POST /parts/:id/details

Updates a part. Send a JSON body with `number` (non-empty string, unique across parts) and/or `description` (string); at least one is required.

Example response (200):

```json
{ "id": "18" }
```

Errors: 404 for an unknown part, 409 when the number is already used by another part, 400 for an invalid field or when no field is sent.

### POST /jobs/:id/drawings

Adds a part to a job from its drawing. Send `multipart/form-data` with these files:

- `drawing`: one PDF, required.
- `step`: one `.step` or `.stp` file, optional.

and these text fields:

- `part_number`: required.
- `title`: the part description, used only when the part is new.
- `rev`, `material`, `finish`, `stock_size`: optional.
- `quantity`: integer, 1 or more; defaults to 1.
- `price`: defaults to 1.
- `join_existing`: optional; send the text `true` to join another company's part. Ask the user before sending the flag.

An existing part number reuses that part, links it to the job and attaches the files, keeping its description; a blank one is filled from `title` (`part_created` is false). Resending a drawing attaches another copy.

Example response (201):

```json
{ "job_part_id": 34, "part_id": 19, "part_created": true, "file_ids": [51, 52] }
```

Errors: 404 for an unknown job, 400 for a missing or bad field or file (no `part_number`, no `drawing`, a drawing that is not a PDF, a step file that is not `.step` or `.stp`), 413 for a file over 20 MB.

409 when the part belongs to another company and `join_existing` is not sent:

```json
{
  "error": "Part A-1 belongs to Acme. Use a different number or join anyway.",
  "code": "part_belongs_to_other_company",
  "lines": [ { "index": 0, "part_number": "A-1", "part_id": 18, "companies": ["Acme"] } ]
}
```

### POST /emails

Links emails to jobs or parts. Approval happens outside leemac, before Bourne calls this. Send a JSON body `{ "links": [...] }` with 1 to 500 links. Each link has:

- `job_id` or `part_id`: exactly one, a positive integer.
- `message_id`: the email's Message-ID; angle brackets are optional.
- `subject`, `from`: optional text, cut to 255 characters.
- `date`: when the email was sent, ISO 8601.

Only a pointer is stored (message id, subject, sender and date), never the body or attachments. A link already present for the same job or part and `message_id` counts as existing and is not duplicated, so resending a link is safe.

Example response (201):

```json
{ "created": 1, "existing": 1, "ids": [5, 2] }
```

`ids` has one entry per link, in order.

Errors: 400 for a `links` that is not an array of 1 to 500 items or a bad link (the message names its index, such as `links[2]`), 404 for an unknown job or part, in which case nothing is saved.

### POST /quote-requests/:id/lines/:lineId/suggest

Saves Bourne's suggested corrections for one line of a submitted quote request. The body is a JSON object with at least one of these keys, each a string (trimmed and cut to the column length):

- `part_number`, `rev`, `material`, `finish`, `description`

Any other key, including `price`, is rejected with 400, as is an empty body or a value that is not a string. The suggestion replaces the one stored for the line.

Example response:

```json
{ "line_id": 7, "bourne_suggestion": { "rev": "B" } }
```

Errors: 400 for non-numeric ids or a bad body, 404 for an unknown request, a draft, or a line that is not on the request, 409 when a job was already created (`job_created`).

### POST /expenses

Records a supplier expense. Send a JSON body or `multipart/form-data` with these fields:

- `vendor`: required, at most 100 characters (spaces trimmed and collapsed).
- `amount`: required, positive, at most 2 decimals.
- `expense_date`: required, a real date as `YYYY-MM-DD`.
- `description`: required, at most 255 characters.
- `job_id`: optional integer; links the expense to that job.
- `category`: optional, at most 50 characters.
- `notes`: optional text.
- `new_vendor`: optional, `true` (or the string `"true"` in multipart) to allow a vendor not yet used. Without it, an unknown vendor is refused.
- `invoice`: optional file field (multipart only), one PDF up to 20 MB, saved to the expense.

The vendor is matched to an existing spelling ignoring case and spacing (see `GET /vendors`), and the existing spelling is stored. The expense is also linked to the financial period whose dates include `expense_date`; `period_id` is `null` when none does. The expense, its file and its links are written in one transaction.

Example response (201):

```json
{ "id": 41, "vendor": "Acme Tools", "vendor_created": false, "job_id": 12, "period_id": 2, "file_id": 77 }
```

`vendor_created` is true when `new_vendor` allowed a new spelling. `job_id`, `period_id` and `file_id` are `null` when not set.

Errors:

- 400: a missing or invalid field, or an `invoice` that is not a PDF. An unknown vendor without `new_vendor` returns `{ "error": "Unknown vendor", "suggestions": [...] }` with up to 5 existing vendor names, closest first. Resend with one of them, or with `new_vendor: true`.
- 404: unknown `job_id`.
- 409: an expense with the same vendor (ignoring case and spacing), amount and `expense_date` exists. The body is `{ "error": "Duplicate expense", "existing_id": 40 }`.
- 413: `invoice` is over 20 MB.

## Shared parts

This read-only SELECT lists the parts shared by two or more companies, with each part's file count. It is for a person to run on the database; no endpoint runs it.

```sql
SELECT p.number, GROUP_CONCAT(DISTINCT c.name ORDER BY c.name SEPARATOR ', ') AS companies,
       (SELECT COUNT(*) FROM uploaded_files f WHERE f.part_id = p.id) AS file_count
FROM (SELECT jp.part_id, j.company_id FROM job_part jp JOIN job j ON j.id = jp.job_id
      UNION SELECT i.part_id, l.company_id FROM part_list_item i JOIN part_list l ON l.id = i.list_id
      UNION SELECT part_id, added_by_company_id FROM admin_part_list_item WHERE added_by_company_id IS NOT NULL) u
JOIN part p ON p.id = u.part_id
JOIN company c ON c.id = u.company_id
GROUP BY p.id, p.number
HAVING COUNT(DISTINCT u.company_id) > 1
ORDER BY p.number;
```

## Deployment

Do these in order. The migrations are manual production steps; nothing applies them on deploy.

1. Apply `src/db/migrations/005_prices_part_fields_job_files.sql` to the production database.
2. Apply `src/db/migrations/006_bourne_write_log.sql` to the production database, after 005.
3. Apply `src/db/migrations/007_bourne_note_author.sql` to the production database, after 006. It adds the Bourne note author.
4. Apply `src/db/migrations/012_quote_requests.sql` to the production database, after 007. It adds the quote request tables; see `docs/quote-requests.md`.
5. Set `BOURNE_WRITE_KEY` (it must differ from `BOURNE_READ_KEY`) in the server environment.
6. Deploy the server.

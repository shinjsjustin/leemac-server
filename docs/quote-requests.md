# Quote requests

Clients submit quote requests in the portal. Staff review them, check matches against existing parts, and create a job.

## Client API

`/api/portal-requests`, for signed-in clients only. Routes: list and create a request, get, update and submit one, upload files to a request or to a line, and delete a file.

- Uploads: 20 MB a file, 10 files per upload, 60 files per request. Allowed types: pdf, step, stp, igs, iges, dxf, dwg, x_t, sldprt, png, jpg, jpeg.
- Writes (non-GET): 60 writes per 15 minutes per client.
- A request has at most 200 lines.

Submitting emails the address in `QUOTE_REQUEST_EMAIL`.

## Part lists

`/api/portal-lists`, for signed-in clients only. Lists are shared by the whole company; company-only access means the company always comes from the token. Routes:

- `GET /`: the company's lists.
- `POST /`: create a list.
- `PUT /:id`: rename a list.
- `DELETE /:id`: delete a list.
- `POST /:id/parts`: add parts to a list.
- `POST /:id/parts/remove`: remove parts from a list.
- `GET /:id/request-lines`: prefilled request lines for the list, with drawings.
- `POST /:id/request`: create a request from the list. 400 when no quantity is given, 409 when the list is stale, 404 when the list is gone.

Limits: names are 1-100 characters, 100 lists per company, 200 parts per list. Going over a cap returns 409. Writes are limited by `portalListWriteLimiter` to 120 writes per 15 minutes.

A request made from a list is inserted as `sent`, with no draft step. Its lines carry `source_part_id`, the part they came from.

- Drawings: lines show the source part's drawings by reference, so no files are copied. Clients download them with `downloadFile` and admins with `fetchAdminDrawingUrl`.
- Edited numbers: when the client changes a line's part number, the admin review shows a warning, with `source_part_number` as the original.
- Job creation: the job uses the original part (`source_part_id`), not a match for the edited number, unless the line is sent with `use_new_number`.
- Removing lines: admins can remove a line with `DELETE /api/internal/quote-requests/:id/lines/:lineId`. It returns the updated review, or 409 once the request is `job_created`.

## Client pages

- `/client-requests`: the client's requests.
- `/client-request/new`: start a request.
- `/client-request/:id`: edit a draft or view a submitted request.

## Admin API

`/api/internal/quote-requests`, admin access level 2 required. Responses are not cached.

- `GET /`: inbox of submitted requests.
- `GET /:id`: review with lines, prices, files and `bourne_suggestion`.
- `PUT /:id`: save the review.
- `POST /:id/check`: body `{ lines: [{ id, part_number }] }`. Matches the numbers on screen, saved or not, against existing parts; the part a line would join is `join`, the rest `similar`. Writes nothing.
- `POST /:id/job`: create the job (201, `{ id, job_number }`). The body with the reviewer's choices is optional; 409 when a line's part belongs to another company (see Job creation).
- `GET /:id/files/:fileId`: one file's bytes.

## Admin pages

- `/quote-requests`: the inbox, shown in the navbar at level 2.
- `/quote-request/:id`: the priced review grid with Bourne hints, Check, and create job.

## Job creation

Creating a job from a reviewed request sets the request to `job_created` and links it to the job. After that Bourne suggestions return 409.

A line on another company's part stops job creation with 409, and nothing is saved. The reviewer's choices go in the optional body of `POST /:id/job`:

```json
{ "lines": [ { "id": 31, "join_existing": true }, { "id": 32, "use_new_number": true } ] }
```

- `id`: a line of this request. A `lines` that is not a list of such lines returns 400.
- `join_existing`: join the other company's part. It covers only its own line.
- `use_new_number`: matters only on a saved-list line. It drops the source part and uses the number typed and saved on the line, which is checked like any other.

One line may carry both. The 409 body is that of `POST /jobs/quote` in `docs/bourne-api.md` (which also says when no question is asked), with `line_id` (`quote_request_line.id`) added to each entry of `lines`.

Existing part descriptions are kept; only a blank one is filled from the line.

## Deployment

Set `QUOTE_REQUEST_EMAIL` in the server environment. Apply `src/db/migrations/012_quote_requests.sql` by hand to the production database before you deploy the server; nothing applies it on deploy. Then apply `src/db/migrations/013_part_lists.sql` the same way, after 012 and before you deploy. Dry-run it first on a copy of the production database. Bourne endpoints are in `docs/bourne-api.md`.

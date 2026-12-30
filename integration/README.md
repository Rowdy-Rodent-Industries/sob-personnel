# Shared calendar integration

This release contains a working browser-local calendar, not a shared database or deployed API.
The examples below are the integration contract for the real backend. Do not use the prototype's
local storage for real records or publish an export containing private information.

## Data and ownership

Use a shared database calendar table as the canonical source and keep attendance separate.
An operation event links to one attendance roster. Operations currently have one roster per
Eastern calendar date, with the scheduled company and Brigade HQ. Other event types do not
generate operation attendance. Sign-ups should be imported separately; presence remains manually verified.

| Entity | Fields / constraints |
| --- | --- |
| calendar_events | id (UUID), title, type, start_date, end_date, all_day, starts_at, ends_at, timezone, company_id, visibility, shop_id, description, status, series_id, created_by, updated_at |
| external_event_links | event_id (FK), provider, external_event_id; UNIQUE(provider, external_event_id) |
| operation_attendance | id, calendar_event_id (unique FK), operation_date (unique), status |
| attendance_entries | attendance_id (FK), personnel_id (FK), scheduled, RSVP, actual attendance, actual unit, verification; UNIQUE(attendance_id, personnel_id) |

Weekly series expand into separate occurrences; a multi-day stand-down is one event spanning
its date range. Cancelled events remain for audit/history but are excluded from the public feed.
Do not delete their attendance. Rescheduling linked operations requires a dedicated audited
backend process; the frontend prevents changing the date or event type.

## API contract

- Authenticated GET /api/calendar: server returns only events the signed-in user may read.
  Community events are visible to members; leadership events require leadership; S-Shop events
  require membership in that S-Shop; administrators can see all. Applicants see none.
- Authenticated administrator POST /api/calendar, PATCH /api/calendar/:id: validate input,
  enforce role permissions, audit updates, create/link the operation roster in the same transaction.
  Cancellation sets status rather than deleting the row.
- Server-only import job: normalize Discord/Raid-Helper events, resolve provider + external ID
  first, link matching operation date only if unambiguous, update events in a transaction.
  Import sign-ups separately by verified Discord-to-personnel identity mapping. Never infer actual
  attendance from RSVP. Never auto-cancel because an incomplete provider response omitted an event.
  Preserve existing access visibility on reimport.
- Unauthenticated read-only GET /api/public/calendar: allowlist scheduled community events only.
  No attendee identities, Discord IDs, private notes, audit metadata, external links or tokens.
  Descriptions of community events must be treated as public text.

The public feed JSON array example is in public-calendar.example.json. Use explicit ISO 8601
time offsets or UTC and display in Eastern time. The frontend export uses this exact allowlist.
All-day event exports run from local 00:00 to 23:59 on the end date. The backend must enforce
time, date and access checks, authenticate mutations, and keep integration credentials off both sites.

## Knowledgebase integration

The existing Knowledgebase has its own Discord event sync and manual calendar items. Once the
public endpoint is running, replace that source with the canonical public feed. Before switching,
test its JSON shape against the Knowledgebase calendar's reader. The example workflow writes to
assets/data/shared-calendar.json rather than overwriting discord-events.json or manual calendar data.
Change the reader to the new file only after verifying display, date ranges and cancellation.
Import old manual calendar entries into the database first, then disable their old source.

1. Deploy and verify the database/API (not included here).
2. In sob-docs, add repository variable SOB_PUBLIC_CALENDAR_URL containing the real HTTPS public
   calendar endpoint, not a database credential or privileged token.
3. Copy sync-shared-calendar.yml.example to .github/workflows/sync-shared-calendar.yml
   in the Knowledgebase repository.
4. Run it manually, confirm JSON and rendering, and retire the redundant Discord calendar workflow
   only after verification. The sample targets the default branch and needs write permission (or
   an approved branch/PR flow if protected).
5. Change the Personnel System's browser-local calendar adapter to the authenticated backend API.
   Real permissions must be enforced server-side; the demo role switcher is not authentication.

For local development, use Calendar Management → Export Public JSON for a sample feed or
Import Normalized Events to rehearse idempotent ingestion. The manual import does not call
Discord/Raid-Helper or fetch sign-ups. The existing attendance import remains independent.

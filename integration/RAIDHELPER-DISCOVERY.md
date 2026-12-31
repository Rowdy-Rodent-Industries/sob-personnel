# Automatic operation discovery

The existing Raid-Helper sync workflow gains a read-only preview when no template configuration is set. This preview **does not** change existing attachments or create a roster; the ordinary attached-event sync still runs. It uses the documented Raid-Helper v4 server-events endpoint, with the existing server API key. Sign-ups are excluded from the listing, and only template IDs, dates, Eastern start times, and counts are logged. No user IDs, event titles, descriptions, credentials, or raw responses are printed.

## Identify the templates (one time)

1. Run **Sync Raid-Helper sign-ups** from the repository's Actions tab.
2. Expand the import step and look for "Raid-Helper discovery: preview".
3. Review the posted-event dates and times and identify the actual template IDs corresponding to Friday 18:00 (Kilo), Saturday 13:00 (Arca), and Sunday 19:00 (Grey). If the listing includes several templates at a time slot, confirm the actual operation template before enabling.
4. In Settings → Secrets and variables → Actions → Variables, create `RAID_HELPER_OPERATION_TEMPLATES` as a JSON object. Replace all placeholders:
   `{"Friday":"KILO_TEMPLATE_ID","Saturday":"ARCA_TEMPLATE_ID","Sunday":"GREY_TEMPLATE_ID"}`
   IDs must be three distinct, exact values. Do not put an API key in this variable.
5. Leave `RAID_HELPER_DISCOVERY_MODE` blank for automatic mode once the configuration exists. Use `preview` to inspect without attaching, or `off` to disable discovery without disabling existing attached-event imports.

Migration 012 must be installed before enabling automatic mode. The integration validates the full event's guild, event ID, template, time and signup format before attaching. Multiple matching events on one date are skipped rather than guessed. Existing attachments and cancellations are never overwritten. Existing future rosters can be attached when discovered; missing rosters are created only on the operation day in Eastern time so billet snapshots are not created too early. Announced community stand-downs suppress automatic roster creation. Past missing rosters are not automatically backfilled. The regular attendance page remains the manual fallback. Scheduled sync is approximately every 15 minutes; GitHub can delay scheduled runs.

Tests: `node tests/raidhelper-discovery-smoke.mjs` and `node tests/raidhelper-smoke.mjs`.

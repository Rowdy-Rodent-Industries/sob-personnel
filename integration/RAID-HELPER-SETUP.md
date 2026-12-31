# Raid-Helper automatic synchronization

This integration polls only Raid-Helper event IDs deliberately attached to SOB operations. It uses no service-role key and writes through the restricted sync endpoint. It does not auto-create unrelated Discord events.

## Install

1. Install the complete separate migration 008 in the Supabase SQL Editor. Deploy the frontend ZIP contents, including the hidden `.github/workflows/sync-raidhelper.yml` folder and `integration/sync-raidhelper.mjs`.
2. Sign in to the site as administrator. In Attendance, select **Generate / rotate sync secret**. Copy the key immediately. Generating another key invalidates the previous one.
3. In the GitHub personnel repository, go to Settings → Secrets and variables → Actions. Add these repository variables:

   | Name | Value |
   | --- | --- |
   | SUPABASE_URL | Your Supabase project base URL (no /rest/v1) |
   | SUPABASE_PUBLISHABLE_KEY | The existing sb_publishable_… key |
   | RAID_HELPER_GUILD_ID | Your Discord server ID (string of digits) |

   Add a **repository secret** named `SOB_RAIDHELPER_SYNC_SECRET` with the one-time value from Attendance. Do not commit, screenshot publicly or paste the secret in chat. If the event export requires an API key, add the Raid-Helper server API key as the optional repository **secret** `RAID_HELPER_API_KEY`. Do not use a Supabase service-role or secret key.

4. Optional repository variables: `RAID_HELPER_API_ORIGIN` may be `https://raid-helper.dev` or `https://raid-helper.xyz` (default). `RAID_HELPER_STATUS_MAP` accepts a JSON object mapping actual custom button labels to the four normalized categories. Example: `{"Available":"Signed up","Unavailable":"Declined","Unsure":"Tentative"}`. All 40 distinct emoji names from the three SOB templates are built in (below). Use the optional map only for additional labels; conflicting built-in mappings are rejected. Unknown labels fail closed; do not assume guessed labels mean attendance.
5. In Attendance, create the operation date and attach a Raid-Helper Discord event/message ID. It must refer to that actual date and configured server. Visit the GitHub Actions tab, select **Sync Raid-Helper sign-ups**, and run the workflow manually once. This verifies the event payload and credentials. Check the resulting RSVP roster in the site.
6. The included schedule polls every 15 minutes when GitHub runs scheduled workflows. If the source export is reachable on the next Eastern calendar date, the snapshot is finalized. Finalized operations stop polling. For a later correction, an administrator can import a corrected full final normalized JSON snapshot. The job recalculates monthly compliance every run, even if there are no unfinished attached events.

## SOB sign-up templates

| Day | Company and element emojis (attending) |
| --- | --- |
| Friday | Tome, Echo_Command, Echo_1–4, Charlie_Command, Charlie_1–4 |
| Saturday | Jaro, Zulu_Command, Zulu_1–4, Alpha_Command, Alpha_1–4 |
| Sunday | Solus, Sierra_Command, Sierra_1–4, Bravo_Command, Bravo_1–4 |
| All days | Control, Alor, Warden, Reservist, Unbilleted, Late |

All listed reactions map to **Signed up**, and Absence maps to **Declined**. Both count as one RSVP toward the monthly three-response requirement. Late is a sign-up, not a confirmed late arrival. No reaction does not count. Discord IDs match personnel; the emoji does not alter their billet or automatically set an actual attendance result. The importer accepts known template labels regardless of day, so cross-company participation is allowed; the event's actual date and guild must still match the attachment. Emoji names may arrive as plain labels, colon-wrapped names, or custom Discord emoji markup.

## Source format test

The adapter expects a Raid-Helper v4 event export with event ID, server/guild ID, start timestamp, and sign-up list, with Discord IDs as strings. It accepts common field-name variations; the December 18 SOB export was verified: actual reactions are in `className`; `status: "primary"` is row metadata, not an RSVP category. If the job says missing/mismatched event, guild, date, invalid export or unknown RSVP label, **do not bypass the check**: inspect the actual response privately to identify the field names or set the correct custom status map. Share a redacted sample with fake IDs if assistance is needed. HTTP errors are not blank snapshots or proof of final data.

## Monthly compliance

Missing expected operation dates, failed API requests or unfinished snapshots do not generate strikes. Mark actual cancelled dates in Attendance. If an exceptional month had fewer scheduled operations, command can certify coverage; every recorded non-cancelled date must already have a final RSVP snapshot. Months with fewer than three possible operations are exempt. Current month displays response progress only. Three strikes prompt removal review and never automatically discharge anyone.

## Manual fallback

As admin use Attendance → Manual RSVP import to paste a normalized JSON array of objects with `discord_id` (string) and `signup` (Signed up, Tentative, Declined or No response). A complete final import replaces the previous explicit ledger; a partial manual import merges. Do not check final unless it is a complete export from a past operation. Unmatched accounts are retained privately so they can count if linked to a dossier. The UI shows only a count of unmatched responses.

No raw Discord IDs, event export JSON, secret values or user details are printed by the workflow. Use the GitHub repository's restricted admin access and review changes to workflows before running a job that has secrets.

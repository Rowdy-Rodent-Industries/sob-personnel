# SOB Personnel — standalone Discord application

The bot is hosted as the Supabase Edge Function `sob-discord`; no always-running
PC, third-party bot host, Discord gateway connection or additional npm package
is needed. Discord signs each HTTP interaction. The function uses the private
server-side Supabase service credential already supplied by the Edge runtime;
never copy that credential to Discord, GitHub, or the public site.

## First-time setup

1. Create a **new application** at https://discord.com/developers/applications.
   Create its bot user, choose its icon/name, and keep the bot token private.
   Copy the application ID and public key from General Information. In Discord,
   enable Developer Mode and copy the server ID and the activity channel ID.
2. Install the new app to the SOB server using the Developer Portal's Guild
   Install settings with the `bot` and `applications.commands` scopes. Give the
   bot only View Channel, Send Messages and Embed Links in the intended
   **staff-only** activity channel. Do not grant Administrator, Manage Roles,
   privileged intents, or message-content access. Use channel overrides as
   appropriate. Reserve requests and application notifications are staff work.
3. In the SOB Supabase dashboard, open Edge Functions → Secrets. Create:
   | Secret name | Value |
   | --- | --- |
   | DISCORD_APPLICATION_ID | Application ID |
   | DISCORD_PUBLIC_KEY | Discord application public key (64 hex characters) |
   | DISCORD_GUILD_ID | SOB server ID |
   | DISCORD_ACTIVITY_CHANNEL_ID | Private activity channel ID |
   | DISCORD_BOT_TOKEN | New bot token (never put in chat or GitHub) |
   | SOB_DISCORD_WORKER_SECRET | Random 64-character hex string |
   Generate the last value locally: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   This is an independent worker credential, not a Supabase or Discord token.
4. In Supabase Vault, add a secret named exactly `sob_discord_worker_secret`
   using the **same** value as SOB_DISCORD_WORKER_SECRET. Use the Vault UI,
   not a plaintext SQL file. The installed job `sob-discord-activity-delivery`
   checks the queue every minute and does nothing without a Vault secret or
   pending notices. Keep the worker secret private; rotate both copies together.
5. In Discord Developer Portal → General Information → Interactions Endpoint URL,
   enter: `https://eszqaaonqtlqsohzscwx.supabase.co/functions/v1/sob-discord`.
   Save. Discord sends a signed PING; a correctly configured application will
   receive PONG. No OAuth redirect URL is needed for this endpoint; the existing
   website OAuth flow is independent.
6. Register the commands once. On a trusted machine with Node.js 22+ and the
   repository checked out, go to `integration/discord`, copy `.env.example`
   to `.env`, fill the three values, then run:
   ```bash
   node --env-file=.env register.mjs
   ```
   This replaces the guild commands of **this new application** with the seven
   configured commands. Never use it on an unrelated existing bot. The .env
   file is ignored by Git; remove it after registration if desired. The Edge
   Function retains its bot token privately for notification delivery.

## Commands

| Command | Options | Database permission |
|---|---|---|
| /reserves request | reason | Linked current member; administrator approval still required |
| /training log | member, training catalog, result, date, private notes | Trainer or administrator |
| /ftx log | member, FTX catalog, result, date, private notes | Leadership within authorized scope |
| /exam log | member, exam catalog, result, date, private notes, optional 2–3 digit Commando number | Leadership within authorized scope |
| /promote | member, new rank | Existing scoped personnel edit permission |
| /billet | member, available billet (or Unbilleted) | Existing scoped personnel edit permission |
| /award | member, award, private citation | Existing scoped award permission; adds one award, preserves the others |

Members must have previously verified and linked their Discord account in the
website. Autocomplete searches current personnel and catalog names; choose the
suggested entry. Result defaults to Passed; date defaults to today's Eastern
date. Existing training prerequisites, Warden qualifications, billet capacity,
reserve lifecycle controls and current database permissions still apply. The
bot confirms privately; it will never auto-approve a reserve request.

## Notifications

Website and Discord changes share one transactional outbox fed by the existing
audit log and award activity. It queues training, FTX/exam results/corrections,
awards, rank and billet changes, attendance submissions/reports/reviews, reserve
requests and applications. No old audit entries are backfilled. Notice messages
include minimal record/operation information, no Discord IDs, private notes,
citations, reserve reasons or application details; application notices just
identify the application type. All mentions are disabled. The worker confirms
the target channel belongs to the configured guild, sends available notices in
batches, and retries failures with a lease and backoff. Delivery usually occurs
within a minute, but is not guaranteed exactly-once across Discord/network failures.
Notices queued after installation will be sent when notification setup is complete.
Do not configure a general public channel.

## Verification

- `node tests/discord-smoke.cjs` from the repository root tests command
  structure, input validation, signature verification and safe message payloads.
- Database tests use a transaction and roll back every test change.
- After creating the new app, test a linked ordinary member submitting reserves,
  a denied staff command, and an authorized trainer logging an actual record.
  Verify that the website shows the same data and the staff channel receives one
  notice. Do not log fictional records in the live database.
- The Edge Function is deployed with JWT gateway verification disabled because
  Discord authenticates via Ed25519 request signatures. The function itself
  verifies signatures or the separate worker secret before making any RPC call.
  Only the runtime server role can execute the database Discord gateway.

Official setup references:
- https://docs.discord.com/developers/quick-start/getting-started
- https://docs.discord.com/developers/interactions/overview
- https://supabase.com/docs/guides/functions/schedule-functions

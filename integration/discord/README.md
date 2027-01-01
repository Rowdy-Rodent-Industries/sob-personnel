# SOB Personnel — existing Discord gateway integration

Use the existing SOB Assistant bot in the matching bot pull request. It remains
connected to Discord's Gateway; **do not set an Interactions Endpoint URL**
on that application, and do not run the standalone bulk registration script.
The bot registers the personnel commands alongside existing commands.

## Setup (after review and database readiness)

1. Apply the additional gateway migration after the original Discord migrations.
   Deploy the updated `sob-discord` Edge Function with JWT verification disabled.
   It authenticates Gateway requests using a dedicated timestamped HMAC, direct
   standalone interactions using Ed25519, and delivery using a separate HMAC.
2. Set Edge secrets in the Supabase dashboard:

   | Name | Value |
   | --- | --- |
   | DISCORD_APPLICATION_ID | Existing bot application ID |
   | DISCORD_GUILD_ID | SOB community server ID |
   | DISCORD_ACTIVITY_CHANNEL_ID | Staff-only activity channel ID |
   | DISCORD_BOT_TOKEN | Existing bot token |
   | SOB_DISCORD_GATEWAY_SECRET | Independent random 64-character hex string |
   | SOB_DISCORD_WORKER_SECRET | Different random 64-character hex string |

   Generate each random secret on a trusted machine with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   The existing bot needs only the gateway secret and
   `SOB_DISCORD_GATEWAY_URL=https://eszqaaonqtlqsohzscwx.supabase.co/functions/v1/sob-discord`.
   Never place the Supabase service role, bot token or shared secrets in Git.
   DISCORD_PUBLIC_KEY is only needed if serving a separately configured
   standalone application; the existing Gateway bot does not use it.
3. In Supabase Vault add `sob_discord_worker_secret` with the same value as
   SOB_DISCORD_WORKER_SECRET. Use Vault UI, not plaintext migration SQL. The
   existing scheduled job checks the queue every minute. This is independent
   of the Gateway secret. The existing bot needs View Channel, Send Messages
   and Embed Links in the chosen staff-only channel.
4. Build and deploy the matching SOB Assistant pull request only after the Edge
   function and migration are ready. Never run the legacy standalone bulk
   command registration script against the current application.
5. Test in staging first: linked ordinary member reserves request, denied
   staff action, authorized training, promotion role synchronization, and
   notifications from both website and Discord.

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
- After deploying the existing gateway integration, test a linked ordinary member submitting reserves,
  a denied staff command, and an authorized trainer logging an actual record.
  Verify that the website shows the same data and the staff channel receives one
  notice. Do not log fictional records in the live database.
- The Edge Function is deployed with JWT gateway verification disabled because
  the existing bot authenticates via a timestamped HMAC. Direct standalone
  signatures and the worker secret are independently verified before RPC calls.
  Only the runtime server role can execute the database Discord gateway.

Official setup references:
- https://docs.discord.com/developers/quick-start/getting-started
- https://docs.discord.com/developers/interactions/overview
- https://supabase.com/docs/guides/functions/schedule-functions

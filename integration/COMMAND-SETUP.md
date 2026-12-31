# Live S-Shops, readiness and notifications (migration 009)

Deploy the reviewed database migration before merging the corresponding website changes. The migration introduces an authenticated RPC with a private, role-checked implementation and four personal-notification triggers. It does not alter existing RLS policies, grant direct table access, or create fictional personnel records. No changes to the Raid-Helper synchronization workflow are required.

## Permissions

- All verified current members may view the existing S-Shop directory and their own notifications.
- Administrators and leadership can create or rename department teams. Staffing a person is restricted to the existing personnel management jurisdiction; administrators and brigade command have their existing broader authority. Multiple S-Shop memberships can be saved together; one optional team per department. Membership removal is explicit by unchecking the department. Existing assignments are preserved unless changed.
- Dashboard queries require leadership. The server rejects scope identifiers outside the caller's jurisdiction. The scope selector uses company/HQ and element dropdowns. Required verified attendance excludes pending, excused and LOA records; visiting personnel do not count toward another element's required attendance. The dashboard shows the six most recent operations containing records in scope, BCT completion, vacancies, exam readiness and pending reports. Brigade can access the existing strike register.
- The inbox is per account. Training, FTX/exam, rank and award notices are generated for the affected linked account on new changes, without private notes. Shop changes also generate a personal notice. Pending attendance and application reminders are role/scope-filtered at read time. Upcoming community-visible calendar events are supported when those records exist; restricted calendar visibility and full calendar sync are a separate release. Existing historical notices are not backfilled. The bell loads on portal refresh or when opened, with persistent read receipts.

## Verification after deployment

1. Verify the new endpoint exists and has EXECUTE only for authenticated, all SOB tables still have RLS, and no direct anon/authenticated grants have been introduced.
2. As administrator, create a team, rename it, assign a current test dossier to multiple S-Shops, and verify the directory and membership persistence. Test a squad lead's authorized member and an out-of-scope member, and verify an ordinary member cannot write.
3. Check the dashboard for brigade and scoped leadership; verify a prohibited scope is denied at the RPC.
4. Record a test training result for a linked test dossier; verify only its account sees the notice, and marking it read persists on refresh. Verify recruiter and attendance reminders disappear if the role/scope is revoked or the underlying work is resolved.
5. Do not merge the frontend until migration 009 is deployed and backend verification completes.

Local tests: `node tests/live-smoke.cjs`, `node tests/attendance-smoke.cjs`, `node tests/command-smoke.cjs`.

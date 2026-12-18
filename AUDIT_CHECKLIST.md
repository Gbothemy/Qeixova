# Qeixova application audit checklist

Scope: Next.js 16.2.4 / React 19 app, API routes, shared libraries, scripts, public assets, configuration, and Android WebView wrapper. Generated `node_modules`, `.next`, Android build outputs, APKs, logs, and local environment files are excluded from source review unless needed to verify an issue. Secret values are never included in findings.

## Inventory and review

- [x] Read repository instructions and inventory source tree.
- [x] Read installed Next.js 16 route handler and metadata documentation before code changes.
- [x] Inspect app routes and page/layout components; map all app routes in the successful production build.
- [x] Inspect API route handlers, authentication, authorization, validation, and error paths, prioritizing privileged and payment flows.
- [x] Inspect shared libraries and database access patterns, including auth, DB, payments, campaigns, email, and security helpers.
- [x] Inspect scripts, migration files, deployment/configuration, and dependency manifest. Migration scripts were reviewed but not run.
- [x] Inspect Android manifests/wrappers and public asset use at a source/configuration level.
- [x] Review secret handling without displaying secret values; `.env*` local files are ignored and untracked.
- [x] Review UI/UX, responsiveness, accessibility, and SEO statically; load the production homepage in-browser and validate its navigation. Full responsive/device and authenticated workflow coverage remains limited (see report).
- [x] Run lint, type check, build, and dependency audit; exact results in findings/report. Existing DB/email smoke scripts were not run because they can affect an unknown external environment.
- [x] Fix confirmed safe issues and verify via lint/build.
- [x] Produce prioritized report with limitations and remaining findings.

## Findings log

### Fixed

- **MEDIUM — Support role could not manage support cases.** `app/api/admin/operations/route.ts` incorrectly checked `notes.manage` for support case creation/resolution. Changed those checks to `support.manage`, matching the role permission map.
- **LOW — Homepage footer anchor was broken.** `app/(marketing)/page.tsx` linked the “For businesses” footer item to `#fffor-businesses`; corrected it to `#for-businesses`.
- **LOW — Unused router hook warning.** Removed an unused `useRouter` import/variable in `app/(app)/tasks/submit/page.tsx`.

### Addressed

- **MEDIUM — Destructive level migration behavior.** `migrate-step9-qlt-levels.js`, `migrate-step9b-level-thresholds.js`, and `fix-level-ids.js` now upsert level definitions while preserving IDs and linked rows. They recalculate user level assignments from earnings, and keep legacy level rows instead of deleting them.
- **LOW — Generic marketing metadata.** Added route-specific titles, descriptions, canonicals, Open Graph metadata for the landing page, and `noindex` directives for authentication pages. Existing dynamic post metadata remains in place.
- **LOW — React hook warnings.** `ContributorMessages.tsx` now uses a stable voice-note stop callback in the conversation-change effect. `GuidedWelcomeMission.tsx` derives its step on each render because it depends on DOM state and a revision-triggered rerender, rather than memoizing on an intentionally indirect invalidation.
- **MEDIUM — Password policy varied and accepted short passwords.** Contributor and business registration, reset, and password-change endpoints now consistently require at least 12 characters; the registration, reset, and contributor settings forms give matching feedback. Sign-in for existing passwords remains unchanged.
- **MEDIUM — Business 2FA email codes lacked guessing limits and resend cooldown.** Codes now use a cryptographically secure generator, expire after ten minutes as before, allow at most five failed attempts, and cannot be resent more than once per minute. Failed email delivery invalidates the stored challenge. Existing databases gain the additive `attempt_count` column through the existing schema ensure helper.
- **HIGH — Flutterwave webhook verification accepted requests with no configured secret.** Verification now fails closed when the webhook secret hash is absent. Configure `FLUTTERWAVE_WEBHOOK_SECRET_HASH` (or the existing `FLW_WEBHOOK_SECRET_HASH` alias) before relying on provider webhooks.

### Verification limitations

- `npm run lint` passed with no diagnostics; `npm run build` passed, including TypeScript validation and generation of all 116 static pages.
- `node --check` passes for all three updated level scripts; `git diff --check` passes. CRLF normalization notices from Git are informational.
- `node --check` passes for all three updated level scripts; the scripts themselves were not run against a database.
- Generated HTML was inspected for route titles/descriptions and auth-page `noindex` directives.
- Production-server smoke checks returned HTTP 200 for `/` and `/terms` with the expected page titles; short-password requests to both registration endpoints returned HTTP 400 with the 12-character requirement.
- `npm audit --omit=dev --audit-level=moderate` could not reach the npm advisory endpoint from this environment; dependency advisories remain unverified.
- Existing `test-*.js` and migration scripts were not run because they may use external DB, email, or mutate data.
- UI verification covered the rendered public homepage and its link target; authenticated flows, mobile/tablet breakpoints, payment provider operations, and database-backed CRUD were not exercised end-to-end. Security flow changes were verified by static review and production build, not by live DB/email integration tests.

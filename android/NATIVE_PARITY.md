# Native Android feature parity

The Android app is a native client for Qeixova's contributor and business experiences. It calls the existing authenticated APIs directly and contains no WebView. Administrator access is excluded from the Android app and remains website-only.

## App scope

- Public landing page, contributor and business registration/login, email verification guidance, password recovery/reset, session handling, and logout.
- Contributor community feed and posts, the separate Growth community feed with posts/reactions/comments and linked author profiles, filtered/readable notification center with native destinations, dashboard, mission browsing plus a selected/in-progress/pending-review My Missions workspace with persistent local selection and instruction/proof steps, wallet/withdrawals, profile, messages, notifications, leaderboard, Premium, growth/referrals, account earnings, and settings.
- Business dashboard with live balance and campaign metrics, onboarding/profile, searchable, status-filtered and paginated campaigns with reusable templates, duplicate-to-builder, lifecycle controls, campaign creation/editing, analytics, wallet, growth reports, notifications with read state, and security.
- Administrator tools are excluded from this Android app. Use the website for administrator access.
- Public shared-post deep links and native post sharing.

## Current implementation status

The native client applies the website's shared visual tokens to both roles: white and soft-gray surfaces, elevated rounded cards, contributor green and business amber gradient actions, Qeixova logo, message bubbles, and light/dark palettes. Authenticated contributor and business screens use a fixed, role-specific five-item bottom navigation modeled on the website's mobile navigation. This is a native style translation of `app/globals.css`, not CSS/WebView rendering; screen-level website layouts and CSS details are still being brought into parity. The app includes contributor/business authentication and registration, password confirmation, required Terms/Privacy consent, country/region input, a native verification screen with resend action, business security-code prompts, password recovery, session cookies, a website-style native landing page, and a role-aware native menu. Admin access and admin navigation are excluded from the APK. First-login onboarding presents the website's contributor interest/platform/verification steps and business category/description/location/goals steps, then saves preferences through the website onboarding APIs. Contributor platform selections are persisted server-side for both the website and native client (up to four distinct selections). The contributor dashboard displays wallet balance and daily activity, level/withdrawal progress, matched missions, and recent transactions. Contributor community feed tabs, post search and paginated loading, post actions, mission filters (including proof type, locked/open availability, and campaign metadata search), native mission detail before proof submission, per-platform proof selection, multi-screenshot uploads, messages, notifications, profile editing, bank accounts and withdrawals, leaderboard, referrals/earnings with review success rate and trust guidance, Premium membership benefits and checkout status refresh, searchable account settings categories, legal/support links, a persisted light/dark appearance choice, and shared-post deep links are represented. Email verification and reset links open native screens. Business includes a seven-step campaign builder with native future launch scheduling and per-business on-device autosave/restore for unfinished drafts, campaign lifecycle/review, secure wallet top-up and transaction ledger, campaign analytics with authenticated CSV save/export, profile/onboarding, alerts, and security. Payment flows use the website's server-side Flutterwave API; no payment secret is embedded in the APK.

This remains a test build and is not verified full parity. The complete site visual treatment across every native screen, onboarding fields not supported by the website API, cross-device campaign draft synchronization and other site-only controls, verified Android App Links association for production signing/domain, and hands-on device verification remain outstanding. Do not claim full parity until remaining flows are implemented and exercised.

## Milestones

1. Native Android foundation, account access, sessions, API client, and deep links. **Implemented for the current test build.**
2. Contributor core/community/dashboard. **Implemented with remaining gaps above.**
3. Business workspace. **Implemented with remaining gaps above.**
4. Website-style public landing and native navigation. **Implemented; screen-by-screen visual parity continues.**
5. Debug APK build and signature verification. **Current test build packaged; device runtime verification and production signing are not done.**

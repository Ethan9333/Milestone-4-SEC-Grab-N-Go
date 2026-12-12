# SEC Grab-NGo — Source code for final defense

SEC Grab-NGo is a Cordova Android food-ordering and pickup application for Xavier Ateneo SEC Mall, using **Supabase Authentication and PostgreSQL**.

## Features
- **Customer:** University-email registration and sign-in, browsing stalls and menus, cart, ordering, QR-payment checkout, order history, and notifications.
- **Vendor:** Assigned-stall order queue, manual payment confirmation, and order fulfillment.
- **Administrator:** Vendor application reviews, user suspension/reactivation, stall management, and dashboard statistics.

## Important source files
| Path | Purpose |
| --- | --- |
| `www/index.html` | UI screens and layout |
| `www/css/styles.css` | UI styling |
| `www/js/auth.js` | **User authentication and role-based access** |
| `www/js/app.js` | Ordering, payment, vendor/admin workflows |
| `src/supabase-entry.js` | Supabase SDK integration and QR processing |
| `supabase/migrations/` | Database change SQL; review before applying to any database |
| `tests/` | Automated regression tests |
| `config.xml` | Cordova Android app ID and settings |

## Source and build notes

This branch updates the application source using [toytub53-lang/SEC-GrabNGo](https://github.com/toytub53-lang/SEC-GrabNGo) at commit `d1330956f27fc94dbcb8ae6c8180b8ccbb2bb518` (Milestone 5 QR-payment changes).

The file `www/js/supabase-config.js` is **preserved from this Ethan9333 repository** and uses the main Supabase project's public publishable key. This public key is for the client application only. Never publish service-role or secret keys. Supabase row-level security must enforce role restrictions; UI routing alone is not authorization.

Requires Node.js 22.9+ and npm. From the project root:

```sh
npm ci
npm run build:supabase
npx playwright install chromium
npm test
```

Building the Android app also requires Cordova CLI, Java, and the Android SDK. The Cordova Android package ID is `com.secgrabngo.app`, as defined in `config.xml`.

**Staging-only resources:** `SUPABASE_STAGING.md`, `SUPABASE_SCHEMA_EXPORT.md`, `supabase/review/`, and `scripts/*staging*` describe the staging environment. Do not run staging SQL or build scripts against your main database without reviewing their purpose and credentials.

**APK distinction:** APKs already committed in `app-debug.apk` and `Android APK/` are from the older Milestone 4 submission and are retained as historical artifacts. The newer main-connected debug APK was produced separately by [GitHub Actions run 48898947196](https://github.com/toytub53-lang/SEC-GrabNGo/actions/runs/48898947196); updating the source files in this branch does **not** replace or rebuild those APKs.

Existing `Screenshots/`, `Progress Report.pdf`, and `Progress_report_milestone4.pdf` are intentionally preserved. Review and test the source update before merging this branch into `main`.

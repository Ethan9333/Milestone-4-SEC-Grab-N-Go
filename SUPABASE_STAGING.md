# Supabase staging for Android

## How the APK gets its connection

`www/index.html` loads `supabase.bundle.js`, then `www/js/supabase-config.js`, then `app.js` and `auth.js`. The app registers navigation before Auth restores the session. The bundle exposes `window.createSupabaseClient`. The generated configuration calls it with the project URL and a public client key and sets `window.supabaseClient` for Auth and Data API calls. The repository does not track the generated configuration.

The earlier debug build ran with the Cloud helper's `SEC_GRABNGO_SUPABASE_URL` and `SEC_GRABNGO_SUPABASE_PUBLISHABLE_KEY` unset. Its generated file contained only a comment, so that APK could launch without a backend client. The staging build below requires its own two values and generates the file in a disposable Cordova project. The staging package `com.secgrabngo.app.staging` installs alongside `com.secgrabngo.app` and has separate application data.

## Create and prepare staging

For a new staging project, start with the private schema-only exports and catalog inventory. [Supabase schema export guide](SUPABASE_SCHEMA_EXPORT.md)

1. In the Supabase Dashboard, create a separate project, such as **SEC Grab-N-Go Staging**. Confirm that its project reference differs from production. Keep the database password in a credential manager.
2. For a fresh, approved staging database, use the [reviewed schema-only baseline](supabase/review/SEC-GrabNGo-staging-schema-review.sql) with the Supabase-managed Auth schema on PostgreSQL 17 or newer. Follow it with the [read-only postflight](supabase/review/SEC-GrabNGo-staging-postflight.sql) and review its counts and privilege checks. The baseline creates application objects and the custom profile trigger, so skip it on an already prepared staging database. Leave production user and order data out of staging.
3. Enable email/password Auth and the Data API for the application tables and RPCs in `public`. Preserve the signup rules and the mechanism that creates a `public.profiles` row for every user with the same Auth UUID. Self-registration uses `@my.xu.edu.ph` and defaults to customer. For testing email confirmation, use controlled test inboxes and configure staging's Site URL, redirect allowlist, and mail delivery. This app uses password sign-in and has no custom Android callback in the checkout. Complete email confirmation in the browser, then return to the app and sign in. [Supabase Auth redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls)
4. Create staging-only customer, vendor, and admin accounts with matching profile rows. Assign the vendor to a test stall by the vendor's staging Auth UUID. Seed an open stall, a closed stall, and available menu items using synthetic data. Add a pending vendor application or create one through a staging customer account. Use the customer accounts for order creation and notifications, and a second customer for ownership checks. Provision the administrator through a trusted staging dashboard or migration.

### Backend contract

| Feature | Required staging objects and permissions |
| --- | --- |
| Sign-in and roles | Supabase Auth and `public.profiles` with `id`, `full_name`, `role`, `is_suspended`, and `created_at`. An authenticated user can read their own profile. Role and suspension changes require authorized server operations. |
| Browse and checkout | `stalls` (`id`, `name`, `description`, `vendor_id`, `is_open`) and `menu_items` (`id`, `stall_id`, `name`, `price`, `is_available`). Keep `get_stall_queue_counts()` returning stall names and queue counts. |
| Orders and notifications | `orders`, `order_items`, and `notifications`. Order details read `orders.id`, `customer_id`, `stall_id`, `total_amount`, `order_status`, `payment_status`, `pickup_name`, `pickup_time`, `created_at`, and `stalls(name)`. Items need `order_id`, `quantity`, `unit_price`, and the FK for `menu_items(name)`. Notifications need `id`, `user_id`, `order_id`, `message`, `is_read`, and `created_at`. Preserve owner-scoped reads and notification updates. |
| Order creation and payment review | The current client uses the seven-argument `create_customer_order` RPC. It validates the cart’s amount and QR version and saves an unpaid order as `pending` / `pending_payment`. `submit_qr_payment` changes that same order to `submitted` and notifies the original vendor once. `review_qr_payment` and `request_qr_payment_recheck` perform attempt-scoped transitions. Keep the old order RPC overloads inaccessible to browser clients. |
| Vendor management | `vendor_applications` with `id`, `applicant_name`, `applicant_email`, `requested_stall_name`, `stall_description`, `status`, and `created_at`, plus `submit_vendor_application(p_stall_name, p_stall_description)`, and admin-only `review_vendor_application(p_application_id, p_decision, p_admin_notes)`. Limit vendor order reads and status updates to active vendors with a matching stall assignment. |
| Administration | `admin_list_users()`, `set_account_suspension(p_user_id, p_suspend)`, `admin_list_stalls()`, `admin_update_stall_description(p_stall_id, p_description)`, `admin_set_stall_status(p_stall_id, p_is_open)`, and `admin_get_system_overview()`. Preserve the returned fields and the administrator checks inside the RPCs. |

The handoff describes the database and the earlier checkout flow. This migration adds manual verification for vendor-uploaded payment QR images. [Project handoff](SEC_GrabNGo_Codex_Handoff.md)

## QR payment migration

After separate approval, apply [the additive payment migration](supabase/migrations/20261211000100_manual_qr_payment.sql) once to the existing staging project. It assumes the hardened app schema and Supabase-managed `storage.buckets` and `storage.objects` with RLS and server-managed `owner_id` and `created_at`. The migration creates the private `stall-payment-qr` bucket with a 1 MiB PNG/JPEG limit and adds the payment metadata, policies, and RPCs. Existing orders, accounts, and notifications are retained. Coordinate the app rollout with the migration because the old client’s immediate-confirmation RPC loses browser access.

1. In the assigned stall’s **Payment QR** section, select **GCash**, **Maya**, or **Bank**, enter the bank name if applicable and the recipient name displayed in the payment app, and upload a PNG or JPEG of the reusable receive-payment QR. Preview it and select **Save Payment QR**. Crop out anything beyond the payment QR, especially account or sign-in details.
2. Checkout saves a customer-owned unpaid order with the original vendor, recipient, QR reference, items, amounts, and pickup details. The screen shows that saved order number and QR. Compare its provider, recipient, and amount with the payment app before sending money. Enter the amount manually if prompted. A recognizable QR Ph payload is marked as such. Other readable codes may work only in particular apps. The recipient label is provided by the stall. Verify it in the payment app and stop if the app shows a different recipient or amount.
3. Use **Save QR Image** to share or download the order’s PNG on the same device. Open **My Orders → Order Details → Resume Payment** to recover an unpaid order after leaving checkout. After sending payment through the external app, select **Paid** to submit the claim on that saved order. The original vendor checks their transaction history before confirming receipt. A claim, reference number, or screenshot alone cannot verify receipt.
4. If funds have not arrived, select **Payment Not Received**. The customer can request another check on the same order. If the QR changes or the stall closes, the app hides the old QR and retains the order. If you already sent money, submit **Paid** on that order. If the vendor was reassigned, reconcile the original transfer with the stall and do not pay again. The app cannot move or refund external funds.

The browser checks the image dimensions and readability and encodes the original pixels as PNG to remove file metadata without changing the QR payload. It rejects detectable dynamic or preset-amount EMV codes. Proprietary codes cannot be validated beyond readability. SQL and Storage enforce role, object ownership, size, and path restrictions. Image decoding runs in the browser. Payment apps and the vendor’s transaction history determine compatibility and receipt.

The payment bucket permits a customer to fetch a QR for their own unpaid order while the same QR and recipient assignment remain active. Unpaid drafts remain in My Orders without notifying the vendor or entering fulfillment. The app records only what the customer submits. A change to `stalls.vendor_id` clears the active QR and its displayed payment details. The replacement vendor uploads a new object. Prior QR files and order references remain intact. Pending claims remain tied to the original assignment so a new vendor cannot confirm a transfer to the previous recipient. Old or abandoned objects remain private. A Storage administrator can clean them up after reviewing active stall and historical order references.

Automated tests use fabricated QR payloads and a disposable database. Use controlled merchant accounts and a separately authorized staging rollout for any live payment checks.

## Configure the staging build

In the **staging** project, open **Connect** for the default project URL, `https://<project-ref>.supabase.co`, and open **Project Settings → API Keys** for the `sb_publishable_…` key. A legacy `anon` key from the same project is also accepted. The URL and key are embedded in the APK and are public client configuration. Keep service-role keys, `sb_secret_` keys, database passwords, and test-user passwords out of build variables and the repository. [Supabase API keys](https://supabase.com/docs/guides/api/api-keys)

In Codex Cloud, set these values in the environment's runtime variables. For verification from Cloud, allow the exact staging hostname in the environment network settings when required.

| Runtime variable | Value |
| --- | --- |
| `SEC_GRABNGO_STAGING_SUPABASE_URL` | The staging project's default HTTPS URL from Connect |
| `SEC_GRABNGO_STAGING_SUPABASE_PUBLISHABLE_KEY` | Its publishable key or legacy anon key |

For a local build, use Node.js 22.9 or newer, Cordova CLI 13, JDK 17, Gradle 8.14.2, Android API 36, Build-Tools 36.0.0, and Platform-Tools. With the Android tools on the build environment's PATH, run from the repository root.

```bash
read -r -p 'Staging project URL: ' SEC_GRABNGO_STAGING_SUPABASE_URL
read -r -s -p 'Staging public key: ' SEC_GRABNGO_STAGING_SUPABASE_PUBLISHABLE_KEY
printf '\n'
export SEC_GRABNGO_STAGING_SUPABASE_URL SEC_GRABNGO_STAGING_SUPABASE_PUBLISHABLE_KEY
./scripts/build-staging-android.sh
```

The script uses the Cordova Android version from the lockfile, runs `cordova requirements android`, and writes the APK to `.build/SEC-GrabNGo-staging-debug.apk` after a successful debug build. If Cordova CLI is outside PATH, set `CORDOVA_BIN` to its executable path.

## Verify the live staging installation

- Confirm that the staging Auth and Data APIs respond, then install **SEC Grab-N-Go (Staging)** on Android and sign in with the staging accounts. A responding Auth endpoint alone does not prove the app's database permissions.
- Open the seeded stalls and menu, verify the payment image and recipient before any authorized live transfer. After the customer submits a claim, check the saved items and amount. Confirm receipt from the assigned vendor account, advance the order, and verify the customer's status and notifications.
- Test a second customer's isolation, a suspended vendor session, and a closed-stall checkout. Sign in as the staging administrator and verify approval, assignments, suspension, stall editing, and overview values. [Milestone 4 checks](MILESTONE_4_CHECKS.md)

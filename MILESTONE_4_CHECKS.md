# Milestone 4 development record

## Fix 15, Step 33.3

| File | Changes |
| --- | --- |
| `www/index.html` | Added loading and refresh feedback for order history and details, accessible Back navigation, QR Ph simulation labels, and an assigned-stall vendor selector. |
| `www/js/app.js` | Made order numbers consistent across confirmation, history, details, and notifications. Details now show current fulfillment status, time placed in Philippine time, pickup details, stored item prices and subtotals, and the stored order total. Consolidated order-list requests and made the detail lookup customer-scoped. Late responses cannot replace a newer detail or repopulate the signed-out view. |
| `www/js/app.js` | Preserved checkout request IDs across uncertain responses, kept other pending requests during confirmation cleanup, guarded menu and notification navigation, and registered the sign-out listener once. Vendor updates recheck active role and require the previously displayed status to match. A zero-row update reports that the order may have changed or become unavailable. |
| `www/js/auth.js` | Kept late admin loads and saves from reopening departed screens. Missing system statistics display as unavailable, while a returned zero displays as zero. |
| `tests/milestone-4.cjs` | Added browser regression coverage for customer, vendor, and administrator flows using the checked-in app and intercepted Supabase requests. |

## Review of `c86c04f`

- Reproduced stale results when two vendor order updates or two admin reviews finished out of order. `www/js/app.js` and `www/js/auth.js` now refresh after each successful update while the user remains on the same view. Late updates still leave other screens and signed-out sessions alone.
- Added two focused browser cases in `tests/milestone-4.cjs`. Both reproduced the problem on `c86c04f` and passed with the follow-up fix.
- Confirmed in source that customer details include a customer ID filter, vendor updates are scoped by order, stall and prior status, and customer order creation still uses the five-argument RPC and the same saved request ID on retry. Actual policy, grant, and trigger enforcement requires the staging checks below.

## Final submission verification

### Reported live staging results

| Check | Result |
| --- | --- |
| Staging database setup | Completed, as reported by the project owner. The finalization pass did not reapply the baseline or query the live database catalog. |
| Customer and vendor sign-in | Passed in staging, as reported by the project owner. |
| Role-based interfaces | Passed for the customer and vendor checks reported by the project owner. |
| Customer checkout | Passed in staging, as reported by the project owner. Checkout uses a simulated QR Ph payment. |

The owner elected to skip the remaining manual tests for this submission.

| Manual test | Result |
| --- | --- |
| Android device or emulator | Skipped. Installation, Cordova WebView runtime, and the Android system Back action were not exercised. |
| Full live vendor fulfillment | Skipped. The full Confirmed → Preparing → Ready for pickup → Completed sequence, including customer refresh and notifications at each transition, was not verified in this staging pass. |
| Live administrator functions | Skipped. Vendor approval and rejection, suspension and reactivation, stall editing and status changes, and overview counts were exercised with fixtures only in this finalization. |
| Live cross-customer isolation | Skipped. Two real staging accounts were not used to confirm separation of order history, order items, and notifications. |
| Remaining live backend edge cases | Skipped. These include assigned-stall and suspended-session enforcement, checkout replay and stall closure, and end-to-end checks of Supabase grants and triggers. |

### Automated and build checks

| Check | Result |
| --- | --- |
| `CHROMIUM_PATH=/usr/bin/chromium npm test` | **11 passed.** Seven Chromium scenarios covered customer order details, simulated checkout and retries, vendor assignment and fulfillment, administrator flows, and overlapping requests. Four staging-configuration checks covered the separate Android ID, browser staging preparation, valid legacy keys, and rejection of unsafe or mismatched inputs. Requests in the browser suite were intercepted with local fixtures. |
| Syntax and whitespace | JavaScript, shell syntax, and `git diff --check` passed. |
| `npm run build:supabase` | Passed. The regenerated bundle matched the tracked file byte for byte. |
| Reviewed SQL baseline and postflight | Passed on disposable in-memory PostgreSQL 17.5 with a minimal Supabase Auth stub. Found 7 tables, 6 identity sequences, 30 constraints, 12 valid indexes, 17 routines, 6 enabled triggers, and 12 RLS policies. All postflight booleans were true. This check establishes local schema and grant consistency. |
| Staging Android compile and package | Cordova requirements and the debug build passed. The APK signature, `com.secgrabngo.app.staging` ID, checked-in app assets, and packaged staging connection to project `ioozjfolntrbndsdtvdf` verified. |
| Standard Android compile and package | Cordova requirements and the debug build passed in an isolated copy. The APK signature and `com.secgrabngo.app` ID verified. The normal build check supplied no backend configuration. |

Android builds used Cordova Android 15.1.0, JDK 21, Gradle 8.14.2, Android SDK Platform 36, and Build-Tools 36.0.0. The tools reported SDK metadata and Gradle deprecation warnings. Compilation and APK inspection do not replace device testing. The fixture and catalog checks do not establish live Supabase authorization for test accounts.

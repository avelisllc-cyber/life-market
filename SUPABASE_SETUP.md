# Supabase Setup

1. In Supabase, open **SQL Editor** and run the files from `supabase/migrations/`
   one at a time, **in the order below**. Do not go by file name, and do not use
   `supabase db push`: most files have no timestamp, so neither gives this order.

   1. `phase_e_schema_rls.sql`
   2. `phase_f_admin_email_access.sql`
   3. `phase_g_commission_settings.sql`
   4. `phase_h_commission_public_read.sql`
   5. `admin_console_enhancement.sql`
   6. `phase_i_identity_verification.sql`
   7. `phase_j_pro_availability.sql`
   8. `phase_k_legal_consent.sql`
   9. `phase_l_checkout_commission.sql`
   10. `phase_m_admin_controls.sql`
   11. `phase_n_admin_booking_actions.sql`
   12. `phase_o_founding_pro_promotion.sql`
   13. `phase_p_commission_service_read.sql`
   14. `phase_q_pending_payment.sql`
   15. `phase_r_booking_holds.sql`
   16. `phase_s_paid_booking_holds.sql`
   17. `phase_t_admin_booking_service_read.sql`
   18. `phase_u_partial_refund_reason.sql`
   19. `phase_v_refunded_payout_lock.sql`
   20. `phase_w_dispute_center.sql`
   21. `phase_x_background_check_verification.sql`
   22. `phase_y_completion_receipt.sql`
   23. `phase_z_provider_payouts.sql`
   24. `phase_aa_no_proof_notifications.sql`
   25. `phase_ab_proof_storage.sql`
   26. `phase_ac_completion_atomic.sql`
   27. `phase_ad_completion_backfill.sql`
   28. `phase_ae_lead_photos_storage.sql` (see "Missing from this repository")
   29. `phase_af_stripe_connect_payouts.sql`
   30. `phase_ag_completion_payouts.sql`
   31. `20261223000000_sync_auto_complete_pending_confirmations.sql`
   32. `20261223000100_align_auto_complete_pending_confirmations.sql`
   33. `20261231000000_add_customer_platform_fee.sql` (must come before `phase_an`)
   34. `phase_ah_public_pros_view.sql`

   **Now deploy or restart the app**, then continue:

   35. `phase_ai_lock_permissions.sql`
   36. `phase_aj_server_grants_lock_providers.sql`
   37. `phase_ak_booking_proof_access.sql`
   38. `phase_al_lock_booking_dates.sql`
   39. `phase_am_server_only_reviews.sql`
   40. `phase_an_private_booking_columns.sql`
   41. `phase_ao_admin_role_only.sql` (first type your email into it; sign in to
       the app once before running it, see step 5)

   On an existing project, run only the files you have not run yet, in this
   order. Never re-run an earlier file after `phase_ai`: it would restore the
   old, looser policies and grants.

   **Missing from this repository:** the `leads`, `leads_public`,
   `provider_wallets` and `service_categories` tables and the `unlock_lead`
   function are not created by any file here. On a new project `phase_ae` stops
   with an error until `public.leads` exists. Copy those definitions from the
   existing project before you rely on the lead features.

   **Checks (read only).** After `phase_ai` or later,
   `checks/verify_permissions.sql` should report no `FAIL`. After `phase_an`,
   `checks/verify_private_bookings.sql` should report `PASS` or `SKIP`.

   **Undo** with the files in `supabase/rollback/`, newest first: `ao`, `an`,
   `am`, `al`, `ak`, `aj`, `ai`, then revert the code, then `ah`.

   Notes on single phases:
   Phase E creates the base tables with participant-based RLS, the private
   `life-market-pro-verification` Storage bucket (owner and admin access only,
   for live Pro verification photos) and the public `life-market-pro-avatars`
   bucket used after an admin approves a Pro.
   Phase Q is required before accepting Stripe checkouts: it reserves unpaid
   bookings as `pending_payment` and includes them in race-safe slot protection.
   Phase R adds 15-minute holds and the persisted Stripe creation parameters
   required for safe recovery. Existing pre-Phase-R holds are not automatically
   expired; reconcile them separately.
   Phase S allows a paid booking to confirm its own unchanged held slot even if
   the Pro's availability changed after the hold was created; the unique slot
   index still prevents overlapping reservations.
   If booking creation reports a missing hold schema, check that Phase Q and
   Phase R were applied in that order to the Supabase project configured in
   `.env.local`; refresh the PostgREST schema cache after applying them.
   Phase M is required for site
   notices and booking availability controls; booking inserts are blocked
   during maintenance and outside the configured service area. Phase N adds
   administrative payout statuses, refund operations, and transactional audit logs.
   If `admin_audit_log` or the dispute and refund columns are missing, Phase N
   creates them; it may be rerun safely after its prerequisites. Still apply
   `admin_console_enhancement.sql` in the order above for its other admin features.
   Review and back up existing databases before applying migrations; do not
   rerun an earlier migration by itself after later migrations have been applied.
   Verify that the `bookings_pro_slot_unique` index was created.
   Phase O persists the Founding Pro promotion toggle; it does not yet apply
   the promotion to approvals or checkout commission rates.
   Phase P explicitly grants the server's `service_role` SELECT access to
   commission settings. Apply it to existing projects as well; bypassing RLS
   does not itself grant table privileges.
   Phase T grants the service role SELECT on profiles and Pros for the admin
   booking list; apply it to existing projects as well.
   Phase U stores optional partial-refund reasons and preserves them when
   retrying a pending refund. Apply it before deploying the partial-refund form.
   Phase V atomically blocks payout actions for fully refunded bookings. Apply
   it before deploying the updated booking action endpoint.
   Phase W creates participant-only dispute cases and private evidence storage,
   preserves selected booking-message snapshots, provides admins a read-only
   booking thread, enforces response and one-time appeal rules, and adjusts
   recorded commission proportionally when a Stripe refund succeeds.
   Phase X separates background checks from identity review and restricts edits
   to admins. Legacy values other than pending and not documented are reset to not
   documented because earlier values were not protected from Pro edits; admins
   should verify and re-record completed checks. The old completion-date column
   remains for reference and is not used as verification.
   The browser reads only the public tier rates through `/api/commission-rates`;
   the server uses its service-role key when configured, otherwise the anonymous
   read policy from Phase H. A configured database error is reported rather than
   silently substituting rates during checkout.
   Admins set **Insurance verified** per Pro in the admin console; the Pro's own
   claim is ignored by the database.
2. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` from **Project Settings → API**. Do not put a
   service-role key in a `NEXT_PUBLIC_` variable or in browser code.
3. Enable the Email provider under **Authentication → Providers**. Add
   `http://localhost:3000/auth/callback`,
   `http://localhost:3000/reset-password`, and their deployed equivalents
   (`https://your-domain/auth/callback` and
   `https://your-domain/reset-password`) to the allowed redirect URLs.
4. Open the hamburger menu and choose **Sign In / Create Account**.
   The app shows **Supabase Live** only when an authenticated session is online;
   otherwise guest data is kept in local storage.
   The hamburger menu's **Account & Profile** view syncs display name, default
   California ZIP code, and private phone data to `public.profiles`. Pro
   registration from that view continues in the required camera-gated flow:
   applicants enter business and service details, then capture a live front
   camera photo before submitting. The verification copy is private and
   available only to its owner and platform admins. On approval, the photo is
   copied to the public avatar bucket and its URL is saved in `pros.avatar_url`
   for marketplace cards, Saved Pros, and the Pro profile.
   Pro badge columns and database triggers recalculate Bronze, Silver, and Gold
   trust badges when booking outcomes, reviews, or verification details change.
   Existing aggregate booking and review metrics are retained as badge baselines,
   so recalculation does not discard legacy counts or double-count existing reviews.
5. To grant platform-admin access, first sign in once, then run this in the SQL
   Editor with the account's email (twice: in the update and in the last line).
   A plain `update` is refused, because only an admin may change roles and the
   SQL Editor is not signed in as one:

   ```sql
   begin;
   alter table public.profiles disable trigger prevent_self_role_escalation;
   update public.profiles set role = 'admin'
   where id::text in (select id::text from auth.users where lower(email) = lower('admin@example.com'));
   alter table public.profiles enable trigger prevent_self_role_escalation;
   commit;
   select email, role from public.profiles where lower(email) = lower('admin@example.com');
   ```

   The result must show the account with role `admin`. No row means the email
   was not found. This is also the way back in if no admin can sign in.
   The database rule `is_life_market_admin()` alone decides who is an admin; the
   app asks it. Money alerts go to `ADMIN_ALERT_EMAIL` (server environment), or
   to every admin account when that is empty.

6. Confirm that anonymous users can read approved Pros through `pros_public`
   only, and cannot read or write
   bookings, messages, reviews, notifications, or saved addresses. Signed-in
   customers and assigned Pros can access only bookings in which they participate.
   Profile fields are owner-readable; users can update their own name, ZIP, and
   phone, while role changes are restricted to platform admins.
   The migration adds `public.messages` to `supabase_realtime` when that
   publication exists; confirm Realtime is enabled for the table in the Supabase
   dashboard to receive new thread messages without refreshing.

Stripe Checkout confirmation requires the configured webhook and server-only
credentials described in `.env.example`. Subscribe to `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
and `checkout.session.expired` at `/api/stripe/webhook`. For local testing, use
`stripe listen --forward-to localhost:3000/api/stripe/webhook` and set
`STRIPE_WEBHOOK_SECRET` to the signing secret for that listener. Check webhook
delivery and server logs when confirmation fails.

The signed-in customer returning from Checkout also verifies the session with
Stripe and reconciles the linked booking. If a previous return was lost, the
customer can retry with the original Stripe Checkout session ID using
`/?checkout=success&session_id=...`. Only a matching, paid session for that
customer can confirm the booking. Booking ID and code must agree when both are
present in the Stripe session metadata; the saved session and amount must also
match. Confirmation clears the booking hold. Cancelled or conflicting records
require manual review. The booking payment and cancellation
columns persist lifecycle state; they do not themselves release or refund money.
Automatic Pro payouts require a Stripe Connect payout flow.
Admin payout hold/release changes administrative status only; it does not stop or
send funds. The admin booking list and overview require `SUPABASE_SERVICE_ROLE_KEY`
on the server and verify the signed-in administrator before reading bookings.
Booking GET requests accept a bearer session or Supabase session cookies; booking
actions require a bearer token. The API verifies the user and role with a
session-scoped client, separate from the service-role client.
API error responses include a `code`: `SUPABASE_CONFIG_MISSING`,
`SUPABASE_SERVICE_CONFIG_MISSING`, `ADMIN_SESSION_CHECK_FAILED`,
`ADMIN_PROFILE_CHECK_FAILED`, `ADMIN_ACCESS_CHECK_FAILED`, or
`ADMIN_BOOKINGS_LOAD_FAILED` identify
configuration, session, role-query, and booking-query failures respectively.
Check the app's Supabase project and server configuration if a paid booking is
missing; Stripe payments alone do not create a booking in another project.
Refund actions require the service-role key and Stripe secret key.
The admin console refreshes booking state after each action. Only a confirmed
Stripe refund is shown as completed; pending refunds and unpaid-draft actions
retain their own messages. It also refreshes the booking overview and explains
disabled actions. Fully refunded payments cannot be refunded again, and payout
hold/release buttons are disabled when already in the requested state.
Partial refunds require a positive USD amount strictly less than the remaining
payment. The optional reason is stored internally, not sent to Stripe; a
pending refund must be retried with its original amount and reason.
After a confirmed partial refund, the action response includes the refund,
cumulative refunded, and remaining amounts in cents. The console displays
these immediately and blocks another refund if the refreshed booking is stale.
Subscribe the Stripe webhook to `refund.created`, `refund.updated`, and
`refund.failed`, and `charge.refunded` in addition to the checkout events.
Also subscribe to `charge.dispute.created`, `charge.dispute.updated`, and
`charge.dispute.closed`. Refunds made in the Stripe dashboard and bank disputes
are then recorded on the booking. An open or lost dispute stops the Pro payout;
after a partial refund the Pro receives the same share of the remaining amount.
A cancelled booking is never paid out automatically. The admin is emailed
(through `RESEND_API_KEY` and `EMAIL_FROM`) about bank disputes, refunds that
touch money already paid or owed by hand to a Pro, and payments that did not
confirm a booking. Nothing is refunded or reversed automatically.
The Overview refreshes every 15 seconds while visible and when it becomes
visible again; it reports persisted refunds associated with admin refund
operations, not independently created Stripe refunds. Gross includes all
booking totals, including unpaid bookings; refunds sum the recorded amounts.
Earned commission uses the stored checkout commission (including zero), or
the legacy platform fee/default when no checkout commission is stored, reduced
in proportion to the refunded share of each booking total and rounded per
booking to cents. This allocation is a reporting rule, not a payout transfer.
Unresolved refunds may be
retried with the same action and amount; if the operation is over 23 hours old
and has no Stripe refund ID, reconcile it manually before any further refund.
The pending `admin_booking_refunds` row contains the operation ID and payment
intent; Stripe refund metadata includes `admin_refund_operation_id`. Verify the
refund and the charge's cumulative refunded amount in Stripe before resolving
such a row with `finish_admin_booking_refund` from a privileged SQL session.
Use `succeeded` with the Stripe refund ID and cumulative amount in cents, or
`failed` with a null refund ID only after confirming that no refund was created.

## Booking hold expiration

In `next dev`, when `BOOKING_CRON_SECRET` is absent, Stripe test-mode bookings
use an in-process timer for their own hold cleanup. This fallback still requires
the service-role key and webhook secret; it never enables live-mode payments.
Timers are lost on restart, so reconcile any remaining holds manually. Use the
scheduled job below for durable cleanup and for all live Stripe payments.

Deploy the app and Phase S before enabling live checkout. Set a long, random
`BOOKING_CRON_SECRET` in the server environment and store the same value in
Supabase Vault as `life_market_booking_cron_secret`; store the deployed app's
origin without a trailing slash as `life_market_app_url`. Enable Supabase Cron
and `pg_net`, then configure a once-per-minute job in the SQL Editor:

```sql
select cron.schedule('life-market-expire-holds', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'life_market_app_url') || '/api/bookings/expire-holds',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'life_market_booking_cron_secret')
    ),
    body := '{}'::jsonb
  );
$job$);
```

Verify the job and its HTTP responses in Supabase, and monitor failures. The
15-minute deadline is processed by a subsequent job run, so release can be delayed.
If Stripe is unavailable or a payment is in progress, the slot remains held
until reconciliation succeeds; never manually release it without confirming
the Stripe session cannot accept or complete a payment.

## Public reviews and booking hold limits

After Phase AM, run in this order, before deploying the code that uses them:

1. `supabase/migrations/phase_ar_public_reviews.sql` — visitors and customers
   see each Pro's reviews with first name, rating, text and month only.
2. `supabase/migrations/phase_as_hold_sources.sql` — the connection limit for
   unpaid booking holds.
3. `supabase/checks/reviews_and_hold_limits.sql` — every PASS/FAIL row must say
   PASS.

Unpaid holds are limited per account (3 at once, 10 in 24 hours) and per
internet connection across all accounts (5 at once and 20 in 24 hours; for one
Pro, 3 at once and 6 in 24 hours). The connection limit does not apply to a
customer who has paid for a booking before. The limits are in
`lib/booking-limits.ts`.

Also do both of these:

- Keep the hold expiration job above running. An expired hold keeps its time
  slot closed until that job releases it. Check with
  `select jobname, schedule, active from cron.job where jobname = 'life-market-expire-holds';`.
- In Supabase Authentication, keep **Confirm email** on and anonymous sign-ins
  off, so accounts cannot be created without a real mailbox.

### If the site is not hosted on Vercel

The connection limit reads the customer's address from `x-vercel-forwarded-for`,
which Vercel writes itself. Hosting is not decided yet. On another host, change
`holdNetwork` in `lib/booking-limits.ts` before going live:

- Read the header that your host or proxy **sets itself and overwrites**, for
  example `cf-connecting-ip` (Cloudflare), or `x-real-ip` behind your own nginx
  with `proxy_set_header X-Real-IP $remote_addr;`.
- Never trust a header, or the first entry of `x-forwarded-for`, that a customer
  can send unchanged: they could avoid the limit or block someone else.
- The app server must be reachable only through that proxy.

Until this is changed, the connection limit is not applied on another host (only
the account limit), and a forged `x-vercel-forwarded-for` would be accepted
there. The same change is needed if a proxy such as Cloudflare is put in front
of Vercel, because Vercel then sees the proxy's address.

Testing locally, there is no such header, so only the account limit applies.

## Auto-complete pending confirmations

`/api/cron/auto-complete-confirmations` sweeps `bookings` in
`pending_confirmation` that have sat for more than 72h since `marked_done_at`
and are not `auto_completed`. It only auto-completes when there is NO open
dispute (an open dispute leaves the booking `pending_confirmation` for manual
review) and, for each job, sets `status=completed`, `auto_completed=true`,
`completed_at=now()`, ensures a gated `provider_payouts` row (`on_hold` when a
dispute exists, otherwise `pending_clearance`) and syncs `bookings.payout_status`
via the existing `sync_booking_payout_state` helper. The underlying RPC is
`public.auto_complete_pending_confirmations()`, whose return columns are
`(out_booking_id, out_code)`; callers treat the result as a row count only, so
the column names are not part of the contract. The function is idempotent
(`on conflict (booking_id)` and re-checking `auto_completed`) and capped at 200
rows per run.

Authenticate with the same `BOOKING_CRON_SECRET` used for the hold cleanup
(any `CRON_SECRET` of at least 32 characters also works as a fallback). Store
the value in Supabase Vault as `life_market_booking_cron_secret` (or set
`CRON_SECRET` in the server environment) and add a once-per-minute job:

```sql
select cron.schedule('life-market-auto-complete-confirmations', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'life_market_app_url') || '/api/cron/auto-complete-confirmations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'life_market_booking_cron_secret')
    ),
    body := '{}'::jsonb
  );
$job$);
```

Both cron jobs require the same Vault secret and app URL; run them together so
hold expiry and auto-confirmation stay within one minute. The helper functions
(`has_open_dispute`, `provider_payout_ready`, `sync_booking_payout_state`) and
the RPC are defined in `phase_ag_completion_payouts.sql`; migration
`20261223000100_align_auto_complete_pending_confirmations.sql` re-asserts the RPC
with a stable `(out_booking_id, out_code)` signature idempotently so re-applying
cannot raise 42P13.

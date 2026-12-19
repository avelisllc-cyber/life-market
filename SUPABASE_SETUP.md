# Supabase Setup

1. In Supabase, open **SQL Editor** and run `supabase/migrations/phase_e_schema_rls.sql`.
   The migration creates the Phase E tables and replaces the prototype's public
   booking/message policies with participant-based RLS. It also creates the
   private `life-market-pro-verification` Storage bucket with owner/admin-only
   access policies for live Pro verification photos, plus the public
   `life-market-pro-avatars` bucket used after an admin approves a Pro.
   For a new environment, then apply these migrations in order:
   `phase_f_admin_email_access.sql`, `phase_g_commission_settings.sql`,
   `phase_h_commission_public_read.sql`, `admin_console_enhancement.sql`,
   `phase_i_identity_verification.sql`, `phase_j_pro_availability.sql`,
   `phase_k_legal_consent.sql`, `phase_l_checkout_commission.sql`, and
   `phase_m_admin_controls.sql`, `phase_n_admin_booking_actions.sql`, and
   `phase_o_founding_pro_promotion.sql`, and
   `phase_p_commission_service_read.sql`.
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
   The browser reads only the public tier rates through `/api/commission-rates`;
   the server uses its service-role key when configured, otherwise the anonymous
   read policy from Phase H. A configured database error is reported rather than
   silently substituting rates during checkout.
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
   Editor with the account's email:

   ```sql
   update public.profiles
   set role = 'admin'
   where email = 'admin@example.com';
   ```

6. Confirm that anonymous users can read approved Pros but cannot read or write
   bookings, messages, reviews, notifications, or saved addresses. Signed-in
   customers and assigned Pros can access only bookings in which they participate.
   Profile fields are owner-readable; users can update their own name, ZIP, and
   phone, while role changes are restricted to platform admins.
   The migration adds `public.messages` to `supabase_realtime` when that
   publication exists; confirm Realtime is enabled for the table in the Supabase
   dashboard to receive new thread messages without refreshing.

Stripe Checkout confirmation requires the configured webhook and server-only
credentials described in `.env.example`. The booking payment and cancellation
columns persist lifecycle state; they do not themselves release or refund money.
Automatic Pro payouts require a Stripe Connect payout flow.
Admin payout hold/release changes administrative status only; it does not stop or
send funds. Refund actions require the service-role key and Stripe secret key.
Subscribe the Stripe webhook to `refund.created`, `refund.updated`, and
`refund.failed` in addition to the checkout events. Unresolved refunds may be
retried with the same action and amount; if the operation is over 23 hours old
and has no Stripe refund ID, reconcile it manually before any further refund.
The pending `admin_booking_refunds` row contains the operation ID and payment
intent; Stripe refund metadata includes `admin_refund_operation_id`. Verify the
refund and the charge's cumulative refunded amount in Stripe before resolving
such a row with `finish_admin_booking_refund` from a privileged SQL session.
Use `succeeded` with the Stripe refund ID and cumulative amount in cents, or
`failed` with a null refund ID only after confirming that no refund was created.

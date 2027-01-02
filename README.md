This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Tests

Run `npm test`. It needs Node.js 23.6 or newer (or 22.18+), which can load the
TypeScript sources directly. The tests use fake Supabase, Stripe and email
clients, so no live service is contacted.

## Local Admin Console

The Admin Console is available only to authenticated users whom the database
accepts as admins (`is_life_market_admin()`): after `phase_ao`, those whose
`profiles.role` is `admin`. See step 5 of `SUPABASE_SETUP.md` to grant it. This
is checked on the server and revalidated in the browser after authentication or
profile changes. Overview quick actions open the corresponding console tabs.
The Bookings & Disputes tab has separate bookings and dispute-case sections and reads
booking snapshots and related Pro and account profiles under the admin RLS policies in `phase_e_schema_rls.sql` and
`phase_f_admin_email_access.sql`. Dispute case rows link to `/disputes/[id]`;
case participants and private evidence are protected by `phase_w_dispute_center.sql`.
Selected booking messages are saved as immutable case snapshots; admins can
review the complete linked thread in read-only mode.
Dispute status and detailed checkout amounts
are loaded separately, so bookings remain visible if the columns in
`admin_console_enhancement.sql` or `phase_l_checkout_commission.sql` are missing.
Dispute actions are unavailable until dispute status can be loaded. Booking data
stored only in a guest's browser is not available in the admin console.
The per-booking refund and administrative payout controls require
`phase_n_admin_booking_actions.sql`, a Supabase service-role key, and (for
Stripe refunds) the configured Stripe secret key and refund webhooks. Payout
hold/release records a status only; no Stripe Connect transfer is made or stopped.
For an unpaid draft, full refund cancels the draft without claiming a refund;
partial refund records the action without canceling or refunding money.

## Languages

The header offers English, Spanish, and Simplified Chinese. The selection is
saved in browser local storage. UI translations are maintained in
`lib/lifemarket/translations.ts`; add all three versions and preserve matching
interpolation placeholders when introducing a key. User-provided content and
legal agreements remain in their original language; English governs the legal
documents.

Guest bookings and addresses remain on the device until synchronized. The
bookings drawer excludes legacy seeded demo bookings and hides orphaned demo or
test-booking notifications without deleting those stored records.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

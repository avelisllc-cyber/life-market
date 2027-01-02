import type { Metadata } from 'next';
import { BrandWordmark } from '../../brand-wordmark';

export const metadata: Metadata = {
  title: 'Terms of Service | LifeCrew',
};

export default function TermsPage() {
  return (
    <article className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <header>
        <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">Legal</p>
        <h1 className="mt-1 text-3xl font-extrabold text-slate-900">Terms of Service</h1>
        <p className="mt-2 text-sm text-slate-500">
          <BrandWordmark /> is a home-services marketplace operated by Avelis LLC (“Avelis”). These terms apply when you use <BrandWordmark />, which is initially launching in Los Angeles neighborhoods and eligible Los Angeles ZIP codes. Avelis may, at its sole discretion and without obligation or guaranteed timeline, expand service availability to additional areas within the State of California in the future. Formal legal counsel review is recommended prior to public launch.
        </p>
      </header>

      <section className="space-y-3 text-sm leading-7 text-slate-700">
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
          <strong>Launch placeholder:</strong> These Terms require final review and approval by
          California counsel before public launch.
        </p>
        <h2 className="text-lg font-bold text-slate-900">Marketplace role</h2>
        <p>
          Avelis, through the <BrandWordmark /> service, provides a marketplace and booking tools for
          customers and independent service professionals (“Pros”). Unless a separate written
          agreement says otherwise, a Pro—not Avelis—provides and is responsible for the contracted
          home service. Avelis does not guarantee a Pro&apos;s availability, work quality, license,
          insurance, or suitability for a particular project.
          A Pro&apos;s worker classification depends on the actual relationship and applicable law;
          using an independent-contractor label does not determine that classification.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Platform commission and Pro payouts</h2>
        <p>
          Platform service fees and Pro commission rates may vary by loyalty tier and may change.
          The applicable booking charges, including any service or protection fees, are shown before
          checkout. Pro commission rates and estimated Pro share are shown where applicable.
          The Pro commission is deducted from the Pro&apos;s service amount and is not added again
          to the customer total. The protection fee is a separate customer charge. The platform fee and protection fee are separate charges for platform services and buyer protection, respectively.
          The estimated Pro share is informational and is not a payment or transfer to a Pro. Stripe
          processing fees and any permitted refund or cancellation adjustments are reported
          separately.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Bookings, prices, and custom quotes</h2>
        <p>
          Customers may book directly at the listed hourly or base price, with the selected service
          duration, add-ons, and any disclosed platform or <BrandWordmark /> protection fees shown in the
          booking breakdown. Before booking, customers may use in-app messages to clarify scope or
          request an optional custom quote. A message or estimate alone does not change the displayed
          total; use the amount and scope recorded in the booking confirmation. Do not start
          additional work or incur parts costs without an approved written in-app agreement.
        </p>

        <h2 className="text-lg font-bold text-slate-900">In-app communication and contact masking</h2>
        <p>
          Keep booking questions, quote discussions, scheduling changes, and service records in <BrandWordmark />.
          The message filter may mask phone numbers, email addresses, and off-platform payment
          handles. Masking is a safety feature, not a guarantee that every attempt to share contact
          details will be detected. Do not send payment outside the payment method presented by <BrandWordmark />.
          Contact masking remains in place until booking confirmation.
        </p>

        <h2 className="text-lg font-bold text-slate-900">
          Stripe Checkout payments and refunds
        </h2>
        <p>
          In Live Mode, customer payments are processed through Stripe Checkout. This version of{' '}
          <BrandWordmark /> does not hold customer funds for delayed release or make Stripe transfers to
          Pros. Any refund must be initiated through Stripe under the cancellation policy; a booking
          status or checklist update alone does not prove a charge, transfer, or refund. Demo Mode
          does not process real payments.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Cancellation policy</h2>
        <p>
          The cancellation window is measured from the start of the booked time slot, Los Angeles
          time (morning 8:00 AM, afternoon 12:00 PM, evening 4:00 PM):
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Customer cancels 24 hours or more before the start:</strong> full refund,
            including service and protection fees.
          </li>
          <li>
            <strong>Customer cancels less than 24 hours before the start:</strong> 25% of the
            booking total is kept as a cancellation fee and the remaining 75% is refunded. The Pro
            receives their share of that fee after commission.
          </li>
          <li>
            <strong>Pro cancels:</strong> the customer receives a full refund, and the cancellation
            is recorded on the Pro&apos;s account.
          </li>
          <li>
            <strong>After the scheduled start, or once either side has confirmed completion:</strong>{' '}
            the booking can no longer be cancelled. No-shows, on-site problems, and custom-quote
            milestones are handled through a dispute case, based on the work completed and the
            agreed scope.
          </li>
        </ul>
        <p>
          Cancelling with the Cancel booking button sends any refund to the original payment method
          through Stripe. Other booking status changes do not refund or collect money.
        </p>

        <h2 className="text-lg font-bold text-slate-900">California licensing and project scope</h2>
        <p>
          California generally requires an active, correctly classified Contractors State License
          Board (CSLB) license for covered contracting work when the total contract price, including
          labor and materials, is $1,000 or more, subject to statutory exemptions and current law.
          HVAC, plumbing, electrical, EV-charger, and other regulated work may require applicable
          licensing regardless of a marketplace badge. The in-app notice is informational and is not
          a legal determination. Customers and Pros are responsible for confirming applicable
          licensing, permits, written scope, and price before work begins.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Records and disputes</h2>
        <p>
          Booking details, messages, photos, checklists, and payment references help document the
          agreed scope and service. For a booking concern, use the customer-support contact shown
          with the applicable booking or payment confirmation when available, or email{' '}
          <a href="mailto:support@avelisllc.com" className="font-semibold text-emerald-800 underline underline-offset-2">
            support@avelisllc.com
          </a>. Keep receipts and do not rely on an in-app status alone as evidence
          of a Stripe charge, refund, or payout.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Governing law, dispute resolution, and arbitration</h2>
        <p>
          These Terms are governed by the laws of the State of California, without regard to conflict-of-law
          rules. Before filing a claim, you agree to email{' '}
          <a href="mailto:support@avelisllc.com" className="font-semibold text-emerald-800 underline underline-offset-2">
            support@avelisllc.com
          </a>{' '}
          and attempt informal resolution for at least 30 days after the written notice of the dispute.
          Either party may bring an individual claim in California small claims court in Los Angeles County,
          and that claim is not subject to arbitration. Any other dispute not resolved informally will be
          resolved by binding individual arbitration seated in Los Angeles County, California, and not in
          court or by jury trial. Class action waiver: you and Avelis agree to bring claims only in an
          individual capacity, and not as a plaintiff or class member in any class, collective, or
          representative action or proceeding.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Limitation of liability and disclaimers</h2>
        <p>
          Avelis LLC is not a party to the service contract between a customer and a Pro, and Avelis does not
          itself perform home services. To the maximum extent permitted by law, Avelis is not liable for the
          acts or omissions of any Pro, the quality, timing, or outcome of any work, or any indirect,
          incidental, consequential, special, or punitive damages. Avelis total liability for claims relating
          to <BrandWordmark /> is limited to the greater of (a) the platform fees you paid to Avelis in the 12 months
          before the claim arose, or (b) $100. <BrandWordmark /> is provided on an &quot;as is&quot; and &quot;as
          available&quot; basis, without warranties beyond those that cannot be disclaimed under applicable law.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Account suspension and termination</h2>
        <p>
          Avelis may warn, restrict, suspend, or terminate an account, remove a listing, or withhold access if
          we reasonably believe a user has: violated these Terms or a booking agreement; bypassed contact
          masking or attempted to share phone numbers, email addresses, or payment handles to move a booking
          off-platform; requested or made off-platform payment for a <BrandWordmark /> booking; provided false,
          altered, or misleading credentials, licenses, insurance, or identity information; engaged in fraud,
          misrepresentation, or harassment; or created a safety or fraud risk for customers, Pros, or others.
          Where lawful and appropriate, we will give notice of the reason and an opportunity to respond, but we
          may act immediately where safety or fraud is involved. Sections on payments, liability, and dispute
          resolution survive termination.
        </p>
      </section>
    </article>
  );
}

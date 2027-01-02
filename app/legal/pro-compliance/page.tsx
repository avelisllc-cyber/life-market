import type { Metadata } from 'next';
import { BrandWordmark } from '../../brand-wordmark';

export const metadata: Metadata = {
  title: 'Pro Compliance: Independent Contractor, CSLB & Marketplace Policy | LifeCrew',
};

export default function ProCompliancePage() {
  return (
    <article className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <header>
        <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">Legal</p>
        <h1 className="mt-1 text-3xl font-extrabold text-slate-900">
          Pro Independent Contractor &amp; Compliance Agreement
        </h1>
        <p className="mt-2 text-sm text-slate-500">
          <BrandWordmark /> is a home-services marketplace operated by Avelis LLC (“Avelis”). This agreement applies to Pros who create a listing or accept work through <BrandWordmark />. <BrandWordmark /> is initially launching in eligible Los Angeles neighborhoods and ZIP codes, and Avelis may expand platform availability to other areas within California at its sole discretion without commitment to a specific timeline. Formal legal counsel review is recommended prior to public launch.
        </p>
      </header>

      <section className="space-y-3 text-sm leading-7 text-slate-700">
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
          <strong>Launch placeholder:</strong> This policy requires final review and approval by
          California counsel before public launch.
        </p>
        <h2 className="text-lg font-bold text-slate-900">Independent service providers</h2>
        <p>
          Pros offer services as independent businesses only when that classification is supported
          by the actual relationship and applicable law. California&apos;s default ABC test treats a
          worker as an employee unless the hiring entity establishes all three elements: the worker
          is free from the hiring entity&apos;s control in contract and in fact; the work is outside
          the usual course of the hiring entity&apos;s business; and the worker is customarily
          engaged in an independently established trade of the same nature. See the{' '}
          <a
            href="https://www.labor.ca.gov/employmentstatus/abctest/"
            className="font-semibold text-emerald-800 underline underline-offset-2"
          >
            California Labor Commissioner&apos;s ABC test guidance
          </a>
          . Statutory exemptions may apply, but an exemption does not by itself guarantee
          independent-contractor status; another legal test may apply. A Pro label, contract term,
          or business registration alone does not determine status.
        </p>
        <p>
          Pros are responsible for deciding whether to accept a request, performing the work,
          confirming the agreed scope and price, supplying required tools and materials, and meeting
          tax, licensing, permit, and other legal duties. Avelis must assess each work arrangement
          based on the actual facts and comply with applicable worker protections and obligations.
          This policy is not a classification determination. California counsel should review both
          the platform&apos;s actual operating practices and each relevant work arrangement before
          launch.
        </p>

        <h2 className="text-lg font-bold text-slate-900">California CSLB licensing</h2>
        <p>
          A Pro must hold and maintain the active California Contractors State License Board license
          and classification required for the work they advertise or accept. California generally
          requires a CSLB license when a covered project&apos;s total contract price, including labor
          and materials, is $1,000 or more, subject to statutory exemptions and current law.
          HVAC, plumbing, electrical, EV-charger installation, and other regulated work may also
          require a license based on the trade and scope. Pros must enter accurate license
          information, use it only for work within the license classification, and comply with
          applicable permit and contract requirements. <BrandWordmark />&apos;s $1,000 notice is a prompt
          to verify compliance, not a legal determination or substitute for CSLB guidance.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Insurance and accurate verification details</h2>
        <p>
          Pros must maintain active general liability insurance appropriate to the services they
          offer, provide truthful information, and promptly update expired, changed, or suspended
          credentials. A submitted confirmation or marketplace badge does not necessarily mean an
          insurer or government agency independently verified every detail. <BrandWordmark /> may request
          supporting proof, restrict a listing, or suspend access while a credential or safety
          concern is reviewed.
        </p>
        <p>
          Background-check status is shown as reported and is limited to the recorded status and
          date; <BrandWordmark /> does not display raw reports on Pro profiles. If no completed check is
          documented, the profile states: “Background check status: Not documented yet. Verification
          status is shown as reported.” When a completion status is recorded, the profile states:
          “Background check status: Completed (status recorded). Does not guarantee future conduct or
          job outcome.” A recorded status does not guarantee future conduct or a job outcome.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Mandatory Live Camera Photo Verification</h2>
        <p>
          Every applicant must capture a live photo using the device camera at the final step of Pro
          registration. Pre-saved gallery uploads or file uploads cannot be used for this verification
          photo. The image must accurately depict the person registering; submitting another
          person&apos;s image, an altered image, or a misleading image is prohibited. Pending photos
          and identity documents are submitted for authorized identity review with the applicant&apos;s
          consent. If the application is approved, the live photo becomes the Pro&apos;s public
          profile photo. See the Privacy Policy for storage, access, and deletion details.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Bronze, Silver, and Gold Pro Trust Badges</h2>
        <p>
          Bronze, Silver, and Gold Pro Trust Badges are earned deterministically from completed
          bookings, customer ratings, low cancellation rates, and verified CSLB/insurance
          credentials. The current thresholds are:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Bronze: at least 5 completed bookings, an average rating of at least 4.3, at least 2 reviews, and a cancellation rate of 15% or less.</li>
          <li>Silver: at least 25 completed bookings, an average rating of at least 4.6, at least 10 reviews, and a cancellation rate of 8% or less.</li>
          <li>Gold: at least 75 completed bookings, an average rating of at least 4.8, at least 25 reviews, and a cancellation rate of 3% or less.</li>
        </ul>
        <p>
          Every badge also requires an approved Pro profile and the required insurance confirmation;
          Pros in CSLB-regulated categories must have a verified applicable license. Cancellation
          rate is cancelled bookings divided by completed and cancelled bookings. Badge status may
          change as bookings, reviews, or verification records change. A badge describes platform
          records and verification status only; it is not an endorsement, warranty, promise of
          workmanship, guarantee of work or availability, or guarantee that a Pro is free from
          complaints. Trust badges are separate from Pro Loyalty commission tiers.
        </p>
        <p>
          Gold Pro is the highest badge tier. Maintaining required licenses and insurance is the
          Pro&apos;s responsibility.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Commission and 24-hour cancellation rules</h2>
        <p>
          Pro commission rates may vary by loyalty tier and may change. The applicable rate and
          estimated Pro share are disclosed where available before accepting work.
          Commission is deducted from the Pro&apos;s service amount; the customer&apos;s protection
          fee is separate.
          Customer cancellations made 24 hours or more before the scheduled start are refunded in
          full. Later cancellations keep 25% of the booking total, and the Pro receives their share
          of that fee after commission. If a Pro cancels, the customer is refunded in full and the
          cancellation counts on the Pro&apos;s record. Bookings cannot be cancelled after the
          scheduled start.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Quotes, bookings, and in-app communications</h2>
        <p>
          Standard bookings use the listed rate or base price and selected add-ons. Use in-app
          messages to clarify scope, timing, or request a custom quote before accepting work. The
          booking confirmation must reflect the agreed scope and amount; do not begin out-of-scope
          work or purchase additional materials without a written in-app agreement. Phone numbers,
          email addresses, and off-platform payment handles may be automatically masked. Keep
          customer communication, quote changes, scheduling, completion checklists, and payment
          discussions in <BrandWordmark />. Follow the Terms of Service and cancellation policy presented
          to customers at booking.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Platform status and payment records</h2>
        <p>
          In Live Mode, customer payments are processed through Stripe Checkout. This version of{' '}
          <BrandWordmark /> does not hold customer funds for delayed release or make Stripe transfers to
          Pros. Demo Mode does not process real payments. A checklist or payment-status label does
          not itself prove a charge, transfer, or refund. Pros must rely on applicable Stripe and
          booking records for payment status and must not request off-platform payment for a <BrandWordmark /> booking.
          Pro payout arrangements must be stated separately and accurately before
          work is accepted.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Indemnification</h2>
        <p>
          The Pro agrees to defend, indemnify, and hold harmless Avelis LLC and its officers, employees, and
          agents from claims, losses, damages, fines, and reasonable attorneys&apos; fees arising from the
          Pro&apos;s acts or omissions in offering or performing services, including: property damage or
          personal injury; work performed without a required CSLB license or without required insurance; and
          any false or misleading license, insurance, verification, or identity information provided by the Pro.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Governing law, arbitration, and account termination</h2>
        <p>
          This agreement is governed by California law and is aligned with the Terms of Service, including the
          Los Angeles County small claims exception, the 30-day informal resolution process at
          support@avelisllc.com, binding individual arbitration seated in Los Angeles County, and the class
          action waiver. Avelis may suspend or terminate a Pro account for the reasons described in the Terms of
          Service, including bypassing contact masking, requesting off-platform payment, providing false
          credentials, or creating a fraud or safety risk.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Background check notice (if applicable)</h2>
        <p>
          <BrandWordmark /> does not currently obtain third-party background checks through a consumer reporting
          agency. If that changes, Avelis will provide a separate written disclosure and obtain separate written
          authorization before requesting any consumer report or investigative consumer report, as required by
          the federal Fair Credit Reporting Act (FCRA) and the California Investigative Consumer Reporting
          Agencies Act (ICRAA). That notice will be separate from this agreement and will describe the process,
          your rights, and how to dispute inaccurate information.
        </p>
      </section>
    </article>
  );
}

import type { Metadata } from 'next';
import { BrandWordmark } from '../../brand-wordmark';

export const metadata: Metadata = {
  title: 'Privacy Policy & CCPA Notice | LifeCrew',
};

export default function PrivacyPage() {
  return (
    <article className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <header>
        <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">Legal</p>
        <h1 className="mt-1 text-3xl font-extrabold text-slate-900">Privacy Policy &amp; CCPA Notice</h1>
        <p className="mt-2 text-sm text-slate-500">
          <BrandWordmark /> is a home-services marketplace operated by Avelis LLC (“Avelis”), initially serving Los Angeles neighborhoods and eligible Los Angeles ZIP codes, with potential phased expansion to other areas of California at Avelis&apos;s sole discretion. This notice explains how Avelis handles information in Demo and Live Modes. Formal legal counsel review is recommended prior to public launch.
        </p>
      </header>

      <section className="space-y-3 text-sm leading-7 text-slate-700">
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
          <strong>Launch placeholder:</strong> This policy requires final review and approval by
          California counsel before public launch.
        </p>
        <h2 className="text-lg font-bold text-slate-900">Information and purposes</h2>
        <p>
          <BrandWordmark /> may process account identifiers and contact details, Pro business and license
          information, service ZIP codes and addresses, booking and payment references, messages,
          ratings and reviews, checklist and service-proof records, and photos users choose to
          provide. We use this information to create accounts, match customers with Pros, arrange and
          document services, process or reconcile payments, prevent misuse, resolve disputes, and
          provide support.
        </p>
        <p>
          When you reserve a time slot, we may store a one-way code derived from your internet
          (IP) address with that booking. We use it only to stop people from blocking Pro calendars
          with unpaid reservations.
        </p>
        <p>
          A review you write is shown publicly with your first name, rating, text, and month.
          Your last name, email address, address, and booking details are not shown with it.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Pro identity verification</h2>
        <p>
          Pro registration requires a photo captured live through the device camera at the final
          registration step. Gallery or pre-saved uploads are not accepted for this verification
          photo, and the image must accurately depict the person registering. Applicants also submit
          a driver&apos;s license (front and back) or passport image. With the applicant&apos;s consent,
          authorized administrators review these images to assess identity. <BrandWordmark /> does not
          represent that it performs facial recognition or independently verifies government records.
        </p>
        <p>
          In Live Mode, images are stored in private Supabase Storage and their paths are recorded
          with the application for authorized review. If an application is approved, a copy of the
          live photo is published as the Pro&apos;s public profile photo; identity documents remain
          private. In Demo Mode, the application and photo may
          be stored in this browser; clear site data to remove local records. Contact us to request
          deletion, subject to applicable retention requirements and exceptions.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Service providers and payment data</h2>
        <p>
          Live Mode relies on Supabase for account, database, and photo storage services and Stripe
          Checkout for payment processing. Stripe collects payment details through its Checkout
          experience; <BrandWordmark /> receives transaction references and booking-related information,
          not a copy of the full card number. We share only information needed to operate the service
          with relevant Pros and service providers. Demo Mode stores prototype records in browser
          localStorage and processes no real payment.
        </p>
        <p>
          In Live Mode, customer payments are processed through Stripe Checkout. This version of{' '}
          <BrandWordmark /> does not hold funds for delayed release or make Stripe transfers to Pros.
          Refunds, when applicable, must be processed through Stripe under the booking and
          cancellation terms. <BrandWordmark /> does not store full payment-card information.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Messages, masking, and service records</h2>
        <p>
          In-app messages may be checked for phone numbers, email addresses, and off-platform payment
          handles and may be masked before they are saved or displayed. Messages, booking details,
          reviews, checklists, and service photos may be retained to operate the marketplace, support
          safety, investigate disputes, and meet legal or accounting obligations.
        </p>

        <h2 className="text-lg font-bold text-slate-900">California Privacy Rights (CCPA/CPRA)</h2>
        <p>
          Subject to applicable law and exceptions, California residents may request to know or
          access personal information, correct inaccurate information, delete eligible information,
          and receive information about how it is collected, used, retained, and disclosed. Submit
          requests to privacy@avelisllc.com. You may use an authorized
          agent where permitted; we may take reasonable steps to verify your identity and the
          agent&apos;s authority. We will respond within applicable statutory timeframes and will
          not discriminate against you for exercising a privacy right.
        </p>
        <h2 id="privacy-choices" className="text-lg font-bold text-slate-900">
          Do Not Sell or Share My Personal Information
        </h2>
        <p>
          To request that we not sell or share your personal information, email{' '}
          <a href="mailto:privacy@avelisllc.com?subject=Do%20Not%20Sell%20or%20Share%20My%20Personal%20Information" className="font-semibold text-emerald-800 underline underline-offset-2">
            privacy@avelisllc.com
          </a>{' '}
          with your request. Please do not include identity documents or other sensitive information
          in your initial email. We will explain any information needed to process it. California
          residents may also request limits on eligible uses of sensitive personal information.
          Avelis should confirm its actual data practices and implement any additional required
          opt-out mechanisms before launch.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Retention and deletion requests</h2>
        <p>
          We keep account and profile information while an account is active and retain booking,
          message, safety, and payment records only as reasonably needed to provide the service,
          resolve disputes, prevent fraud, and satisfy legal, tax, or accounting duties. When those
          purposes end, information is deleted or de-identified, subject to lawful retention
          exceptions. No fixed retention period is configured for every data type in this MVP; the
          applicable schedule should be confirmed before public launch.
        </p>
        <p>
          To request access, correction, or deletion, email{' '}
          <a
            href="mailto:privacy@avelisllc.com"
            className="font-semibold text-emerald-800 underline underline-offset-2"
          >
            privacy@avelisllc.com
          </a>. We will verify the request before acting. Verified
          deletion requests are subject to applicable legal exceptions. In Demo Mode, clear this
          site&apos;s browser data to remove locally stored profile photos and application records.
        </p>

        <h2 className="text-lg font-bold text-slate-900">Preliminary Retention Schedule</h2>
        <p>
          Preliminary and subject to counsel review before launch:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Account and profile:</strong> deleted or de-identified within 30 days after a verified
            deletion request, subject to applicable legal exceptions.
          </li>
          <li>
            <strong>Pro verification photos and IDs:</strong> retained only as needed for review and fraud
            prevention.
          </li>
          <li>
            <strong>Booking, message, and payment records:</strong> retained for up to 7 years for tax,
            accounting, and dispute purposes.
          </li>
        </ul>

        <h2 className="text-lg font-bold text-slate-900">Security</h2>
        <p>
          We use access controls and storage policies intended to protect information, including
          restricting pending verification photos to their owner and authorized administrators. No
          internet service can guarantee absolute security. Report suspected account or privacy
          issues using the privacy contact above.
        </p>
      </section>
    </article>
  );
}

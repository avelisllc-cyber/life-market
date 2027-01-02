import type { TranslationKey } from './translations';

export type HelpAudience = 'customers' | 'pros';
export type HelpCategory = 'booking' | 'payments' | 'verification' | 'support';

export const HELP_CATEGORIES: { id: HelpCategory; title: TranslationKey }[] = [
  { id: 'booking', title: 'Booking & Scheduling' },
  { id: 'payments', title: 'Stripe Payments & Protection' },
  { id: 'verification', title: 'Pro Verification & Badges' },
  { id: 'support', title: 'Disputes & Support' },
];

type HelpFaq = {
  category: HelpCategory;
  audience: readonly HelpAudience[];
  question: TranslationKey;
  answer: TranslationKey;
};

const HELP_FAQS: HelpFaq[] = [
  {
    category: 'booking', audience: ['customers'],
    question: 'How do I book a Pro in Los Angeles?',
    answer: 'Choose a service and Los Angeles ZIP code, compare Pros, then select a time and review the total before booking.',
  },
  {
    category: 'booking', audience: ['pros'],
    question: 'How do Pros manage availability?',
    answer: 'Use the Pro Dashboard to manage working days and blocked dates. Check each booking for its requested time and status.',
  },
  {
    category: 'booking', audience: ['customers', 'pros'],
    question: 'How do I change or cancel a booking?',
    answer: 'To cancel, open My Bookings and press Cancel booking before the appointment starts. It is free 24 hours or more before the start; after that 25% of the total is kept. To change details, use in-app messages.',
  },
  {
    category: 'payments', audience: ['customers', 'pros'],
    question: 'How are payments handled?',
    answer: 'In live mode, Stripe Checkout processes customer payments. Preview bookings do not charge a card. A booking status alone does not confirm a payment or refund.',
  },
  {
    category: 'payments', audience: ['customers', 'pros'],
    question: 'How are refunds and Pro payouts handled?',
    answer: 'Refunds must be processed through Stripe under the cancellation policy. Pro payout estimates are informational; this version does not automatically transfer payments to Pros.',
  },
  {
    category: 'payments', audience: ['pros'],
    question: 'What commission rates apply to Pros?',
    answer: 'The default loyalty-tier rates are Bronze 18%, Silver 16%, and Gold 15% of labor. Rates can change; check the applicable rate before accepting work. Loyalty tiers are separate from trust badges.',
  },
  {
    category: 'verification', audience: ['customers', 'pros'],
    question: 'What do Pro trust badges mean?',
    answer: 'Bronze, Silver, and Gold Pro are earned trust badges; Gold Pro is the highest. They reflect platform records such as completed work, reviews, cancellations, and verification, not a guarantee of work.',
  },
  {
    category: 'verification', audience: ['customers', 'pros'],
    question: 'How is a Pro verified?',
    answer: 'Pro applications include identity documents and a live photo for authorized review. Check displayed insurance and CSLB information, and independently verify any license required for the work.',
  },
  {
    category: 'support', audience: ['customers', 'pros'],
    question: 'How do I get help with a booking or dispute?',
    answer: 'Use the Contact Support button below to email our team. Include your booking code and a short description, but do not send payment card details.',
  },
  {
    category: 'support', audience: ['customers', 'pros'],
    question: 'What should I keep for a dispute?',
    answer: 'Keep your booking confirmation, in-app messages, photos, and payment receipts. Support can review the details; a status change alone does not issue a refund.',
  },
];

export function filterHelpFaqs(
  audience: HelpAudience,
  query: string,
  translate: (key: TranslationKey) => string,
): HelpFaq[] {
  const search = query.trim().toLocaleLowerCase();
  return HELP_FAQS.filter((faq) => {
    if (!faq.audience.includes(audience)) return false;
    if (!search) return true;
    const category = HELP_CATEGORIES.find((item) => item.id === faq.category);
    return [faq.question, faq.answer, ...(category ? [category.title] : [])]
      .some((key) => translate(key).toLocaleLowerCase().includes(search));
  });
}

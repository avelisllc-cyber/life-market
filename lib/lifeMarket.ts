import { getPlatformCommissionRate } from '@/lib/payout';

export type LoyaltyTier = 'Bronze Pro' | 'Silver Pro' | 'Gold Pro';

export interface LoyaltyInfo {
  tier: LoyaltyTier;
  completedJobs: number;
  activeMonths: number;
  platformFeeRate: number;
  visibility: string;
  freeListings: number;
}

export type ProBadgeTier = 'gold' | 'silver' | 'bronze' | 'none';

export interface ProBadgeInput {
  completedBookings: number;
  cancelledBookings: number;
  totalBookings: number;
  averageRating: number;
  reviewCount: number;
  profileVerified: boolean;
  insuranceVerified: boolean;
  cslbRequired: boolean;
  cslbVerified: boolean;
  currentBadge?: ProBadgeTier;
}

export interface ProBadgeResult {
  badge: ProBadgeTier;
  trustScore: number;
  completedBookings: number;
  cancelledBookings: number;
  issueRate: number;
  averageRating: number;
  reviewCount: number;
  nextTier: Exclude<ProBadgeTier, 'none'> | null;
  progressPercent: number;
  bookingsNeeded: number;
  reviewsNeeded: number;
  ratingNeeded: number;
  issueRateLimit: number | null;
  verificationNeeded: string[];
  progressText: string;
}

const PRO_BADGE_REQUIREMENTS: Record<
  Exclude<ProBadgeTier, 'none'>,
  { completedBookings: number; averageRating: number; maxIssueRate: number; reviews: number }
> = {
  bronze: { completedBookings: 5, averageRating: 4.3, maxIssueRate: 0.15, reviews: 2 },
  silver: { completedBookings: 25, averageRating: 4.6, maxIssueRate: 0.08, reviews: 10 },
  gold: { completedBookings: 75, averageRating: 4.8, maxIssueRate: 0.03, reviews: 25 },
};

function boundedNumber(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function fiveStarReviewsNeeded(
  averageRating: number,
  reviewCount: number,
  targetRating: number
): number {
  if (averageRating >= targetRating) return 0;
  const denominator = 5 - targetRating;
  if (denominator <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(
    0,
    Math.ceil((reviewCount * (targetRating - averageRating)) / denominator)
  );
}

export function calculateProBadge(input: ProBadgeInput): ProBadgeResult {
  const completedBookings = Math.floor(boundedNumber(input.completedBookings, 0, 1_000_000));
  const cancelledBookings = Math.floor(boundedNumber(input.cancelledBookings, 0, 1_000_000));
  const totalBookings = Math.max(
    completedBookings + cancelledBookings,
    Math.floor(boundedNumber(input.totalBookings, 0, 1_000_000))
  );
  const averageRating = boundedNumber(input.averageRating, 0, 5);
  const reviewCount = Math.floor(boundedNumber(input.reviewCount, 0, 1_000_000));
  const issueRate = totalBookings === 0 ? 0 : cancelledBookings / totalBookings;
  const verified = input.profileVerified &&
    input.insuranceVerified &&
    (!input.cslbRequired || input.cslbVerified);

  const trustScore = Math.round(
    (Math.min(completedBookings / 75, 1) * 30) +
    ((averageRating / 5) * 25) +
    (Math.max(0, 1 - issueRate / 0.2) * 20) +
    (input.profileVerified && input.insuranceVerified ? 15 : 0) +
    (!input.cslbRequired || input.cslbVerified ? 5 : 0) +
    (Math.min(reviewCount / 25, 1) * 5)
  );

  const meetsTier = (tier: Exclude<ProBadgeTier, 'none'>) => {
    const requirement = PRO_BADGE_REQUIREMENTS[tier];
    return completedBookings >= requirement.completedBookings &&
      averageRating >= requirement.averageRating &&
      reviewCount >= requirement.reviews &&
      issueRate <= requirement.maxIssueRate &&
      verified;
  };
  const calculatedBadge: ProBadgeTier = meetsTier('gold')
    ? 'gold'
    : meetsTier('silver')
      ? 'silver'
      : meetsTier('bronze')
        ? 'bronze'
        : 'none';
  const badge = input.currentBadge ?? calculatedBadge;
  const nextTier: Exclude<ProBadgeTier, 'none'> | null =
    badge === 'none' ? 'bronze' : badge === 'bronze' ? 'silver' : badge === 'silver' ? 'gold' : null;

  if (!nextTier) {
    return {
      badge,
      trustScore,
      completedBookings,
      cancelledBookings,
      issueRate,
      averageRating,
      reviewCount,
      nextTier: null,
      progressPercent: 100,
      bookingsNeeded: 0,
      reviewsNeeded: 0,
      ratingNeeded: 0,
      issueRateLimit: null,
      verificationNeeded: [],
      progressText: 'Top Tier Reached — Gold Pro. Keep your service quality and verification current.',
    };
  }

  const requirement = PRO_BADGE_REQUIREMENTS[nextTier];
  const issueRateBookingsNeeded = issueRate <= requirement.maxIssueRate
    ? 0
    : Math.max(
        0,
        Math.ceil(cancelledBookings / requirement.maxIssueRate - totalBookings)
      );
  const bookingsNeeded = Math.max(
    0,
    requirement.completedBookings - completedBookings,
    issueRateBookingsNeeded
  );
  const ratingReviewsNeeded = fiveStarReviewsNeeded(
    averageRating,
    reviewCount,
    requirement.averageRating
  );
  const reviewsNeeded = Math.max(
    Math.max(0, requirement.reviews - reviewCount),
    ratingReviewsNeeded
  );
  const verificationNeeded = [
    !input.profileVerified ? 'Pro profile approval' : '',
    !input.insuranceVerified ? 'insurance verification' : '',
    input.cslbRequired && !input.cslbVerified ? 'CSLB verification' : '',
  ].filter(Boolean);
  const cslbNeededForTier = input.cslbRequired ? 1 : 0;
  const verificationSteps = 2 + cslbNeededForTier;
  const verificationStepsComplete = Number(input.profileVerified) +
    Number(input.insuranceVerified) +
    (input.cslbRequired ? Number(input.cslbVerified) : 0);
  const issueProgress = issueRate <= requirement.maxIssueRate
    ? 1
    : boundedNumber(
        (0.2 - issueRate) / (0.2 - requirement.maxIssueRate),
        0,
        1
      );
  const progressPercent = Math.min(99, Math.round(100 * (
    Math.min(completedBookings / requirement.completedBookings, 1) +
    Math.min(averageRating / requirement.averageRating, 1) +
    Math.min(reviewCount / requirement.reviews, 1) +
    issueProgress +
    verificationStepsComplete / verificationSteps
  ) / 5));
  const ratingText = averageRating >= requirement.averageRating
    ? `rating met (${averageRating.toFixed(1)})`
    : `${requirement.averageRating.toFixed(1)} average rating needed (currently ${averageRating.toFixed(2)}; +${(requirement.averageRating - averageRating).toFixed(2)})`;
  const bookingText = bookingsNeeded > 0
    ? `${bookingsNeeded} more completed booking${bookingsNeeded === 1 ? '' : 's'}`
    : 'completed bookings met';
  const reviewText = reviewsNeeded > 0
    ? `${reviewsNeeded} more five-star review${reviewsNeeded === 1 ? '' : 's'}`
    : 'review count met';
  const issueText = issueRate <= requirement.maxIssueRate
    ? 'cancellation rate met'
    : `cancellation rate must be ${Math.round(requirement.maxIssueRate * 100)}% or lower`;
  const verificationText = verificationNeeded.length > 0
    ? `Complete ${verificationNeeded.join(' and ')}`
    : 'verification met';

  return {
    badge,
    trustScore,
    completedBookings,
    cancelledBookings,
    issueRate,
    averageRating,
    reviewCount,
    nextTier,
    progressPercent,
    bookingsNeeded,
    reviewsNeeded,
    ratingNeeded: Number(Math.max(0, requirement.averageRating - averageRating).toFixed(2)),
    issueRateLimit: requirement.maxIssueRate,
    verificationNeeded,
    progressText: `${nextTier[0].toUpperCase()}${nextTier.slice(1)}: ${bookingText}; ${ratingText}; ${reviewText}; ${issueText}; ${verificationText}.`,
  };
}

export interface ChecklistItem {
  id: string;
  label: string;
  completed: boolean;
}

export interface ImageAttachment {
  id: string;
  dataUrl: string;
  fileName: string;
  mimeType: string;
  /** Set once the photo is in private storage. `dataUrl` is then empty. */
  path?: string;
}

export interface ChatMessage {
  id: string;
  sender: 'customer' | 'pro';
  text: string;
  attachments: ImageAttachment[];
  createdAt: string;
  hasMaskedContact?: boolean;
}

export interface ProofPhoto {
  dataUrl: string;
  caption: string;
  updatedAt: string;
  /** Optional storage bucket path or full URL, used when dataUrl is unavailable. */
  path?: string;
  url?: string;
  /** The account that uploaded a stored proof. Only it may caption or remove it. */
  uploadedBy?: string;
}

export interface ServiceProof {
  before?: ProofPhoto;
  after?: ProofPhoto;
}

export interface PortfolioItem {
  id: string;
  imageDataUrl: string;
  caption: string;
  /** Set for a photo in private storage. `imageDataUrl` is then empty. */
  path?: string;
}

export interface ProviderProfile {
  portfolio?: PortfolioItem[];
}

export type PaymentStatus =
  | 'pending'
  | 'test_completed'
  | 'paid'
  | 'captured'
  | 'authorization_held'
  | 'pending_customer_sign_off'
  | 'released_to_pro'
  | 'refunded';

export interface CustomerReviewData {
  id: string;
  providerId: string;
  bookingCode: string;
  name: string;
  rating: number;
  date: string;
  service: string;
  text: string;
}

export interface SavedAddressData {
  id: string;
  label: string;
  street: string;
  city: string;
  zip: string;
  isDefault: boolean;
}

export interface LifeMarketNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  readAt?: string;
}

export const PRE_SERVICE_CHECKLIST = [
  'Verify work scope & ZIP access',
  'Confirm CSLB / insurance coverage',
  'Document pre-work condition',
] as const;

export const POST_SERVICE_CHECKLIST = [
  'Test equipment / fixture operation',
  'Clean work area & remove debris',
  'Share completion summary in chat',
] as const;

export function createPreServiceChecklist(): ChecklistItem[] {
  return PRE_SERVICE_CHECKLIST.map((label, index) => ({
    id: `pre-${index}`,
    label,
    completed: false,
  }));
}

export function createPostServiceChecklist(): ChecklistItem[] {
  return POST_SERVICE_CHECKLIST.map((label, index) => ({
    id: `post-${index}`,
    label,
    completed: false,
  }));
}

export function checklistProgress(items: ChecklistItem[]): {
  completed: number;
  total: number;
  percent: number;
} {
  const completed = items.filter((item) => item.completed).length;
  const total = items.length;
  return {
    completed,
    total,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
  };
}

export function maskContactDetails(value: string): {
  value: string;
  wasFiltered: boolean;
} {
  const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
  const phonePattern =
    /(?:\+?1[\s.-]*)?(?:\(?\d{3}\)?[\s.-]*)\d{3}[\s.-]*\d{4}\b/g;
  const paymentLinkPattern =
    /\b(?:https?:\/\/)?(?:www\.)?(?:venmo\.com|paypal\.me|cash\.app|cashapp\.com|zellepay\.com)\/\S*/gi;
  const paymentPlatformPattern = /\b(?:venmo|zelle|cash\s*app|cashapp|paypal)\b/gi;
  const handlePattern = /(^|[^a-z0-9._%+-])@[a-z0-9][a-z0-9._-]{1,}/gi;
  const cashTagPattern = /(^|[^a-z0-9_])\$[a-z][a-z0-9_]{2,}/gi;
  const withHiddenEmail = value.replace(
    emailPattern,
    '[email hidden - stay inside LifeCrew]'
  );
  const withHiddenPhone = withHiddenEmail.replace(
    phonePattern,
    '[phone hidden - stay inside LifeCrew]'
  );
  const withHiddenPaymentLinks = withHiddenPhone.replace(
    paymentLinkPattern,
    '[off-platform payment link hidden - stay inside LifeCrew]'
  );
  const withHiddenPlatforms = withHiddenPaymentLinks.replace(
    paymentPlatformPattern,
    '[off-platform payment service hidden - stay inside LifeCrew]'
  );
  const withHiddenHandles = withHiddenPlatforms
    .replace(handlePattern, '$1[off-platform handle hidden - stay inside LifeCrew]')
    .replace(cashTagPattern, '$1[off-platform handle hidden - stay inside LifeCrew]');
  const masked = withHiddenHandles;
  return { value: masked, wasFiltered: masked !== value };
}

export function loyaltyForProvider(providerId: string, tierOverride?: LoyaltyTier): LoyaltyInfo {
  const hash = [...providerId].reduce(
    (sum, character) => sum + character.charCodeAt(0),
    0
  );
  const completedJobs = 18 + (hash % 355);
  const activeMonths = 3 + (hash % 61);

  let tier: LoyaltyTier = 'Bronze Pro';
  if (completedJobs >= 150 && activeMonths >= 24) tier = 'Gold Pro';
  else if (completedJobs >= 50 && activeMonths >= 12) tier = 'Silver Pro';
  tier = tierOverride ?? tier;

  const config: Record<
    LoyaltyTier,
    { fee: number; visibility: string; freeListings: number }
  > = {
    'Bronze Pro': {
      fee: getPlatformCommissionRate('Bronze'),
      visibility: 'Standard category & ZIP visibility',
      freeListings: 1,
    },
    'Silver Pro': {
      fee: getPlatformCommissionRate('Silver'),
      visibility: 'Enhanced ZIP/category visibility',
      freeListings: 2,
    },
    'Gold Pro': {
      fee: getPlatformCommissionRate('Gold'),
      visibility: 'Priority ZIP/category placement',
      freeListings: 3,
    },
  };

  return {
    tier,
    completedJobs,
    activeMonths,
    platformFeeRate: config[tier].fee,
    visibility: config[tier].visibility,
    freeListings: config[tier].freeListings,
  };
}

export function cslbComplianceNotice(
  categoryId: string,
  totalAmount: number,
  cslbLicenseNumber?: string | null
): { requiresNotice: boolean; text: string } {
  const regulatedCategory =
    categoryId === 'hvac' ||
    categoryId === 'plumbing' ||
    categoryId === 'electrical';
  const requiresNotice = totalAmount >= 1000;

  if (!requiresNotice) {
    return {
      requiresNotice: false,
      text: '',
    };
  }

  return {
    requiresNotice: true,
    text: `${regulatedCategory ? 'CA CSLB-regulated trade. ' : ''}CA CSLB Compliance Notice: Work totaling $1,000 or more requires CSLB license verification and a clear written scope and price before licensed work or contracting.${
      cslbLicenseNumber ? ` Active license: ${cslbLicenseNumber}.` : ''
    }`,
  };
}

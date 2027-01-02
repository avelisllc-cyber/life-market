"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase/client";
import {
  calculateCheckoutAmounts,
  calculateEstimatedNet,
  commissionTierKey,
} from "@/lib/payout";
import {
  CATEGORY_ADD_ONS,
  normalizeCategory,
  type AddOn,
  type CategoryId,
} from "@/lib/lifemarket/add-ons";
import { useCommissionRates } from "./use-commission-rates";
import DiscoveryForm from "./discovery-form";
import ProLeadsPanel from "./pro-leads-panel";
import { getLeadCopy } from "@/lib/lifemarket/lead-copy";
import { LEGAL_VERSION } from "@/lib/lifemarket/legal";
import { forPro, PRO_BOOKING_COLUMNS } from "@/lib/lifemarket/pro-bookings";
import { useLanguage } from "./language-provider";
import { BrandText } from "./brand-wordmark";
import { translateKnown } from "@/lib/lifemarket/translations";
import {
  clearResolvedBookingConflicts,
  findNotificationBooking,
  isOwnPendingPaymentBooking,
  isResolvedBookingConflict,
  isCustomerBooking,
  isLegacyDemoBooking,
  SLOT_CONFLICT_MESSAGE,
  visibleBookingNotifications,
  filterProofNotifications,
  isProofNotification,
  removeProofNotificationsFromStorage,
} from "@/lib/lifemarket/booking-display";
import { readOwnPortfolio, saveOwnPortfolio } from "@/lib/device-data";
import {
  isDisplayablePro,
  loadApprovedMarketplacePros,
  normalizeEarnedProBadge,
} from "@/lib/lifemarket/pro-display";
import { backgroundCheckDisclosure } from "@/lib/lifemarket/background-check";
import type { BackgroundCheckStatus } from "@/types/lifemarket";
import {
  bookingRestriction,
  loadPlatformSettings,
} from "@/lib/lifemarket/platform-settings";
import {
  checkoutConfigState,
  runCheckoutOnce,
  scheduleCheckoutConfig,
  syncCheckoutSession,
} from "@/lib/lifemarket/checkout";
import {
  type ChatMessage,
  type ChecklistItem,
  type CustomerReviewData,
  type ImageAttachment,
  type LifeMarketNotification,
  type PaymentStatus,
  type PortfolioItem,
  type ProBadgeResult,
  type ProBadgeTier,
  type SavedAddressData,
  type ServiceProof,
  calculateProBadge,
  checklistProgress,
  createPostServiceChecklist,
  createPreServiceChecklist,
  cslbComplianceNotice,
  loyaltyForProvider,
  maskContactDetails,
} from "@/lib/lifeMarket";
import {
  BeforeAfterProofGallery,
  ImageLightbox,
  ImagePicker,
  MessageBubbles,
  PrivatePhoto,
  MessageComposer,
} from "./media-ui";
import {
  PORTFOLIO_PHOTO_BUCKET,
  normalizePortfolio,
} from "@/lib/lifemarket/photo-storage";
import {
  loadBookings,
  loadProAvailability,
  loadCustomerReviews,
  loadPublicReviews,
  type PublicReview,
  loadNotifications,
  loadSavedAddresses,
  deleteRemoteReadNotifications,
  deleteRemoteSavedAddress,
  markRemoteNotificationRead,
  markRemoteNotificationsRead,
  readLocalBookings,
  saveBooking,
  saveChecklists,
  saveCustomerReview,
  saveSavedAddress,
  saveNotification,
  scopeLocalBookingsToUser,
  setRemoteDefaultSavedAddress,
  sendMessage,
  subscribeToBookingMessages,
  syncLocalCustomerData,
  writeLocalBookings,
  fetchBookingProofSignedUrls,
  normalizeStoragePath,
  toLocalRow,
  uploadBookingProof,
  removeBookingProof,
  saveProofCaption,
  withoutPhotoText,
  type BookingData,
  type DataServiceResult,
} from "@/lib/dataService";
import {
  CHECKLIST_REJECTED_EVENT,
  checklistSequence,
  queueOldChecklistMarks,
  recordChecklistMark,
  withPendingChecklists,
  type ChecklistRejection,
} from "@/lib/lifemarket/checklist-sync";
import {
  LA_AREA_MESSAGE,
  LA_NEIGHBORHOODS,
  isValidLosAngelesZip,
  neighborhoodById,
  neighborhoodForZip,
  providerMatchesLosAngelesArea,
} from "@/lib/lifemarket/la-area";
import SupabaseAccount from "./supabase-account";
import CancelBooking, { type CancellationResult } from "./cancel-booking";
import { serviceDateReached } from "@/lib/lifemarket/cancellation";
import AvailabilityCalendar from "./availability-calendar";
import ProAvailabilityManager from "./pro-availability-manager";
import {
  EMPTY_AVAILABILITY,
  losAngelesToday,
  mergeBookedSlots,
  slotState,
  type BookedSlot,
  type ProAvailability,
} from "@/lib/lifemarket/availability";

interface CategoryInfo {
  id: CategoryId;
  name: string;
  subtitle: string;
  startingPrice: number;
}

function BackgroundVerificationDisclosure({
  provider,
}: {
  provider: Provider;
}) {
  const completed = provider.background_check_status === "completed";
  return (
    <div className="mt-2 space-y-1 text-[11px] leading-relaxed text-slate-600">
      <p>{backgroundCheckDisclosure(provider.background_check_status)}</p>
      {completed && (
        <p>
          Background check date:{" "}
          {provider.background_check_checked_at
            ? new Date(
                provider.background_check_checked_at,
              ).toLocaleDateString()
            : "Not recorded"}
        </p>
      )}
      <p>
        Gold Pro is the highest badge tier. Maintaining required licenses and
        insurance is the Pro&apos;s responsibility.
      </p>
    </div>
  );
}

const BOOKING_NOT_AVAILABLE_RE = /Booking is not available to this account\./;

const CATEGORIES: CategoryInfo[] = [
  {
    id: "home-cleaning",
    name: "Home Cleaning",
    subtitle: "Home & Move-Out Cleaning",
    startingPrice: 130,
  },
  {
    id: "hvac",
    name: "AC & HVAC",
    subtitle: "AC Maintenance, Cleaning & Installation",
    startingPrice: 120,
  },
  {
    id: "plumbing",
    name: "Plumbing",
    subtitle: "Plumbing Repairs & Drain Clearing",
    startingPrice: 110,
  },
  {
    id: "electrical",
    name: "Electrical & EV Charger",
    subtitle: "Electrical Work & EV Charger Installation",
    startingPrice: 150,
  },
  {
    id: "handyman-tv",
    name: "Handyman & TV Mounting",
    subtitle: "Small Repairs & Installation",
    startingPrice: 95,
  },
  {
    id: "junk-yard",
    name: "Junk Removal & Yard Care",
    subtitle: "Junk Hauling & Yard Maintenance",
    startingPrice: 115,
  },
];

// Unsplash photos: Kelly Mora (6D2WkY2kDhw), charlesdeluvio (6rNTDKruMWU),
// Theme Photos (Klby0nxseY8), and Harrison Chang (YSWo1WzIlVg).
const PROJECT_PHOTOS: ReadonlyArray<{ categoryId: CategoryId; src: string }> = [
  { categoryId: "home-cleaning", src: "/home-cleaning.jpg" },
  { categoryId: "plumbing", src: "/plumbing.jpg" },
  { categoryId: "handyman-tv", src: "/tv-mounting.jpg" },
];

const MOBILE_CLEAR_BUTTON_CLASS =
  "w-full rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-[#111111] transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 md:hidden";

const CATEGORY_GLYPHS: Record<CategoryId, string> = {
  "home-cleaning":
    "M10 13h7l2 3v10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-9a4 4 0 0 1 4-4ZM10 13V9h6v4M10 9V6h6l3 2-3 1M9 19h7M24 5v5m-2.5-2.5h5M25 14v3m-1.5-1.5h3",
  hvac: "M6 5h20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 9h18M8 15h16M9 19v2c0 1-1 1.5-1 3s1 2 1 3M16 19v2c0 1-1 1.5-1 3s1 2 1 3M23 19v2c0 1-1 1.5-1 3s1 2 1 3",
  plumbing:
    "M5 13h15a4 4 0 0 1 4 4v2h-5v-2H8v6H5V13ZM12 13V9h5v4M10 9h9M14.5 6v3M24 21c-1.1 1.5-2.5 3.1-2.5 4.4a2.5 2.5 0 0 0 5 0C26.5 24.1 25.1 22.5 24 21Z",
  electrical:
    "M10 4h10a2 2 0 0 1 2 2v20a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 8h6M16 12l-3 5h3l-1 5 4-6h-3l1-4M22 10h2a2 2 0 0 1 2 2v9a2 2 0 0 0 2 2M26 8v3",
  "handyman-tv":
    "M6 5h17a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM11 23h7M14.5 19v4M18 26l6-6 2 2-6 6h-2v-2ZM24 20l1.5-1.5 2 2L26 22",
  "junk-yard":
    "M4 9h14M8 9V6h6v3M6 9l1 16a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2l.5-8M10 13v10M14 13v6M20 24c-1-5 1-9 7-11 1 5-1 9-7 11ZM19 27c1-3 3-6 6-9",
};

const CATEGORY_GRADIENTS: Record<CategoryId, string> = {
  "home-cleaning": "bg-teal-600",
  hvac: "bg-sky-600",
  plumbing: "bg-indigo-600",
  electrical: "bg-amber-500",
  "handyman-tv": "bg-slate-700",
  "junk-yard": "bg-emerald-600",
};

function CategoryGlyph({ categoryId }: { categoryId: CategoryId }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl shadow-sm ${CATEGORY_GRADIENTS[categoryId]}`}
    >
      <svg
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="h-7 w-7 opacity-100 text-white"
        strokeWidth={2}
      >
        <path
          d={CATEGORY_GLYPHS[categoryId]}
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

const CATEGORY_SEARCH_TERMS: Record<CategoryId, string> = {
  "home-cleaning": "house cleaning maid move out deep cleaning",
  hvac: "air conditioner ac air conditioning heating cooling",
  plumbing: "plumber pipes drains drain clearing",
  electrical: "electrician ev charger electric vehicle charging",
  "handyman-tv": "handyman tv mounting furniture assembly repairs",
  "junk-yard": "junk removal hauling yard care landscaping",
};

const REGULATED_CATEGORIES: ReadonlySet<CategoryId> = new Set([
  "hvac",
  "plumbing",
  "electrical",
]);

interface Provider {
  id: string;
  full_name: string;
  business_name: string;
  category: string;
  categoryId: CategoryId;
  zip_code: string;
  zip_codes?: string[] | null;
  city: string;
  bio?: string;
  avatar_url?: string | null;
  hourly_rate: number;
  base_price: number;
  rating: number;
  review_count: number;
  cslb_license_number: string | null;
  cslb_verified?: boolean;
  insurance_verified?: boolean;
  status?: string;
  loyalty_tier?: string | null;
  completed_jobs?: number;
  cancelled_jobs?: number;
  badge_review_count?: number;
  badge_tier?: string | null;
  trust_score?: number;
  background_checked: boolean;
  background_check_status?: BackgroundCheckStatus | null;
  background_check_checked_at?: string | null;
  insured: boolean;
  custom_addons?: AddOn[];
  portfolio?: PortfolioItem[];
}

// Sample storefronts are limited to Los Angeles ZIP codes; non-LA samples are excluded.
// base_price is the fixed price of the standard 2-hour visit (= hourly_rate × 2),
// which keeps the card total aligned with the hourly pricing calculation below.
const BASE_SAMPLE_PROVIDERS: Provider[] = [
  {
    id: "sample-cleaning-1",
    full_name: "Maria Gonzalez",
    business_name: "Gonzalez Home Cleaning LLC",
    category: "home-cleaning",
    categoryId: "home-cleaning",
    zip_code: "90012",
    city: "Los Angeles",
    hourly_rate: 65,
    base_price: 130,
    rating: 4.9,
    review_count: 142,
    completed_jobs: 212,
    cslb_license_number: null,
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-cleaning-2",
    full_name: "David Kim",
    business_name: "Bay Area Deep Clean",
    category: "home-cleaning",
    categoryId: "home-cleaning",
    zip_code: "90013",
    city: "Los Angeles",
    hourly_rate: 70,
    base_price: 140,
    rating: 4.8,
    review_count: 97,
    cslb_license_number: null,
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-hvac-1",
    full_name: "James Rodriguez",
    business_name: "SoCal Air & Heating",
    category: "hvac",
    categoryId: "hvac",
    zip_code: "90017",
    city: "Los Angeles",
    hourly_rate: 60,
    base_price: 120,
    rating: 4.8,
    review_count: 98,
    cslb_license_number: "CSLB #1045123",
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-hvac-2",
    full_name: "Emily Chen",
    business_name: "Silicon Valley HVAC",
    category: "hvac",
    categoryId: "hvac",
    zip_code: "90015",
    city: "Los Angeles",
    hourly_rate: 68,
    base_price: 136,
    rating: 4.9,
    review_count: 167,
    cslb_license_number: "CSLB #1098765",
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-plumbing-1",
    full_name: "Michael Thompson",
    business_name: "Thompson Plumbing Co.",
    category: "plumbing",
    categoryId: "plumbing",
    zip_code: "90048",
    city: "Los Angeles",
    hourly_rate: 55,
    base_price: 110,
    rating: 4.9,
    review_count: 203,
    cslb_license_number: "CSLB #987654",
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-plumbing-2",
    full_name: "Sofia Ramirez",
    business_name: "Ramirez Plumbing & Drain",
    category: "plumbing",
    categoryId: "plumbing",
    zip_code: "90065",
    city: "Los Angeles",
    hourly_rate: 63,
    base_price: 126,
    rating: 4.7,
    review_count: 86,
    cslb_license_number: "CSLB #1012345",
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-electrical-1",
    full_name: "Robert Johnson",
    business_name: "Johnson Electric & EV",
    category: "electrical",
    categoryId: "electrical",
    zip_code: "90025",
    city: "Los Angeles",
    hourly_rate: 75,
    base_price: 150,
    rating: 4.9,
    review_count: 178,
    cslb_license_number: "CSLB #1023456",
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-electrical-2",
    full_name: "Lisa Park",
    business_name: "Park Electric Bay Area",
    category: "electrical",
    categoryId: "electrical",
    zip_code: "90028",
    city: "Los Angeles",
    hourly_rate: 88,
    base_price: 176,
    rating: 4.8,
    review_count: 121,
    cslb_license_number: "CSLB #1067890",
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-handyman-1",
    full_name: "Carlos Mendez",
    business_name: "Mendez Handyman Services",
    category: "handyman-tv",
    categoryId: "handyman-tv",
    zip_code: "90039",
    city: "Los Angeles",
    hourly_rate: 48,
    base_price: 96,
    rating: 4.8,
    review_count: 134,
    cslb_license_number: null,
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-handyman-2",
    full_name: "Anna Nguyen",
    business_name: "Nguyen Home Repairs",
    category: "handyman-tv",
    categoryId: "handyman-tv",
    zip_code: "90031",
    city: "Los Angeles",
    hourly_rate: 55,
    base_price: 110,
    rating: 4.9,
    review_count: 76,
    cslb_license_number: null,
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-junk-1",
    full_name: "David Williams",
    business_name: "Williams Junk Removal",
    category: "junk-yard",
    categoryId: "junk-yard",
    zip_code: "90026",
    city: "Los Angeles",
    hourly_rate: 58,
    base_price: 116,
    rating: 4.8,
    review_count: 154,
    cslb_license_number: null,
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-junk-2",
    full_name: "Jennifer Lee",
    business_name: "Lee Yard Care & Hauling",
    category: "junk-yard",
    categoryId: "junk-yard",
    zip_code: "90037",
    city: "Los Angeles",
    hourly_rate: 65,
    base_price: 130,
    rating: 4.9,
    review_count: 91,
    cslb_license_number: null,
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-plumbing-la",
    full_name: "Elena Morales (Sample)",
    business_name: "Morales Plumbing (Sample)",
    category: "plumbing",
    categoryId: "plumbing",
    zip_code: "90004",
    city: "Los Angeles",
    hourly_rate: 70,
    base_price: 140,
    rating: 4.8,
    review_count: 86,
    cslb_license_number: null,
    background_checked: true,
    insured: true,
  },
  {
    id: "sample-handyman-la",
    full_name: "Marcus Lee (Sample)",
    business_name: "Lee Home Services (Sample)",
    category: "handyman-tv",
    categoryId: "handyman-tv",
    zip_code: "90027",
    city: "Los Angeles",
    hourly_rate: 55,
    base_price: 110,
    rating: 4.8,
    review_count: 94,
    completed_jobs: 82,
    cancelled_jobs: 1,
    cslb_license_number: null,
    background_checked: true,
    insured: true,
  },
];

function portfolioPlaceholder(
  title: string,
  background: string,
  caption: string,
): PortfolioItem {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420"><rect width="640" height="420" fill="${background}"/><circle cx="480" cy="105" r="52" fill="#fff" fill-opacity=".2"/><path d="M0 330 150 205l120 95 120-150 250 175v95H0z" fill="#fff" fill-opacity=".28"/><path d="M0 370 180 250l115 80 110-110 235 140v60H0z" fill="#fff" fill-opacity=".22"/></svg>`;
  return {
    id: `sample-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    imageDataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    caption,
  };
}

const SAMPLE_PORTFOLIO: PortfolioItem[] = [
  portfolioPlaceholder(
    "Kitchen Refresh",
    "#0f766e",
    "Deep clean and move-out kitchen refresh",
  ),
  portfolioPlaceholder(
    "Ready for Guests",
    "#4f46e5",
    "Detail-focused whole-home cleaning",
  ),
];
const SAMPLE_PROVIDERS: Provider[] = BASE_SAMPLE_PROVIDERS.filter(
  (provider) =>
    provider.city === "Los Angeles" && isValidLosAngelesZip(provider.zip_code),
).map((provider) => ({
  ...provider,
  portfolio: SAMPLE_PORTFOLIO,
}));

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function fmtMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

function fmtBasePrice(value: number): string {
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
}

function categoryById(id: CategoryId): CategoryInfo {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[0];
}

function effectiveAddOns(provider: Provider): AddOn[] {
  return [
    ...CATEGORY_ADD_ONS[provider.categoryId],
    ...(provider.custom_addons ?? []),
  ];
}

function initialsOf(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

interface Quote {
  laborBase: number;
  selectedAddOns: AddOn[];
  addOnsTotal: number;
  commissionAmount: number;
  platformFee: number;
  protectionFee: number;
  totalAmount: number;
}

type LoyaltyTier = "Bronze Pro" | "Silver Pro" | "Gold Pro";

interface LoyaltyInfo {
  tier: LoyaltyTier;
  completedJobs: number;
  activeMonths: number;
  platformFeeRate: number;
  visibility: string;
  freeListings: number;
}

interface ServiceReview {
  id?: string;
  name: string;
  rating: number;
  date: string;
  service: string;
  text: string;
}

type CustomerReview = CustomerReviewData;
type SavedAddress = SavedAddressData;

interface ReviewDraft {
  rating: number;
  comment: string;
}

interface LocalBooking {
  id: string;
  code: string;
  providerId: string;
  providerName: string;
  businessName: string;
  category: string;
  date: string;
  timeSlot: string;
  alternateDate: string;
  alternateTimeSlot: string;
  hours: number;
  addOns: string[];
  totalAmount: number;
  status:
    | "Pending Pro Confirmation"
    | "Confirmed"
    | "Pending confirmation"
    | "Completed"
    | "Cancelled";
  createdAt: string;
  customerId?: string;
  customerName?: string;
  customerEmail?: string;
  customerAddress?: string;
  customerCity?: string;
  customerZip?: string;
  savedAddressId?: string;
  customerRating?: number;
  customerReview?: string;
  messages: ChatMessage[];
  acceptedDate?: string;
  acceptedTimeSlot?: string;
  preChecklist: ChecklistItem[];
  postChecklist: ChecklistItem[];
  cslbNoticeAcknowledged?: boolean;
  legalAcceptedAt?: string;
  legalVersion?: string;
  cslbLicenseNumber?: string;
  serviceProof?: ServiceProof;
  proofsFromServer?: boolean;
  baseAmount?: number;
  addOnsAmount?: number;
  platformFee?: number;
  customerPlatformFee?: number;
  protectionFee?: number;
  proPayout?: number;
  commissionRate?: number;
  commissionAmount?: number;
  proPayoutAmount?: number;
  paymentMode?: "stripe" | "stripe_test" | "preview";
  paymentStatus?: PaymentStatus;
  pendingPayment?: boolean;
  holdExpiresAt?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  cancellationFee?: number;
  refundedAt?: string;
  refundedAmount?: number;
  proCompletedAt?: string;
  customerCompletedAt?: string;
  completedAt?: string;
  proofLockedAt?: string;
  proofStorageErrors?: string[];
  paymentReceiptSentAt?: string;
}

function normalizeChatMessages(messages: unknown): ChatMessage[] {
  if (!Array.isArray(messages)) return [];
  const normalized = messages.flatMap<ChatMessage>((message, index) => {
    if (typeof message === "string") {
      return [
        {
          id: `legacy-message-${index}`,
          sender: "customer" as const,
          text: message,
          attachments: [],
          createdAt: "",
        },
      ];
    }
    if (!message || typeof message !== "object") return [];
    const item = message as Partial<ChatMessage>;
    return [
      {
        id: typeof item.id === "string" ? item.id.trim() : "",
        sender:
          item.sender === "pro" ? ("pro" as const) : ("customer" as const),
        text: typeof item.text === "string" ? item.text : "",
        attachments: Array.isArray(item.attachments) ? item.attachments : [],
        createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
        hasMaskedContact: item.hasMaskedContact === true,
      },
    ];
  });
  const usedIds = new Set<string>();
  return normalized.map((message, index) => {
    let id = message.id || `message-${index}`;
    while (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);
    return { ...message, id };
  });
}

function normalizeBookingIdentities(bookings: LocalBooking[]): LocalBooking[] {
  const usedIds = new Set<string>();
  const usedCodes = new Set<string>();
  return bookings.map((booking, index) => {
    const rawId = typeof booking.id === "string" ? booking.id.trim() : "";
    const rawCode = typeof booking.code === "string" ? booking.code.trim() : "";
    const identitySeed =
      rawId ||
      rawCode ||
      [
        booking.createdAt || "legacy",
        booking.providerId || "provider",
        booking.date || "date",
        index,
      ].join("-");
    let id = rawId || `booking-${identitySeed}-${index}`;
    while (usedIds.has(id)) id = `${id}-${index + 1}`;
    usedIds.add(id);

    let code = rawCode || `LM-2026-${id}`;
    while (usedCodes.has(code)) code = `${code}-${index + 1}`;
    usedCodes.add(code);
    return { ...booking, id, code };
  });
}

function hydrateBookingList(
  bookings: Array<BookingData | LocalBooking>,
): LocalBooking[] {
  return normalizeBookingIdentities(
    bookings.map((booking) => ({
      ...booking,
      messages: normalizeChatMessages(booking.messages),
      preChecklist: Array.isArray(booking.preChecklist)
        ? booking.preChecklist
        : createPreServiceChecklist(),
      postChecklist: Array.isArray(booking.postChecklist)
        ? booking.postChecklist
        : createPostServiceChecklist(),
      serviceProof: booking.serviceProof ?? {},
    })) as LocalBooking[],
  );
}

// Keeps the messages of both lists. The server list is merged first, so its copy
// of a message wins over the one saved on this device.
function mergeMessages(
  first: ChatMessage[],
  later: ChatMessage[],
): ChatMessage[] {
  const known = new Set(first.map((message) => message.id));
  return [...first, ...later.filter((message) => !known.has(message.id))].sort(
    (left, right) =>
      (Date.parse(left.createdAt) || 0) - (Date.parse(right.createdAt) || 0),
  );
}

function mergeBookingLists(
  ...sources: Array<Array<BookingData | LocalBooking>>
): LocalBooking[] {
  const byCode = new Map<string, LocalBooking>();
  for (const source of sources) {
    for (const booking of hydrateBookingList(source)) {
      const current = byCode.get(booking.code);
      byCode.set(
        booking.code,
        current
          ? {
              ...current,
              ...booking,
              id: current.id || booking.id,
              customerId: current.customerId || booking.customerId,
              customerName: booking.customerName ?? current.customerName,
              customerEmail: booking.customerEmail ?? current.customerEmail,
              customerAddress:
                booking.customerAddress ?? current.customerAddress,
              customerCity: booking.customerCity ?? current.customerCity,
              customerZip: booking.customerZip ?? current.customerZip,
              savedAddressId: booking.savedAddressId ?? current.savedAddressId,
              customerRating: booking.customerRating ?? current.customerRating,
              customerReview: booking.customerReview ?? current.customerReview,
              baseAmount: booking.baseAmount ?? current.baseAmount,
              addOnsAmount: booking.addOnsAmount ?? current.addOnsAmount,
              platformFee: booking.platformFee ?? current.platformFee,
              protectionFee: booking.protectionFee ?? current.protectionFee,
              proPayout: booking.proPayout ?? current.proPayout,
              commissionRate: booking.commissionRate ?? current.commissionRate,
              commissionAmount:
                booking.commissionAmount ?? current.commissionAmount,
              proPayoutAmount:
                booking.proPayoutAmount ?? current.proPayoutAmount,
              paymentMode: booking.paymentMode ?? current.paymentMode,
              paymentStatus: booking.paymentStatus ?? current.paymentStatus,
              cancelledAt: booking.cancelledAt ?? current.cancelledAt,
              cancelledBy: booking.cancelledBy ?? current.cancelledBy,
              cancellationFee:
                booking.cancellationFee ?? current.cancellationFee,
              refundedAt: booking.refundedAt ?? current.refundedAt,
              refundedAmount: booking.refundedAmount ?? current.refundedAmount,
              cslbLicenseNumber:
                booking.cslbLicenseNumber ?? current.cslbLicenseNumber,
              cslbNoticeAcknowledged:
                booking.cslbNoticeAcknowledged ??
                current.cslbNoticeAcknowledged,
              messages: mergeMessages(current.messages, booking.messages),
              // Preserve hydrated signed-URL proofs: prefer an incoming proof that carries
              // a signed (http) URL, otherwise keep the existing non-empty proof so a
              // later source's empty/stale inline serviceProof can't clobber it.
              serviceProof: (() => {
                const incoming = booking.serviceProof;
                const existing = current.serviceProof;
                const incomingHasSigned =
                  Boolean(incoming?.before?.dataUrl?.startsWith("http") ||
                    incoming?.after?.dataUrl?.startsWith("http"));
                const existingHasSigned =
                  Boolean(existing?.before?.dataUrl?.startsWith("http") ||
                    existing?.after?.dataUrl?.startsWith("http"));
                if (incomingHasSigned) return incoming;
                if (existingHasSigned) return existing;
                if (incoming && Object.keys(incoming).length > 0) return incoming;
                return existing;
              })(),
            }
          : booking,
      );
    }
  }
  return [...byCode.values()].sort((left, right) => {
    const leftTime = Date.parse(left.createdAt);
    const rightTime = Date.parse(right.createdAt);
    return (
      (Number.isFinite(rightTime) ? rightTime : 0) -
      (Number.isFinite(leftTime) ? leftTime : 0)
    );
  });
}

function mergeVerifiedPayments(
  bookings: LocalBooking[],
  remote: BookingData[],
): LocalBooking[] {
  const verified = new Map(
    remote
      .filter(
        (booking) =>
          booking.status === "Confirmed" ||
          booking.paymentStatus === "paid" ||
          booking.status === "Cancelled",
      )
      .map((booking) => [booking.code, booking]),
  );
  return bookings.map((booking) => {
    const paid = verified.get(booking.code);
    if (!paid) return booking;
    if (
      paid.status === "Confirmed" &&
      (booking.status === "Completed" || booking.status === "Cancelled")
    )
      return booking;
    return {
      ...booking,
      status: paid.status,
      acceptedDate: paid.acceptedDate,
      acceptedTimeSlot: paid.acceptedTimeSlot,
      paymentStatus: paid.paymentStatus,
      paymentMode: paid.paymentMode,
      commissionRate: paid.commissionRate,
      commissionAmount: paid.commissionAmount,
      proPayoutAmount: paid.proPayoutAmount,
      proPayout: paid.proPayout,
      proCompletedAt: paid.proCompletedAt ?? booking.proCompletedAt,
      customerCompletedAt: paid.customerCompletedAt ?? booking.customerCompletedAt,
      cancelledAt: paid.cancelledAt,
      cancelledBy: paid.cancelledBy,
      cancellationFee: paid.cancellationFee,
      refundedAmount: paid.refundedAmount,
    };
  });
}

// Only the database changes these on a booking, so its value wins, empty too.
const SERVER_FIELDS = [
  "status", "date", "timeSlot", "alternateDate", "alternateTimeSlot",
  "acceptedDate", "acceptedTimeSlot", "totalAmount", "baseAmount",
  "addOnsAmount", "platformFee", "customerPlatformFee", "protectionFee",
  "proPayout", "commissionRate", "commissionAmount", "proPayoutAmount",
  "paymentMode", "paymentStatus", "pendingPayment", "holdExpiresAt",
  "cancelledAt", "cancelledBy", "cancellationFee", "refundedAt",
  "refundedAmount", "proCompletedAt", "customerCompletedAt", "completedAt",
  "proofLockedAt", "paymentReceiptSentAt", "customerRating", "customerReview",
] as const;

// Bookings the database did not return stay as this device has them.
function applyServerBookings(
  merged: LocalBooking[],
  server: BookingData[],
): LocalBooking[] {
  const byCode = new Map(server.map((booking) => [booking.code, booking]));
  return merged.map((booking) => {
    const saved = byCode.get(booking.code) as LocalBooking | undefined;
    if (!saved) return booking;
    return {
      ...booking,
      ...(Object.fromEntries(
        SERVER_FIELDS.map((field) => [field, saved[field]]),
      ) as Partial<LocalBooking>),
      id: saved.id || booking.id,
      serviceProof: saved.proofsFromServer
        ? saved.serviceProof
        : booking.serviceProof,
      preChecklist: saved.preChecklist?.length
        ? saved.preChecklist
        : booking.preChecklist,
      postChecklist: saved.postChecklist?.length
        ? saved.postChecklist
        : booking.postChecklist,
    };
  });
}

function readLocalArray(key: string): unknown[] {
  if (typeof window === "undefined") return [];
  try {
    const stored = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function createLocalId(prefix: string): string {
  const uniqueId = globalThis.crypto?.randomUUID?.();
  return uniqueId
    ? `${prefix}-${uniqueId}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function createMessageId(): string {
  const uniqueId = globalThis.crypto?.randomUUID?.();
  return (
    uniqueId ??
    "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
      const randomValue = Math.floor(Math.random() * 16);
      const value = character === "x" ? randomValue : (randomValue & 0x3) | 0x8;
      return value.toString(16);
    })
  );
}

function readFavoriteIds(): string[] {
  return [
    ...new Set(
      readLocalArray("life-market-favorites").filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      ),
    ),
  ];
}

function readCustomerReviews(): CustomerReview[] {
  return readLocalArray("life-market-customer-reviews").flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const review = value as Record<string, unknown>;
    if (
      typeof review.id !== "string" ||
      typeof review.providerId !== "string" ||
      typeof review.bookingCode !== "string" ||
      typeof review.name !== "string" ||
      typeof review.date !== "string" ||
      typeof review.service !== "string" ||
      typeof review.text !== "string" ||
      typeof review.rating !== "number" ||
      review.rating < 1 ||
      review.rating > 5
    )
      return [];
    return [
      {
        id: review.id,
        providerId: review.providerId,
        bookingCode: review.bookingCode,
        name: review.name,
        rating: review.rating,
        date: review.date,
        service: review.service,
        text: review.text,
      },
    ];
  });
}

// Saved Addresses UI is hidden for now. Set to true to render it again.
const SHOW_SAVED_ADDRESSES = false;

function readNotifications(): LifeMarketNotification[] {
  removeProofNotificationsFromStorage("life-market-notifications");
  return filterProofNotifications(
    readLocalArray("life-market-notifications").flatMap((value) => {
      if (!value || typeof value !== "object") return [];
      const notification = value as Record<string, unknown>;
      if (
        typeof notification.id !== "string" ||
        typeof notification.type !== "string" ||
        typeof notification.title !== "string" ||
        typeof notification.body !== "string" ||
        typeof notification.createdAt !== "string"
      )
        return [];
      return [
        {
          id: notification.id,
          type: notification.type,
          title: notification.title,
          body: notification.body,
          metadata:
            notification.metadata && typeof notification.metadata === "object"
              ? (notification.metadata as Record<string, unknown>)
              : {},
          createdAt: notification.createdAt,
          readAt:
            typeof notification.readAt === "string"
              ? notification.readAt
              : undefined,
        },
      ];
    }),
  );
}

const TIME_SLOTS = [
  { id: "morning", label: "Morning", range: "8:00 AM–11:00 AM" },
  { id: "afternoon", label: "Afternoon", range: "12:00 PM–3:00 PM" },
  { id: "evening", label: "Evening", range: "4:00 PM–7:00 PM" },
] as const;

function loyaltyFor(provider: Provider): LoyaltyInfo {
  const demo = loyaltyForProvider(provider.id);
  if (provider.id.startsWith("sample-")) return demo;
  const key = commissionTierKey(provider.loyalty_tier ?? undefined);
  const tier: LoyaltyTier =
    key === "Gold"
      ? "Gold Pro"
      : key === "Silver"
        ? "Silver Pro"
        : "Bronze Pro";
  return loyaltyForProvider(provider.id, tier);
}

function badgeForProvider(
  provider: Provider,
  bookings: LocalBooking[],
  reviews: CustomerReview[],
): ProBadgeResult {
  const providerBookings = bookings.filter(
    (booking) => booking.providerId === provider.id,
  );
  const completedBookings = providerBookings.filter(
    (booking) => booking.status === "Completed",
  ).length;
  const storedCompleted = provider.completed_jobs ?? 0;
  const storedCancelled = provider.cancelled_jobs ?? 0;
  const completed = provider.id.startsWith("sample-")
    ? storedCompleted + completedBookings
    : Math.max(completedBookings, storedCompleted);
  // Only the Pro's own cancellations count against the badge.
  const cancelled = storedCancelled;
  const currentBadge =
    provider.badge_tier === "none"
      ? "none"
      : (normalizeEarnedProBadge(provider.badge_tier) ?? undefined);
  return calculateProBadge({
    completedBookings: completed,
    cancelledBookings: cancelled,
    totalBookings: completed + cancelled,
    averageRating: provider.rating,
    reviewCount: Math.max(
      provider.review_count,
      reviews.filter((review) => review.providerId === provider.id).length,
    ),
    profileVerified:
      provider.status === "approved" || provider.id.startsWith("sample-"),
    insuranceVerified: provider.insurance_verified ?? provider.insured,
    cslbRequired: REGULATED_CATEGORIES.has(provider.categoryId),
    cslbVerified:
      Boolean(provider.cslb_license_number) && (provider.cslb_verified ?? true),
    currentBadge,
  });
}

function ProBadgePill({ badge }: { badge: ProBadgeTier }) {
  const { known } = useLanguage();
  const details: Record<ProBadgeTier, { label: string; className: string }> = {
    gold: {
      label: "Gold Pro",
      className:
        "border-amber-300 bg-gradient-to-r from-amber-50 to-yellow-100 text-amber-900",
    },
    silver: {
      label: "Silver Pro",
      className:
        "border-slate-300 bg-gradient-to-r from-slate-50 to-slate-200 text-slate-800",
    },
    bronze: {
      label: "Bronze Pro",
      className:
        "border-orange-200 bg-gradient-to-r from-orange-50 to-amber-100 text-orange-900",
    },
    none: {
      label: "Badge In Progress",
      className: "border-slate-200 bg-slate-50 text-slate-600",
    },
  };
  const color =
    badge === "gold" ? "#d97706" : badge === "silver" ? "#64748b" : "#c2410c";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-extrabold tracking-wide ${details[badge].className}`}
    >
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className="h-3.5 w-3.5"
        style={{ color }}
      >
        <path
          d="M8 1.5 10 5l4 .6-2.9 2.8.7 4L8 10.5l-3.8 1.9.7-4L2 5.6 6 5l2-3.5Z"
          fill="currentColor"
          fillOpacity=".18"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M5 13.2h6"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
      {known(details[badge].label)}
    </span>
  );
}

function ProBadgeProgress({
  result,
  showRules = false,
}: {
  result: ProBadgeResult;
  showRules?: boolean;
}) {
  const { t, known } = useLanguage();
  return (
    <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-extrabold text-slate-900">
        {t("Trust badge")}
      </h2>
      <p className="mb-3 text-xs text-slate-500">
        {t("Trust badges are separate from commission loyalty tiers.")}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ProBadgePill badge={result.badge} />
          <span className="text-xs font-semibold text-slate-500">
            {t("{score}/100 trust score", { score: result.trustScore })}
          </span>
        </div>
        {result.nextTier && (
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Next: {result.nextTier}
          </span>
        )}
      </div>
      {result.nextTier ? (
        <>
          <div
            className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-label={`Progress toward ${result.nextTier} badge`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={result.progressPercent}
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all"
              style={{ width: `${result.progressPercent}%` }}
            />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            {result.progressText}
          </p>
        </>
      ) : (
        <p className="mt-2 text-xs leading-relaxed text-emerald-800">
          {known(result.progressText)}
        </p>
      )}
      {showRules && result.badge !== "gold" && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <h4 className="text-xs font-extrabold text-slate-800">
            {t("How Badges Are Earned")}
          </h4>
          <div className="mt-2 min-w-0 grid gap-2 sm:grid-cols-3">
            {(
              [
                [
                  "Bronze",
                  "5 completed",
                  "4.3+ rating",
                  "2+ reviews",
                  "≤15% cancellation rate",
                ],
                [
                  "Silver",
                  "25 completed",
                  "4.6+ rating",
                  "10+ reviews",
                  "≤8% cancellation rate",
                ],
                [
                  "Gold",
                  "75 completed",
                  "4.8+ rating",
                  "25+ reviews",
                  "≤3% cancellation rate",
                ],
              ] as const
            ).map(([tier, jobs, rating, reviews, cancellations]) => (
              <div
                key={tier}
                className="min-w-0 break-words rounded-xl bg-slate-50 p-2.5 text-[11px] leading-relaxed text-slate-600"
              >
                <p className="font-extrabold text-slate-900">{tier}</p>
                <p>{jobs} bookings</p>
                <p>{rating}</p>
                <p>{reviews}</p>
                <p>{cancellations}</p>
              </div>
            ))}
          </div>
          <p className="mt-2 min-w-0 break-words text-[11px] leading-relaxed text-slate-500">
            All tiers also require an approved Pro profile and verified
            insurance. CSLB-regulated categories require an active verified CSLB
            license. Cancellation rate is cancelled bookings divided by
            completed and cancelled bookings.
          </p>
        </div>
      )}
    </section>
  );
}

function loyaltyTierRank(tier: LoyaltyTier): number {
  return { "Bronze Pro": 1, "Silver Pro": 2, "Gold Pro": 3 }[tier];
}

function getNext14Days(): Date[] {
  const baseDate = new Date(`${losAngelesToday()}T12:00:00`);
  return Array.from({ length: 14 }, (_, index) => {
    const date = new Date(baseDate);
    date.setDate(date.getDate() + index + 1);
    return date;
  });
}

// Pending and confirmed bookings hold a slot; confirmed ones use the accepted time.
function bookedSlotsFromBookings(
  list: LocalBooking[],
  proId: string,
): BookedSlot[] {
  return list
    .filter(
      (booking) =>
        booking.providerId === proId &&
        (booking.status === "Pending Pro Confirmation" ||
          booking.status === "Confirmed"),
    )
    .map((booking) => ({
      date:
        booking.status === "Confirmed" && booking.acceptedDate
          ? booking.acceptedDate
          : booking.date,
      slot:
        booking.status === "Confirmed" && booking.acceptedTimeSlot
          ? booking.acceptedTimeSlot
          : booking.timeSlot,
    }));
}

function withLocalBookings(
  data: ProAvailability,
  list: LocalBooking[],
  proId: string,
): ProAvailability {
  return {
    ...data,
    booked: mergeBookedSlots(data.booked, bookedSlotsFromBookings(list, proId)),
  };
}

function firstOpenSlot(
  availability: ProAvailability,
  window: { min: string; max: string },
): { date: string; slot: string } | null {
  const cursor = new Date(`${window.min}T12:00:00`);
  const end = new Date(`${window.max}T12:00:00`);
  while (cursor <= end) {
    const key = dateKey(cursor);
    const slot = TIME_SLOTS.find(
      (item) => slotState(availability, key, item.id) === "open",
    );
    if (slot) return { date: key, slot: slot.id };
    cursor.setDate(cursor.getDate() + 1);
  }
  return null;
}

function holdStillActive(holdExpiresAt: string): boolean {
  return Date.parse(holdExpiresAt) > Date.now();
}

function getBookingWindow(): { min: string; max: string } {
  const days = getNext14Days();
  const max = new Date(days[days.length - 1]);
  max.setDate(max.getDate() + 46);
  return { min: dateKey(days[0]), max: dateKey(max) };
}

function dateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(dateKeyValue: string, locale = "en-US"): string {
  if (!dateKeyValue) return "Not selected";
  const date = new Date(`${dateKeyValue}T12:00:00`);
  return date.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function timeSlotLabel(slotId: string): string {
  return TIME_SLOTS.find((slot) => slot.id === slotId)?.label ?? "Not selected";
}

function ChecklistPanel({
  title,
  items,
  onToggle,
  optional = false,
}: {
  title: string;
  items: ChecklistItem[];
  onToggle: (itemId: string) => void;
  optional?: boolean;
}) {
  const { t, known } = useLanguage();
  const progress = checklistProgress(items);
  return (
    <div className="rounded-xl border border-slate-200 min-w-0 overflow-hidden p-3">
      <div className="flex-wrap items-baseline justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1 min-w-0">
          <p className="text-xs font-bold text-slate-800">{known(title)}</p>
          {optional && (
            <span className="shrink-0 text-[11px] font-bold text-slate-500">
              {t("Optional")}
            </span>
          )}
        </div>
        <span className="shrink-0 text-[11px] font-bold text-emerald-700">
          {t("{completed}/{total} completed · {percent}%", {
            completed: progress.completed,
            total: progress.total,
            percent: progress.percent,
          })}
        </span>
      </div>
      <div className="mt-2 space-y-2">
        {items.map((item, index) => (
          <label
            key={`${item.id || "checklist-item"}-${index}`}
            className="flex cursor-pointer items-start gap-2 text-xs text-slate-700"
          >
            <input
              type="checkbox"
              checked={item.completed}
              onChange={() => onToggle(item.id)}
              className="mt-0.5 h-4 w-4 accent-emerald-600"
            />
            <span>{known(item.label)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function serviceScope(categoryId: CategoryId): {
  included: string[];
  excluded: string[];
} {
  const scope: Record<CategoryId, { included: string[]; excluded: string[] }> =
    {
      "home-cleaning": {
        included: [
          "Standard room cleaning",
          "Kitchen and bathroom wipe-down",
          "Supplies and basic equipment",
        ],
        excluded: [
          "Hazardous waste",
          "Heavy furniture moving",
          "Interior window deep cleaning",
        ],
      },
      hvac: {
        included: [
          "System inspection",
          "Filter check",
          "Basic tune-up and testing",
        ],
        excluded: [
          "Major refrigerant repairs",
          "Parts outside the agreed quote",
          "Structural duct replacement",
        ],
      },
      plumbing: {
        included: [
          "Leak diagnosis",
          "Standard fixture checks",
          "Work-area protection",
        ],
        excluded: [
          "Pipe replacement beyond scope",
          "Permit fees",
          "Hidden water damage repair",
        ],
      },
      electrical: {
        included: [
          "Service and safety assessment",
          "Standard installation setup",
          "Basic testing",
        ],
        excluded: [
          "Panel upgrade labor",
          "Permit fees",
          "Drywall reconstruction",
        ],
      },
      "handyman-tv": {
        included: [
          "Basic tools and hardware review",
          "Standard mount or assembly work",
          "Cleanup after service",
        ],
        excluded: [
          "Electrical rewiring",
          "Custom carpentry",
          "Wall repair or painting",
        ],
      },
      "junk-yard": {
        included: [
          "Loading of agreed items",
          "Basic sorting",
          "Local haul-away",
        ],
        excluded: [
          "Hazardous materials",
          "Items outside pickup area",
          "Heavy demolition debris",
        ],
      },
    };
  return scope[categoryId];
}

function reviewsFor(
  provider: Provider,
  submittedReviews: CustomerReview[] = [],
): ServiceReview[] {
  const base = provider.review_count % 3;
  return [
    ...submittedReviews
      .filter((review) => review.providerId === provider.id)
      .map(({ id, name, rating, date, service, text }) => ({
        id,
        name,
        rating,
        date,
        service,
        text,
      })),
    ...(provider.id.startsWith("sample-")
      ? [
          {
            name: ["Angela R.", "Michelle K.", "Brian T."][base],
            rating: 5,
            date: "Nov 28, 2026",
            service: categoryById(provider.categoryId).name,
            text: "Clear communication, arrived on time, and the work matched the booking summary.",
          },
          {
            name: ["Daniel S.", "Priya M.", "Kevin L."][(base + 1) % 3],
            rating: 5,
            date: "Nov 16, 2026",
            service: "Optional add-on",
            text: "Professional, respectful, and easy to coordinate through LifeCrew.",
          },
        ]
      : []),
  ];
}

function withCustomerReviewStats(
  providers: Provider[],
  customerReviews: CustomerReview[],
): Provider[] {
  return providers.map((provider) => {
    if (provider.badge_review_count !== undefined) return provider;
    const reviews = customerReviews.filter(
      (review) => review.providerId === provider.id,
    );
    if (reviews.length === 0) return provider;
    const count = Math.max(0, provider.review_count);
    const ratingTotal =
      provider.rating * count +
      reviews.reduce((total, review) => total + review.rating, 0);
    return {
      ...provider,
      review_count: count + reviews.length,
      rating: Number((ratingTotal / (count + reviews.length)).toFixed(1)),
    };
  });
}

function customerReviewsFromBookings(
  bookings: LocalBooking[],
): CustomerReview[] {
  return bookings.flatMap((booking) => {
    if (!booking.customerRating || !booking.customerReview?.trim()) return [];
    return [
      {
        id: `review-${booking.code}`,
        providerId: booking.providerId,
        bookingCode: booking.code,
        name: booking.customerName || "Los Angeles Customer",
        rating: booking.customerRating,
        date: new Date(booking.createdAt).toLocaleDateString("en-US", {
          month: "short",
          year: "numeric",
        }),
        service: booking.category,
        text: booking.customerReview,
      },
    ];
  });
}

function quoteFor(
  provider: Provider,
  hours: number,
  selectedAddOnIds: string[],
): Quote {
  const available = effectiveAddOns(provider);
  const selectedAddOns = available.filter((addOn) =>
    selectedAddOnIds.includes(addOn.id),
  );
  const laborBase = roundMoney(Number(provider.hourly_rate) * hours);
  const addOnsTotal = roundMoney(
    selectedAddOns.reduce((sum, addOn) => sum + addOn.price, 0),
  );
  const amounts = calculateCheckoutAmounts(
    laborBase,
    addOnsTotal,
    loyaltyFor(provider).tier,
  );
  return {
    laborBase,
    selectedAddOns,
    addOnsTotal,
    commissionAmount: amounts.commissionAmount,
    platformFee: amounts.platformFee,
    protectionFee: amounts.protectionFee,
    totalAmount: amounts.totalAmount,
  };
}

interface DbProviderRow {
  id: string;
  full_name: string;
  business_name: string;
  category: string;
  zip_code: string;
  zip_codes?: string[] | null;
  bio?: string | null;
  avatar_url?: string | null;
  hourly_rate: number;
  cslb_license_number?: string | null;
  rating?: number | null;
  review_count?: number | null;
  city?: string | null;
  base_price?: number | null;
  status?: string | null;
  loyalty_tier?: string | null;
  custom_addons?: Array<{ label: string; price: number }> | null;
  cslb_verified?: boolean | null;
  insurance_verified?: boolean | null;
  completed_jobs?: number | null;
  cancelled_jobs?: number | null;
  badge_review_count?: number | null;
  badge_tier?: string | null;
  trust_score?: number | null;
  background_check_status?: BackgroundCheckStatus | null;
  background_check_checked_at?: string | null;
  portfolio?: PortfolioItem[] | null;
}

function normalizeDbProvider(row: DbProviderRow): Provider {
  const categoryId = normalizeCategory(row.category);
  const hourlyRate = Number(row.hourly_rate) || 0;
  const zipCode =
    Array.isArray(row.zip_codes) && row.zip_codes[0]
      ? row.zip_codes[0]
      : (row.zip_code ?? "");
  return {
    id: row.id,
    full_name: row.full_name,
    business_name: row.business_name,
    category: row.category,
    categoryId,
    zip_code: zipCode,
    zip_codes: row.zip_codes,
    city: row.city ?? "Los Angeles",
    bio: row.bio ?? undefined,
    avatar_url: row.avatar_url ?? null,
    hourly_rate: hourlyRate,
    base_price: Number(row.base_price) || roundMoney(hourlyRate * 2),
    rating: row.rating ?? 0,
    review_count: row.review_count ?? 0,
    cslb_license_number: row.cslb_license_number ?? null,
    cslb_verified: row.cslb_verified ?? false,
    insurance_verified: row.insurance_verified ?? false,
    status: row.status ?? undefined,
    loyalty_tier: row.loyalty_tier,
    custom_addons: (row.custom_addons ?? []).map((item, index) => ({
      id: `${row.id}-addon-${index}`,
      label: item.label,
      price: Number(item.price),
    })),
    completed_jobs: row.completed_jobs ?? 0,
    cancelled_jobs: row.cancelled_jobs ?? 0,
    badge_review_count: row.review_count ?? 0,
    badge_tier: row.badge_tier ?? undefined,
    trust_score: row.trust_score ?? undefined,
    background_checked: row.background_check_status === "completed",
    background_check_status: row.background_check_status ?? null,
    background_check_checked_at: row.background_check_checked_at ?? null,
    insured: row.insurance_verified ?? false,
    portfolio: normalizePortfolio(row.portfolio),
  };
}

export default function HomePage() {
  const { t, known, locale, language } = useLanguage();
  const commissionRatesStatus = useCommissionRates();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [providersError, setProvidersError] = useState("");
  const [customerReviews, setCustomerReviews] = useState<CustomerReview[]>([]);
  const [notifications, setNotifications] = useState<LifeMarketNotification[]>(
    [],
  );
  const [reviewDrafts, setReviewDrafts] = useState<Record<string, ReviewDraft>>(
    {},
  );
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [accountUserId, setAccountUserId] = useState<string | null>(null);
  const [accountAuthReady, setAccountAuthReady] =
    useState(!isSupabaseConfigured);
  const [accountCollectionsLoading, setAccountCollectionsLoading] =
    useState(false);
  const [accountPro, setAccountPro] = useState<Provider | null>(null);
  const [profileDefaultZip, setProfileDefaultZip] = useState("");
  const [bookingsMode, setBookingsMode] = useState<"supabase" | "local">(
    "local",
  );
  const accountUserIdRef = useRef<string | null>(null);
  const accountUserEmailRef = useRef<string | undefined>(undefined);
  const router = useRouter();
  const accountProIdsRef = useRef<string[]>([]);
  const conflictNoticeCodeRef = useRef<string | null>(null);
  const verifiedResolvedCodesRef = useRef(new Set<string>());
  const [addressLabel, setAddressLabel] = useState("");
  const [addressStreet, setAddressStreet] = useState("");
  const [addressCity, setAddressCity] = useState("");
  const [addressZip, setAddressZip] = useState("");
  const [addressNotice, setAddressNotice] = useState("");
  const [customerAddress, setCustomerAddress] = useState("");
  const [customerCity, setCustomerCity] = useState("");
  const [customerZip, setCustomerZip] = useState("");
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<"all" | CategoryId>(
    "all",
  );
  const [zipFilter, setZipFilter] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [searchDraftArea, setSearchDraftArea] = useState("");
  const [searchNotice, setSearchNotice] = useState("");
  const [serviceSearches, setServiceSearches] = useState<
    Partial<Record<"all" | CategoryId, string>>
  >({});
  const serviceSearch = serviceSearches[selectedCategory] ?? "";
  const [searchDraftKeywords, setSearchDraftKeywords] = useState<
    Partial<Record<"all" | CategoryId, string>>
  >({});
  const searchDraftKeyword =
    searchDraftKeywords[selectedCategory] ?? serviceSearch;
  const [searchDraftZip, setSearchDraftZip] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [hasSearchedZip, setHasSearchedZip] = useState(false);
  const searchKeywordRef = useRef<HTMLInputElement>(null);
  const searchSectionRef = useRef<HTMLFormElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchFocusRequest, setSearchFocusRequest] = useState<{
    alignTop: boolean;
  } | null>(null);
  const [selectedPro, setSelectedPro] = useState<Provider | null>(null);
  const [hours, setHours] = useState(2);
  const [customerName, setCustomerName] = useState("Los Angeles Customer");
  const [customerEmail, setCustomerEmail] = useState("customer@example.com");
  const [statusMsg, setStatusMsg] = useState("");
  const [messagingStatusMsg, setMessagingStatusMsg] = useState("");
  const [inAppMessage, setInAppMessage] = useState("");
  const [bookingDraftAttachments, setBookingDraftAttachments] = useState<
    ImageAttachment[]
  >([]);
  const [contactWarning, setContactWarning] = useState("");
  const [legalAcknowledged, setLegalAcknowledged] = useState(false);
  const [isCheckoutLoading, setIsCheckoutLoading] = useState(false);
  const [checkoutMode, setCheckoutMode] = useState<
    "loading" | "preview" | "stripe" | "error"
  >("loading");
  const [checkoutError, setCheckoutError] = useState("");
  const [checkoutWarning, setCheckoutWarning] = useState("");
  const checkoutInFlightRef = useRef(false);
  const pendingCheckoutRef = useRef<LocalBooking | null>(null);
  const bookingsNoticeRef = useRef<HTMLParagraphElement>(null);
  const [completionInFlight, setCompletionInFlight] = useState(false);
  const [providerPayouts, setProviderPayouts] = useState<Array<{
    id: string;
    booking_id: string;
    provider_id: string;
    customer_id: string;
    gross_amount_cents: number;
    platform_fee_cents: number;
    net_amount_cents: number;
    currency: string;
    status: string;
    available_at: string | null;
    stripe_transfer_id: string | null;
    stripe_payout_id: string | null;
    created_at: string;
    updated_at: string;
  }>>([]);
  const [providerPayoutsLoading, setProviderPayoutsLoading] = useState(false);
  const [proProviderBookings, setProProviderBookings] = useState<BookingData[]>([]);
  const [providerConnect, setProviderConnect] = useState<{
  connected: boolean;
  status: 'not_connected' | 'pending' | 'connected';
}>({ connected: false, status: 'not_connected' });
  const [stripeOnboardingLoading, setStripeOnboardingLoading] = useState(false);
  // Set when Stripe sends the Pro back from account onboarding.
  const [stripeReturn, setStripeReturn] = useState<"return" | "refresh" | null>(null);
  const proNoticeRef = useRef<HTMLDivElement>(null);
  const [expandedJobCodes, setExpandedJobCodes] = useState<Set<string>>(
    () => new Set<string>(),
  );
  const [jobsExpandedAll, setJobsExpandedAll] = useState(false);
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(
    null,
  );
  const [bookingReview, setBookingReview] = useState<{
    booking: LocalBooking;
    holdExpiresAt: string;
  } | null>(null);
  const [isBookingOpen, setIsBookingOpen] = useState(false);
  const [isStorefrontOpen, setIsStorefrontOpen] = useState(false);
  // Reviews anyone may read. Null until loaded, and in preview mode (no database).
  const [homeReviews, setHomeReviews] = useState<PublicReview[] | null>(null);
  const [storefrontReviews, setStorefrontReviews] = useState<{
    providerId: string;
    reviews: PublicReview[];
    failed: boolean;
  } | null>(null);
  // Changes after the customer sends a review, so the public lists load again.
  const [reviewsVersion, setReviewsVersion] = useState(0);
  const [isBookingsOpen, setIsBookingsOpen] = useState(false);
  const [notificationNavigation, setNotificationNavigation] = useState<{
    metadata: Record<string, unknown>;
    message: boolean;
  } | null>(null);
  const notificationBookingRef = useRef<HTMLElement>(null);
  const notificationMessageRef = useRef<HTMLDivElement>(null);
  const bookingsDrawerRef = useRef<HTMLElement>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<LocalBooking | null>(
    null,
  );
  const [bookings, setBookings] = useState<LocalBooking[]>([]);
  const [bookingsLoaded, setBookingsLoaded] = useState(false);
  const bookingsRef = useRef<LocalBooking[]>([]);
  // Rapid ticks are sent together. Nothing is lost if the timer never fires,
  // because a tick is saved on the device before it is sent.
  const checklistTimerRef = useRef<number | null>(null);
  useEffect(() => {
    function showRejected(event: Event) {
      const { codes, error } = (event as CustomEvent<ChecklistRejection>).detail;
      setStatusMsg(
        `Checklist changes for ${codes.join(", ")} could not be saved to your account. They are kept on this device and will be tried again. ${error}`,
      );
    }
    window.addEventListener(CHECKLIST_REJECTED_EVENT, showRejected);
    return () => {
      window.removeEventListener(CHECKLIST_REJECTED_EVENT, showRejected);
      if (checklistTimerRef.current) window.clearTimeout(checklistTimerRef.current);
    };
  }, []);

  // The database's copy of each booking, then the ticks it does not have yet.
  function withServerBookings(
    merged: LocalBooking[],
    server: BookingData[],
    since: number,
  ): LocalBooking[] {
    return withPendingChecklists(
      accountUserIdRef.current,
      applyServerBookings(merged, server),
      since,
    );
  }

  useEffect(() => {
    return scheduleCheckoutConfig(
      async (response, signal) => {
        const data: unknown = await response.json();
        if (!signal.aborted) {
          const state = checkoutConfigState(data, response.ok);
          setCheckoutError(state.error);
          setCheckoutWarning(state.warning);
          setCheckoutMode(state.mode);
        }
      },
      (error) => {
        console.warn("Could not load checkout configuration:", error);
        setCheckoutError(
          error instanceof Error
            ? error.message
            : "Checkout configuration unavailable.",
        );
        setCheckoutWarning("");
        setCheckoutMode("error");
      },
    );
  }, []);
  const savedProSummaryRef = useRef("");
  const [showAllMarketplaceBookings, setShowAllMarketplaceBookings] =
    useState(true);
  const [isProMode, setIsProMode] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [proBasePrice, setProBasePrice] = useState(
    SAMPLE_PROVIDERS[0].base_price,
  );
  const [portfolioCaption, setPortfolioCaption] = useState("");
  const [portfolioDraft, setPortfolioDraft] = useState<ImageAttachment[]>([]);
  const [portfolioNotice, setPortfolioNotice] = useState("");
  const [newAddOnLabel, setNewAddOnLabel] = useState("");
  const [newAddOnPrice, setNewAddOnPrice] = useState("35");
  const [selectedJobChoice, setSelectedJobChoice] = useState<
    Record<string, "primary" | "alternate">
  >({});
  const [preferredDate, setPreferredDate] = useState(() =>
    dateKey(getNext14Days()[0]),
  );
  const [preferredTimeSlot, setPreferredTimeSlot] = useState("morning");
  const [alternateDate, setAlternateDate] = useState("");
  const [alternateTimeSlot, setAlternateTimeSlot] = useState("");
  const [loadedAvailability, setLoadedAvailability] = useState<{
    proId: string;
    data: ProAvailability;
  } | null>(null);
  const [availabilityTick, setAvailabilityTick] = useState(0);
  const bookingWindow = useMemo(() => getBookingWindow(), []);
  const [selectedAddOnIdsByProvider, setSelectedAddOnIdsByProvider] = useState<
    Record<string, string[]>
  >({});

  const selectedProId = selectedPro?.id ?? null;
  const storefrontPortfolio =
    (accountPro && accountPro.id === selectedProId
      ? accountPro.portfolio
      : selectedPro?.portfolio) ?? [];
  const proAvailability = useMemo(
    () =>
      selectedProId
        ? withLocalBookings(
            loadedAvailability?.proId === selectedProId
              ? loadedAvailability.data
              : EMPTY_AVAILABILITY,
            bookings,
            selectedProId,
          )
        : EMPTY_AVAILABILITY,
    [loadedAvailability, bookings, selectedProId],
  );
  const availabilityLoading =
    Boolean(selectedProId) && loadedAvailability?.proId !== selectedProId;
  const preferredSelectionRef = useRef({ date: "", slot: "" });
  useEffect(() => {
    preferredSelectionRef.current = {
      date: preferredDate,
      slot: preferredTimeSlot,
    };
  }, [preferredDate, preferredTimeSlot]);

  useEffect(() => {
    function bump() {
      setAvailabilityTick((tick) => tick + 1);
    }
    window.addEventListener("life-market:availability-change", bump);
    return () =>
      window.removeEventListener("life-market:availability-change", bump);
  }, []);

  useEffect(() => {
    if (!isBookingOpen || !selectedProId || bookingReview) return;
    let cancelled = false;
    void loadProAvailability(
      selectedProId,
      bookingWindow.min,
      bookingWindow.max,
    )
      .catch(() => EMPTY_AVAILABILITY)
      .then((data) => {
        if (cancelled) return;
        setLoadedAvailability({ proId: selectedProId, data });
        const merged = withLocalBookings(
          data,
          bookingsRef.current,
          selectedProId,
        );
        const currentDate = preferredSelectionRef.current.date;
        const currentSlot = preferredSelectionRef.current.slot;
        if (
          currentDate &&
          slotState(merged, currentDate, currentSlot) === "open"
        )
          return;
        const next = firstOpenSlot(merged, bookingWindow);
        if (next) {
          setPreferredDate(next.date);
          setPreferredTimeSlot(next.slot);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    isBookingOpen,
    selectedProId,
    availabilityTick,
    bookingWindow,
    bookingReview,
  ]);

  function commitBookings(next: LocalBooking[], notify = true) {
    const normalized = normalizeBookingIdentities(next);
    bookingsRef.current = normalized;
    setBookings(normalized);
    writeLocalBookings(normalized, notify);
  }

  function clearResolvedConflictNotices(
    verified: BookingData[],
    fullSnapshot = false,
  ) {
    if (fullSnapshot) verifiedResolvedCodesRef.current.clear();
    const codes = verified
      .filter(
        (booking) =>
          isResolvedBookingConflict(booking) ||
          isOwnPendingPaymentBooking(booking, accountUserIdRef.current),
      )
      .map((booking) => booking.code);
    const resolved = new Set(codes);
    for (const booking of verified) {
      if (!resolved.has(booking.code))
        verifiedResolvedCodesRef.current.delete(booking.code);
    }
    if (codes.length === 0) return;
    for (const code of codes) verifiedResolvedCodesRef.current.add(code);
    const clearDirectConflict =
      conflictNoticeCodeRef.current !== null &&
      codes.includes(conflictNoticeCodeRef.current);
    if (clearDirectConflict) conflictNoticeCodeRef.current = null;
    setStatusMsg((message) =>
      clearDirectConflict && message === SLOT_CONFLICT_MESSAGE
        ? ""
        : clearResolvedBookingConflicts(message, codes),
    );
  }

  function localBookingsForMode(
    mode: "supabase" | "local",
    records: LocalBooking[],
  ): LocalBooking[] {
    if (mode !== "supabase") return records;
    const userId = accountUserIdRef.current;
    const proIds = accountProIdsRef.current;
    const email = (accountUserEmailRef.current ?? "").toLowerCase();
    return records.filter((booking) => {
      const customerId = booking.customerId;
      if (customerId === userId || (email && customerId === email)) return true;
      if (!customerId) return !proIds.includes(booking.providerId);
      return proIds.includes(booking.providerId);
    });
  }

  function recordNotification(
    type: string,
    title: string,
    body: string,
    metadata: Record<string, unknown> = {},
  ) {
    const notification: LifeMarketNotification = {
      id: createLocalId("notification"),
      type,
      title,
      body,
      metadata,
      createdAt: new Date().toISOString(),
    };
    const userId = accountUserIdRef.current;
    if (!userId) {
      window.localStorage.setItem(
        "life-market-notifications",
        JSON.stringify([notification, ...readNotifications()].slice(0, 100)),
      );
      return;
    }
    void saveNotification(notification, userId).then((result) => {
      if (accountUserIdRef.current !== userId) return;
      if (result.ok) {
        setNotifications((current) =>
          [
            notification,
            ...current.filter((item) => item.id !== notification.id),
          ].slice(0, 100),
        );
      } else {
        setStatusMsg(
          `Could not save notification: ${result.error ?? "Unknown error"}`,
        );
      }
    });
  }

  function markAllNotificationsAsRead() {
    const userId = accountUserIdRef.current;
    if (!userId) return;
    void markRemoteNotificationsRead(userId).then((result) => {
      if (accountUserIdRef.current !== userId) return;
      if (result.ok) {
        const readAt = new Date().toISOString();
        setNotifications((current) =>
          current.map((notification) => ({
            ...notification,
            readAt: notification.readAt ?? readAt,
          })),
        );
      } else {
        setStatusMsg(
          `Could not update notifications: ${result.error ?? "Unknown error"}`,
        );
      }
    });
  }

  function openNotification(notification: LifeMarketNotification) {
    const userId = accountUserIdRef.current;
    setNotificationNavigation({
      metadata: notification.metadata,
      message: notification.type.toLowerCase().includes("message"),
    });
    if (!userId || notification.readAt) return;
    const readAt = new Date().toISOString();
    void markRemoteNotificationRead(notification.id, userId, readAt)
      .then((result) => {
        if (accountUserIdRef.current !== userId) return;
        if (result.ok) {
          setNotifications((current) =>
            current.map((item) =>
              item.id === notification.id
                ? { ...item, readAt: item.readAt ?? readAt }
                : item,
            ),
          );
        } else {
          setStatusMsg(
            `Could not update notifications: ${result.error ?? "Unknown error"}`,
          );
          bookingsDrawerRef.current?.scrollTo({ top: 0 });
        }
      })
      .catch((error: unknown) => {
        if (accountUserIdRef.current === userId) {
          setStatusMsg(
            `Could not update notifications: ${error instanceof Error ? error.message : String(error)}`,
          );
          bookingsDrawerRef.current?.scrollTo({ top: 0 });
        }
      });
  }

  function clearReadNotifications() {
    const userId = accountUserIdRef.current;
    const ids = myNotifications
      .filter((notification) => notification.readAt)
      .map((notification) => notification.id);
    if (!userId || ids.length === 0) return;
    void deleteRemoteReadNotifications(ids, userId)
      .then((result) => {
        if (accountUserIdRef.current !== userId) return;
        if (result.ok) {
          const clearedIds = new Set(ids);
          setNotifications((current) =>
            current.filter((item) => !clearedIds.has(item.id)),
          );
        } else {
          setStatusMsg(
            `Could not clear notifications: ${result.error ?? "Unknown error"}`,
          );
          bookingsDrawerRef.current?.scrollTo({ top: 0 });
        }
      })
      .catch((error: unknown) => {
        if (accountUserIdRef.current === userId) {
          setStatusMsg(
            `Could not clear notifications: ${error instanceof Error ? error.message : String(error)}`,
          );
          bookingsDrawerRef.current?.scrollTo({ top: 0 });
        }
      });
  }

  async function persistSavedAddresses(
    next: SavedAddress[],
    syncRemote: (userId: string) => Promise<DataServiceResult>,
  ): Promise<boolean> {
    const userId = accountUserIdRef.current;
    if (!userId) return false;
    const result = await syncRemote(userId);
    if (accountUserIdRef.current !== userId) return false;
    if (!result.ok) {
      setAddressNotice(
        `Could not update saved addresses: ${result.error ?? "Unknown error"}`,
      );
      const refreshed = await loadSavedAddresses(userId);
      if (accountUserIdRef.current === userId && refreshed.ok) {
        setSavedAddresses(refreshed.data ?? []);
      }
      return false;
    }
    setSavedAddresses(next);
    return true;
  }

  function restoreReviewsFromBookings(loadedBookings: LocalBooking[]) {
    const storedReviews = readCustomerReviews();
    const bookingReviews = customerReviewsFromBookings(loadedBookings);
    const storedCodes = new Set(
      storedReviews.map((review) => review.bookingCode),
    );
    const newlyRestored = bookingReviews.filter(
      (review) => !storedCodes.has(review.bookingCode),
    );
    const merged = new Map<string, CustomerReview>();
    for (const review of [...bookingReviews, ...storedReviews]) {
      merged.set(review.bookingCode, review);
    }
    const nextReviews = [...merged.values()];
    setCustomerReviews(nextReviews);
    window.localStorage.setItem(
      "life-market-customer-reviews",
      JSON.stringify(nextReviews),
    );
    if (newlyRestored.length > 0) {
      setProviders((current) =>
        withCustomerReviewStats(current, newlyRestored),
      );
    }
  }

  const calculatedProviderMetrics = useMemo(
    () =>
      providers.map((provider) => {
        const badge = badgeForProvider(provider, bookings, customerReviews);
        return {
          providerId: provider.id,
          badge_tier: badge.badge,
          trust_score: badge.trustScore,
          completed_jobs: badge.completedBookings,
          cancelled_jobs: badge.cancelledBookings,
        };
      }),
    [bookings, customerReviews, providers],
  );

  useEffect(() => {
    const calculated = calculatedProviderMetrics;
    const calculatedByProvider = new Map(
      calculated.map((metrics) => [metrics.providerId, metrics]),
    );

    if (bookingsMode === "local") {
      try {
        window.localStorage.setItem(
          "life-market-pro-badges",
          JSON.stringify(calculated),
        );
      } catch {
        window.setTimeout(
          () =>
            setStatusMsg("Pro trust badges could not be saved on this device."),
          0,
        );
      }
    }

    const providersTimer = window.setTimeout(() => {
      setProviders((current) => {
        const next = current.map((provider) => {
          const metrics = calculatedByProvider.get(provider.id);
          if (!metrics) return provider;
          if (
            Object.is(provider.trust_score, metrics.trust_score) &&
            Object.is(provider.completed_jobs, metrics.completed_jobs) &&
            Object.is(provider.cancelled_jobs, metrics.cancelled_jobs)
          ) {
            return provider;
          }
          return {
            ...provider,
            trust_score: metrics.trust_score,
            completed_jobs: metrics.completed_jobs,
            cancelled_jobs: metrics.cancelled_jobs,
          };
        });

        const unchanged =
          next.length === current.length &&
          next.every((provider, index) => {
            const previous = current[index];
            return (
              previous.id === provider.id &&
              Object.is(previous.trust_score, provider.trust_score) &&
              Object.is(previous.completed_jobs, provider.completed_jobs) &&
              Object.is(previous.cancelled_jobs, provider.cancelled_jobs)
            );
          });
        return unchanged ? current : next;
      });
    }, 0);
    return () => window.clearTimeout(providersTimer);
  }, [bookingsMode, calculatedProviderMetrics]);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const userId = session?.user.id ?? null;
      accountUserEmailRef.current = session?.user.email ?? undefined;
      setAccountAuthReady(true);
      if (accountUserIdRef.current === userId) return;
      accountUserIdRef.current = userId;
      if (userId) {
        scopeLocalBookingsToUser(userId, accountUserEmailRef.current);
        queueOldChecklistMarks(userId);
      }
      verifiedResolvedCodesRef.current.clear();
      accountProIdsRef.current = [];
      setAccountUserId(userId);
      setAccountCollectionsLoading(Boolean(userId));
      setAccountPro(null);
      setProfileDefaultZip("");
      setCustomerName("Los Angeles Customer");
      setCustomerEmail("customer@example.com");
      setCustomerZip("");
      setNotifications([]);
      setNotificationNavigation(null);
      setSavedAddresses([]);
      setSelectedAddressId("");
      setCustomerAddress("");
      setCustomerCity("");
      setAddressNotice("");
      setAddressLabel("");
      setAddressStreet("");
      setAddressCity("");
      setAddressZip("");
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    function handleProfileChange(event: Event) {
      const detail =
        event instanceof CustomEvent
          ? (event.detail as {
              userId?: string | null;
              profile?: {
                full_name?: string | null;
                email?: string | null;
                default_zip?: string | null;
              } | null;
              pro?: (DbProviderRow & { zip_codes?: string[] | null }) | null;
            })
          : {};
      const userId = detail.userId ?? null;
      if (userId !== accountUserIdRef.current) return;

      if (!userId) {
        accountProIdsRef.current = [];
        setAccountPro(null);
        setProfileDefaultZip("");
        setCustomerName("Los Angeles Customer");
        setCustomerEmail("customer@example.com");
        setCustomerZip("");
        return;
      }

      const defaultZip = detail.profile?.default_zip ?? "";
      setCustomerName(
        detail.profile?.full_name?.trim() || "Los Angeles Customer",
      );
      setCustomerEmail(detail.profile?.email ?? "");
      setProfileDefaultZip(defaultZip);
      setCustomerZip(defaultZip);

      const rawPro = detail.pro;
      if (rawPro) {
        const provider = normalizeDbProvider({
          ...rawPro,
          zip_code: rawPro.zip_codes?.[0] ?? defaultZip,
        });
        accountProIdsRef.current = [provider.id];
        // Portfolio samples saved on this device are only for their owner, so
        // they go on this copy and never into the marketplace list.
        setAccountPro({
          ...provider,
          portfolio:
            readOwnPortfolio(window.localStorage, provider.id, userId, provider.id) ??
            provider.portfolio,
        });
        if (!isSupabaseConfigured) {
          setProviders((current) => [
            provider,
            ...current.filter((item) => item.id !== provider.id),
          ]);
        }
      } else {
        accountProIdsRef.current = [];
        setAccountPro(null);
      }
    }

    window.addEventListener("life-market:profile-change", handleProfileChange);
    return () =>
      window.removeEventListener(
        "life-market:profile-change",
        handleProfileChange,
      );
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setFavorites(readFavoriteIds()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!accountAuthReady) return;
    let active = true;

    async function syncCustomerCollections() {
      const localSyncResult = await syncLocalCustomerData();
      if (!active) return;
      const reviewsResult = await loadCustomerReviews();
      if (!active) return;

      const reviewMap = new Map<string, CustomerReview>();
      for (const review of [
        ...readCustomerReviews(),
        ...(reviewsResult.data ?? []),
      ]) {
        reviewMap.set(review.bookingCode, review);
      }
      const mergedReviews = [...reviewMap.values()];
      setCustomerReviews(mergedReviews);
      window.localStorage.setItem(
        "life-market-customer-reviews",
        JSON.stringify(mergedReviews),
      );

      const syncError = [localSyncResult.error, reviewsResult.error].filter(
        Boolean,
      )[0];
      if (syncError && !BOOKING_NOT_AVAILABLE_RE.test(syncError)) {
        const notice = `Some account data could not sync. Saved data remains available on this device. ${syncError}`;
        const unresolved = clearResolvedBookingConflicts(notice, [
          ...verifiedResolvedCodesRef.current,
        ]);
        if (unresolved) setStatusMsg(unresolved);
      }
    }

    const timer = window.setTimeout(() => void syncCustomerCollections(), 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [accountAuthReady, accountUserId]);

  useEffect(() => {
    if (!accountUserId) return;
    let active = true;
    async function loadAccountCollections(userId: string) {
      const [addressesResult, notificationsResult] = await Promise.all([
        loadSavedAddresses(userId),
        loadNotifications(userId),
      ]);
      if (!active || accountUserIdRef.current !== userId) return;
      if (addressesResult.ok) {
        const addresses = addressesResult.data ?? [];
        setSavedAddresses(addresses);
        setSelectedAddressId(
          addresses.find((address) => address.isDefault)?.id ?? "",
        );
      } else {
        setAddressNotice(
          `Could not load saved addresses: ${addressesResult.error ?? "Unknown error"}`,
        );
      }
      if (notificationsResult.ok) {
        setNotifications((current) => {
          const byId = new Map(
            filterProofNotifications(
              notificationsResult.data ?? [],
            ).map((item) => [item.id, item]),
          );
          for (const item of current) {
            if (isProofNotification(item)) continue;
            byId.set(item.id, item);
          }
          return [...byId.values()]
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
            .slice(0, 100);
        });
      } else {
        setStatusMsg(
          `Could not load notifications: ${notificationsResult.error ?? "Unknown error"}`,
        );
      }
      setAccountCollectionsLoading(false);
    }
    void loadAccountCollections(accountUserId);
    return () => {
      active = false;
    };
  }, [accountUserId]);

  // Live messaging is only worth subscribing when there is an authenticated
  // account with at least one conversation to receive messages. Otherwise the
  // socket would open/close for nothing and surface a banner on the homepage.
  const liveMessagingSessionKey = bookings.some((booking) =>
    Boolean(booking.customerId || booking.customerEmail),
  )
    ? bookings
        .filter((booking) => Boolean(booking.customerId || booking.customerEmail))
        .map((booking) => booking.code)
        .sort()
        .join("|")
    : "";

  useEffect(
    () =>
      subscribeToBookingMessages(
        (message) => {
          const current = bookingsRef.current;
          const bookingExists = current.some(
            (booking) => booking.code === message.bookingCode,
          );
          if (!bookingExists) return;

          const next = normalizeBookingIdentities(
            current.map((booking) => {
              if (booking.code !== message.bookingCode) return booking;
              if (booking.messages.some((item) => item.id === message.id))
                return booking;
              return { ...booking, messages: [...booking.messages, message] };
            }),
          );
          bookingsRef.current = next;
          setBookings(next);
          // The message is already on screen, so nothing has to be reloaded.
          writeLocalBookings(next, false);
        },
        (error) => {
          setMessagingStatusMsg(
            `Live messaging is unavailable. Messages remain saved on this device. ${error}`,
          );
        },
      ),
    [accountUserId, liveMessagingSessionKey],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authResult = params.get("auth");
    if (authResult === "success" || authResult === "error") {
      const timer = window.setTimeout(() => {
        setStatusMsg(
          authResult === "success"
            ? "You are signed in. Your account data will sync when Supabase is available."
            : "That sign-in link could not be verified. Request a new link and try again.",
        );
      }, 0);
      window.history.replaceState({}, "", window.location.pathname);
      return () => window.clearTimeout(timer);
    }
    if (params.get("openSearch") === "1") {
      const timer = window.setTimeout(() => {
        setIsSearchOpen(true);
        window.history.replaceState({}, "", window.location.pathname);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (params.get("openBookings") === "1") {
      const timer = window.setTimeout(() => {
        setIsBookingsOpen(true);
        window.history.replaceState({}, "", window.location.pathname);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (params.get("openProDashboard") === "1") {
      const timer = window.setTimeout(() => {
        setIsProMode(true);
        window.history.replaceState({}, "", window.location.pathname);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    const stripeResult = params.get("stripeconnect");
    if (stripeResult === "return" || stripeResult === "refresh") {
      const timer = window.setTimeout(() => {
        setIsProMode(true);
        setStripeReturn(stripeResult);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    const sectionId = window.location.hash.slice(1);
    if (!["categories", "pros", "how-it-works"].includes(sectionId)) return;
    const timer = window.setTimeout(() => {
      const target = document.getElementById(sectionId);
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    function openServiceSearch() {
      setIsProMode(false);
      setIsBookingsOpen(false);
      setIsBookingOpen(false);
      setIsStorefrontOpen(false);
      setConfirmedBooking(null);
      setSearchNotice("");
      setIsSearchOpen(true);
    }
    window.addEventListener(
      "life-market:open-service-search",
      openServiceSearch,
    );
    return () =>
      window.removeEventListener(
        "life-market:open-service-search",
        openServiceSearch,
      );
  }, []);

  useEffect(() => {
    const savedPros = favorites.map((providerId) => {
      const provider = providers.find((item) => item.id === providerId);
      if (!provider) {
        return {
          id: providerId,
          fullName: "Unavailable Pro",
          businessName: "Saved Pro",
          category: "No longer listed",
          city: "Los Angeles",
          zipCode: "",
          basePrice: 0,
          rating: 0,
          reviewCount: 0,
          badgeTier: "none" as const,
          trustScore: 0,
          photoUrl: null,
        };
      }
      const badge = badgeForProvider(provider, bookings, customerReviews);
      const portfolioImage =
        provider.avatar_url ?? provider.portfolio?.[0]?.imageDataUrl;
      return {
        id: provider.id,
        fullName: provider.full_name,
        businessName: provider.business_name,
        category: categoryById(provider.categoryId).name,
        city: provider.city,
        zipCode: provider.zip_code,
        basePrice: provider.base_price,
        rating: provider.rating,
        reviewCount: provider.review_count,
        badgeTier: badge.badge,
        trustScore: badge.trustScore,
        photoUrl:
          portfolioImage && portfolioImage.length <= 1_500_000
            ? portfolioImage
            : null,
      };
    });
    const snapshot = JSON.stringify(savedPros);
    if (snapshot === savedProSummaryRef.current) return;
    savedProSummaryRef.current = snapshot;

    try {
      window.localStorage.setItem("life-market-saved-pros", snapshot);
    } catch {
      window.setTimeout(
        () =>
          setStatusMsg(
            "Saved Pros could not be updated on this device. Please try again.",
          ),
        0,
      );
    }
    window.dispatchEvent(
      new CustomEvent("life-market:saved-pros-change", {
        detail: savedPros,
      }),
    );
  }, [favorites, providers, bookings, customerReviews]);

  useEffect(() => {
    if (!isSearchOpen) return;
    searchKeywordRef.current?.focus();
    function closeSearch(event: KeyboardEvent) {
      if (event.key === "Escape") setIsSearchOpen(false);
    }
    window.addEventListener("keydown", closeSearch);
    return () => window.removeEventListener("keydown", closeSearch);
  }, [isSearchOpen]);

  useEffect(() => {
    if (!searchFocusRequest) return;
    // No auto-focus on mobile: the on-screen keyboard would cover the card's buttons.
    const isMobile = window.matchMedia("(max-width: 767.98px)").matches;
    if (!isMobile) searchInputRef.current?.focus({ preventScroll: true });
    const alignTop = isMobile || searchFocusRequest.alignTop;
    const target = alignTop ? searchSectionRef.current : searchInputRef.current;
    target?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: alignTop ? "start" : "nearest",
    });
  }, [searchFocusRequest]);

  useEffect(() => {
    let active = true;
    void loadPublicReviews({ limit: 3 }).then((result) => {
      if (active && result.mode === "supabase") setHomeReviews(result.data ?? []);
    });
    return () => {
      active = false;
    };
  }, [reviewsVersion]);

  const storefrontProId = isStorefrontOpen ? selectedPro?.id : undefined;
  useEffect(() => {
    if (!storefrontProId) return;
    let active = true;
    void loadPublicReviews({ providerId: storefrontProId }).then((result) => {
      if (!active || result.mode !== "supabase") return;
      setStorefrontReviews({
        providerId: storefrontProId,
        reviews: result.data ?? [],
        failed: !result.ok,
      });
    });
    return () => {
      active = false;
    };
  }, [storefrontProId, reviewsVersion]);

  useEffect(() => {
    async function loadProviders() {
      try {
        const savedReviews = readCustomerReviews();
        const supabase = getSupabaseClient();
        if (!supabase) {
          setProviders(withCustomerReviewStats(SAMPLE_PROVIDERS, savedReviews));
          return;
        }

        const data = await loadApprovedMarketplacePros(supabase);
        const dbProviders = (data as DbProviderRow[]).map(normalizeDbProvider);
        setProviders(withCustomerReviewStats(dbProviders, savedReviews));
        setSelectedPro(
          (prev) =>
            dbProviders.find((provider) => provider.id === prev?.id) ?? null,
        );
      } catch (error) {
        console.error("Could not load approved Pros:", error);
        setProviders([]);
        setSelectedPro(null);
        setProvidersError("Could not load Pros. Please try again later.");
      } finally {
        setProvidersLoaded(true);
      }
    }
    loadProviders();
  }, []);

  useEffect(() => {
    if (!accountAuthReady) return;
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get("checkout");
    if (checkout !== "success" && checkout !== "cancelled") return;

    const sessionId = params.get("session_id");
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => {
      if (checkout === "cancelled") {
        setStatusMsg(
          "Stripe checkout cancelled. No payment was taken. Resume it in My Bookings before it expires.",
        );
        const url = new URL(window.location.href);
        url.searchParams.delete("checkout");
        url.searchParams.delete("session_id");
        window.history.replaceState(
          {},
          "",
          url.pathname + url.search + url.hash,
        );
        return;
      }
      if (!sessionId) {
        setStatusMsg(
          "The checkout session is missing. Contact support to verify your payment.",
        );
        return;
      }
      if (!accountUserId) {
        setStatusMsg("Sign in to verify your Stripe payment.");
        return;
      }
      void (async () => {
        try {
          const session = await getSupabaseClient()?.auth.getSession();
          const token = session?.data.session?.access_token;
          if (!token || session?.data.session?.user.id !== accountUserId)
            throw new Error("Sign in again to verify your payment.");
          const status = await syncCheckoutSession(
            sessionId,
            token,
            controller.signal,
          );
          if (!active) return;
          if (status === "pending") {
            setStatusMsg(
              "Stripe has not confirmed the payment yet. Reload this page to check again.",
            );
            return;
          }
          setStatusMsg("Payment verified. Your booking is confirmed.");
          const url = new URL(window.location.href);
          if (url.searchParams.get("session_id") === sessionId) {
            url.searchParams.delete("checkout");
            url.searchParams.delete("session_id");
            window.history.replaceState(
              {},
              "",
              url.pathname + url.search + url.hash,
            );
          }
          try {
            await loadBookings();
          } catch (error) {
            console.error(
              "Payment was verified, but bookings could not be refreshed:",
              error,
            );
            if (active)
              setStatusMsg(
                "Payment verified. Bookings could not refresh; reload this page.",
              );
            return;
          }
          if (active)
            window.dispatchEvent(
              new CustomEvent("life-market:bookings-change"),
            );
        } catch (error) {
          if (!active) return;
          console.error(
            "Could not verify the returned Stripe checkout:",
            error,
          );
          setStatusMsg(
            `Payment could not be verified: ${error instanceof Error ? error.message : "Unknown error"} Reload this page to retry.`,
          );
        }
      })();
    }, 0);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [accountAuthReady, accountUserId]);

  useEffect(() => {
    if (!isSupabaseConfigured || !accountPro) return;
    let active = true;
    (async () => {
      setProviderPayoutsLoading(true);
      try {
        const supabase = getSupabaseClient();
        if (!supabase) throw new Error('Supabase client unavailable');
        const { data, error } = await supabase
          .from('provider_payouts')
          .select('id, booking_id, provider_id, customer_id, gross_amount_cents, platform_fee_cents, net_amount_cents, currency, status, available_at, stripe_transfer_id, stripe_payout_id, created_at, updated_at')
          .eq('provider_id', accountPro.id)
          .order('created_at', { ascending: false });
        if (error) throw error;
        if (active) setProviderPayouts(data ?? []);
      } catch (error) {
        console.error('Could not load provider payouts:', error);
      } finally {
        if (active) setProviderPayoutsLoading(false);
      }
    })();
    return () => { active = false; };
  }, [accountPro]);

  // Load the pro's Stripe Connect status for the PAYOUT ACCOUNT card.
  useEffect(() => {
    if (!isSupabaseConfigured || !accountPro) return;
    let active = true;
    (async () => {
      try {
        const supabase = getSupabaseClient();
        if (!supabase) return;
        const { data, error } = await supabase
          .from('pros')
          .select('stripe_account_id, charges_enabled, payouts_enabled, details_submitted, connect_status')
          .eq('id', accountPro.id)
          .maybeSingle();
        if (error || !data) {
          if (active) setProviderConnect({ connected: false, status: 'not_connected' });
          return;
        }
        if (!active) return;
        const connected = Boolean(
          data.payouts_enabled || data.charges_enabled || data.details_submitted,
        );
        setProviderConnect({
          connected,
          status: (data.connect_status as 'not_connected' | 'pending' | 'connected') ?? 'pending',
        });
      } catch {
        if (active) setProviderConnect({ connected: false, status: 'not_connected' });
      }
    })();
    return () => {
      active = false;
    };
  }, [accountPro]);

  // After Stripe onboarding, ask for the real status and tell the Pro.
  // Returning from Stripe does not mean that onboarding was completed.
  useEffect(() => {
    if (!stripeReturn || !accountAuthReady) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!accountUserId) {
        setStatusMsg("Sign in with your Pro account to see your Stripe status.");
        return;
      }
      if (!accountPro?.id) return;
      void (async () => {
        try {
          const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
          if (!token) throw new Error("Missing session");
          const response = await fetch("/api/stripe/connect/onboard", {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) throw new Error(`Status check failed: ${response.status}`);
          const data = await response.json();
          if (!active) return;
          setProviderConnect({
            connected: data.status === "connected",
            status: data.status,
          });
          setStatusMsg(
            data.status === "connected"
              ? "Your Stripe account is connected and verified."
              : stripeReturn === "refresh"
                ? "Your Stripe link expired. Press “Add a Stripe Account” to continue."
                : data.needsInfo
                  ? "Stripe setup is not finished. Press “Add a Stripe Account” to continue."
                  : "Stripe is still verifying your account. Check back later.",
          );
          const url = new URL(window.location.href);
          url.searchParams.delete("stripeconnect");
          window.history.replaceState({}, "", url.pathname + url.search + url.hash);
          setStripeReturn(null);
        } catch (error) {
          console.warn("Could not check the Stripe status:", error);
          if (active)
            setStatusMsg("We could not check your Stripe status. Reload the page to try again.");
        }
      })();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [stripeReturn, accountAuthReady, accountUserId, accountPro?.id]);

  // My Bookings is long too: a button far down the list must show its message.
  useEffect(() => {
    if (isBookingsOpen && statusMsg) bookingsNoticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [isBookingsOpen, statusMsg]);

  // The Pro screen is long, so bring a new message into view.
  useEffect(() => {
    if (isProMode && statusMsg) proNoticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [isProMode, statusMsg]);

  // Ensure the pro's assigned jobs are present in `bookings` even if the general
  // load didn't include them (e.g. provider_id stored under the pro id but the
  // session-scoped pro lookup was empty). Direct fallback query by provider_id.
  // Re-runs when bookings finish loading so the provider rows merge last and
  // aren't overwritten by a later customer-only refresh.
  useEffect(() => {
    if (!isSupabaseConfigured || !accountPro) return;
    if (!bookingsLoaded) return;
    let active = true;
    (async () => {
      try {
        if (accountUserIdRef.current) queueOldChecklistMarks(accountUserIdRef.current);
        const since = checklistSequence();
        // Fetch the pro's assigned bookings server-side (service role, bypasses
        // the client RLS subquery on public.pros) so the dashboard always shows
        // every job assigned to this pro, even if the client RLS/lookup hides them.
        const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
        const response = await fetch("/api/pro/bookings", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (response.ok) {
          const payload = await response.json().catch(() => ({}));
          const rows = (payload?.bookings ?? []) as unknown as Record<string, unknown>[];
          if (rows.length === 0) return;
          const providerLocal = rows.map((row, index) => toLocalRow(row, index));
          setProProviderBookings(providerLocal);
          const merged = mergeBookingLists(
            bookingsRef.current,
            providerLocal as unknown as LocalBooking[],
            readLocalBookings() as LocalBooking[],
          );
          if (!active) return;
          commitBookings(withServerBookings(merged, providerLocal, since), false);
          return;
        }
        // Fallback to a direct authenticated query if the server route is unavailable.
        const supabase = getSupabaseClient();
        if (!supabase) return;
        const { data: providerBookings, error: providerError } = await supabase
          .from('bookings')
          .select(PRO_BOOKING_COLUMNS)
          .eq('provider_id', accountPro.id)
          .order('created_at', { ascending: false });
        if (providerError) throw providerError;
        const providerRows = ((providerBookings ?? []) as unknown as Record<string, unknown>[])
          .map((row) => forPro(row, accountUserIdRef.current ?? ""));
        if (providerRows.length === 0) return;
        const providerLocal = providerRows.map((row, index) => toLocalRow(row, index));
        setProProviderBookings(providerLocal);
        const merged = mergeBookingLists(
          bookingsRef.current,
          providerLocal as unknown as LocalBooking[],
          readLocalBookings() as LocalBooking[],
        );
        if (!active) return;
        commitBookings(withServerBookings(merged, providerLocal, since), false);
      } catch (error) {
        if (typeof console !== "undefined") {
          console.error("[pro-provider-fallback] failed:", error);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [accountPro, bookingsLoaded]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const savedSettings = JSON.parse(
            window.localStorage.getItem("life-market-storefront-settings") ??
              "{}",
          ) as { basePrice?: number; customAddOns?: AddOn[] };
          if (typeof savedSettings.basePrice === "number") {
            setProBasePrice(savedSettings.basePrice);
          }
          if (Array.isArray(savedSettings.customAddOns)) {
            setProviders((current) =>
              current.map((provider) =>
                provider.id === "sample-cleaning-1"
                  ? {
                      ...provider,
                      base_price:
                        typeof savedSettings.basePrice === "number"
                          ? savedSettings.basePrice
                          : provider.base_price,
                      hourly_rate:
                        typeof savedSettings.basePrice === "number"
                          ? roundMoney(savedSettings.basePrice / 2)
                          : provider.hourly_rate,
                      custom_addons: savedSettings.customAddOns,
                    }
                  : provider,
              ),
            );
          }
          const since = checklistSequence();
          const remote = await loadBookings();
          if (remote.ok && remote.mode === "supabase")
            clearResolvedConflictNotices(remote.data ?? [], true);
          const local = localBookingsForMode(
            remote.mode,
            readLocalBookings() as LocalBooking[],
          );
          const current = localBookingsForMode(
            remote.mode,
            bookingsRef.current,
          );
          const merged = mergeBookingLists(remote.data ?? [], local, current);
          setBookingsMode(remote.mode);
          const hydrated =
            remote.mode === "supabase"
              ? withServerBookings(merged, remote.data ?? [], since)
              : mergeVerifiedPayments(merged, remote.data ?? []);
          restoreReviewsFromBookings(hydrated);
          commitBookings(hydrated, false);
          window.dispatchEvent(
            new CustomEvent("life-market:bookings-change", {
              detail: { skipReload: true },
            }),
          );
          setBookingsLoaded(true);
          if (!remote.ok) {
            setStatusMsg(
              `Could not sync bookings from Supabase. Showing saved bookings on this device. ${
                remote.error ?? ""
              }`.trim(),
            );
          }
        } catch (error) {
          console.error("Could not hydrate bookings.", error);
          const fallback = mergeBookingLists(
            readLocalBookings() as LocalBooking[],
            bookingsRef.current,
          );
          const hydrated = fallback;
          restoreReviewsFromBookings(hydrated);
          commitBookings(hydrated, false);
          setBookingsLoaded(true);
          setStatusMsg(
            "Could not fully sync bookings. Showing saved bookings on this device.",
          );
        }
      })();
    }, 0);

    function openBookings() {
      setNotificationNavigation(null);
      setIsBookingsOpen(true);
      syncBookings();
    }
    function closeProDashboard() {
      setIsProMode(false);
    }
    function openProDashboard() {
      setIsProMode(true);
      setIsBookingsOpen(false);
      setNotificationNavigation(null);
      // Ensure the pro's assigned jobs are loaded into `bookings` (includes
      // provider bookings) before rendering the dashboard.
      const since = checklistSequence();
      void loadBookings().then((result) => {
        if (result.ok && result.mode === "supabase") {
          const merged = mergeBookingLists(
            result.data ?? [],
            localBookingsForMode(result.mode, readLocalBookings() as LocalBooking[]),
            localBookingsForMode(result.mode, bookingsRef.current),
          );
          commitBookings(withServerBookings(merged, result.data ?? [], since), false);
        }
      });
    }
    function showCustomerSection(event: Event) {
      const detail =
        event instanceof CustomEvent
          ? (event.detail as { sectionId?: string })
          : {};
      const requestedSection = detail.sectionId ?? "";
      const sectionId = ["categories", "pros", "how-it-works"].includes(
        requestedSection,
      )
        ? requestedSection
        : "categories";
      setIsProMode(false);
      setIsBookingsOpen(false);
      setIsBookingOpen(false);
      setIsStorefrontOpen(false);
      setConfirmedBooking(null);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const target = document.getElementById(sectionId);
          target?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });
    }
    function syncBookings(event?: Event) {
      const detail =
        event instanceof CustomEvent
          ? (event.detail as
              | {
                  removedBookingCodes?: string[];
                  reconciledBookings?: BookingData[];
                  skipReload?: boolean;
                }
              | undefined)
          : undefined;
      if (detail?.skipReload) return;
      if (
        detail?.removedBookingCodes?.length ||
        detail?.reconciledBookings?.length
      ) {
        clearResolvedConflictNotices(detail.reconciledBookings ?? []);
        const replaced = new Set([
          ...(detail.removedBookingCodes ?? []),
          ...(detail.reconciledBookings ?? []).map((booking) => booking.code),
        ]);
        commitBookings(
          withPendingChecklists(
            accountUserIdRef.current,
            mergeBookingLists(
              bookingsRef.current.filter(
                (booking) => !replaced.has(booking.code),
              ),
              detail.reconciledBookings ?? [],
            ),
          ),
          false,
        );
      }
      const since = checklistSequence();
      void loadBookings()
        .then((result) => {
          if (result.ok && result.mode === "supabase")
            clearResolvedConflictNotices(result.data ?? [], true);
          const merged = mergeBookingLists(
            result.data ?? [],
            localBookingsForMode(
              result.mode,
              readLocalBookings() as LocalBooking[],
            ),
            localBookingsForMode(result.mode, bookingsRef.current),
          );
          const guarded =
            result.mode === "supabase"
              ? withServerBookings(merged, result.data ?? [], since)
              : mergeVerifiedPayments(merged, result.data ?? []);
          setBookingsMode(result.mode);
          restoreReviewsFromBookings(guarded);
          commitBookings(guarded, false);
          setBookingsLoaded(true);
          if (!result.ok) {
            setStatusMsg(
              `Bookings could not sync from Supabase: ${result.error ?? "Unknown error"}`,
            );
          }
        })
        .catch((error: unknown) => {
          console.error("Could not refresh bookings.", error);
          const fallback = mergeBookingLists(
            readLocalBookings() as LocalBooking[],
            bookingsRef.current,
          );
          commitBookings(fallback, false);
          setBookingsLoaded(true);
          setStatusMsg(
            "Bookings could not refresh. Showing saved bookings on this device.",
          );
        });
    }
    // Another tab changing an unrelated setting is no reason to reload bookings.
    function syncFromOtherTab(event: StorageEvent) {
      if (event.key === null || event.key === "life-market-bookings") syncBookings();
    }
    window.addEventListener("life-market:open-bookings", openBookings);
    window.addEventListener("life-market:open-pro-dashboard", openProDashboard);
    window.addEventListener("life-market:close-pro-dashboard", closeProDashboard);
    window.addEventListener(
      "life-market:show-customer-section",
      showCustomerSection,
    );
    window.addEventListener("life-market:bookings-change", syncBookings);
    window.addEventListener("life-market:auth-change", syncBookings);
    window.addEventListener("storage", syncFromOtherTab);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("life-market:open-bookings", openBookings);
      window.removeEventListener(
        "life-market:open-pro-dashboard",
        openProDashboard,
      );
      window.removeEventListener(
        "life-market:close-pro-dashboard",
        closeProDashboard,
      );
      window.removeEventListener(
        "life-market:show-customer-section",
        showCustomerSection,
      );
      window.removeEventListener("life-market:bookings-change", syncBookings);
      window.removeEventListener("life-market:auth-change", syncBookings);
      window.removeEventListener("storage", syncFromOtherTab);
    };
  }, []);

  useEffect(() => {
    if (
      !isBookingOpen &&
      !isStorefrontOpen &&
      !isBookingsOpen &&
      !confirmedBooking
    )
      return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsBookingOpen(false);
        setIsStorefrontOpen(false);
        setIsBookingsOpen(false);
        setConfirmedBooking(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isBookingOpen, isStorefrontOpen, isBookingsOpen, confirmedBooking]);

  useEffect(() => {
    if (!isBookingsOpen) return;
    document.body.classList.add("overflow-hidden");
    bookingsDrawerRef.current?.scrollTo({ top: 0 });
    return () => {
      document.body.classList.remove("overflow-hidden");
    };
  }, [isBookingsOpen]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("life-market:bookings-state", { detail: { open: isBookingsOpen } }));
  }, [isBookingsOpen]);

  useEffect(() => {
    function closeBookingsFromNav() {
      setIsBookingsOpen(false);
    }
    window.addEventListener("life-market:close-bookings", closeBookingsFromNav);
    return () => window.removeEventListener("life-market:close-bookings", closeBookingsFromNav);
  }, []);

  const searchTerms = serviceSearch
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const activeArea = neighborhoodById(areaFilter);
  const displayableProviders = providers.filter(isDisplayablePro);
  const filtered = displayableProviders
    .filter((provider) => {
      if (!providerMatchesLosAngelesArea(provider, zipFilter, activeArea?.zips))
        return false;
      if (
        selectedCategory !== "all" &&
        provider.categoryId !== selectedCategory
      )
        return false;
      if (searchTerms.length === 0) return true;
      const category = categoryById(provider.categoryId);
      const scope = serviceScope(provider.categoryId);
      const searchableText = [
        provider.full_name,
        provider.business_name,
        category.name,
        category.subtitle,
        translateKnown("es", category.name),
        translateKnown("zh", category.name),
        translateKnown("es", category.subtitle),
        translateKnown("zh", category.subtitle),
        CATEGORY_SEARCH_TERMS[provider.categoryId],
        ...effectiveAddOns(provider).map((addOn) => addOn.label),
        ...scope.included,
        ...scope.excluded,
      ]
        .join(" ")
        .toLowerCase();
      return searchTerms.every((term) => searchableText.includes(term));
    })
    .sort(
      (a, b) =>
        loyaltyTierRank(loyaltyFor(b).tier) -
          loyaltyTierRank(loyaltyFor(a).tier) || b.rating - a.rating,
    );

  const selectedAddOnIds = selectedPro
    ? (selectedAddOnIdsByProvider[selectedPro.id] ?? [])
    : [];
  const selectedQuote = selectedPro
    ? quoteFor(selectedPro, hours, selectedAddOnIds)
    : null;

  function toggleAddOn(providerId: string, addOnId: string) {
    setSelectedAddOnIdsByProvider((prev) => {
      const current = prev[providerId] ?? [];
      const next = current.includes(addOnId)
        ? current.filter((id) => id !== addOnId)
        : [...current, addOnId];
      return { ...prev, [providerId]: next };
    });
  }

  function scrollToPros() {
    document
      .getElementById("pros")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // Validates the draft location; returns the filters to apply, or null after showing a message.
  function resolveSearchLocation(): { zip: string; area: string } | null {
    const zip = searchDraftZip.trim();
    if (!isValidLosAngelesZip(zip)) {
      setSearchNotice(
        /^\d{5}$/.test(zip)
          ? `${zip} is outside Los Angeles. Enter a valid five-digit Los Angeles ZIP code.`
          : "Enter a valid five-digit Los Angeles ZIP code.",
      );
      return null;
    }
    setSearchNotice("");
    return { zip, area: searchDraftArea };
  }

  function applyServiceSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setHasSearchedZip(false);
    const location = resolveSearchLocation();
    if (!location) return;
    setServiceSearches((previous) => ({
      ...previous,
      [selectedCategory]: searchDraftKeyword.trim(),
    }));
    setSearchDraftKeywords((previous) => ({
      ...previous,
      [selectedCategory]: searchDraftKeyword.trim(),
    }));
    setZipFilter(location.zip);
    setAreaFilter(location.area);
    setHasSearchedZip(true);
    setIsSearchOpen(false);
    scrollToPros();
  }

  function selectSearchCategory(categoryId: CategoryId) {
    setSelectedCategory(categoryId);
    setHasSearchedZip(false);
    setSearchNotice("");
    searchKeywordRef.current?.focus();
  }

  function openCategorySearch(categoryId: CategoryId, alignTop = false) {
    setSelectedCategory(categoryId);
    setHasSearchedZip(false);
    setSearchNotice("");
    setSearchFocusRequest({ alignTop });
  }

  function clearSearchFilters() {
    setSelectedCategory("all");
    setHasSearchedZip(false);
    setServiceSearches((previous) => ({
      ...previous,
      all: "",
      [selectedCategory]: "",
    }));
    setZipFilter("");
    setAreaFilter("");
    setSearchDraftKeywords((previous) => ({
      ...previous,
      all: "",
      [selectedCategory]: "",
    }));
    setSearchDraftZip("");
    setSearchDraftArea("");
    setSearchNotice("");
    setIsSearchOpen(false);
  }

  const toggleFavorite = useCallback(
    (providerId: string) => {
      const next = favorites.includes(providerId)
        ? favorites.filter((id) => id !== providerId)
        : [...favorites, providerId];
      setFavorites(next);
      window.localStorage.setItem(
        "life-market-favorites",
        JSON.stringify(next),
      );
    },
    [favorites],
  );

  function applySavedAddress(address: SavedAddress | undefined) {
    setSelectedAddressId(address?.id ?? "");
    setCustomerAddress(address?.street ?? "");
    setCustomerCity(address?.city ?? "");
    setCustomerZip(address?.zip ?? "");
  }

  async function saveAddress() {
    const label = addressLabel.trim();
    const street = addressStreet.trim();
    const city = addressCity.trim();
    const zip = addressZip.trim();
    if (!label || !street || !city) {
      setAddressNotice("Enter an address label, street address, and city.");
      return;
    }
    if (!isValidLosAngelesZip(zip)) {
      setAddressNotice(
        `${zip ? `${zip} is outside Los Angeles. ` : ""}Enter a valid five-digit Los Angeles ZIP code.`,
      );
      return;
    }
    const address: SavedAddress = {
      id: createLocalId("address"),
      label,
      street,
      city,
      zip,
      isDefault:
        savedAddresses.length === 0 ||
        !savedAddresses.some((item) => item.isDefault),
    };
    const next = [...savedAddresses, address];
    if (
      !(await persistSavedAddresses(next, (userId) =>
        saveSavedAddress(address, userId),
      ))
    )
      return;
    applySavedAddress(address);
    setAddressLabel("");
    setAddressStreet("");
    setAddressCity("");
    setAddressZip("");
    setAddressNotice("Address saved.");
  }

  async function setDefaultAddress(addressId: string) {
    const next = savedAddresses.map((address) => ({
      ...address,
      isDefault: address.id === addressId,
    }));
    if (
      !(await persistSavedAddresses(next, (userId) =>
        setRemoteDefaultSavedAddress(addressId, userId),
      ))
    )
      return;
    applySavedAddress(next.find((address) => address.id === addressId));
  }

  async function removeSavedAddress(addressId: string) {
    const removedWasDefault = savedAddresses.find(
      (address) => address.id === addressId,
    )?.isDefault;
    const next = savedAddresses.filter((address) => address.id !== addressId);
    if (
      savedAddresses.find((address) => address.id === addressId)?.isDefault &&
      next.length > 0
    ) {
      next[0] = { ...next[0], isDefault: true };
    }
    if (
      !(await persistSavedAddresses(next, async (userId) => {
        const deleteResult = await deleteRemoteSavedAddress(addressId, userId);
        if (!deleteResult.ok || !removedWasDefault || !next[0])
          return deleteResult;
        return setRemoteDefaultSavedAddress(next[0].id, userId);
      }))
    )
      return;
    if (selectedAddressId === addressId)
      applySavedAddress(next.find((address) => address.isDefault) ?? next[0]);
  }

  function saveReview(code: string) {
    const booking = bookings.find((item) => item.code === code);
    if (!booking || booking.status !== "Completed" || booking.customerRating)
      return;
    const draft = reviewDrafts[code] ?? { rating: 5, comment: "" };
    const comment = draft.comment.trim();
    if (!comment) {
      setStatusMsg("Add a short comment before submitting your review.");
      return;
    }
    const review: CustomerReview = {
      id: `review-${code}`,
      providerId: booking.providerId,
      bookingCode: booking.code,
      name:
        booking.customerName || customerName.trim() || "Los Angeles Customer",
      rating: draft.rating,
      date: new Date().toLocaleDateString("en-US", {
        month: "short",
        year: "numeric",
      }),
      service: booking.category,
      text: comment,
    };
    const nextReviews = [
      review,
      ...customerReviews.filter((item) => item.bookingCode !== code),
    ];
    setCustomerReviews(nextReviews);
    window.localStorage.setItem(
      "life-market-customer-reviews",
      JSON.stringify(nextReviews),
    );
    void saveCustomerReview(review);
    const provider = providers.find((item) => item.id === booking.providerId);
    if (provider) {
      const count = Math.max(0, provider.review_count);
      const rating = Number(
        ((provider.rating * count + review.rating) / (count + 1)).toFixed(1),
      );
      setProviders((current) =>
        current.map((item) =>
          item.id === provider.id
            ? {
                ...item,
                rating,
                review_count: count + 1,
                badge_review_count:
                  item.badge_review_count === undefined ? undefined : count + 1,
              }
            : item,
        ),
      );
      setSelectedPro((current) =>
        current?.id === provider.id
          ? {
              ...current,
              rating,
              review_count: count + 1,
              badge_review_count:
                current.badge_review_count === undefined
                  ? undefined
                  : count + 1,
            }
          : current,
      );
    }
    persistBookings(
      bookings.map((item) =>
        item.code === code
          ? { ...item, customerRating: review.rating, customerReview: comment }
          : item,
      ),
    );
    recordNotification(
      "review",
      "Review submitted",
      `Your review for ${booking.providerName} was saved.`,
      {
        bookingId: booking.id,
        bookingCode: booking.code,
        providerId: booking.providerId,
      },
    );
    setStatusMsg("Thanks for sharing your review.");
  }

  function bookAgain(booking: LocalBooking) {
    const provider =
      providers.find((item) => item.id === booking.providerId) ??
      providers.find(
        (item) =>
          item.business_name === booking.businessName &&
          categoryById(item.categoryId).name === booking.category,
      );
    if (!provider) {
      setStatusMsg(
        "This provider is not currently available. Browse the marketplace to find another pro.",
      );
      return;
    }
    const address =
      savedAddresses.find((item) => item.id === booking.savedAddressId) ??
      (booking.customerAddress || booking.customerCity || booking.customerZip
        ? {
            id: booking.savedAddressId,
            label: "",
            street: booking.customerAddress ?? "",
            city: booking.customerCity ?? "",
            zip: booking.customerZip ?? "",
            isDefault: false,
          }
        : undefined);
    const selectedIds = effectiveAddOns(provider)
      .filter((addOn) => booking.addOns.includes(addOn.label))
      .map((addOn) => addOn.id);
    setIsBookingsOpen(false);
    openBooking(provider, {
      selectedAddOnIds: selectedIds,
      hours: booking.hours,
      address,
    });
  }

  const openBooking = useCallback(
    (
      pro: Provider,
      prefill?: {
        selectedAddOnIds?: string[];
        hours?: number;
        address?: Partial<SavedAddress>;
      },
    ) => {
      const address =
        prefill?.address ??
        savedAddresses.find((item) => item.id === selectedAddressId) ??
        savedAddresses.find((item) => item.isDefault) ??
        savedAddresses[0];
      setSelectedPro(pro);
      setHours(prefill?.hours ?? 2);
      if (prefill?.selectedAddOnIds) {
        setSelectedAddOnIdsByProvider((current) => ({
          ...current,
          [pro.id]: prefill.selectedAddOnIds ?? [],
        }));
      }
      setSelectedAddressId(
        address?.id && savedAddresses.some((item) => item.id === address.id)
          ? address.id
          : "",
      );
      setCustomerAddress(address?.street ?? "");
      setCustomerCity(address?.city ?? "");
      setCustomerZip(address?.zip ?? (zipFilter || profileDefaultZip));
      setStatusMsg("");
      setLegalAcknowledged(false);
      setInAppMessage("");
      setBookingDraftAttachments([]);
      setContactWarning("");
      setPreferredDate(dateKey(getNext14Days()[0]));
      setPreferredTimeSlot("morning");
      setAlternateDate("");
      setAlternateTimeSlot("");
      setConfirmedBooking(null);
      pendingCheckoutRef.current = null;
      setBookingReview(null);
      setIsBookingOpen(true);
    },
    [savedAddresses, selectedAddressId, profileDefaultZip, zipFilter],
  );

  useEffect(() => {
    function openSavedPro(event: Event) {
      const detail =
        event instanceof CustomEvent
          ? (event.detail as { providerId?: unknown; action?: unknown })
          : null;
      if (typeof detail?.providerId !== "string") return;
      const provider = providers.find((item) => item.id === detail.providerId);
      if (!provider) {
        setStatusMsg("This Pro is no longer available in the marketplace.");
        return;
      }

      setIsProMode(false);
      setIsBookingsOpen(false);
      setIsSearchOpen(false);
      if (detail.action === "book") {
        setIsStorefrontOpen(false);
        openBooking(provider);
      } else {
        setIsBookingOpen(false);
        setIsStorefrontOpen(true);
        setSelectedPro(provider);
      }
    }

    window.addEventListener("life-market:open-saved-pro", openSavedPro);
    return () =>
      window.removeEventListener("life-market:open-saved-pro", openSavedPro);
  }, [providers, openBooking]);

  useEffect(() => {
    if (!providersLoaded) return;
    const url = new URL(window.location.href);
    const action = url.searchParams.get("savedAction");
    const providerId = url.searchParams.get("proId");
    if (!providerId || (action !== "profile" && action !== "book")) return;

    const timer = window.setTimeout(() => {
      window.history.replaceState({}, "", window.location.pathname);
      window.dispatchEvent(
        new CustomEvent("life-market:open-saved-pro", {
          detail: { providerId, action },
        }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [providersLoaded]);

  useEffect(() => {
    function removeSavedPro(event: Event) {
      const detail =
        event instanceof CustomEvent
          ? (event.detail as { providerId?: unknown })
          : null;
      if (typeof detail?.providerId === "string")
        toggleFavorite(detail.providerId);
    }

    window.addEventListener("life-market:remove-saved-pro", removeSavedPro);
    return () =>
      window.removeEventListener(
        "life-market:remove-saved-pro",
        removeSavedPro,
      );
  }, [toggleFavorite]);

  function persistBookings(next: LocalBooking[]) {
    const previous = bookingsRef.current;
    const committed = normalizeBookingIdentities(next);
    commitBookings(committed);
    const changedBookings = committed.filter((booking) => {
      const previousBooking = previous.find(
        (item) => item.code === booking.code,
      );
      return (
        !previousBooking ||
        JSON.stringify(previousBooking) !== JSON.stringify(booking)
      );
    });
    for (const booking of changedBookings) {
      void saveBooking(booking as unknown as BookingData);
    }
  }

  function acceptBooking(code: string) {
    const choice = selectedJobChoice[code] ?? "primary";
    const next = bookings.map((booking) => {
      if (booking.code !== code) return booking;
      const acceptedDate =
        choice === "alternate" && booking.alternateDate
          ? booking.alternateDate
          : booking.date;
      const acceptedTimeSlot =
        choice === "alternate" && booking.alternateTimeSlot
          ? booking.alternateTimeSlot
          : booking.timeSlot;
      return {
        ...booking,
        status: "Confirmed" as const,
        acceptedDate,
        acceptedTimeSlot,
      };
    });
    persistBookings(next);
    const confirmed = next.find((booking) => booking.code === code);
    if (confirmed) {
      recordNotification(
        "booking",
        "Booking Confirmed",
        `${confirmed.providerName} confirmed your service request.`,
        { bookingId: confirmed.id, bookingCode: confirmed.code },
      );
    }
  }

  function completeBooking(code: string) {
    const next = bookings.map((booking) =>
      booking.code === code
        ? { ...booking, status: "Completed" as const }
        : booking,
    );
    persistBookings(next);
    const completed = next.find((booking) => booking.code === code);
    if (completed) {
      recordNotification(
        "service",
        "Service marked complete",
        `The service checklist for ${completed.providerName} was marked complete.`,
        { bookingId: completed.id, bookingCode: completed.code },
      );
    }
  }

  // Completion opens on the service date (Los Angeles time).
  function completionTooEarly(booking: LocalBooking): boolean {
    return (
      isSupabaseConfigured &&
      /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(booking.id || "") &&
      !serviceDateReached(booking.acceptedDate || booking.date)
    );
  }

  function applyCancellation(code: string, result: CancellationResult) {
    const current =
      bookings.find((item) => item.code === code) ??
      (proProviderBookings.find((item) => item.code === code) as unknown as LocalBooking | undefined);
    if (!current) return;
    const updated: LocalBooking = {
      ...current,
      status: "Cancelled",
      cancelledAt: current.cancelledAt ?? new Date().toISOString(),
      cancelledBy: result.cancelledBy,
      cancellationFee: result.feeCents / 100,
      refundedAmount: result.refunded ? result.refundCents / 100 : 0,
      paymentStatus:
        result.refunded && result.refundCents > 0 && result.feeCents === 0
          ? "refunded"
          : current.paymentStatus,
    };
    persistBookings(
      bookings.map((item) => (item.code === code ? updated : item)),
    );
    setProProviderBookings((rows) =>
      rows.map((item) =>
        item.code === code ? (updated as unknown as BookingData) : item,
      ),
    );
    recordNotification(
      "booking",
      t("Booking cancelled"),
      t("The booking was cancelled."),
      { bookingId: updated.id, bookingCode: updated.code },
    );
  }

  async function confirmProCompletion(code: string) {
    if (completionInFlight) return;
    const booking = bookings.find((item) => item.code === code);
    if (!booking) return;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      booking.id || "",
    );
    if (!isSupabaseConfigured || !booking.id || !isUuid) {
      completeBooking(code);
      return;
    }
    setCompletionInFlight(true);
    try {
      const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
      if (!token) {
        setStatusMsg("Sign in required to confirm job completion.");
        return;
      }
      const response = await fetch(`/api/bookings/complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ bookingId: booking.id || "", role: "pro" }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        setStatusMsg(body?.error ?? "Could not confirm job completion.");
        return;
      }
      const data = await response.json();
      const next = bookings.map((item) =>
        item.code === code
          ? {
              ...item,
              proCompletedAt: data.pro_completed_at ?? item.proCompletedAt,
              customerCompletedAt: data.customer_completed_at ?? item.customerCompletedAt,
              status:
                data.status === 'completed'
                  ? "Completed"
                  : data.status === 'pending_confirmation'
                    ? "Pending confirmation"
                    : item.status,
            }
          : item,
      );
      persistBookings(next);
      const updated = next.find((item) => item.code === code);
      setProProviderBookings((current) =>
        current.map((item) =>
          item.code === code && updated ? (updated as unknown as BookingData) : item,
        ),
      );
      if (updated) {
        recordNotification(
          "service",
          t("Job completion confirmed"),
          t("You confirmed job completion"),
          { bookingId: updated.id, bookingCode: updated.code },
        );
      }
    } catch {
      setStatusMsg("Could not confirm job completion.");
    } finally {
      setCompletionInFlight(false);
    }
  }

  async function submitCustomerReview(
    code: string,
    rating: number,
    comment: string,
  ) {
    if (completionInFlight) return;
    const booking = bookings.find((item) => item.code === code);
    if (!booking) return;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      booking.id || "",
    );
    if (!isSupabaseConfigured || !booking.id || !isUuid) {
      saveReview(code);
      return;
    }
    setCompletionInFlight(true);
    try {
      const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
      if (!token) {
        setStatusMsg("Sign in required to submit a review.");
        return;
      }
      const response = await fetch(`/api/bookings/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ bookingId: booking.id, rating, comment }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        customer_rating?: number;
        customer_review?: string;
      };
      // An "already reviewed" answer also returns the saved review.
      if (data.customer_rating && data.customer_review) {
        commitBookings(
          bookingsRef.current.map((item) =>
            item.code === code
              ? {
                  ...item,
                  customerRating: data.customer_rating,
                  customerReview: data.customer_review,
                }
              : item,
          ),
        );
      }
      if (!response.ok) {
        setStatusMsg(data.error ?? "Could not submit your review.");
        return;
      }
      setReviewDrafts((current) => {
        const nextDrafts = { ...current };
        delete nextDrafts[code];
        return nextDrafts;
      });
      recordNotification(
        "review",
        t("Review submitted"),
        t("Your review for {name} was saved.", { name: booking.providerName }),
        {
          bookingId: booking.id,
          bookingCode: booking.code,
          providerId: booking.providerId,
        },
      );
      setStatusMsg("Thanks for sharing your review.");
      setReviewsVersion((current) => current + 1);
    } catch {
      setStatusMsg("Could not submit your review.");
    } finally {
      setCompletionInFlight(false);
    }
  }

  async function confirmCustomerCompletion(code: string) {
    if (completionInFlight) return;
    const booking = bookings.find((item) => item.code === code);
    if (!booking) return;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      booking.id || "",
    );
    if (!isSupabaseConfigured || !booking.id || !isUuid) {
      saveReview(code);
      return;
    }
    setCompletionInFlight(true);
    try {
      const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
      if (!token) {
        setStatusMsg("Sign in required to confirm job completion.");
        return;
      }
      const response = await fetch(`/api/bookings/complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ bookingId: booking.id || "", role: "customer" }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        setStatusMsg(body?.error ?? "Could not confirm job completion.");
        return;
      }
      const data = (await response.json()) as {
        customer_completed_at?: string;
        status?: string;
        bothConfirmed?: boolean;
      };
      const next: LocalBooking[] = bookings.map((item) =>
        item.code === code
          ? ({
              ...item,
              customerCompletedAt: data.customer_completed_at ?? item.customerCompletedAt,
              status:
                data.status === 'completed'
                  ? "Completed"
                  : data.status === 'pending_confirmation'
                    ? "Pending confirmation"
                    : item.status,
            } as LocalBooking)
          : item,
      );
      persistBookings(next);
      const completed = next.find((item) => item.code === code && item.status === "Completed");
      if (completed?.id && completed.serviceProof) {
        // Move the completion proof into private storage and mark it immutable.
        void (async () => {
          const uploadResult = await persistProofToStorage(completed.id, completed.serviceProof ?? {});
          if (!uploadResult.ok && typeof console !== 'undefined') {
            console.warn('[proof] storage upload failed:', uploadResult.error);
          }
          const result = await fetchBookingProofSignedUrls(completed.id);
          if (accountUserIdRef.current == null) return;
          setBookings((current) =>
            current.map((item) => {
              if (item.code !== code) return item;
              const merged: ServiceProof = { ...(item.serviceProof ?? {}) };
              const errors: string[] = [];
              for (const phase of [result.before, result.after]) {
                if (phase.error) {
                  errors.push(`${phase.kind}: ${phase.error} (storage_path=${phase.storagePath || 'n/a'})`);
                  if (typeof console !== 'undefined') {
                    console.warn('[proof] completion sign failed', phase.kind, phase.error);
                  }
                }
                if (phase.url) merged[phase.kind] = result.proof[phase.kind];
              }
              return {
                ...item,
                serviceProof: merged,
                proofLockedAt: new Date().toISOString(),
                proofStorageErrors: errors,
              };
            }),
          );
        })();
      }
      const updated = next.find((item) => item.code === code);
      if (updated) {
        recordNotification(
          "service",
          t("Job completion confirmed"),
          data.bothConfirmed
            ? t("Both parties confirmed job completion")
            : t("You confirmed job completion"),
          { bookingId: updated.id, bookingCode: updated.code },
        );
      }
    } catch {
      setStatusMsg("Could not confirm job completion.");
    } finally {
      setCompletionInFlight(false);
    }
  }

  function updateProBasePrice(value: string) {
    const nextPrice = Math.max(0, Number(value) || 0);
    setProBasePrice(nextPrice);
    setProviders((current) =>
      current
        .map((provider) =>
          provider.id === "sample-cleaning-1"
            ? {
                ...provider,
                base_price: nextPrice,
                hourly_rate: roundMoney(nextPrice / 2),
              }
            : provider,
        )
        .map((provider) => {
          if (provider.id === "sample-cleaning-1") {
            window.localStorage.setItem(
              "life-market-storefront-settings",
              JSON.stringify({
                basePrice: nextPrice,
                customAddOns: provider.custom_addons ?? [],
              }),
            );
          }
          return provider;
        }),
    );
  }

  function addProAddOn() {
    const label = newAddOnLabel.trim();
    const price = Math.max(0, Number(newAddOnPrice) || 0);
    if (!label) return;
    setProviders((current) =>
      current
        .map((provider) =>
          provider.id === "sample-cleaning-1"
            ? {
                ...provider,
                custom_addons: [
                  ...(provider.custom_addons ?? []),
                  { id: createLocalId("custom-addon"), label, price },
                ],
              }
            : provider,
        )
        .map((provider) => {
          if (provider.id === "sample-cleaning-1") {
            window.localStorage.setItem(
              "life-market-storefront-settings",
              JSON.stringify({
                basePrice: provider.base_price,
                customAddOns: provider.custom_addons ?? [],
              }),
            );
          }
          return provider;
        }),
    );
    setNewAddOnLabel("");
  }

  function removeProAddOn(addOnId: string) {
    setProviders((current) =>
      current
        .map((provider) =>
          provider.id === "sample-cleaning-1"
            ? {
                ...provider,
                custom_addons: (provider.custom_addons ?? []).filter(
                  (addOn) => addOn.id !== addOnId,
                ),
              }
            : provider,
        )
        .map((provider) => {
          if (provider.id === "sample-cleaning-1") {
            window.localStorage.setItem(
              "life-market-storefront-settings",
              JSON.stringify({
                basePrice: provider.base_price,
                customAddOns: provider.custom_addons ?? [],
              }),
            );
          }
          return provider;
        }),
    );
  }

  function sendThreadMessage(
    code: string,
    sender: ChatMessage["sender"],
    rawText: string,
    attachments: ImageAttachment[],
  ) {
    const masked = maskContactDetails(rawText);
    const message: ChatMessage = {
      id: createMessageId(),
      sender,
      text: masked.value,
      attachments,
      createdAt: new Date().toISOString(),
      hasMaskedContact: masked.wasFiltered,
    };
    const booking = bookings.find((item) => item.code === code);
    if (!booking) return;
    persistBookings(
      bookings.map((item) =>
        item.code === code
          ? { ...item, messages: [...item.messages, message] }
          : item,
      ),
    );
    recordNotification(
      "message",
      "New Message",
      `A message was added to booking ${code}.`,
      { bookingId: booking.id, bookingCode: code },
    );
    if (!booking.providerId.startsWith("sample-")) {
      void sendMessage(
        code,
        sender,
        masked.value,
        message.hasMaskedContact ?? false,
        attachments,
        message.id,
      ).then((result) => {
        if (!result.ok)
          setStatusMsg(
            `Message saved on this device, but could not sync: ${result.error ?? "Unknown error"}`,
          );
      });
    }
  }

  function dataUrlToBlob(dataUrl: string): Promise<Blob | null> {
    const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(dataUrl);
    if (!match) return Promise.resolve(null);
    const mime = match[1];
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return Promise.resolve(new Blob([bytes], { type: mime }));
  }

  async function persistProofToStorage(
    bookingId: string,
    serviceProof: ServiceProof,
  ): Promise<{ ok: boolean; error?: string }> {
    const uploadedBy = accountUserIdRef.current;
    if (!uploadedBy) return { ok: false, error: 'Not signed in.' };
    let firstError: string | undefined;
    for (const kind of ['before', 'after'] as const) {
      const photo = serviceProof[kind];
      if (!photo?.dataUrl) continue;
      const blob = await dataUrlToBlob(photo.dataUrl);
      if (!blob) continue;
      const file = new File([blob], `${kind}.${blob.type.split('/')[1] ?? 'jpg'}`, {
        type: blob.type || 'image/jpeg',
      });
      const result = await uploadBookingProof(bookingId, kind, file, uploadedBy, photo.caption);
      if (!result.ok && !firstError) firstError = result.error;
    }
    return firstError ? { ok: false, error: firstError } : { ok: true };
  }

  async function uploadProofsToStorage(
    bookingId: string,
    serviceProof: ServiceProof,
  ): Promise<{ proof: ServiceProof; errors: string[] }> {
    const uploadedBy = accountUserIdRef.current;
    if (!uploadedBy) return { proof: {}, errors: ['Not signed in.'] };
    const proof: ServiceProof = {};
    const errors: string[] = [];
    for (const kind of ['before', 'after'] as const) {
      const photo = serviceProof[kind];
      // Stored photos carry a signed link. Only newly picked ones need uploading.
      if (!photo?.dataUrl?.startsWith('data:')) continue;
      const blob = await dataUrlToBlob(photo.dataUrl);
      if (!blob) {
        errors.push(`${kind}: could not decode image`);
        continue;
      }
      const file = new File([blob], `${kind}.${blob.type.split('/')[1] ?? 'jpg'}`, {
        type: blob.type || 'image/jpeg',
      });
      const uploaded = await uploadBookingProof(bookingId, kind, file, uploadedBy, photo.caption);
      if (!uploaded.ok) {
        errors.push(`${kind}: ${uploaded.error}`);
        continue;
      }
      const signInput = normalizeStoragePath(uploaded.storagePath);
      // Build a signed URL immediately so the card updates without a reload.
      const supabase = getSupabaseClient();
      if (supabase) {
        const { data } = await supabase.storage
          .from('booking-proofs')
          .createSignedUrl(signInput, 60 * 60);
        if (data?.signedUrl) {
          proof[kind] = {
            dataUrl: data.signedUrl,
            path: signInput,
            uploadedBy,
            caption: photo.caption,
            updatedAt: new Date().toISOString(),
          };
          continue;
        }
      }
      errors.push(`${kind}: could not sign new upload (path=${signInput})`);
    }
    return { proof, errors };
  }

  async function updateBookingProof(code: string, serviceProof: ServiceProof): Promise<{ ok: boolean; error?: string }> {
    const booking = bookings.find((item) => item.code === code);
    const canUpload = Boolean(
      booking?.id &&
      /^[0-9a-f-]{36}$/i.test(booking.id) &&
      accountUserIdRef.current &&
      isSupabaseConfigured,
    );
    if (canUpload && booking?.id) {
      // Always move to private storage + booking_proofs; refresh signed URLs immediately.
      const { proof, errors } = await uploadProofsToStorage(booking.id, serviceProof);
      if (errors.length > 0 && typeof console !== 'undefined') {
        console.warn('[proof] storage upload warnings:', errors.length);
      }
      // A new photo that failed to upload is not kept, so it never looks saved.
      const nextProof: ServiceProof = { ...serviceProof };
      for (const kind of ['before', 'after'] as const) {
        if (proof[kind]) nextProof[kind] = proof[kind];
        else if (nextProof[kind]?.dataUrl?.startsWith('data:')) nextProof[kind] = booking.serviceProof?.[kind];
      }
      persistBookings(
        bookingsRef.current.map((item) =>
          item.code === code ? { ...item, serviceProof: nextProof, proofStorageErrors: errors } : item,
        ),
      );
      return errors.length
        ? { ok: false, error: 'Photo could not be saved. Please try again.' }
        : { ok: true };
    }
    // Offline / local / no-id: keep the existing inline behavior.
    persistBookings(
      bookings.map((booking) =>
        booking.code === code ? { ...booking, serviceProof } : booking,
      ),
    );
    const changed = bookings.find((booking) => booking.code === code);
    if (!changed) return { ok: true };
    const result = await saveBooking(changed as unknown as BookingData);
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true };
  }

  function showProof(
    code: string,
    kind: "before" | "after",
    photo: ServiceProof["before"],
  ) {
    commitBookings(
      bookingsRef.current.map((item) =>
        item.code === code
          ? { ...item, serviceProof: { ...item.serviceProof, [kind]: photo } }
          : item,
      ),
    );
  }

  // A stored photo is changed in the database first. It enforces who may do it.
  async function removeProofPhoto(code: string, kind: "before" | "after") {
    const booking = bookingsRef.current.find((item) => item.code === code);
    if (!booking?.serviceProof?.[kind]) return { ok: true };
    if (booking.serviceProof[kind]?.path && booking.id) {
      const removed = await removeBookingProof(booking.id, kind);
      if (!removed.ok) return removed;
      // The other person's earlier photo may be underneath.
      const stored = await fetchBookingProofSignedUrls(booking.id);
      showProof(code, kind, stored.proof[kind]);
      return { ok: true };
    }
    showProof(code, kind, undefined);
    return { ok: true };
  }

  async function captionProofPhoto(
    code: string,
    kind: "before" | "after",
    caption: string,
  ) {
    const booking = bookingsRef.current.find((item) => item.code === code);
    const photo = booking?.serviceProof?.[kind];
    if (!booking || !photo) return { ok: true };
    const safeCaption = maskContactDetails(caption).value;
    if (photo.path && booking.id) {
      const saved = await saveProofCaption(booking.id, photo.path, safeCaption);
      if (!saved.ok) return saved;
    }
    showProof(code, kind, { ...photo, caption: safeCaption });
    return { ok: true };
  }

  function addPortfolioItem(provider: Provider) {
    const caption = portfolioCaption.trim();
    if (!portfolioDraft.length || !caption) return;
    const nextPortfolio = [
      ...(provider.portfolio ?? []),
      ...portfolioDraft.map((image): PortfolioItem => ({
        id: createLocalId("portfolio"),
        imageDataUrl: image.dataUrl,
        caption,
      })),
    ];
    const userId = accountUserIdRef.current;
    if (!userId) return;
    try {
      saveOwnPortfolio(window.localStorage, provider.id, userId, nextPortfolio);
    } catch (error) {
      console.error("Could not save portfolio samples:", error);
      setPortfolioNotice(
        "Could not save portfolio samples on this device. Your selected images are still available to retry.",
      );
      return;
    }
    setAccountPro((current) =>
      current?.id === provider.id
        ? { ...current, portfolio: nextPortfolio }
        : current,
    );
    setPortfolioDraft([]);
    setPortfolioCaption("");
    setPortfolioNotice("Portfolio samples saved on this device.");
  }

  function toggleBookingChecklist(
    code: string,
    phase: "preChecklist" | "postChecklist",
    itemId: string,
  ) {
    const next = bookings.map((booking) =>
      booking.code === code
        ? {
            ...booking,
            [phase]: booking[phase].map((item) =>
              item.id === itemId
                ? { ...item, completed: !item.completed }
                : item,
            ),
          }
        : booking,
    );
    commitBookings(next, false);
    const userId = accountUserIdRef.current;
    const booking = next.find((item) => item.code === code);
    const ticked = booking?.[phase].find((item) => item.id === itemId);
    if (!isSupabaseConfigured || !userId || !booking || !ticked) return;
    recordChecklistMark(userId, booking, phase, itemId, ticked.completed);
    if (checklistTimerRef.current) window.clearTimeout(checklistTimerRef.current);
    checklistTimerRef.current = window.setTimeout(() => void saveChecklists(), 400);
  }

  function openStorefront(pro: Provider) {
    setSelectedPro(pro);
    setIsStorefrontOpen(true);
  }

  function resetDemoData() {
    window.localStorage.removeItem("life-market-bookings");
    window.localStorage.removeItem("life-market-storefront-settings");
    window.localStorage.removeItem("life-market-pro-portfolios");
    window.localStorage.removeItem("life-market-favorites");
    window.localStorage.removeItem("life-market-saved-pros");
    window.localStorage.removeItem("life-market-customer-reviews");
    window.localStorage.removeItem("life-market-saved-addresses");
    window.localStorage.removeItem("life-market-notifications");
    window.location.reload();
  }

  function handleInAppMessageChange(value: string) {
    const result = maskContactDetails(value);
    setInAppMessage(result.value);
    setContactWarning(
      result.wasFiltered
        ? "For your payment protection and Los Angeles service coverage, keep all communication and payments inside LifeCrew. Contact details and payment handles were masked."
        : "",
    );
  }

  async function beginStripeCheckout(booking: LocalBooking) {
    const supabase = getSupabaseClient();
    const sessionResult = await supabase?.auth.getSession();
    const token = sessionResult?.data.session?.access_token;
    if (!token) throw new Error("Sign in before starting Stripe checkout.");
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    const data = (await response.json()) as {
      mode?: string;
      url?: string;
      error?: string;
      holdEnded?: boolean;
    };
    if (!response.ok || data.mode !== "stripe" || !data.url) {
      if (data.holdEnded) {
        // The ended hold would otherwise stay listed and mark its slot as booked.
        commitBookings(
          bookingsRef.current.filter((item) => item.code !== booking.code),
        );
        setAvailabilityTick((tick) => tick + 1);
      }
      throw new Error(data.error ?? "Could not start Stripe checkout.");
    }
    window.location.assign(data.url);
  }

  // Asks the server to hold the slot, or to extend the hold this booking already has.
  async function requestHold(
    booking: LocalBooking,
    pro: Provider,
    quote: Quote,
  ) {
    const sessionResult = await getSupabaseClient()?.auth.getSession();
    const token = sessionResult?.data.session?.access_token;
    if (!token) throw new Error("Sign in before booking.");
    const response = await fetch("/api/bookings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        bookingCode: booking.code,
        providerId: pro.id,
        hourlyRate: Number(pro.hourly_rate),
        hours: booking.hours,
        addOns: quote.selectedAddOns,
        booking: {
          date: booking.date,
          timeSlot: booking.timeSlot,
          alternateDate: booking.alternateDate,
          alternateTimeSlot: booking.alternateTimeSlot,
          customerName: booking.customerName,
          customerEmail: booking.customerEmail,
          customerAddress: booking.customerAddress,
          customerCity: booking.customerCity,
          customerZip: booking.customerZip,
          savedAddressId: booking.savedAddressId,
          totalAmount: booking.totalAmount,
          legalAcknowledged: true,
          checklistState: {
            preChecklist: booking.preChecklist,
            postChecklist: booking.postChecklist,
            serviceProof: withoutPhotoText(booking.serviceProof),
          },
        },
      }),
    });
    const data = (await response.json()) as {
      bookingId?: string;
      holdExpiresAt?: string;
      error?: string;
    };
    if (response.status === 409 || response.status === 429) {
      pendingCheckoutRef.current = null;
      setAvailabilityTick((tick) => tick + 1);
    }
    return { response, data };
  }

  async function reserveBooking(
    booking: LocalBooking,
    pro: Provider,
    quote: Quote,
  ) {
    const { response, data } = await requestHold(booking, pro, quote);
    if (!response.ok || !data.bookingId || !data.holdExpiresAt) {
      throw new Error(data.error ?? "Could not reserve the booking.");
    }
    const reserved = { ...booking, id: data.bookingId };
    pendingCheckoutRef.current = reserved;
    if (reserved.messages[0]) {
      const message = reserved.messages[0];
      const result = await sendMessage(
        reserved.code,
        "customer",
        message.text,
        message.hasMaskedContact ?? false,
        message.attachments,
        message.id,
      );
      if (!result.ok || result.mode !== "supabase") {
        throw new Error(
          `Booking reserved, but the message could not sync: ${result.error ?? "Please sign in again."}`,
        );
      }
    }
    setStatusMsg("");
    setBookingReview({ booking: reserved, holdExpiresAt: data.holdExpiresAt });
    commitBookings(mergeBookingLists(bookingsRef.current, [reserved]));
  }

  // The review screen may stay open longer than the hold lasts, so hold the slot
  // again before paying. The booking's message was already sent and is not resent.
  async function confirmAndCheckout(review: {
    booking: LocalBooking;
    holdExpiresAt: string;
  }) {
    if (!selectedPro || !selectedQuote) return false;
    setStatusMsg("");
    const { response, data } = await requestHold(
      review.booking,
      selectedPro,
      selectedQuote,
    );
    if (response.status === 409) {
      setBookingReview(null);
      if (holdStillActive(review.holdExpiresAt)) {
        throw new Error(data.error ?? "Could not reserve the booking.");
      }
      // The ended hold would otherwise still mark this slot as booked in the form.
      commitBookings(
        bookingsRef.current.filter((item) => item.code !== review.booking.code),
      );
      setStatusMsg("Your reservation time has ended. Please book again.");
      return false;
    }
    if (!response.ok || !data.bookingId || !data.holdExpiresAt) {
      throw new Error(data.error ?? "Could not reserve the booking.");
    }
    setBookingReview({ ...review, holdExpiresAt: data.holdExpiresAt });
    await beginStripeCheckout({ ...review.booking, id: data.bookingId });
    return true;
  }

  async function runCheckoutAction(
    action: () => Promise<boolean>,
    fallback: string,
  ) {
    await runCheckoutOnce(checkoutInFlightRef, async () => {
      setIsCheckoutLoading(true);
      let redirecting = false;
      try {
        redirecting = await action();
        return redirecting;
      } catch (error) {
        setStatusMsg(error instanceof Error ? error.message : fallback);
        return false;
      } finally {
        if (!redirecting) setIsCheckoutLoading(false);
      }
    });
  }

  async function handleRequestBooking() {
    if (!selectedPro || !selectedQuote || checkoutInFlightRef.current) return;
    if (commissionRatesStatus !== "ready") {
      setStatusMsg(
        "Commission rates are unavailable. Please reload and try again.",
      );
      return;
    }
    if (!legalAcknowledged) {
      setStatusMsg(
        "Please accept the terms and acknowledge the privacy policy before booking.",
      );
      return;
    }
    const bookingZip = customerZip.trim();
    if (!isValidLosAngelesZip(bookingZip)) {
      setStatusMsg(
        bookingZip
          ? `${bookingZip} is not a Los Angeles ZIP code. ${LA_AREA_MESSAGE}`
          : "Enter the Los Angeles ZIP code where the service will take place.",
      );
      return;
    }
    if (!customerName.trim()) {
      setStatusMsg("Enter your name so the Pro knows who to expect.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setStatusMsg("Enter a valid email address for your booking confirmation.");
      return;
    }
    if (customerAddress.trim() && !customerCity.trim()) {
      setStatusMsg(
        "Enter the city for your street address, or clear the address field.",
      );
      return;
    }
    if (!preferredDate || !preferredTimeSlot) {
      setStatusMsg("Please select your preferred date and time slot.");
      return;
    }
    if (alternateDate && !alternateTimeSlot) {
      setStatusMsg("Please select a time slot for your alternate date.");
      return;
    }
    if (checkoutMode === "loading" || checkoutMode === "error") {
      setStatusMsg(
        "Checkout configuration is unavailable. Please reload and try again.",
      );
      return;
    }
    if (
      checkoutMode === "stripe" &&
      (selectedPro.id.startsWith("sample-") || !accountUserId)
    ) {
      setStatusMsg(
        "Stripe checkout requires a signed-in account and a published Pro.",
      );
      return;
    }

    await runCheckoutAction(async () => {
      if (pendingCheckoutRef.current) {
        const pending = pendingCheckoutRef.current;
        if (
          checkoutMode === "stripe" &&
          pending.providerId === selectedPro.id &&
          pending.date === preferredDate &&
          pending.timeSlot === preferredTimeSlot &&
          pending.hours === hours &&
          pending.totalAmount === selectedQuote.totalAmount &&
          pending.addOns.join("\n") ===
            selectedQuote.selectedAddOns.map((item) => item.label).join("\n") &&
          (pending.customerAddress ?? "") === customerAddress.trim() &&
          pending.customerCity === (customerCity.trim() || "Los Angeles") &&
          pending.customerZip === bookingZip &&
          pending.customerName === customerName.trim() &&
          pending.customerEmail === customerEmail.trim() &&
          pending.alternateDate === alternateDate &&
          pending.alternateTimeSlot === alternateTimeSlot &&
          (pending.savedAddressId ?? "") === selectedAddressId &&
          (pending.messages[0]?.text ?? "") === inAppMessage &&
          JSON.stringify(pending.messages[0]?.attachments ?? []) ===
            JSON.stringify(bookingDraftAttachments)
        ) {
          await reserveBooking(pending, selectedPro, selectedQuote);
          return false;
        }
        setStatusMsg(
          "A checkout may already be reserved. Restore its details or resume it in My Bookings.",
        );
        return false;
      }
      const settingsClient = getSupabaseClient();
      if (settingsClient) {
        try {
          const settings = await loadPlatformSettings(settingsClient);
          const restriction = bookingRestriction(
            settings,
            selectedPro.categoryId,
            bookingZip,
          );
          if (restriction) {
            setStatusMsg(restriction);
            return false;
          }
        } catch (error) {
          setStatusMsg(
            `Booking availability could not be checked: ${error instanceof Error ? error.message : "Unknown error"}`,
          );
          return false;
        }
      }
      const freshAvailability = withLocalBookings(
        await loadProAvailability(
          selectedPro.id,
          bookingWindow.min,
          bookingWindow.max,
        ).catch(() => proAvailability),
        bookingsRef.current,
        selectedPro.id,
      );
      setLoadedAvailability({ proId: selectedPro.id, data: freshAvailability });
      const preferredState = slotState(
        freshAvailability,
        preferredDate,
        preferredTimeSlot,
      );
      if (
        preferredState === "blocked" ||
        (checkoutMode === "preview" && preferredState === "booked")
      ) {
        setStatusMsg(
          "That date and time is no longer available for this Pro. Please choose another open slot.",
        );
        return false;
      }
      if (
        alternateDate &&
        slotState(freshAvailability, alternateDate, alternateTimeSlot) !==
          "open"
      ) {
        setStatusMsg(
          "Your alternate date and time is not available. Please pick an open slot or clear it.",
        );
        return false;
      }
      setStatusMsg("");

      let amounts = calculateCheckoutAmounts(
        selectedQuote.laborBase,
        selectedQuote.addOnsTotal,
        loyaltyFor(selectedPro).tier,
      );
      if (checkoutMode === "preview") {
        try {
          const response = await fetch("/api/checkout", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              providerId: selectedPro.id,
              hourlyRate: Number(selectedPro.hourly_rate),
              hours,
              tier: loyaltyFor(selectedPro).tier,
              addOns: selectedQuote.selectedAddOns,
            }),
          });
          const data = (await response.json()) as {
            mode?: string;
            error?: string;
            commissionRate?: number;
            commissionAmount?: number;
            platformFee?: number;
            protectionFee?: number;
            totalAmount?: number;
            proPayoutAmount?: number;
          };
          if (
            !response.ok ||
            data.mode !== "preview" ||
            typeof data.commissionRate !== "number" ||
            typeof data.commissionAmount !== "number" ||
            typeof data.platformFee !== "number" ||
            typeof data.protectionFee !== "number" ||
            typeof data.totalAmount !== "number" ||
            typeof data.proPayoutAmount !== "number"
          ) {
            throw new Error(
              data.error ?? "Could not calculate the preview checkout.",
            );
          }
          amounts = {
            commissionRate: data.commissionRate,
            commissionAmount: data.commissionAmount,
            platformFee: data.platformFee,
            protectionFee: data.protectionFee,
            totalAmount: data.totalAmount,
            proPayoutAmount: data.proPayoutAmount,
          };
          if (
            amounts.totalAmount !== selectedQuote.totalAmount ||
            amounts.commissionAmount !== selectedQuote.commissionAmount ||
            amounts.platformFee !== selectedQuote.platformFee ||
            amounts.protectionFee !== selectedQuote.protectionFee
          ) {
            throw new Error(
              "The Pro’s price or commission changed. Reload the page to review the updated quote.",
            );
          }
        } catch (error) {
          setStatusMsg(
            error instanceof Error
              ? error.message
              : "Could not calculate preview checkout.",
          );
          return false;
        }
      }
      const id = createLocalId("booking");
      const code = `LM-${id.slice("booking-".length)}`;
      const booking: LocalBooking = {
        id,
        code,
        providerId: selectedPro.id,
        providerName: selectedPro.full_name,
        businessName: selectedPro.business_name,
        category: categoryById(selectedPro.categoryId).name,
        date: preferredDate,
        timeSlot: preferredTimeSlot,
        alternateDate,
        alternateTimeSlot,
        hours,
        addOns: selectedQuote.selectedAddOns.map((addOn) => addOn.label),
        totalAmount: selectedQuote.totalAmount,
        status:
          checkoutMode === "preview" ? "Confirmed" : "Pending Pro Confirmation",
        acceptedDate: checkoutMode === "preview" ? preferredDate : undefined,
        acceptedTimeSlot:
          checkoutMode === "preview" ? preferredTimeSlot : undefined,
        createdAt: new Date().toISOString(),
        legalAcceptedAt: new Date().toISOString(),
        legalVersion: LEGAL_VERSION,
        cslbNoticeAcknowledged: true,
        customerId: accountUserId ?? undefined,
        baseAmount: roundMoney(selectedQuote.laborBase),
        addOnsAmount: roundMoney(selectedQuote.addOnsTotal),
        platformFee: roundMoney(selectedQuote.commissionAmount),
        protectionFee: roundMoney(selectedQuote.protectionFee),
        proPayout: amounts.proPayoutAmount,
        commissionRate: amounts.commissionRate,
        commissionAmount: amounts.commissionAmount,
        proPayoutAmount: amounts.proPayoutAmount,
        paymentMode: checkoutMode,
        paymentStatus:
          checkoutMode === "preview" ? "test_completed" : "pending",
        customerName: customerName.trim(),
        customerEmail: customerEmail.trim(),
        customerAddress: customerAddress.trim() || undefined,
        customerCity: customerCity.trim() || "Los Angeles",
        customerZip: bookingZip,
        savedAddressId: selectedAddressId || undefined,
        messages:
          inAppMessage || bookingDraftAttachments.length > 0
            ? [
                {
                  id: createMessageId(),
                  sender: "customer",
                  text: inAppMessage,
                  attachments: bookingDraftAttachments,
                  createdAt: new Date().toISOString(),
                  hasMaskedContact:
                    inAppMessage.includes("[email hidden") ||
                    inAppMessage.includes("[phone hidden") ||
                    inAppMessage.includes("[off-platform"),
                },
              ]
            : [],
        preChecklist: createPreServiceChecklist(),
        postChecklist: createPostServiceChecklist(),
        cslbLicenseNumber: selectedPro.cslb_license_number ?? undefined,
        serviceProof: {},
      };

      if (checkoutMode === "stripe") {
        pendingCheckoutRef.current = booking;
        await reserveBooking(booking, selectedPro, selectedQuote);
        return false;
      }

      commitBookings(mergeBookingLists(bookings, [booking]));
      const saveResult = await saveBooking(booking as unknown as BookingData);
      if (saveResult.conflict) {
        commitBookings(
          bookingsRef.current.filter((item) => item.id !== booking.id),
        );
        conflictNoticeCodeRef.current = booking.code;
        setStatusMsg(
          saveResult.error ??
            "That time slot was just booked. Please choose another.",
        );
        setAvailabilityTick((tick) => tick + 1);
        return false;
      }
      if (!saveResult.ok) {
        commitBookings(
          bookingsRef.current.filter((item) => item.id !== booking.id),
        );
        setStatusMsg(
          `Booking could not sync: ${saveResult.error ?? "Sign in and try again."}`,
        );
        return false;
      }
      if (saveResult.data?.status === "Confirmed") {
        setConfirmedBooking(hydrateBookingList([saveResult.data])[0]);
        setStatusMsg("");
        setIsBookingOpen(false);
        return false;
      } else {
        const firstMessage = booking.messages[0];
        if (firstMessage && !booking.providerId.startsWith("sample-")) {
          void sendMessage(
            booking.code,
            "customer",
            firstMessage.text,
            firstMessage.hasMaskedContact ?? false,
            firstMessage.attachments,
            firstMessage.id,
          ).then((messageResult) => {
            if (!messageResult.ok)
              setStatusMsg(
                `Message saved locally, but could not sync: ${messageResult.error ?? "Unknown error"}`,
              );
          });
        }
      }

      recordNotification(
        "booking",
        "Test booking confirmed",
        `Your test booking for ${booking.providerName} is saved. No payment was taken.`,
        { bookingId: booking.id, bookingCode: booking.code },
      );
      setConfirmedBooking(booking);
      setStatusMsg("");
      setIsBookingOpen(false);
      return false;
    }, "Could not complete the booking.");
  }

  const activeCategory =
    selectedCategory === "all" ? null : categoryById(selectedCategory);
  const featuredReviews = (homeReviews ?? (isSupabaseConfigured ? [] : customerReviews))
    .filter(
      (review) =>
        Number.isInteger(review.rating) &&
        review.rating >= 1 &&
        review.rating <= 5 &&
        review.text.trim(),
    )
    .slice(0, 3);
  const storefrontLoaded =
    storefrontReviews && storefrontReviews.providerId === selectedPro?.id
      ? storefrontReviews
      : null;
  const storefrontList: Array<Omit<ServiceReview, "service">> = !selectedPro
    ? []
    : isSupabaseConfigured
      ? (storefrontLoaded?.reviews ?? [])
      : reviewsFor(selectedPro, customerReviews);
  const hasActiveFilters =
    selectedCategory !== "all" ||
    Boolean(zipFilter) ||
    Boolean(areaFilter) ||
    hasSearchedZip ||
    Object.values(serviceSearches).some((value) => Boolean(value?.trim())) ||
    Object.values(searchDraftKeywords).some((value) => Boolean(value?.trim()));
  const activeFilterParts = [
    selectedCategory !== "all"
      ? known(categoryById(selectedCategory).name)
      : "",
    serviceSearch.trim(),
    zipFilter ? `ZIP ${zipFilter}` : "",
    activeArea?.name ?? "",
  ].filter(Boolean);
  const myBookings = (
    bookingsMode === "supabase"
      ? bookings.filter((booking) =>
          isCustomerBooking(
            booking,
            accountUserId,
            accountPro ? [accountPro.id] : [],
          ),
        )
      : bookings
  ).filter((booking) => !isLegacyDemoBooking(booking));
  const myNotifications = filterProofNotifications(
    visibleBookingNotifications(
      notifications,
      myBookings,
    ),
  );
  const notificationBooking = notificationNavigation
    ? findNotificationBooking(notificationNavigation.metadata, myBookings)
    : undefined;
  const notificationBookingCode = notificationBooking?.code;
  const notificationHasBooking =
    notificationNavigation &&
    [
      notificationNavigation.metadata.bookingId,
      notificationNavigation.metadata.booking_id,
      notificationNavigation.metadata.bookingCode,
      notificationNavigation.metadata.booking_code,
    ].some((value) => typeof value === "string" && value.length > 0);

  useEffect(() => {
    if (!isBookingsOpen || !notificationNavigation || !bookingsLoaded) return;
    if (!notificationBookingCode) {
      bookingsDrawerRef.current?.scrollTo({ top: 0 });
      return;
    }
    const target = notificationNavigation.message
      ? notificationMessageRef.current
      : notificationBookingRef.current;
    if (!target) return;
    target.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: "start",
    });
    target.focus({ preventScroll: true });
  }, [
    isBookingsOpen,
    notificationNavigation,
    bookingsLoaded,
    notificationBookingCode,
  ]);

  function formatNotice(message: string) {
    const prefixes = [
      ["Could not save notification: ", "Could not save notification: {error}"],
      [
        "Could not update notifications: ",
        "Could not update notifications: {error}",
      ],
      [
        "Could not clear notifications: ",
        "Could not clear notifications: {error}",
      ],
      [
        "Could not load notifications: ",
        "Could not load notifications: {error}",
      ],
      [
        "Could not update saved addresses: ",
        "Could not update saved addresses: {error}",
      ],
      [
        "Could not load saved addresses: ",
        "Could not load saved addresses: {error}",
      ],
      [
        "Address saved on this device, but could not sync: ",
        "Address saved on this device, but could not sync: {error}",
      ],
      [
        "Notification saved on this device, but could not sync: ",
        "Notification saved on this device, but could not sync: {error}",
      ],
      [
        "Notifications were marked read on this device, but could not sync: ",
        "Notifications were marked read on this device, but could not sync: {error}",
      ],
      [
        "Some account data could not sync. Saved data remains available on this device. ",
        "Some account data could not sync. Saved data remains available on this device. {error}",
      ],
      [
        "Message saved on this device, but could not sync: ",
        "Message saved on this device, but could not sync: {error}",
      ],
      [
        "Review saved on this device, but could not sync: ",
        "Review saved on this device, but could not sync: {error}",
      ],
      [
        "Could not sync bookings from Supabase. Showing saved bookings on this device. ",
        "Could not sync bookings from Supabase. Showing saved bookings on this device. {error}",
      ],
      [
        "Bookings could not sync from Supabase: ",
        "Bookings could not sync from Supabase: {error}",
      ],
    ] as const;
    const matched = prefixes.find(([prefix]) => message.startsWith(prefix));
    if (matched)
      return t(matched[1], { error: message.slice(matched[0].length) });
    const checklist = message.match(
      /^Checklist changes for (.+?) could not be saved to your account\. They are kept on this device and will be tried again\. ([\s\S]*)$/,
    );
    if (checklist)
      return t(
        "Checklist changes for {code} could not be saved to your account. They are kept on this device and will be tried again. {error}",
        { code: checklist[1], error: checklist[2] },
      );
    const selected = message.match(/^(.+) selected for your next booking\.$/);
    if (selected)
      return t("{label} selected for your next booking.", {
        label: selected[1],
      });
    const invalidAddressZip = message.match(
      /^(?:(\S+) is outside Los Angeles\. )?Enter a valid five-digit Los Angeles ZIP code\.$/,
    );
    if (invalidAddressZip) {
      return [
        invalidAddressZip[1]
          ? t("{zip} is outside Los Angeles.", { zip: invalidAddressZip[1] })
          : "",
        t("Enter a valid five-digit Los Angeles ZIP code."),
      ]
        .filter(Boolean)
        .join(" ");
    }
    const laMessage = ` ${LA_AREA_MESSAGE}`;
    if (message.endsWith(laMessage)) {
      const prefix = message.slice(0, -laMessage.length);
      const outside = prefix.match(/^(\d{5}) is outside Los Angeles\.$/);
      const invalid = prefix.match(/^(\d{5}) is not a Los Angeles ZIP code\.$/);
      const translated = outside
        ? t("{zip} is outside Los Angeles.", { zip: outside[1] })
        : invalid
          ? t("{zip} is not a Los Angeles ZIP code.", { zip: invalid[1] })
          : known(prefix);
      return `${translated} ${known(LA_AREA_MESSAGE)}`;
    }
    return known(message);
  }

  function displayNotice(message: string) {
    return <BrandText text={formatNotice(message)} />;
  }

  function displayNotificationBody(notification: LifeMarketNotification) {
    const templates = [
      [
        /^(.+) confirmed your service request\.$/,
        "{name} confirmed your service request.",
        "name",
      ],
      [
        /^The service checklist for (.+) was marked complete\.$/,
        "The service checklist for {name} was marked complete.",
        "name",
      ],
      [
        /^Your review for (.+) was saved\.$/,
        "Your review for {name} was saved.",
        "name",
      ],
      [
        /^Your test booking for (.+) is saved\. No payment was taken\.$/,
        "Your test booking for {name} is saved. No payment was taken.",
        "name",
      ],
      [
        /^A message was added to booking (.+)\.$/,
        "A message was added to booking {code}.",
        "code",
      ],
    ] as const;
    for (const [pattern, key, parameter] of templates) {
      const match = notification.body.match(pattern);
      if (match) return t(key, { [parameter]: match[1] });
    }
    return known(notification.body);
  }

  return (
    <div
      className={`min-h-screen w-full text-slate-900 ${isProMode ? "bg-slate-50" : "bg-[#f6f7f9]"}`}
    >
      {isProMode ? (
        <main className="mx-auto w-full min-w-0 max-w-7xl space-y-6 px-4 py-8 [overflow-wrap:anywhere] sm:px-6">
          {statusMsg && (
            <div
              ref={proNoticeRef}
              role="status"
              className="scroll-mt-32 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
            >
              {displayNotice(statusMsg)}
            </div>
          )}
          <ProLeadsPanel providerId={accountPro?.id ?? null} />
          <section className="flex flex-wrap items-end justify-between gap-4 rounded-3xl border border-violet-100 bg-white p-6 shadow-sm">
            <div className="min-w-0 break-words">
              <p className="text-xs font-bold uppercase tracking-wide text-violet-700">
                {t("Pro Dashboard")}
              </p>
              <h1 className="mt-1 text-2xl font-extrabold text-slate-900">
                {accountPro?.business_name ??
                  t("Pro Dashboard")}
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                {accountPro
                  ? `${accountPro.full_name} · ${accountPro.city} · ZIP ${accountPro.zip_code}`
                  : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={resetDemoData}
                className="rounded-full border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600"
              >
                {t("Reset Demo Data")}
              </button>
              <button
                type="button"
                onClick={() => setIsProMode(false)}
                className="rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-bold text-emerald-800"
              >
                {t("Switch to Customer View")}
              </button>
            </div>
          </section>

          {(() => {
            if (isSupabaseConfigured && !accountPro) {
              return (
                <p className="rounded-2xl bg-white p-5 text-sm text-slate-600">
                  {t("Sign in with a Pro account to view your dashboard.")}
                </p>
              );
            }
            const dashboardProvider = accountPro ?? null;
            if (!dashboardProvider) {
              return (
                <p className="rounded-2xl bg-white p-5 text-sm text-slate-600">
                  {t("No Pro profile is available yet.")}
                </p>
              );
            }
            // Merge the general bookings state with any provider bookings loaded
            // directly by the fallback effect, so the dashboard always shows the
            // pro's jobs even if the general load was stale/customer-only.
            // The general list is newer, so it is merged last.
            const mergedBookings = mergeBookingLists(
              proProviderBookings as unknown as LocalBooking[],
              bookings,
            );
            const dashboardBookings = mergedBookings.filter((booking) =>
              bookingsMode === "supabase"
                ? Boolean(accountPro && booking.providerId === accountPro.id)
                : showAllMarketplaceBookings ||
                  booking.providerId === dashboardProvider.id,
            );
            // "Incoming & Active Jobs" = not yet completed/cancelled.
            const activeBookings = dashboardBookings.filter(
              (booking) =>
                booking.status !== "Completed" && booking.status !== "Cancelled",
            );
            // Completed/cancelled jobs remain accounted for in their own list.
            const historyBookings = dashboardBookings.filter(
              (booking) =>
                booking.status === "Completed" || booking.status === "Cancelled",
            );
            // Single ordered list: active/confirmed first, then completed/cancelled
            // rendered inline right below them (not in a separate bottom section).
            const jobList = [...activeBookings, ...historyBookings];
            const jobCodeKey = (booking: LocalBooking): string =>
              booking.id || booking.code || "";
            const isJobExpanded = (booking: LocalBooking): boolean =>
              jobsExpandedAll || expandedJobCodes.has(jobCodeKey(booking));
            const toggleJobExpansion = (booking: LocalBooking): void => {
              const key = jobCodeKey(booking);
              setExpandedJobCodes((current) => {
                const next = new Set(current);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                return next;
              });
            };
            const setAllJobsExpanded = (expanded: boolean): void => {
              setJobsExpandedAll(expanded);
              setExpandedJobCodes(
                expanded
                  ? new Set([...activeBookings, ...historyBookings].map(jobCodeKey))
                  : new Set(),
              );
            };
            const loyalty = loyaltyFor(dashboardProvider);
            const badgeResult = badgeForProvider(
              dashboardProvider,
              bookings,
              customerReviews,
            );
            const completedCount = badgeResult.completedBookings;
            const nextTierJobs =
              loyalty.tier === "Gold Pro"
                ? 150
                : loyalty.tier === "Silver Pro"
                  ? 150
                  : loyalty.tier === "Bronze Pro"
                    ? 50
                    : 50;
            const progress =
              loyalty.tier === "Gold Pro"
                ? 100
                : Math.min(
                    100,
                    Math.round((completedCount / nextTierJobs) * 100),
                  );
            const completedBookings = bookings.filter(
              (booking) =>
                booking.providerId === dashboardProvider.id &&
                booking.status === "Completed",
            );

            return (
              <>
                <section className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                  <div className="min-w-0 rounded-2xl border border-violet-200 bg-violet-50 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase text-violet-700">
                          {t("Commission loyalty tier")}
                        </p>
                        <h2 className="mt-1 text-2xl font-extrabold text-violet-950">
                          ★ {known(loyalty.tier)}
                        </h2>
                        <p className="mt-1 text-sm text-violet-800">
                          {t(
                            "{count} completed jobs · {rating} ★ average rating",
                            {
                              count: completedCount,
                              rating: dashboardProvider.rating.toFixed(1),
                            },
                          )}
                        </p>
                      </div>
                      <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-violet-700">
                        {t(
                          loyalty.tier === "Gold Pro"
                            ? "Top Tier Reached — Gold Pro"
                            : loyalty.tier === "Silver Pro"
                              ? "Next: Gold Pro"
                              : "Next: Silver Pro",
                        )}
                      </span>
                    </div>
                    <div className="mt-4">
                      <div className="flex flex-wrap justify-between gap-2 text-xs font-semibold text-violet-800">
                        <span>
                          {t("{count} jobs", { count: completedCount })}
                        </span>
                        <span>
                          {loyalty.tier === "Gold Pro"
                            ? t("Gold tier complete")
                            : t("{count} jobs to next tier", {
                                count: Math.max(
                                  0,
                                  nextTierJobs - completedCount,
                                ),
                              })}
                        </span>
                      </div>
                      {loyalty.tier !== "Gold Pro" && (
                        <p className="mt-2 text-xs text-violet-700">
                          {t(
                            "Loyalty eligibility also depends on active months: Silver requires 12; Gold requires 24.",
                          )}
                        </p>
                      )}
                      <div className="mt-2 h-3 overflow-hidden rounded-full bg-violet-200">
                        <div
                          className="h-full rounded-full bg-violet-600"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid min-w-0 grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <p className="text-xs text-slate-500">
                        {t("Active commission")}
                      </p>
                      <p className="mt-1 text-xl font-extrabold text-emerald-700">
                        {(loyalty.platformFeeRate * 100)
                          .toFixed(2)
                          .replace(/\.?0+$/, "")}
                        %
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <p className="text-xs text-slate-500">
                        {t("ZIP visibility")}
                      </p>
                      <p className="mt-1 text-sm font-bold text-slate-900">
                        {known(loyalty.visibility)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <p className="text-xs text-slate-500">
                        {t("Listing / add-on quota")}
                      </p>
                      <p className="mt-1 text-xl font-extrabold text-slate-900">
                        {t("{count} active", { count: loyalty.freeListings })}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-white p-4">
                      <p className="text-xs text-slate-500">
                        {t("Estimated net · completed jobs")}
                      </p>
                      <p className="mt-1 text-xl font-extrabold text-slate-900">
                        {fmtMoney(
                          calculateEstimatedNet(
                            completedBookings,
                            loyalty.tier,
                          ),
                        )}
                      </p>
                    </div>
                  </div>
                </section>

                <section className="rounded-2xl border border-slate-200 bg-white p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-extrabold text-slate-900">
                        {t("Provider Earnings & Payouts")}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {t("Payouts are released to your bank account after a 48-hour clearance window.")}
                      </p>
                    </div>
                    {providerPayoutsLoading && (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-500 animate-pulse">
                        Loading payouts…
                      </span>
                    )}
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-amber-100 bg-amber-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-amber-800">
                        {t("Pending Settlement")}
                      </p>
                      <p className="mt-1 text-xl font-extrabold text-amber-900">
                        {fmtMoney(
                          providerPayouts
                            .filter((p) => p.status === 'pending_clearance')
                            .reduce((sum, p) => sum + (p.net_amount_cents ?? 0), 0)
                          / 100,
                        )}
                      </p>
                      <p className="mt-1 text-xs text-amber-600">
                        {t("{count} payout(s) clearing", {
                          count: providerPayouts.filter(
                            (p) => p.status === 'pending_clearance',
                          ).length,
                        })}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                        {t("Available")}
                      </p>
                      <p className="mt-1 text-xl font-extrabold text-emerald-900">
                        {fmtMoney(
                          providerPayouts
                            .filter((p) => p.status === 'available')
                            .reduce((sum, p) => sum + (p.net_amount_cents ?? 0), 0)
                          / 100,
                        )}
                      </p>
                      <p className="mt-1 text-xs text-emerald-600">
                        {t("{count} payout(s) ready to pay out", {
                          count: providerPayouts.filter(
                            (p) => p.status === 'available',
                          ).length,
                        })}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-slate-700">
                        {t("Paid Out")}
                      </p>
                      <p className="mt-1 text-xl font-extrabold text-slate-900">
                        {fmtMoney(
                          providerPayouts
                            .filter((p) => p.status === 'paid_out')
                            .reduce((sum, p) => sum + (p.net_amount_cents ?? 0), 0)
                          / 100,
                        )}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {t("{count} payout(s) paid", {
                          count: providerPayouts.filter(
                            (p) => p.status === 'paid_out',
                          ).length,
                        })}
                      </p>
                    </div>
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-indigo-800">
                        {t("Payout Account")}
                      </p>
                      <p className="mt-1 text-sm font-bold text-slate-900">
                        {providerConnect.status === "connected"
                          ? t("Connected & verified")
                          : providerConnect.status === "pending"
                            ? t("Pending verification")
                            : t("Not connected yet")}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {providerConnect.status === "connected"
                          ? t("Payouts transfer to your Stripe Connect account.")
                          : providerConnect.status === "pending"
                            ? t("Finish Stripe verification to enable payouts.")
                            : t("Add a Stripe Connect account to receive automatic payouts.")}
                      </p>
                      {providerConnect.status !== "connected" && (
                        <button
                          type="button"
onClick={async () => {
                            setStripeOnboardingLoading(true);
                            try {
                              const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
                              if (!token) {
                                setStatusMsg("Sign in required to connect Stripe.");
                                return;
                              }
                              const response = await fetch("/api/stripe/connect/onboard", {
                                method: "POST",
                                headers: { Authorization: `Bearer ${token}` },
                              });
                              if (response.status === 401) {
                                setStatusMsg("Sign in required to connect Stripe.");
                                return;
                              }
                              if (!response.ok) {
                                const data = await response.json().catch(() => ({}));
                                // Non-blocking: surface feedback in the UI and use a
                                // warning (not error) so the Turbopack dev overlay
                                // does not interrupt onboarding tests.
                                console.warn("[stripe/onboard] client error", {
                                  status: response.status,
                                  error: data?.error,
                                  code: data?.code,
                                  detail: data?.detail,
                                });
                                setStatusMsg(
                                  `${
                                    data?.error ?? "Could not start Stripe onboarding."
                                  }${
                                    data?.code ? ` [${data.code}]` : ""
                                  }${
                                    data?.detail ? ` — ${data.detail}` : ""
                                  }`,
                                );
                                return;
                              }
                              const data = await response.json().catch(() => ({}));
                              if (data?.url) {
                                window.location.assign(data.url);
                                return;
                              }
                              if (data?.connected) {
                                setProviderConnect({ connected: true, status: 'connected' });
                                setStatusMsg("Stripe account is already connected.");
                                return;
                              }
                              setStatusMsg("Stripe onboarding could not start.");
                            } catch {
                              setStatusMsg("Could not start Stripe onboarding.");
                            } finally {
                              setStripeOnboardingLoading(false);
                            }
                          }}
                          disabled={stripeOnboardingLoading}
                          className="mt-3 inline-flex items-center justify-center rounded-lg bg-indigo-700 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {stripeOnboardingLoading ? "Connecting..." : t("Add a Stripe Account")}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-6">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-600 mb-3">
                      {t("Payout History")}
                    </p>
                    {providerPayouts.length === 0 ? (
                      <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                        {t("No payouts yet. Payouts are created automatically once both you and the customer confirm job completion.")}
                      </p>
                    ) : (
                      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50">
                              <th className="px-4 py-3 text-xs font-bold text-slate-500 uppercase">
                                {t("Booking")}
                              </th>
                              <th className="px-4 py-3 text-xs font-bold text-slate-500 uppercase">
                                {t("Gross")}
                              </th>
                              <th className="px-4 py-3 text-xs font-bold text-slate-500 uppercase">
                                {t("Platform Fee")}
                              </th>
                              <th className="px-4 py-3 text-xs font-bold text-slate-500 uppercase">
                                {t("Net")}
                              </th>
                              <th className="px-4 py-3 text-xs font-bold text-slate-500 uppercase">
                                {t("Status")}
                              </th>
                              <th className="px-4 py-3 text-xs font-bold text-slate-500 uppercase">
                                {t("Available")}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {providerPayouts.map((payout) => {
                              const statusLabel =
                                payout.status === 'settled' || payout.status === 'paid_out'
                                  ? t("Paid")
                                  : payout.status === 'available'
                                    ? t("Available")
                                    : payout.status === 'pending_clearance'
                                      ? t("Pending Clearance")
                                      : payout.status === 'on_hold'
                                        ? t("On Hold")
                                        : payout.status === 'refunded'
                                          ? t("Refunded")
                                          : payout.status;
                              const statusColor =
                                payout.status === 'settled' || payout.status === 'paid_out'
                                  ? 'text-emerald-700 bg-emerald-50'
                                  : payout.status === 'available'
                                    ? 'text-sky-700 bg-sky-50'
                                    : payout.status === 'pending_clearance'
                                      ? 'text-amber-700 bg-amber-50'
                                      : payout.status === 'on_hold'
                                        ? 'text-slate-700 bg-slate-50'
                                        : 'text-slate-700 bg-slate-50';
                              return (
                                <tr
                                  key={payout.id}
                                  className="hover:bg-slate-25 transition-colors"
                                >
                                  <td className="px-4 py-3">
                                    <p className="text-xs font-bold text-slate-900">
                                      {payout.booking_id}
                                    </p>
                                    <p className="text-[11px] text-slate-500">
                                      {new Date(payout.created_at).toLocaleDateString()}
                                    </p>
                                  </td>
                                  <td className="px-4 py-3 text-slate-900">
                                    {fmtMoney((payout.gross_amount_cents ?? 0) / 100)}
                                  </td>
                                  <td className="px-4 py-3 text-slate-900">
                                    {fmtMoney((payout.platform_fee_cents ?? 0) / 100)}
                                  </td>
                                  <td className="px-4 py-3 font-bold text-emerald-700">
                                    {fmtMoney((payout.net_amount_cents ?? 0) / 100)}
                                  </td>
                                  <td className="px-4 py-3">
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${statusColor}`}
                                    >
                                      {statusLabel}
                                    </span>
                                  </td>
                                  <td className="px-4 py-3 text-slate-500">
                                    {payout.available_at ? (
                                      <p className="text-xs">
                                        {new Date(
                                          payout.available_at,
                                        ).toLocaleDateString()}
                                      </p>
                                     ) : (
                                       <span className="text-xs text-slate-400">
                                         —
                                       </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </section>

                <ProBadgeProgress result={badgeResult} showRules />

                <section className="rounded-2xl border border-amber-100 bg-amber-50 p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-extrabold text-slate-900">
                        {t("Pro Dispute Rules")}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {t("Platform dispute rules for Pro jobs.")}
                      </p>
                    </div>
                  </div>
                  <div className="mt-4">
                    <p className="text-xs text-slate-700 leading-relaxed">
                      {known(
                        "Open a case within 72 hours of the completed or scheduled appointment. Only one open case is allowed per booking. The opposing party has 48 hours to submit evidence or a defense. Decisions consider platform records, timestamped photos, and written extra-scope approvals.",
                      )}
                    </p>
                    <Link
                      href="/disputes"
                      className="mt-3 inline-block rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-900"
                    >
                      {known("Open Dispute / Dispute Center")}
                    </Link>
                  </div>
                </section>

                <section className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.65fr)]">
                  <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-extrabold text-slate-900">
                          {t("Incoming & Active Jobs")}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {t("Synced with My Bookings")}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {bookingsMode === "local" && (
                          <label className="flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
                            <input
                              type="checkbox"
                              checked={showAllMarketplaceBookings}
                              onChange={(event) =>
                                setShowAllMarketplaceBookings(
                                  event.target.checked,
                                )
                              }
                              className="h-3.5 w-3.5 accent-violet-600"
                            />
                            <span>
                              {t("Show All Marketplace Bookings")}{" "}
                              <span className="font-normal text-slate-400">
                                ({t("Demo Mode")})
                              </span>
                            </span>
                          </label>
                        )}
                        <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800">
                          {t("{count} jobs", { count: activeBookings.length })}
                          {historyBookings.length > 0 && (
                            <span className="ml-1 font-normal text-slate-500">
                              {t("(+{count} completed)", { count: historyBookings.length })}
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => setAllJobsExpanded(!jobsExpandedAll)}
                          className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {jobsExpandedAll ? t("Collapse all") : t("Expand all")}
                        </button>
                      </div>
                    </div>
                    <div className="mt-4 space-y-3">
                      {dashboardBookings.length === 0 && (
                        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
                          {t("No incoming or active jobs right now.")}
                        </p>
                      )}
                      {jobList.map((booking, index) => (
<article
                          key={
                            booking.id || booking.code || `pro-booking-${index}`
                          }
                          className="min-w-0 break-words rounded-2xl border border-slate-200 p-4"
                        >
                        <button
                          type="button"
                          onClick={() => toggleJobExpansion(booking)}
                          aria-expanded={isJobExpanded(booking)}
                          className="flex w-full items-start justify-between gap-3 min-w-0 rounded-xl text-left"
                        >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-emerald-700">
                                {booking.code}
                              </p>
                              <h3 className="mt-0.5 font-bold text-slate-900">
                                {booking.customerName?.trim() || t("Customer")}
                              </h3>
                              <p className="mt-1 text-sm text-slate-600">
                                {known(booking.category)} · {booking.hours}h ·{" "}
                                {fmtMoney(booking.totalAmount)}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 self-start rounded-full px-2.5 py-1 text-[11px] font-bold ${
                                booking.status === "Completed"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : booking.status === "Confirmed"
                                    ? "bg-sky-100 text-sky-800"
                                    : "bg-amber-50 text-amber-800"
                              }`}
                            >
                              {known(booking.status)}
                            </span>
                        </button>
                        <div className="mt-2 flex justify-end">
                          <button
                            type="button"
                            onClick={() => toggleJobExpansion(booking)}
                            className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {isJobExpanded(booking)
                              ? t("Hide details")
                              : t("View details")}
                          </button>
                        </div>

                          {booking.status === "Pending Pro Confirmation" &&
                            !(
                              booking.paymentMode === "stripe" &&
                              booking.paymentStatus === "pending"
                            ) && (
                              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedJobChoice((current) => ({
                                      ...current,
                                      [booking.code]: "primary",
                                    }))
                                  }
                                  className={`rounded-xl border p-3 text-left text-xs ${
                                    (selectedJobChoice[booking.code] ??
                                      "primary") === "primary"
                                      ? "border-emerald-500 bg-emerald-50"
                                      : "border-slate-200"
                                  }`}
                                >
                                  <span className="block font-bold">
                                    {t("1st choice")}
                                  </span>
                                  {formatDate(booking.date, locale)} ·{" "}
                                  {known(timeSlotLabel(booking.timeSlot))}
                                </button>
                                {booking.alternateDate && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedJobChoice((current) => ({
                                        ...current,
                                        [booking.code]: "alternate",
                                      }))
                                    }
                                    className={`rounded-xl border p-3 text-left text-xs ${
                                      selectedJobChoice[booking.code] ===
                                      "alternate"
                                        ? "border-emerald-500 bg-emerald-50"
                                        : "border-slate-200"
                                    }`}
                                  >
                                    <span className="block font-bold">
                                      {t("2nd choice")}
                                    </span>
                                    {formatDate(booking.alternateDate, locale)}{" "}
                                    ·{" "}
                                    {known(
                                      timeSlotLabel(booking.alternateTimeSlot),
                                    )}
                                  </button>
                                )}
                              </div>
                            )}

                          {isJobExpanded(booking) && (
                          <>
                          {booking.status === "Pending Pro Confirmation" &&
                            booking.paymentMode === "stripe" &&
                            booking.paymentStatus === "pending" && (
                              <p className="mt-3 text-sm font-semibold text-amber-800">
                                {t("Waiting for customer payment")}
                              </p>
                            )}
                          {booking.status === "Pending Pro Confirmation" &&
                            !(
                              booking.paymentMode === "stripe" &&
                              booking.paymentStatus === "pending"
                            ) && (
                              <button
                                type="button"
                                onClick={() => acceptBooking(booking.code)}
                                className="mt-3 w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white"
                              >
                                {t("Accept & Confirm Job")}
                              </button>
                            )}
                          {(booking.status === "Confirmed" ||
                            booking.status === "Pending confirmation") &&
                            !booking.proCompletedAt && (
                            <>
                              {booking.customerCompletedAt && (
                                <p className="mt-3 text-sm font-semibold text-amber-800">
                                  {t("The customer already confirmed. Mark the job done to finish.")}
                                </p>
                              )}
                              <button
                                type="button"
                                disabled={completionInFlight || completionTooEarly(booking)}
                                onClick={() => confirmProCompletion(booking.code)}
                                className="mt-3 w-full rounded-xl border border-emerald-300 bg-emerald-50 py-2.5 text-sm font-bold text-emerald-800 disabled:opacity-60"
                              >
                                {completionInFlight
                                  ? t("Confirming job completion...")
                                  : t("Mark Job Done")}
                              </button>
                              {completionTooEarly(booking) && (
                                <p className="mt-1 text-xs text-slate-500">
                                  {t("You can confirm this job on or after the service date.")}
                                </p>
                              )}
                            </>
                          )}
                          {(booking.status === "Confirmed" ||
                            booking.status === "Pending confirmation") &&
                            booking.proCompletedAt &&
                            !booking.customerCompletedAt && (
                            <button
                              type="button"
                              disabled
                              className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 text-sm font-bold text-slate-500"
                            >
                              {t("Waiting for customer confirmation")}
                            </button>
                          )}
                          <CancelBooking
                            booking={booking}
                            role="pro"
                            onCancelled={(result) => applyCancellation(booking.code, result)}
                          />
                          {isSupabaseConfigured && booking.id && (
                            <a
                              href={`/disputes?bookingId=${encodeURIComponent(booking.id)}`}
                              className="mt-3 block w-full rounded-xl border border-amber-300 bg-amber-50 py-2.5 text-center text-sm font-bold text-amber-900"
                            >
                              Report Issue / Dispute
                            </a>
                          )}

                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            <ChecklistPanel
                              title={t("Pre-Service Checklist")}
                              optional
                              items={
                                booking.preChecklist ??
                                createPreServiceChecklist()
                              }
                              onToggle={(itemId) =>
                                toggleBookingChecklist(
                                  booking.code,
                                  "preChecklist",
                                  itemId,
                                )
                              }
                            />
                            <ChecklistPanel
                              title={t("Post-Service Checklist")}
                              optional
                              items={
                                booking.postChecklist ??
                                createPostServiceChecklist()
                              }
                              onToggle={(itemId) =>
                                toggleBookingChecklist(
                                  booking.code,
                                  "postChecklist",
                                  itemId,
                                )
                              }
                            />
                          </div>

                            <BeforeAfterProofGallery
                              proof={booking.serviceProof ?? {}}
                              onChange={(proof) =>
                                updateBookingProof(booking.code, proof)
                              }
                              onRemove={(kind) =>
                                removeProofPhoto(booking.code, kind)
                              }
                              onCaption={(kind, caption) =>
                                captionProofPhoto(booking.code, kind, caption)
                              }
                              currentUserId={accountUserId}
                              onPreview={setImagePreview}
                              locked={Boolean((booking as LocalBooking & { proofLockedAt?: string }).proofLockedAt)}
                            />
                            <p className="mt-2 text-[11px] text-slate-500">
                              {t(
                                "Before & After Proof is the official completion record.",
                              )}
                            </p>

                            <div className="mt-3 rounded-xl bg-sky-50 p-3">
                              <p className="text-xs font-bold text-sky-900">
                                {t("Platform message")}
                              </p>
                              <p className="mt-1 text-[11px] text-slate-500">
                                {t(
                                  "Chat attachments are conversation context.",
                                )}
                              </p>
                              <MessageBubbles
                              messages={booking.messages}
                              onPreview={setImagePreview}
                              currentSender="pro"
                            />
                            <MessageComposer
                              onSend={(text, attachments) =>
                                sendThreadMessage(
                                  booking.code,
                                  "pro",
                                  text,
                                  attachments,
                                )
                              }
                              onPreview={setImagePreview}
                              placeholder={t("Reply through LifeCrew...")}
                              sendLabel={t("Send in-app message")}
                              compact
                            />
                          </div>
                          </>
                        )}
                        </article>
                      ))}
                    </div>
                  </div>
                  <aside className="h-fit min-w-0 space-y-4">
                    <ProAvailabilityManager
                      proId={dashboardProvider.id}
                      minDate={bookingWindow.min}
                      maxDate={bookingWindow.max}
                    />
                    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5">
                      <h2 className="text-lg font-extrabold text-slate-900">
                        {t("Storefront Editor")}
                      </h2>
                      <label className="mt-4 block text-xs font-bold text-slate-600">
                        {t("Fixed 2-hour base price")}
                        <input
                          type="number"
                          min="0"
                          value={proBasePrice}
                          onChange={(event) =>
                            updateProBasePrice(event.target.value)
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                      </label>
                      <div className="mt-4">
                        <p className="text-xs font-bold text-slate-600">
                          {t("Add-ons")}
                        </p>
                        <div className="mt-2 space-y-2">
                          {effectiveAddOns(dashboardProvider).map(
                            (addOn, index) => (
                              <div
                                key={`${addOn.id || "dashboard-addon"}-${index}`}
                                className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
                              >
                                <span>{known(addOn.label)}</span>
                                <span className="flex items-center gap-2 font-bold">
                                  {fmtBasePrice(addOn.price)}
                                  {dashboardProvider.custom_addons?.some(
                                    (custom) => custom.id === addOn.id,
                                  ) && (
                                    <button
                                      type="button"
                                      onClick={() => removeProAddOn(addOn.id)}
                                      className="text-red-600"
                                      aria-label={t("Remove {name}", {
                                        name: known(addOn.label),
                                      })}
                                    >
                                      ×
                                    </button>
                                  )}
                                </span>
                              </div>
                            ),
                          )}
                        </div>
                        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_82px] gap-2">
                          <input
                            value={newAddOnLabel}
                            onChange={(event) =>
                              setNewAddOnLabel(event.target.value)
                            }
                            placeholder={t("New add-on")}
                            className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                          />
                          <input
                            type="number"
                            min="0"
                            value={newAddOnPrice}
                            onChange={(event) =>
                              setNewAddOnPrice(event.target.value)
                            }
                            className="rounded-lg border border-slate-300 px-2 py-2 text-xs"
                            aria-label={t("New add-on price")}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={addProAddOn}
                          className="mt-2 w-full rounded-lg bg-violet-700 py-2 text-xs font-bold text-white"
                        >
                          {t("Add Add-on")}
                        </button>
                      </div>
                      <div className="mt-5 border-t border-slate-200 pt-4">
                        <h3 className="text-sm font-extrabold text-slate-900">
                          {t("Portfolio Gallery")}
                        </h3>
                        <p className="mt-1 text-xs text-slate-500">
                          {t("Portfolio additions are saved on this device.")}
                        </p>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          {(dashboardProvider.portfolio ?? []).map(
                            (item, index) => (
                              <article
                                key={`${item.id || "dashboard-portfolio"}-${index}`}
                                className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
                              >
                                <PrivatePhoto
                                  bucket={PORTFOLIO_PHOTO_BUCKET}
                                  dataUrl={item.imageDataUrl}
                                  path={item.path}
                                  alt={item.caption}
                                  label={`Preview ${item.caption}`}
                                  onPreview={setImagePreview}
                                  width={480}
                                  height={315}
                                  buttonClassName="block w-full"
                                  className="aspect-[3/2] w-full object-cover"
                                />
                                <div className="p-2 [overflow-wrap:anywhere]">
                                  {SAMPLE_PORTFOLIO.some(
                                    (sample) =>
                                      sample.id === item.id &&
                                      sample.imageDataUrl === item.imageDataUrl,
                                  ) && (
                                    <p className="text-[11px] font-bold uppercase text-slate-500">
                                      {t("Example")}
                                    </p>
                                  )}
                                  <p className="text-xs text-slate-700">
                                    {item.caption}
                                  </p>
                                </div>
                              </article>
                            ),
                          )}
                        </div>
                        {!dashboardProvider.portfolio?.length && (
                          <p className="mt-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                            {t(
                              "No portfolio images yet. Attach an image and describe your work to add one.",
                            )}
                          </p>
                        )}
                        <ImagePicker
                          value={portfolioDraft}
                          onChange={setPortfolioDraft}
                          onPreview={setImagePreview}
                          compact
                        />
                        <input
                          value={portfolioCaption}
                          onChange={(event) =>
                            setPortfolioCaption(event.target.value)
                          }
                          maxLength={100}
                          placeholder={t("Describe this project")}
                          aria-label={t("Portfolio project description")}
                          className="mt-2 w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => addPortfolioItem(dashboardProvider)}
                          disabled={
                            !portfolioDraft.length || !portfolioCaption.trim()
                          }
                          className="mt-2 w-full rounded-lg bg-violet-700 py-2 text-xs font-bold text-white disabled:opacity-50"
                        >
                          {t("Add Portfolio Sample")}
                        </button>
                        {portfolioNotice && (
                          <p
                            role="status"
                            className="mt-2 text-xs text-slate-700"
                          >
                            {known(portfolioNotice)}
                          </p>
                        )}
                      </div>
                      <div className="mt-5 border-t border-slate-200 pt-4">
                        <h3 className="text-sm font-extrabold text-slate-900">
                          {t("Recent Customer Reviews")}
                        </h3>
                        <p className="mt-1 text-xs text-slate-500">
                          {t(
                            "{count} total reviews · {rating} average rating",
                            {
                              count: dashboardProvider.review_count,
                              rating: dashboardProvider.rating.toFixed(1),
                            },
                          )}
                        </p>
                        <div className="mt-3 space-y-2">
                          {customerReviews
                            .filter(
                              (review) =>
                                review.providerId === dashboardProvider.id,
                            )
                            .slice(0, 5)
                            .map((review, index) => (
                              <article
                                key={`${review.id || "dashboard-review"}-${index}`}
                                className="min-w-0 rounded-lg bg-slate-50 p-3 [overflow-wrap:anywhere]"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-xs font-bold text-slate-800">
                                    {review.name}
                                  </p>
                                  <span className="text-xs text-amber-600">
                                    {"★".repeat(review.rating)}
                                  </span>
                                </div>
                                <p className="mt-1 text-[11px] text-slate-500">
                                  {review.service} · {review.date}
                                </p>
                                <p className="mt-1 text-xs text-slate-700">
                                  <BrandText text={review.text} />
                                </p>
                              </article>
                            ))}
                          {customerReviews.every(
                            (review) =>
                              review.providerId !== dashboardProvider.id,
                          ) && (
                            <p className="text-xs text-slate-500">
                              {t("No written reviews are available here yet.")}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5">
                      <h2 className="text-lg font-extrabold text-slate-900">
                        {t("Disputes & Support")}
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        {t(
                          "Customers and Pros can contact our support team about a booking or dispute.",
                        )}
                      </p>
                      <div className="mt-4 space-y-2">
                        <Link
                          href="/disputes?role=pro"
                          className="block w-full rounded-xl border border-amber-300 bg-amber-50 py-2.5 text-center text-sm font-bold text-amber-900"
                        >
                          {t("Open Dispute / Dispute Center")}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {t("Email support@avelisllc.com")}
                        </p>
                      </div>
                    </div>
                  </aside>
                </section>
              </>
            );
          })()}
        </main>
      ) : (
        <main className="mx-auto w-full max-w-7xl space-y-10 px-4 py-8 sm:px-6">
          {/* Main customer landing hero */}
          <section className="relative isolate overflow-hidden rounded-[32px] md:min-h-[580px]">
            <div className="pointer-events-none relative h-72 w-full md:absolute md:inset-0 md:h-auto">
              <Image
                src="/hero-la-pro.jpg"
                alt=""
                fill
                sizes="(max-width: 1280px) 100vw, 1280px"
                className="absolute inset-0 h-full w-full object-cover object-[76%_center] pointer-events-none"
                priority
              />
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 hidden bg-[linear-gradient(to_right,rgba(255,255,255,0.96)_0%,rgba(255,255,255,0.94)_28%,rgba(255,255,255,0.86)_44%,rgba(255,255,255,0.62)_52%,rgba(255,255,255,0)_62%)] md:block"
            />
            <div className="relative z-10 flex items-center bg-white px-6 py-8 sm:px-9 md:min-h-[580px] md:bg-transparent lg:px-12">
              <div className="max-w-xl">
                <p className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-white/90 px-2.5 py-1 text-xs font-semibold leading-snug tracking-normal text-slate-700 shadow-sm backdrop-blur sm:gap-2 sm:px-3 sm:py-1.5 sm:text-sm md:text-base max-[375px]:whitespace-normal max-[375px]:rounded-2xl">
                  <span className="text-amber-500">★</span>
                  <span>Trusted Local Home Services in Los Angeles</span>
                </p>
                <h1 className="mt-4 max-w-xl break-words text-3xl font-extrabold leading-[1.08] tracking-[-0.04em] text-slate-900 sm:text-4xl lg:text-[3.2rem]">
                  Find the right pro for your home in minutes
                </h1>
                <p className="mt-5 max-w-xl text-sm leading-7 text-slate-700 sm:text-base sm:leading-7 md:max-w-2xl">
                  Compare verified local pros, clear upfront pricing, and
                  protected bookings.
                </p>
                <form
                  onSubmit={applyServiceSearch}
                  className="mt-6 flex flex-col sm:flex-row gap-3 max-w-lg"
                >
                  <input
                    id="hero-search-zip"
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    aria-required="true"
                    aria-label={t("Los Angeles ZIP code")}
                    aria-invalid={Boolean(searchNotice)}
                    value={searchDraftZip}
                    onChange={(event) => {
                      setSearchDraftZip(event.target.value);
                      if (event.target.value) setSearchDraftArea("");
                      setSearchNotice("");
                    }}
                    placeholder="Enter your ZIP code (e.g., 90001)"
                    className="h-11 flex-1 min-w-0 rounded-xl border border-slate-300 bg-white/90 px-4 text-sm font-normal outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 max-sm:text-base max-sm:placeholder:text-sm"
                  />
                  <button
                    type="submit"
                    className="shrink-0 h-11 rounded-xl bg-emerald-500 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                  >
                    Find Services
                  </button>
                </form>
                {searchNotice && (
                  <p
                    id="hero-search-notice"
                    role="alert"
                    className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900"
                  >
                    {displayNotice(searchNotice)}
                  </p>
                )}
                <div className="mt-6 flex flex-nowrap items-center justify-between gap-2 text-[11px] font-medium leading-6 text-slate-700 sm:mt-8 sm:justify-start sm:gap-x-5 sm:text-sm max-[375px]:flex-wrap max-[375px]:justify-start max-[375px]:gap-x-4">
                  <span className="whitespace-nowrap">
                    <span className="mr-1 text-emerald-600 sm:mr-1.5">✓</span>
                    {t('Verified Reviews')}
                  </span>
                  <span className="whitespace-nowrap">
                    <span className="mr-1 text-emerald-600 sm:mr-1.5">✓</span>
                    {t('Trusted Local Pros')}
                  </span>
                  <span className="whitespace-nowrap">
                    <span className="mr-1 text-emerald-600 sm:mr-1.5">✓</span>
                    {t('Fair Pricing')}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {statusMsg && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              {displayNotice(statusMsg)}
            </div>
          )}

          {messagingStatusMsg && liveMessagingSessionKey && (
            <div
              role="status"
              className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
            >
              {displayNotice(messagingStatusMsg)}
            </div>
          )}

          {/* Top 6 categories */}
          <section id="categories" className="scroll-mt-24">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2 max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-3">
              <div className="min-w-0 flex-1 max-sm:contents">
                <h2 className="text-2xl font-bold tracking-tight max-sm:min-w-0 max-sm:flex-1">
                  {t("Categories")}
                </h2>
                <p className="text-sm text-slate-500 max-sm:order-last max-sm:basis-full">
                  {t("Choose a category and search by ZIP code to find pros.")}
                </p>
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearSearchFilters}
                  className="max-md:hidden shrink-0 max-sm:shrink-0 whitespace-nowrap rounded-full border border-orange-600 bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300 focus-visible:ring-offset-2"
                >
                  {t("Clear filters")}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {CATEGORIES.map((category) => {
                const isActive = selectedCategory === category.id;
                const proCount = displayableProviders.filter(
                  (p) =>
                    p.categoryId === category.id &&
                    providerMatchesLosAngelesArea(
                      p,
                      hasSearchedZip ? zipFilter : "",
                      hasSearchedZip ? activeArea?.zips : undefined,
                    ),
                ).length;
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => openCategorySearch(category.id)}
                    aria-pressed={isActive}
                    className={`flex flex-col items-center rounded-2xl border bg-slate-50/90 p-4 text-center shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:bg-slate-100/90 hover:border-slate-300 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 motion-reduce:transform-none motion-reduce:transition-none ${isActive ? "border-emerald-600 ring-2 ring-emerald-300" : "border-slate-200/80"}`}
                  >
                    <CategoryGlyph categoryId={category.id} />
                    <span className="mt-3 block text-sm font-bold leading-snug text-slate-900">
                      {known(category.name)}
                    </span>
                    <span className="mt-1 block text-xs leading-snug text-slate-700">
                      {known(category.subtitle)}
                    </span>
                    <span className="mt-auto flex flex-wrap items-baseline gap-1 pt-3">
                      <span className="text-sm font-semibold text-emerald-500/90">
                        {t("from")}
                      </span>
                      <span className="text-base font-semibold text-emerald-500 sm:text-lg">
                        {fmtBasePrice(category.startingPrice)}
                      </span>
                    </span>
                    <span
                      className={`mt-1 block text-xs ${
                        proCount === 0
                          ? "text-slate-400"
                          : "text-slate-700"
                      }`}
                    >
                      {t(
                        proCount === 1
                          ? "{count} pro available"
                          : "{count} pros available",
                        { count: proCount },
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
            {activeCategory && (
              <form
                ref={searchSectionRef}
                onSubmit={applyServiceSearch}
                className="mt-5 scroll-mt-24 rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-col gap-3 md:flex-row md:items-end">
                  <label
                    htmlFor="category-search-keyword"
                    className="min-w-0 flex-1 text-sm font-semibold text-slate-700"
                  >
                    {t("Search within {category}", {
                      category: known(activeCategory.name),
                    })}
                    <input
                      ref={searchInputRef}
                      id="category-search-keyword"
                      value={searchDraftKeyword}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSearchDraftKeywords((previous) => ({
                          ...previous,
                          [selectedCategory]: value,
                        }));
                      }}
                      placeholder={t("Search {category} by name or service", {
                        category: known(activeCategory.name),
                      })}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-normal outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    />
                  </label>
                  <label
                    htmlFor="category-search-zip"
                    className="min-w-0 text-sm font-semibold text-slate-700 md:w-52"
                  >
                    {t("Los Angeles ZIP code")}
                    <span className="relative mt-1.5 block">
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-emerald-700"
                      >
                        <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" />
                        <circle cx="12" cy="10" r="2.5" />
                      </svg>
                      <input
                        id="category-search-zip"
                        inputMode="numeric"
                        maxLength={5}
                        aria-required="true"
                        aria-invalid={Boolean(searchNotice)}
                        aria-describedby={
                          searchNotice ? "category-search-notice" : undefined
                        }
                        value={searchDraftZip}
                        onChange={(event) => {
                          setSearchDraftZip(event.target.value);
                          if (event.target.value) setSearchDraftArea("");
                          setSearchNotice("");
                        }}
                        placeholder="90012"
                        className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-10 pr-4 text-sm font-normal outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 max-sm:text-base"
                      />
                    </span>
                  </label>
                  <button
                    type="submit"
                    className="rounded-xl bg-emerald-700 px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                  >
                    {t("Show Matching Pros")}
                  </button>
                  <button
                    type="button"
                    onClick={clearSearchFilters}
                    className={MOBILE_CLEAR_BUTTON_CLASS}
                  >
                    {t("Clear filters")}
                  </button>
                </div>
                {searchNotice && (
                  <p
                    id="category-search-notice"
                    role="alert"
                    className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900"
                  >
                    {displayNotice(searchNotice)}
                  </p>
                )}
              </form>
            )}
            {!activeCategory && hasActiveFilters && (
              <button
                type="button"
                onClick={clearSearchFilters}
                className={`mt-5 ${MOBILE_CLEAR_BUTTON_CLASS}`}
              >
                {t("Clear filters")}
              </button>
            )}
          </section>

          <section
            aria-labelledby="custom-projects-title"
            className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50 to-white p-4 shadow-sm"
          >
            <div className="flex min-w-0 items-start gap-3">
              <span
                aria-hidden="true"
                className="relative flex w-28 h-28 md:w-32 md:h-32 shrink-0 rounded-2xl bg-[#f4eee2] border border-[#e6dfd1] flex items-center justify-center p-1 overflow-hidden"
              >
                <Image
                  src="/custom-projects-icon.webp"
                  alt=""
                  fill
                  sizes="(min-width: 768px) 128px, 112px"
                  className="w-full h-full object-contain scale-110 mix-blend-multiply"
                />
              </span>
              <div className="min-w-0 space-y-1">
                <span className="inline-block rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-emerald-800">
                  {getLeadCopy(language).discoveryEyebrow}
                </span>
                <h2 id="custom-projects-title" className="text-sm font-bold text-slate-900">
                  {getLeadCopy(language).discoveryPrompt}
                </h2>
                <p className="text-xs text-slate-600">{getLeadCopy(language).discoverySubtitle}</p>
                <ul className="flex flex-wrap gap-1.5 pt-1" aria-label={getLeadCopy(language).discoveryEyebrow}>
                  <li className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                    {getLeadCopy(language).categories["roof-replacement"]}
                  </li>
                  <li className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                    {getLeadCopy(language).categories["exterior-painting"]}
                  </li>
                </ul>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDiscoveryOpen(true)}
              className="max-sm:mx-auto rounded-full bg-emerald-700 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
            >
              {getLeadCopy(language).openDiscovery}
            </button>
          </section>
          {discoveryOpen && (
            <DiscoveryForm onClose={() => setDiscoveryOpen(false)} />
          )}

          {/* Storefront cards */}
          <section id="pros" className="scroll-mt-24">
            {!providersLoaded ? (
              <p className="text-sm text-slate-500">{t("Loading Pros...")}</p>
            ) : providersError ? (
              <p role="alert" className="text-sm text-red-700">
                {t("Could not load Pros. Please try again later.")}
              </p>
            ) : displayableProviders.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                <p className="font-semibold text-slate-800">
                  {t("No approved Pros are available yet.")}
                </p>
              </div>
            ) : !hasSearchedZip ? (
              <p className="text-sm text-slate-500">
                {t("Choose a category and search by ZIP code to find pros.")}
              </p>
            ) : (
              <>
                {activeFilterParts.length > 0 && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                    <p className="text-sm font-semibold text-emerald-900">
                      <span className="font-bold">{t("Filter:")}</span>{" "}
                      {activeFilterParts.join(" • ")}
                    </p>
                    <button
                      type="button"
                      onClick={clearSearchFilters}
                      className="rounded-full border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                    >
                      {t("Clear")}
                    </button>
                  </div>
                )}
                <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="text-2xl font-bold tracking-tight">
                      {activeCategory
                        ? known(activeCategory.name)
                        : t("All Pros")}{" "}
                      {zipFilter
                        ? t("Near {place}", { place: zipFilter })
                        : activeArea
                          ? t("In {place}", { place: activeArea.name })
                          : t("In Los Angeles")}
                    </h2>
                    <p className="text-sm text-slate-500">
                      {t(
                        filtered.length === 1
                          ? "{count} pro found"
                          : "{count} pros found",
                        { count: filtered.length },
                      )}{" "}
                      —{" "}
                      {t(
                        "Search by service or job keyword and a Los Angeles ZIP code; neighborhood is optional.",
                      )}
                    </p>
                  </div>
                </div>

                {filtered.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                    <p className="text-4xl" aria-hidden="true">
                      🔍
                    </p>
                    <p className="mt-3 font-semibold text-slate-800">
                      {t("No pros match your filters yet.")}
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      {t("Try another ZIP area or browse all services.")}
                    </p>
                    {zipFilter && !activeArea && (() => {
                      const nearby = neighborhoodForZip(zipFilter);
                      if (!nearby) return null;
                      return (
                        <>
                          <p className="mt-3 text-sm text-slate-500">
                            {t("No Pros are listed in ZIP {zip} yet. Try the wider {place} area.", { zip: zipFilter, place: nearby.name })}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setZipFilter("");
                              setAreaFilter(nearby.id);
                              setSearchDraftArea(nearby.id);
                            }}
                            className="mt-4 rounded-full border border-emerald-300 bg-white px-5 py-2 text-sm font-semibold text-emerald-800 transition-colors hover:bg-emerald-50"
                          >
                            {t("Search {place} instead", { place: nearby.name })}
                          </button>
                        </>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => {
                        clearSearchFilters();
                      }}
                      className="mt-4 rounded-full bg-emerald-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
                    >
                      {t("Clear filters")}
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {filtered.map((pro, index) => {
                      const category = categoryById(pro.categoryId);
                      const badgeResult = badgeForProvider(
                        pro,
                        bookings,
                        customerReviews,
                      );
                      const isSelected = selectedPro?.id === pro.id;
                      return (
                        <article
                          key={`${pro.id || "pro"}-${index}`}
                          className={`flex flex-col rounded-3xl border bg-white p-5 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-emerald-400 hover:shadow-md motion-reduce:transform-none motion-reduce:transition-none ${
                            isSelected
                              ? "border-emerald-400 ring-2 ring-emerald-200"
                              : "border-slate-200"
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <button
                              type="button"
                              onClick={() => openStorefront(pro)}
                              aria-label={t("Open {name}'s Pro profile", {
                                name: pro.full_name,
                              })}
                              className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 via-teal-500 to-sky-600 p-[2px] shadow-md shadow-emerald-900/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                            >
                              <span className="relative inline-flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-white text-sm font-extrabold text-emerald-800">
                                {pro.avatar_url ? (
                                  <Image
                                    src={pro.avatar_url}
                                    alt={`${pro.full_name}'s profile photo`}
                                    fill
                                    unoptimized
                                    sizes="56px"
                                    className="object-cover"
                                  />
                                ) : (
                                  initialsOf(pro.full_name)
                                )}
                              </span>
                            </button>
                            <div className="min-w-0">
                              <h3 className="truncate">
                                <button
                                  type="button"
                                  onClick={() => openStorefront(pro)}
                                  className="text-left font-bold text-slate-900 hover:text-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                                >
                                  {pro.full_name}
                                </button>
                              </h3>
                              <p className="truncate text-xs text-slate-500">
                                {pro.business_name}
                              </p>
                              <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-950">
                                <span
                                  className="font-bold text-amber-500"
                                  aria-hidden="true"
                                >
                                  ★
                                </span>
                                <span className="font-extrabold">
                                  {pro.rating.toFixed(1)}
                                </span>
                                <span className="text-amber-800/70">
                                  {pro.review_count} {t("reviews")}
                                </span>
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => toggleFavorite(pro.id)}
                              aria-pressed={favorites.includes(pro.id)}
                              aria-label={t(
                                favorites.includes(pro.id)
                                  ? "Remove {name} from saved pros"
                                  : "Save {name}",
                                { name: pro.full_name },
                              )}
                              className={`ml-auto shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold ${
                                favorites.includes(pro.id)
                                  ? "border-rose-200 bg-rose-50 text-rose-700"
                                  : "border-slate-200 text-slate-600 hover:border-rose-200 hover:text-rose-700"
                              }`}
                            >
                              {t(
                                favorites.includes(pro.id)
                                  ? "♥ Saved"
                                  : "♡ Save",
                              )}
                            </button>
                          </div>

                          <p className="mt-3 text-xs text-slate-600">
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                              {known(category.name)}
                            </span>{" "}
                            📍 {pro.city} • ZIP {pro.zip_code}
                          </p>

                          <div className="mt-3 flex flex-wrap gap-1.5">
                            <ProBadgePill
                              badge={
                                normalizeEarnedProBadge(pro.badge_tier) ??
                                badgeResult.badge
                              }
                            />
                            {pro.cslb_license_number &&
                              pro.cslb_verified !== false && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900">
                                  <svg
                                    viewBox="0 0 16 16"
                                    fill="none"
                                    aria-hidden="true"
                                    className="h-3.5 w-3.5 text-amber-700"
                                  >
                                    <path
                                      d="M8 1.5 13 3.5v3.8c0 3-1.9 5.3-5 7.2-3.1-1.9-5-4.2-5-7.2V3.5l5-2Z"
                                      stroke="currentColor"
                                      strokeWidth="1.4"
                                      strokeLinejoin="round"
                                    />
                                    <path
                                      d="m5.5 8 1.6 1.6 3.4-3.4"
                                      stroke="currentColor"
                                      strokeWidth="1.4"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                    />
                                  </svg>
                                  {t("CSLB license checked")}
                                  {` · ${pro.cslb_license_number}`}
                                </span>
                              )}
                            {pro.insured && (
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                {t("✓ Insurance proof reviewed")}
                              </span>
                            )}
                          </div>
                          <BackgroundVerificationDisclosure provider={pro} />

                          <div className="mt-auto pt-4">
                            <div className="flex items-baseline justify-between border-t border-slate-100 pt-3">
                              <span className="text-xs font-semibold text-slate-500">
                                {t("Starting at")}
                              </span>
                              <span className="font-heading text-xl font-extrabold text-emerald-800">
                                {fmtBasePrice(pro.base_price)}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => openStorefront(pro)}
                              className="mt-3 w-full rounded-xl bg-gradient-to-r from-emerald-600 to-green-900 py-2.5 text-sm font-bold text-white shadow-md shadow-emerald-900/20 transition-all duration-200 hover:from-emerald-700 hover:to-green-950 hover:shadow-lg hover:shadow-emerald-900/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 motion-reduce:transition-none"
                            >
                              {t("View Storefront & Reviews")}
                            </button>
                            <button
                              type="button"
                              onClick={() => openBooking(pro)}
                              className="mt-2 w-full rounded-xl border border-emerald-300 bg-gradient-to-r from-emerald-50 to-emerald-100 py-2.5 text-sm font-bold text-emerald-900 shadow-sm shadow-emerald-900/10 transition-all duration-200 hover:border-emerald-500 hover:from-emerald-100 hover:to-emerald-200 hover:shadow-md hover:shadow-emerald-900/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 motion-reduce:transition-none"
                            >
                              {t("Book Now")}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>

          <section>
            <h2 className="text-2xl font-bold tracking-tight">
              {t("Explore Home Project")}
            </h2>
            <div className="mt-4 grid grid-cols-1 md:grid-cols-3 items-stretch gap-4">
              {PROJECT_PHOTOS.map(({ categoryId, src }) => {
                const category = categoryById(categoryId);
                return (
                  <button
                    key={categoryId}
                    type="button"
                    onClick={() => openCategorySearch(categoryId, true)}
                    className="flex min-h-[300px] flex-col items-stretch overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-sm transition hover:border-emerald-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 md:min-h-[340px]"
                  >
                    <span className="relative h-56 w-full shrink-0 overflow-hidden bg-emerald-50 md:h-64">
                      <Image
                        src={src}
                        alt=""
                        fill
                        sizes="(max-width: 640px) 100vw, (max-width: 1280px) 33vw, 410px"
                        className="h-full w-full object-cover object-top"
                        onError={(event) => {
                          console.warn(`Could not load project image: ${src}`);
                          event.currentTarget.hidden = true;
                        }}
                      />
                    </span>
                    <span className="mt-auto flex flex-col p-4">
                      <span className="block font-bold text-slate-900">
                        {known(category.name)}
                      </span>
                      <span className="mt-1 block text-sm text-slate-600">
                        {t("from")} {fmtBasePrice(category.startingPrice)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="relative">
            <section
              id="how-it-works"
              className="scroll-mt-24 rounded-3xl border border-emerald-100 bg-gradient-to-br from-white via-white to-emerald-50/70 p-6 shadow-sm sm:p-8"
            >
              <h2 className="text-xl font-bold tracking-tight">
                <BrandText text={t("How LifeCrew Works")} />
              </h2>
              <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,2fr)]">
                <div className="relative flex aspect-[16/10] items-center justify-center overflow-hidden rounded-2xl bg-emerald-100 lg:aspect-auto lg:min-h-72">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-12 w-12 text-emerald-800"
                  >
                    <path d="m3 10 9-7 9 7M5 9v11h14V9M9 20v-6h6v6" />
                  </svg>
                  <Image
                    src="/how-booking.jpg"
                    alt=""
                    fill
                    sizes="(max-width: 1024px) 100vw, 360px"
                    className="object-cover"
                    onError={(event) => {
                      console.warn("Could not load home booking image.");
                      event.currentTarget.hidden = true;
                    }}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="rounded-2xl border border-emerald-100 bg-white/80 p-4 shadow-sm sm:p-5">
                    <div
                      aria-hidden="true"
                      className="flex items-center justify-between"
                    >
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-5 w-5"
                        >
                          <circle cx="10.5" cy="10.5" r="6.5" />
                          <path d="m15.5 15.5 4 4" />
                        </svg>
                      </span>
                      <span className="text-xs font-bold tracking-widest text-emerald-700">
                        01
                      </span>
                    </div>
                    <h3 className="mt-4 font-semibold text-slate-900">
                      {t("Compare Verified Pros By ZIP")}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-slate-600">
                      {t(
                        "Browse local, verified providers by service area and compare fixed upfront prices.",
                      )}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-emerald-100 bg-white/80 p-4 shadow-sm sm:p-5">
                    <div
                      aria-hidden="true"
                      className="flex items-center justify-between"
                    >
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-5 w-5"
                        >
                          <rect x="3.5" y="5.5" width="17" height="15" rx="2" />
                          <path d="M7.5 3.5v4M16.5 3.5v4M3.5 10h17M8 14h3M8 17h6" />
                        </svg>
                      </span>
                      <span className="text-xs font-bold tracking-widest text-emerald-700">
                        02
                      </span>
                    </div>
                    <h3 className="mt-4 font-semibold text-slate-900">
                      {t("Book And Chat Safely In-App")}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-slate-600">
                      <BrandText text={t(
                        "Choose preferred and alternate dates, then keep messages and service details inside LifeCrew.",
                      )} />
                    </p>
                  </div>
                  <div className="rounded-2xl border border-emerald-100 bg-white/80 p-4 shadow-sm sm:p-5">
                    <div
                      aria-hidden="true"
                      className="flex items-center justify-between"
                    >
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="h-5 w-5"
                        >
                          <path d="M12 3 19 6v5.5c0 4-2.6 6.9-7 9.5-4.4-2.6-7-5.5-7-9.5V6l7-3Z" />
                          <path d="m8.7 12 2.2 2.2 4.5-4.5" />
                        </svg>
                      </span>
                      <span className="text-xs font-bold tracking-widest text-emerald-700">
                        03
                      </span>
                    </div>
                    <h3 className="mt-4 font-semibold text-slate-900">
                      {t("Complete Service And Review Payment Details")}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-slate-600">
                      {t(
                        "Use the post-service checklist to document completion. Stripe Checkout processes payments; refunds follow the posted cancellation policy.",
                      )}
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <section>
            <h2 className="text-2xl font-bold tracking-tight">
              {t("Customer Reviews")}
            </h2>
            {featuredReviews.length > 0 ? (
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {featuredReviews.map((review, index) => (
                  <article
                    key={`${review.providerId}-${index}`}
                    className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        role="img"
                        className="text-sm font-bold tracking-wide text-amber-600"
                        aria-label={t("{count} out of 5 stars", {
                          count: review.rating,
                        })}
                      >
                        <span aria-hidden="true">
                          {"★".repeat(review.rating)}
                          {"☆".repeat(5 - review.rating)}
                        </span>
                      </span>
                      <span className="text-xs font-semibold text-slate-500">
                        {review.date}
                      </span>
                    </div>
                    <p className="mt-4 text-sm leading-6 text-slate-700 [overflow-wrap:anywhere]">
                      <BrandText text={review.text} />
                    </p>
                    <p className="mt-4 text-xs font-semibold text-slate-600 [overflow-wrap:anywhere]">
                      {review.name}
                    </p>
                  </article>
                ))}
              </div>
            ) : (
              <p className="mt-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
                {t(
                  "Customer reviews will appear here after services are reviewed.",
                )}
              </p>
            )}
          </section>
        </main>
      )}

      {isSearchOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 pt-20 sm:items-center sm:pt-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="service-finder-title"
        >
          <button
            type="button"
            aria-label="Close service finder"
            onClick={() => setIsSearchOpen(false)}
            className="absolute inset-0 cursor-default"
          />
          <section className="relative w-full max-w-2xl rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">
                  {t("Search & Service Finder")}
                </p>
                <h2
                  id="service-finder-title"
                  className="mt-1 text-2xl font-extrabold text-slate-900"
                >
                  {t("Find The Right Local Pro")}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {t(
                    "Search by service or job keyword and a Los Angeles ZIP code; neighborhood is optional.",
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsSearchOpen(false)}
                aria-label="Close"
                className="rounded-full border border-slate-200 px-2.5 py-1 text-lg text-slate-500 hover:bg-slate-50"
              >
                ×
              </button>
            </div>

            <form onSubmit={applyServiceSearch} className="mt-5 space-y-3">
              <label
                className="block text-sm font-semibold text-slate-700"
                htmlFor="service-search-keyword"
              >
                {activeCategory
                  ? t("Search within {category}", {
                      category: known(activeCategory.name),
                    })
                  : t("Service or job")}
                <input
                  ref={searchKeywordRef}
                  id="service-search-keyword"
                  value={searchDraftKeyword}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSearchDraftKeywords((previous) => ({
                      ...previous,
                      [selectedCategory]: value,
                    }));
                  }}
                  placeholder={
                    activeCategory
                      ? t("Search {category} by name or service", {
                          category: known(activeCategory.name),
                        })
                      : t(
                          "Try AC cleaning, plumbing, EV charger, or house cleaning",
                        )
                  }
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
              </label>
              <label
                className="block text-sm font-semibold text-slate-700"
                htmlFor="service-search-area"
              >
                {t("Los Angeles neighborhood")}
                <select
                  id="service-search-area"
                  value={searchDraftArea}
                  onChange={(event) => {
                    setSearchDraftArea(event.target.value);
                    setSearchNotice("");
                  }}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                >
                  <option value="">{t("All of Los Angeles")}</option>
                  {LA_NEIGHBORHOODS.map((neighborhood) => (
                    <option key={neighborhood.id} value={neighborhood.id}>
                      {neighborhood.name}
                    </option>
                  ))}
                </select>
              </label>
              <label
                className="block text-sm font-semibold text-slate-700"
                htmlFor="service-search-zip"
              >
                {t("Los Angeles ZIP code")}
                <input
                  id="service-search-zip"
                  inputMode="numeric"
                  maxLength={5}
                  aria-required="true"
                  value={searchDraftZip}
                  onChange={(event) => {
                    setSearchDraftZip(
                      event.target.value.replace(/\D/g, "").slice(0, 5),
                    );
                    setSearchNotice("");
                  }}
                  placeholder="90012"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 max-sm:text-base"
                />
              </label>
              {searchNotice && (
                <p
                  role="alert"
                  className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900"
                >
                  {displayNotice(searchNotice)}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {LA_NEIGHBORHOODS.slice(0, 6).map((neighborhood) => (
                  <button
                    key={neighborhood.id}
                    type="button"
                    onClick={() => {
                      setSearchDraftArea(neighborhood.id);
                      setSearchNotice("");
                    }}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 ${searchDraftArea === neighborhood.id ? "border-emerald-400 bg-emerald-50" : "border-slate-200 bg-slate-50"}`}
                  >
                    {neighborhood.name}
                  </button>
                ))}
              </div>

              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  {t("Popular services")}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {CATEGORIES.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      onClick={() => selectSearchCategory(category.id)}
                      className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100"
                    >
                      {known(category.name)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap justify-between gap-3 border-t border-slate-100 pt-4">
                {(serviceSearch ||
                  zipFilter ||
                  areaFilter ||
                  selectedCategory !== "all") && (
                  <button
                    type="button"
                    onClick={clearSearchFilters}
                    className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    {t("Clear filters")}
                  </button>
                )}
                <button
                  type="submit"
                  className="ml-auto rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
                >
                  {t("Show Matching Pros")}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Detailed storefront modal */}
      {isStorefrontOpen && selectedPro && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center max-md:z-[75] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Storefront for ${selectedPro.full_name}`}
        >
          <button
            type="button"
            aria-label="Close storefront"
            onClick={() => setIsStorefrontOpen(false)}
            className="absolute inset-0 bg-slate-900/60"
          />
          <div className="relative max-h-[92vh] w-full max-w-3xl overflow-y-auto max-md:max-h-[92dvh] max-md:pb-[env(safe-area-inset-bottom,0px)] rounded-t-3xl bg-white shadow-xl sm:rounded-3xl">
            <div className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-100 bg-white px-5 py-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-3">
                <span className="relative inline-flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-emerald-500 to-teal-700 text-sm font-extrabold text-white ring-2 ring-emerald-100">
                  {selectedPro.avatar_url ? (
                    <Image
                      src={selectedPro.avatar_url}
                      alt={`${selectedPro.full_name}'s profile photo`}
                      fill
                      unoptimized
                      sizes="56px"
                      className="object-cover"
                    />
                  ) : (
                    initialsOf(selectedPro.full_name)
                  )}
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">
                    {t("Pro Storefront")}
                  </p>
                  <h2 className="mt-0.5 truncate text-xl font-extrabold text-slate-900">
                    {selectedPro.business_name}
                  </h2>
                  <p className="truncate text-sm text-slate-500">
                    {selectedPro.full_name} · {selectedPro.city} · ZIP{" "}
                    {selectedPro.zip_code}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleFavorite(selectedPro.id)}
                  aria-pressed={favorites.includes(selectedPro.id)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-bold ${
                    favorites.includes(selectedPro.id)
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : "border-slate-200 text-slate-600 hover:border-rose-200 hover:text-rose-700"
                  }`}
                >
                  {favorites.includes(selectedPro.id) ? "♥ Saved" : "♡ Save"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsStorefrontOpen(false)}
                  aria-label="Close"
                  className="rounded-full border border-slate-200 px-2.5 py-1 text-lg leading-none text-slate-500"
                >
                  ×
                </button>
              </div>
            </div>

            <div className="space-y-5 px-5 py-5 sm:px-6">
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">
                  ★ {selectedPro.rating.toFixed(1)} ·{" "}
                  {t("{count} Verified Reviews", {
                    count: selectedPro.review_count,
                  })}
                </span>
                {selectedPro.insured && (
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                    {t("✓ Insurance proof reviewed")}
                  </span>
                )}
                {selectedPro.cslb_license_number && selectedPro.cslb_verified !== false && (
                  <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                    🛡️ {t("CSLB license checked")} · {selectedPro.cslb_license_number}
                  </span>
                )}
              </div>
              <BackgroundVerificationDisclosure provider={selectedPro} />

              <ProBadgeProgress
                result={badgeForProvider(
                  selectedPro,
                  bookings,
                  customerReviews,
                )}
                showRules
              />

              {(() => {
                const loyalty = loyaltyFor(selectedPro);
                return (
                  <div className="rounded-2xl border border-violet-200 bg-violet-50 p-4">
                    <p className="font-bold text-violet-900">
                      ★ {loyalty.tier} Loyalty
                    </p>
                    <p className="mt-1 text-sm text-violet-800">
                      {loyalty.completedJobs} completed jobs ·{" "}
                      {loyalty.activeMonths} months active
                    </p>
                    <p className="mt-1 text-xs text-violet-700">
                      {loyalty.visibility} ·{" "}
                      {Math.round(loyalty.platformFeeRate * 100)}% platform
                      commission · {loyalty.freeListings} free listing
                      {loyalty.freeListings === 1 ? "" : "s"}
                    </p>
                  </div>
                );
              })()}

              {(() => {
                const scope = serviceScope(selectedPro.categoryId);
                return (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
                      <h3 className="font-bold text-slate-900">
                        {t("What's Included")}
                      </h3>
                      <ul className="mt-2 space-y-2 text-sm text-slate-700">
                        {scope.included.map((item) => (
                          <li key={item} className="flex gap-2">
                            <span className="text-emerald-600">✓</span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <h3 className="font-bold text-slate-900">
                        {t("What's Not Included")}
                      </h3>
                      <ul className="mt-2 space-y-2 text-sm text-slate-700">
                        {scope.excluded.map((item) => (
                          <li key={item} className="flex gap-2">
                            <span className="text-slate-400">—</span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                );
              })()}

              <section>
                <h3 className="font-bold text-slate-900">
                  {t("Recent Work / Portfolio")}
                </h3>
                {storefrontPortfolio.length > 0 ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {storefrontPortfolio.map((item, index) => (
                      <article
                        key={`${item.id || "portfolio"}-${index}`}
                        className="overflow-hidden rounded-2xl border border-slate-200"
                      >
                        <PrivatePhoto
                          bucket={PORTFOLIO_PHOTO_BUCKET}
                          dataUrl={item.imageDataUrl}
                          path={item.path}
                          alt={item.caption}
                          onPreview={setImagePreview}
                          width={640}
                          height={420}
                          buttonClassName="block w-full"
                          className="h-48 w-full object-cover"
                        />
                        <div className="p-3 [overflow-wrap:anywhere]">
                          {SAMPLE_PORTFOLIO.some(
                            (sample) =>
                              sample.id === item.id &&
                              sample.imageDataUrl === item.imageDataUrl,
                          ) && (
                            <p className="text-xs font-bold uppercase text-slate-500">
                              {t("Example")}
                            </p>
                          )}
                          <p className="text-sm text-slate-700">
                            {item.caption}
                          </p>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-slate-500">
                    {t("This Pro has not added portfolio samples yet.")}
                  </p>
                )}
              </section>

              <div>
                <h3 className="font-bold text-slate-900">
                  {t("Verified Customer Reviews")}
                </h3>
                {storefrontList.length === 0 &&
                  (!isSupabaseConfigured || storefrontLoaded) && (
                    <p className="mt-2 text-sm text-slate-500">
                      {storefrontLoaded?.failed
                        ? t("Reviews could not be loaded. Please try again later.")
                        : t("No written reviews are available here yet.")}
                    </p>
                  )}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {storefrontList.map(
                    (review, index) => (
                      <article
                        key={`storefront-review-${index}`}
                        className="rounded-2xl border border-slate-200 p-4"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-bold text-slate-900">
                            {review.name}
                          </p>
                          <p
                            className="text-xs text-amber-500"
                            aria-label={`${review.rating} stars`}
                          >
                            {"★".repeat(review.rating)}
                            {"☆".repeat(5 - review.rating)}
                          </p>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {review.date} · Verified booking
                        </p>
                        <p className="mt-2 text-sm leading-relaxed text-slate-700">
                          <BrandText text={review.text} />
                        </p>
                      </article>
                    ),
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsStorefrontOpen(false);
                  openBooking(selectedPro);
                }}
                className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white"
              >
                {t("Select Date & Book")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reservation confirmation card */}
      {confirmedBooking && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 max-md:z-[75]"
          role="dialog"
          aria-modal="true"
          aria-label={`Reservation confirmation ${confirmedBooking.code}`}
        >
          <button
            type="button"
            aria-label="Close confirmation"
            onClick={() => setConfirmedBooking(null)}
            className="absolute inset-0 bg-slate-900/60"
          />
          <div className="relative w-full max-w-lg rounded-3xl bg-white p-6 shadow-xl max-md:max-h-[92dvh] max-md:overflow-y-auto">
            <div className="text-center">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-2xl">
                ✓
              </span>
              <p className="mt-3 text-xs font-bold uppercase tracking-wide text-emerald-700">
                {confirmedBooking.paymentMode === "preview"
                  ? t("Test booking confirmed")
                  : "Reservation request sent"}
              </p>
              <h2 className="mt-1 text-2xl font-extrabold text-slate-900">
                {confirmedBooking.code}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                {t("Status:")} {known(confirmedBooking.status)}
              </p>
            </div>
            <div className="mt-5 rounded-2xl bg-slate-50 p-4 text-sm">
              <p className="font-bold text-slate-900">
                {confirmedBooking.providerName}
              </p>
              <p className="mt-1 text-slate-600">
                {known(confirmedBooking.category)} ·{" "}
                {t(
                  confirmedBooking.hours === 1
                    ? "{count} hour"
                    : "{count} hours",
                  { count: confirmedBooking.hours },
                )}
              </p>
              <p className="mt-2 font-semibold text-slate-800">
                {t("Preferred:")} {formatDate(confirmedBooking.date, locale)} ·{" "}
                {known(timeSlotLabel(confirmedBooking.timeSlot))}
              </p>
              {confirmedBooking.alternateDate && (
                <p className="mt-1 text-slate-600">
                  {t("Alternate:")}{" "}
                  {formatDate(confirmedBooking.alternateDate, locale)} ·{" "}
                  {known(timeSlotLabel(confirmedBooking.alternateTimeSlot))}
                </p>
              )}
              {confirmedBooking.addOns.length > 0 && (
                <p className="mt-2 text-slate-600">
                  {t("Add-ons:")}{" "}
                  {confirmedBooking.addOns.map(known).join(", ")}
                </p>
              )}
              <p className="mt-3 border-t border-slate-200 pt-3 text-right text-lg font-extrabold text-slate-900">
                {fmtMoney(confirmedBooking.totalAmount)}
              </p>
            </div>
            <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 p-3">
              <p className="text-xs font-bold text-sky-900">
                {t(
                  confirmedBooking.paymentMode === "preview"
                    ? "Stripe Test/Preview Mode (API Key not configured)"
                    : "Stripe Checkout payment",
                )}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-sky-800">
                {confirmedBooking.paymentMode === "preview"
                  ? t(
                      "Simulated confirmation only. No payment was taken and no payout was made.",
                    )
                  : "Customer payments are processed through Stripe Checkout. Payouts to Pros are not automatic."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setConfirmedBooking(null);
                setNotificationNavigation(null);
                setIsBookingsOpen(true);
              }}
              className="mt-4 w-full rounded-xl border border-emerald-200 bg-emerald-50 py-3 text-sm font-bold text-emerald-800"
            >
              {t("Open My Bookings & Messages")}
            </button>
          </div>
        </div>
      )}

      {/* My bookings drawer */}
      {isBookingsOpen && (
        <div
          className="fixed inset-0 z-[65]"
          role="dialog"
          aria-modal="true"
          aria-label={t("My Bookings")}
        >
          <button
            type="button"
            aria-label={t("Close My Bookings")}
            onClick={() => setIsBookingsOpen(false)}
            className="absolute inset-0 bg-slate-900/50"
          />
          <aside
            ref={bookingsDrawerRef}
            className="absolute right-0 top-0 h-full w-full max-w-xl overflow-y-auto overscroll-contain bg-white pb-[calc(96px+env(safe-area-inset-bottom,0px))] shadow-xl md:pb-0"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">
                  {t("My Bookings")}
                </h2>
                <p className="text-xs text-slate-500">
                  {bookingsLoaded
                    ? t(
                        myBookings.length === 1
                          ? "{count} reservation"
                          : "{count} reservations",
                        { count: myBookings.length },
                      )
                    : t("Loading…")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsBookingsOpen(false)}
                aria-label={t("Close")}
                className="rounded-full border border-slate-200 px-2.5 py-1 text-lg text-slate-500"
              >
                ×
              </button>
            </div>
            <div className="space-y-3 p-4">
              {statusMsg && (
                <p
                  ref={bookingsNoticeRef}
                  role="status"
                  className="scroll-mt-24 rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-800"
                >
                  {displayNotice(statusMsg)}
                </p>
              )}
              {notificationNavigation ? (
                <button
                  type="button"
                  onClick={() => {
                    setNotificationNavigation(null);
                    bookingsDrawerRef.current?.scrollTo({ top: 0 });
                  }}
                  className="text-sm font-semibold text-emerald-700 underline underline-offset-2"
                >
                  {t("Back to account")}
                </button>
              ) : (
                <>
                  <SupabaseAccount />
                  {!accountUserId ? (
                    <p className="rounded-2xl bg-slate-50 p-4 text-xs text-slate-600">
                      {t(
                        "Sign in to view notifications and saved addresses. Existing device-only data is not automatically imported.",
                      )}
                    </p>
                  ) : accountCollectionsLoading ? (
                    <p className="rounded-2xl bg-slate-50 p-4 text-xs text-slate-600">
                      {t("Loading…")}
                    </p>
                  ) : (
                    <>
                      <section className="rounded-2xl border border-slate-200 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <h3 className="font-bold text-slate-900">
                              {t("Notifications")}
                            </h3>
                            <p className="mt-1 text-xs text-slate-500">
                              {t("{count} unread", {
                                count: myNotifications.filter(
                                  (notification) => !notification.readAt,
                                ).length,
                              })}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                            <button
                              type="button"
                              onClick={markAllNotificationsAsRead}
                              disabled={myNotifications.every(
                                (notification) => notification.readAt,
                              )}
                              className="text-xs font-semibold text-emerald-700 underline underline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {t("Mark all as read")}
                            </button>
                            <button
                              type="button"
                              onClick={clearReadNotifications}
                              disabled={
                                !myNotifications.some(
                                  (notification) => notification.readAt,
                                )
                              }
                              className="text-xs font-semibold text-emerald-700 underline underline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {t("Clear read")}
                            </button>
                          </div>
                        </div>
                        <div className="mt-3 space-y-2">
                          {myNotifications.length === 0 ? (
                            <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
                              {t("No notifications")}
                            </p>
                          ) : (
                            myNotifications.map((notification, index) => (
                              <button
                                key={notification.id || `notification-${index}`}
                                type="button"
                                onClick={() => openNotification(notification)}
                                className={`flex w-full cursor-pointer items-start gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${
                                  notification.readAt
                                    ? "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                                    : "border-emerald-300 bg-emerald-50 text-slate-900 hover:bg-emerald-100"
                                }`}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-2 text-xs font-bold">
                                    {!notification.readAt && (
                                      <span
                                        aria-hidden="true"
                                        className="h-2 w-2 shrink-0 rounded-full bg-emerald-600"
                                      />
                                    )}
                                    {known(notification.title)}
                                  </span>
                                  <span className="mt-1 block break-words text-xs">
                                    <BrandText text={displayNotificationBody(notification)} />
                                  </span>
                                  <span className="mt-1 block text-[11px] text-slate-500">
                                    {t(notification.readAt ? "Read" : "Unread")}{" "}
                                    ·{" "}
                                    {new Date(
                                      notification.createdAt,
                                    ).toLocaleString(locale)}
                                  </span>
                                </span>
                                <span
                                  aria-hidden="true"
                                  className="shrink-0 text-lg leading-none text-slate-400"
                                >
                                  ›
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      </section>
                      {SHOW_SAVED_ADDRESSES && (
                      <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                        <h3 className="font-bold text-slate-900">
                          {t("Saved Addresses")}
                        </h3>
                        <p className="mt-1 text-xs text-slate-500">
                          {t(
                            "Save Los Angeles service addresses to fill booking details quickly.",
                          )}
                        </p>
                        {addressNotice && (
                          <p
                            role="status"
                            className="mt-2 text-xs font-semibold text-emerald-700"
                          >
                            {displayNotice(addressNotice)}
                          </p>
                        )}
                        {savedAddresses.length > 0 && (
                          <div className="mt-3 space-y-2">
                            {savedAddresses.map((address, index) => (
                              <article
                                key={`${address.id || "saved-address"}-${index}`}
                                className="rounded-xl border border-slate-200 bg-white p-3"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <p className="text-sm font-bold text-slate-900">
                                      {address.label}
                                      {address.isDefault && (
                                        <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">
                                          {t("Default")}
                                        </span>
                                      )}
                                    </p>
                                    <p className="mt-1 text-xs text-slate-600">
                                      {address.street}, {address.city}, CA{" "}
                                      {address.zip}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      removeSavedAddress(address.id)
                                    }
                                    aria-label={t("Remove {label} address", {
                                      label: address.label,
                                    })}
                                    className="text-xs font-semibold text-rose-700"
                                  >
                                    {t("Remove")}
                                  </button>
                                </div>
                                <div className="mt-2 flex gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      applySavedAddress(address);
                                      setAddressNotice(
                                        `${address.label} selected for your next booking.`,
                                      );
                                    }}
                                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                                  >
                                    {t("Use for booking")}
                                  </button>
                                  {!address.isDefault && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDefaultAddress(address.id)
                                      }
                                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
                                    >
                                      {t("Set as default")}
                                    </button>
                                  )}
                                </div>
                              </article>
                            ))}
                          </div>
                        )}
                        <form
                          className="mt-3 space-y-2 border-t border-slate-200 pt-3"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void saveAddress();
                          }}
                        >
                          <p className="text-xs font-bold text-slate-700">
                            {t("Add an address")}
                          </p>
                          <input
                            value={addressLabel}
                            onChange={(event) =>
                              setAddressLabel(event.target.value)
                            }
                            maxLength={40}
                            placeholder={t("Label (e.g., Home)")}
                            aria-label={t("Address label")}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                          />
                          <input
                            value={addressStreet}
                            onChange={(event) =>
                              setAddressStreet(event.target.value)
                            }
                            maxLength={120}
                            placeholder={t("Street address")}
                            aria-label={t("Street address")}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                          />
                          <div className="grid grid-cols-[1fr_100px] gap-2">
                            <input
                              value={addressCity}
                              onChange={(event) =>
                                setAddressCity(event.target.value)
                              }
                              maxLength={80}
                              placeholder={t("City")}
                              aria-label={t("City")}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                            />
                            <input
                              value={addressZip}
                              onChange={(event) =>
                                setAddressZip(event.target.value)
                              }
                              maxLength={5}
                              inputMode="numeric"
                              placeholder={t("LA ZIP")}
                              aria-label={t("Los Angeles ZIP code")}
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs max-sm:text-base"
                            />
                          </div>
                          <button
                            type="submit"
                            className="w-full rounded-lg border border-emerald-200 bg-emerald-50 py-2 text-xs font-bold text-emerald-800"
                          >
                            {t("Save Address")}
                          </button>
                        </form>
                      </section>
                      )}
                    </>
                  )}
                </>
              )}
              {notificationHasBooking &&
                bookingsLoaded &&
                !notificationBooking && (
                  <p
                    role="status"
                    className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900"
                  >
                    {t("The related booking could not be found.")}
                  </p>
                )}
              {!bookingsLoaded ? (
                <p className="text-sm text-slate-500">{t("Loading…")}</p>
              ) : myBookings.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center">
                  <p className="text-2xl">📅</p>
                  <p className="mt-2 font-bold text-slate-800">
                    {t("No bookings yet")}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    {t("Your confirmed and pending requests will appear here.")}
                  </p>
                  <Link
                    href="/disputes"
                    className="mt-4 inline-block rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-bold text-amber-900"
                  >
                    {t("Disputes")}
                  </Link>
                </div>
              ) : (
                <div className="space-y-8">
                  {myBookings.map((booking, index) => (
                    <article
                      key={booking.id || booking.code || `booking-${index}`}
                      ref={
                        notificationBookingCode === booking.code &&
                        !notificationNavigation?.message
                          ? notificationBookingRef
                          : undefined
                      }
                      tabIndex={
                        notificationBooking?.code === booking.code &&
                        !notificationNavigation?.message
                          ? -1
                          : undefined
                      }
                      className={`px-5 py-5 sm:px-6 sm:py-6 rounded-xl overflow-hidden box-border min-w-0 scroll-mt-24 bg-white border border-slate-300 shadow-sm ${
                        notificationBooking?.code === booking.code
                          ? "border-emerald-500 ring-2 ring-emerald-200"
                          : expandedBookingId === (booking.id || booking.code)
                            ? "border-orange-300 ring-1 ring-orange-200"
                            : "border-slate-300"
                      }`}
                    >
                      <div className="space-y-4">
                        {/* Header bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <p className="truncate min-w-0 text-xs font-bold text-emerald-700">
                              {booking.code}
                            </p>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                void navigator.clipboard
                                  .writeText(booking.code)
                                  .then(() => setStatusMsg(`Copied ${booking.code}`))
                                  .catch(() => {});
                              }}
                              aria-label={t("Copy")}
                              className="shrink-0 rounded p-1 text-[11px] font-bold text-slate-500 hover:bg-slate-100"
                            >
                              {t("Copy")}
                            </button>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                              booking.status === "Completed"
                                ? "bg-emerald-100 text-emerald-800"
                                : booking.status === "Confirmed"
                                  ? "bg-sky-100 text-sky-800"
                                  : "bg-amber-50 text-amber-800"
                            }`}
                          >
                            {known(booking.status)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const key = booking.id || booking.code;
                            setExpandedBookingId((current) =>
                              current === key ? null : key,
                            );
                          }}
                          aria-expanded={expandedBookingId === (booking.id || booking.code)}
                          className="group flex w-full items-center justify-between gap-3 min-w-0 rounded-xl text-left"
                        >
                          <span className="min-w-0 truncate text-sm font-bold text-slate-900">
                            {(() => {
                              const isConfirmedDate =
                                booking.status === "Confirmed" && Boolean(booking.acceptedDate);
                              const dateLabel = known(
                                formatDate(
                                  isConfirmedDate ? booking.acceptedDate ?? booking.date : booking.date,
                                  locale,
                                ),
                              );
                              const slotLabel = known(
                                timeSlotLabel(
                                  isConfirmedDate
                                    ? booking.acceptedTimeSlot ?? booking.timeSlot
                                    : booking.timeSlot,
                                ),
                              );
                              return [booking.providerName, dateLabel, slotLabel, booking.customerZip]
                                .filter(Boolean)
                                .join(" • ");
                            })()}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-600 transition-colors group-hover:bg-orange-100 group-hover:text-orange-700">
                            {expandedBookingId === (booking.id || booking.code)
                              ? t("Hide details")
                              : t("View details")}
                            <span
                              aria-hidden="true"
                              className={`inline-block transition-transform ${
                                expandedBookingId === (booking.id || booking.code)
                                  ? "rotate-180"
                                  : ""
                              }`}
                            >
                              <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true"><path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" /></svg>
                            </span>
                          </span>
                        </button>
                        {expandedBookingId === (booking.id || booking.code) && (
                        <>
                        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                          <p className="text-xs text-slate-500">
                            {booking.businessName}
                          </p>
                          <div className="flex flex-wrap items-center justify-end gap-2 min-w-0">
                            {(() => {
                              const bookingPro = providers.find(
                                (provider) => provider.id === booking.providerId,
                              );
                              if (!bookingPro) return null;
                              const badge = badgeForProvider(
                                bookingPro,
                                bookings,
                                customerReviews,
                              );
                              return (
                                <>
                                  <ProBadgePill badge={badge.badge} />
                                  <span className="shrink-0 text-[11px] text-slate-500">
                                    {t("{score}/100 trust score", {
                                      score: badge.trustScore,
                                    })}
                                  </span>
                                </>
                              );
                            })()}
                          </div>
                        </div>
                        {booking.paymentMode === "preview" && (
                          <p className="mt-1 text-xs font-semibold text-amber-700">
                            {t("Test booking — no payment or payout")}
                          </p>
                        )}
                        {booking.paymentMode === "stripe_test" && (
                          <p className="mt-1 text-xs font-semibold text-amber-700">
                            {t("Stripe test payment — no real payment or payout")}
                          </p>
                        )}
                        {booking.paymentMode === "stripe" &&
                          booking.paymentStatus === "pending" &&
                          booking.status === "Pending Pro Confirmation" && (
                            <button
                              type="button"
                              disabled={isCheckoutLoading}
                              onClick={() => {
                                if (checkoutInFlightRef.current) return;
                                // Cleared first so that a repeated notice is shown again.
                                setStatusMsg("");
                                void runCheckoutAction(async () => {
                                  await beginStripeCheckout(booking);
                                  return true;
                                }, "Could not resume Stripe checkout.");
                              }}
                              className="mt-2 w-full rounded-xl bg-emerald-700 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                            >
                              {t(
                                isCheckoutLoading
                                  ? "Opening checkout…"
                                  : "Resume Stripe checkout",
                              )}
                            </button>
                          )}
                        {booking.alternateDate && (
                          <p className="mt-1 text-xs text-slate-500">
                            {t("Alternate:")}{" "}
                            {formatDate(booking.alternateDate, locale)} ·{" "}
                            {known(timeSlotLabel(booking.alternateTimeSlot))}
                          </p>
                        )}
                        {(booking.customerZip || booking.customerCity) && (
                          <p className="mt-1 text-xs text-slate-500">
                            📍{" "}
                            {[
                              booking.customerAddress,
                              booking.customerCity,
                              booking.customerZip,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </p>
                        )}
                        {booking.status === "Completed" && (
                          <button
                            type="button"
                            onClick={() => bookAgain(booking)}
                            className="mt-2 w-full rounded-xl border border-emerald-300 bg-emerald-50 py-2.5 text-sm font-bold text-emerald-800"
                          >
                            {t("Book Again")}
                          </button>
                        )}
                        {/* Checklists section */}
                        <section className="w-full max-w-full box-border rounded-xl border border-slate-200/70 bg-slate-50/70 min-w-0 overflow-hidden p-3">
                          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1">
                            {t("Checklists")}
                          </h4>
                          <div className="grid min-w-0 gap-2">
                            <ChecklistPanel
                              title="Pre-Service Checklist"
                              optional
                              items={
                                booking.preChecklist ?? createPreServiceChecklist()
                              }
                              onToggle={(itemId) =>
                                toggleBookingChecklist(
                                  booking.code,
                                  "preChecklist",
                                  itemId,
                                )
                              }
                            />
                            <ChecklistPanel
                              title="Post-Service Checklist"
                              optional
                              items={
                                booking.postChecklist ?? createPostServiceChecklist()
                              }
                              onToggle={(itemId) =>
                                toggleBookingChecklist(
                                  booking.code,
                                  "postChecklist",
                                  itemId,
                                )
                              }
                            />
                          </div>
                        </section>
                        {/* Before & After Proof section */}
                        <section className="w-full max-w-full box-border rounded-xl border border-slate-200/70 bg-slate-50/70 min-w-0 overflow-hidden p-3">
                          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                            {t("Before & After Proof")}
                          </h4>
                          <BeforeAfterProofGallery
                            proof={booking.serviceProof ?? {}}
                            onChange={(proof) =>
                              updateBookingProof(booking.code, proof)
                            }
                            onRemove={(kind) =>
                              removeProofPhoto(booking.code, kind)
                            }
                            onCaption={(kind, caption) =>
                              captionProofPhoto(booking.code, kind, caption)
                            }
                            currentUserId={accountUserId}
                            onPreview={setImagePreview}
                            locked={Boolean((booking as LocalBooking & { proofLockedAt?: string }).proofLockedAt)}
                          />
                          <p className="mt-2 text-[11px] text-slate-500">
                            {t(
                              "Before & After Proof is the official completion record.",
                            )}
                          </p>
                        </section>
                        {/* Platform messages section */}
                        <section className="w-full max-w-full box-border rounded-xl border border-slate-200/70 bg-slate-50/70 min-w-0 overflow-hidden p-3">
                          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                            {t("Platform messages")}
                          </h4>
                          <p className="mt-1 text-[11px] text-slate-500">
                            {t("Chat attachments are conversation context.")}
                          </p>
                          {booking.messages.length > 0 ? (
                            <MessageBubbles
                              messages={booking.messages}
                              onPreview={setImagePreview}
                              currentSender="customer"
                            />
                          ) : (
                            <p className="mt-1 text-xs text-sky-700">
                              <BrandText text={t(
                                "No messages yet. Booking remains inside LifeCrew.",
                              )} />
                            </p>
                          )}
                          <MessageComposer
                            onSend={(text, attachments) =>
                              sendThreadMessage(
                                booking.code,
                                "customer",
                                text,
                                attachments,
                              )
                            }
                            onPreview={setImagePreview}
                            placeholder="Send a message through LifeCrew..."
                            sendLabel="Send message"
                            compact
                          />
                        </section>
                        </>
                        )}
                    </div>
                    {expandedBookingId === (booking.id || booking.code) && (
                    <>
                    {(
                      booking.status === "Confirmed" ||
                      booking.status === "Pending confirmation"
                    ) &&
                      !booking.customerCompletedAt && (
                      <section className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                        {booking.proCompletedAt ? (
                          <>
                            <h4 className="text-sm font-bold text-amber-950">
                              {t("Provider marked job done — confirm to complete")}
                            </h4>
                            <p className="mt-1 text-xs text-amber-800">
                              {t("The provider has confirmed job completion. Confirm to finalize.")}
                            </p>
                          </>
                        ) : (
                          <>
                            <h4 className="text-sm font-bold text-amber-950">
                              {t("Confirm Job Completion")}
                            </h4>
                            <p className="mt-1 text-xs text-amber-800">
                              {t("Confirm once the job is done to mark it complete.")}
                            </p>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={completionInFlight || completionTooEarly(booking)}
                          onClick={() =>
                            confirmCustomerCompletion(booking.code)
                          }
                          className="mt-2 w-full rounded-lg bg-amber-600 py-2 text-xs font-bold text-white disabled:opacity-50"
                        >
                          {completionInFlight
                            ? t("Confirming job completion...")
                            : t("Confirm Completion")}
                        </button>
                        {completionTooEarly(booking) && (
                          <p className="mt-1 text-xs text-amber-800">
                            {t("You can confirm this job on or after the service date.")}
                          </p>
                        )}
                          </section>
                        )}
                        <CancelBooking
                          booking={booking}
                          role="customer"
                          onCancelled={(result) => applyCancellation(booking.code, result)}
                        />
                        {isSupabaseConfigured && booking.id && (
                          <div className="mt-3">
                            <button
                              type="button"
                              onClick={() => {
                                router.push(
                                  `/disputes?bookingId=${encodeURIComponent(booking.id)}`,
                                );
                              }}
                              className="w-full rounded-lg border border-slate-200 bg-white py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                            >
                              {t("Open Dispute")}
                            </button>
                            <p className="mt-1 text-[11px] text-slate-500">
                              <BrandText text={t(
                                "Open a formal dispute with LifeCrew if something went wrong with this job.",
                              )} />
                            </p>
                          </div>
                        )}
                      {booking.status === "Completed" && !booking.customerRating && (
                      <section className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                        <h4 className="text-sm font-bold text-amber-950">
                          {t("Rate your service")}
                        </h4>
                        <div className="mt-2 flex gap-1" role="group" aria-label={t("Choose a star rating")}>
                          {[1, 2, 3, 4, 5].map((rating) => (
                            <button
                              key={rating}
                              type="button"
                              disabled={completionInFlight}
                              onClick={() =>
                                setReviewDrafts((current) => ({
                                  ...current,
                                  [booking.code]: {
                                    ...(current[booking.code] ?? {
                                      rating: 5,
                                      comment: "",
                                    }),
                                    rating,
                                  },
                                }))
                              }
                              aria-label={t(
                                rating === 1 ? "{count} star" : "{count} stars",
                                { count: rating },
                              )}
                              aria-pressed={
                                (reviewDrafts[booking.code]?.rating ?? 5) ===
                                rating
                              }
                              className={`text-2xl ${
                                rating <=
                                (reviewDrafts[booking.code]?.rating ?? 5)
                                  ? "text-amber-500"
                                  : "text-slate-300"
                              }`}
                            >
                              ★
                            </button>
                          ))}
                        </div>
                        <textarea
                          value={reviewDrafts[booking.code]?.comment ?? ""}
                          onChange={(event) =>
                            setReviewDrafts((current) => ({
                              ...current,
                              [booking.code]: {
                                ...(current[booking.code] ?? {
                                  rating: 5,
                                  comment: "",
                                }),
                                comment: event.target.value,
                              },
                            }))
                          }
                          maxLength={500}
                          rows={3}
                          placeholder={t("Share a few details about your experience")}
                          className="mt-2 w-full resize-y rounded-lg border border-amber-200 bg-white px-3 py-2 text-sm"
                        />
                        <button
                          type="button"
                          disabled={
                            completionInFlight ||
                            !reviewDrafts[booking.code]?.comment.trim()
                          }
                          onClick={() =>
                            submitCustomerReview(
                              booking.code,
                              reviewDrafts[booking.code]?.rating ?? 5,
                              reviewDrafts[booking.code]?.comment ?? "",
                            )
                          }
                          className="mt-2 w-full rounded-lg bg-amber-600 py-2 text-xs font-bold text-white disabled:opacity-50"
                        >
                          {completionInFlight
                            ? t("Submitting review...")
                            : t("Submit Review")}
                        </button>
                      </section>
                    )}
                    {booking.status === "Completed" && booking.customerRating && (
                      <section className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                        <h4 className="text-sm font-bold text-amber-950">
                          {t("Rate your service")}
                        </h4>
                        <div className="mt-2">
                          <p
                            className="text-sm font-bold text-amber-700"
                            aria-label={t("{count} out of 5 stars", {
                              count: booking.customerRating,
                            })}
                          >
                            {"★".repeat(booking.customerRating)}
                            {"☆".repeat(5 - booking.customerRating)}
                          </p>
                          <p className="mt-1 text-sm text-slate-700">
                            {booking.customerReview}
                          </p>
                        </div>
                      </section>
                    )}
                    </>
                    )}
                  </article>
                ))}
              </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Booking summary modal */}
      {isBookingOpen && selectedPro && selectedQuote && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center max-md:z-[75] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Booking summary for ${selectedPro.full_name}`}
        >
          <button
            type="button"
            aria-label="Close booking summary"
            onClick={() => setIsBookingOpen(false)}
            className="absolute inset-0 bg-slate-900/60"
          />
          <div className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto max-md:max-h-[92dvh] max-md:pb-[env(safe-area-inset-bottom,0px)] rounded-t-3xl bg-white shadow-xl sm:rounded-3xl">
            <div className="sticky top-0 flex items-start justify-between gap-4 border-b border-slate-100 bg-white px-5 py-4 sm:px-6">
              <div>
                <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
                  {t("Booking Summary")}
                </h2>
                <p className="text-sm text-slate-500">
                  {known(categoryById(selectedPro.categoryId).name)} ·{" "}
                  {selectedPro.city} (ZIP {selectedPro.zip_code})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsBookingOpen(false)}
                aria-label="Close"
                className="rounded-full border border-slate-200 px-2.5 py-1 text-lg leading-none text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
              >
                ×
              </button>
            </div>

            {bookingReview ? (
              <div className="space-y-5 px-5 py-5 sm:px-6">
                <h3 className="text-lg font-bold text-slate-900">
                  {t("Confirm & Checkout")}
                </h3>
                <dl className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
                  <div>
                    <dt className="text-xs font-semibold text-slate-600">
                      {t("Preferred date & time")}
                    </dt>
                    <dd className="font-bold text-slate-900">
                      {new Date(
                        `${bookingReview.booking.date}T12:00:00`,
                      ).toLocaleDateString(locale, {
                        weekday: "short",
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                      {" · "}
                      {known(timeSlotLabel(bookingReview.booking.timeSlot))}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-slate-600">
                      {t("Service address")}
                    </dt>
                    <dd className="font-medium text-slate-900">
                      {[
                        bookingReview.booking.customerAddress,
                        bookingReview.booking.customerCity,
                        bookingReview.booking.customerZip,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                      {!bookingReview.booking.customerAddress &&
                        ` · ${t("Street address not provided")}`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-slate-600">
                      {t("Total Amount")}
                    </dt>
                    <dd className="text-lg font-extrabold text-slate-900">
                      {fmtMoney(bookingReview.booking.totalAmount)}
                    </dd>
                  </div>
                </dl>
                <p className="text-sm text-slate-600">
                  {t("Your reservation is held until {time}.", {
                    time: new Date(
                      bookingReview.holdExpiresAt,
                    ).toLocaleTimeString(locale, {
                      hour: "numeric",
                      minute: "2-digit",
                    }),
                  })}
                </p>
                <p className="text-sm text-slate-600">
                  {t("No payment is taken until Stripe Checkout is completed.")}
                </p>
                {statusMsg && (
                  <p
                    role="alert"
                    className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900"
                  >
                    {displayNotice(statusMsg)}
                  </p>
                )}
                <button
                  type="button"
                  disabled={isCheckoutLoading}
                  onClick={() =>
                    void runCheckoutAction(
                      () => confirmAndCheckout(bookingReview),
                      "Could not start Stripe checkout.",
                    )
                  }
                  className="w-full rounded-xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white disabled:opacity-60"
                >
                  {isCheckoutLoading
                    ? t("Processing…")
                    : `${t("Confirm & Checkout")} · ${fmtMoney(bookingReview.booking.totalAmount)}`}
                </button>
              </div>
            ) : (
              <div className="space-y-5 px-5 py-5 sm:px-6">
                {/* Pro summary */}
                <div className="rounded-2xl bg-emerald-50 p-4">
                  <div className="flex items-start gap-3">
                    <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-base font-bold text-white">
                      {initialsOf(selectedPro.full_name)}
                    </span>
                    <div>
                      <p className="font-bold text-slate-900">
                        {selectedPro.full_name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {selectedPro.business_name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-700">
                        <span
                          className="font-semibold text-amber-500"
                          aria-hidden="true"
                        >
                          ★★★★★
                        </span>{" "}
                        <span className="font-bold">
                          {selectedPro.rating.toFixed(1)}
                        </span>{" "}
                        <span className="text-slate-500">
                          ({selectedPro.review_count} {t("reviews")})
                        </span>
                      </p>
                    </div>
                    <div className="ml-auto text-right">
                      <p className="text-lg font-extrabold text-emerald-700">
                        {fmtBasePrice(selectedPro.base_price)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {t("fixed base · 2-hour standard visit")}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <ProBadgePill
                      badge={
                        badgeForProvider(selectedPro, bookings, customerReviews)
                          .badge
                      }
                    />
                    <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-bold text-violet-800">
                      ★ {loyaltyFor(selectedPro).tier}
                    </span>
                    {selectedPro.cslb_license_number &&
                      selectedPro.cslb_verified !== false && (
                        <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                          🛡️ {t("CSLB license checked")}
                          {` · ${selectedPro.cslb_license_number}`}
                        </span>
                      )}
                    {selectedPro.insured && (
                      <span className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                        {t("✓ Insurance proof reviewed")}
                      </span>
                    )}
                  </div>
                  <BackgroundVerificationDisclosure provider={selectedPro} />

                  {(() => {
                    const loyalty = loyaltyFor(selectedPro);
                    return (
                      <div className="mt-3 rounded-xl border border-violet-100 bg-violet-50/70 px-3 py-2">
                        <p className="text-[11px] font-bold text-violet-900">
                          {t("Pro Loyalty Tiers & Perks")}
                        </p>
                        <p className="mt-1 text-[11px] text-violet-800">
                          {loyalty.completedJobs} completed jobs ·{" "}
                          {loyalty.activeMonths} months active ·{" "}
                          {Math.round(loyalty.platformFeeRate * 100)}% platform
                          commission
                        </p>
                        <p className="mt-1 text-[11px] text-violet-700">
                          {loyalty.visibility} · {loyalty.freeListings} free{" "}
                          listing{loyalty.freeListings === 1 ? "" : "s"}
                        </p>
                      </div>
                    );
                  })()}
                </div>

                {/* Duration + customer */}
                <div className="grid gap-3 sm:grid-cols-[auto_1fr_1fr] sm:items-end">
                  <label className="text-sm">
                    <span className="mb-1 block text-xs font-semibold text-slate-500">
                      {t("Duration (hours)")}
                    </span>
                    <select
                      value={hours}
                      onChange={(e) => setHours(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 sm:w-auto"
                    >
                      {[1, 2, 3, 4, 6, 8].map((h) => (
                        <option key={h} value={h}>
                          {t(h === 1 ? "{count} hour" : "{count} hours", {
                            count: h,
                          })}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    <span className="mb-1 block text-xs font-semibold text-slate-500">
                      {t("Your name")}
                    </span>
                    <input
                      type="text"
                      value={customerName}
                      required
                      autoComplete="name"
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder={t("Customer Name")}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    />
                  </label>
                  <label className="text-sm">
                    <span className="mb-1 block text-xs font-semibold text-slate-500">
                      {t("Email")}
                    </span>
                    <input
                      type="email"
                      value={customerEmail}
                      required
                      autoComplete="email"
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder={t("Customer Email")}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    />
                  </label>
                </div>

                <section className="rounded-2xl border border-slate-200 p-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {t("Service address")}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {t(
                          "Optional. Saved addresses can be selected here or managed in My Bookings.",
                        )}
                      </p>
                    </div>
                    <label className="w-full text-xs font-semibold text-slate-600 sm:max-w-xs">
                      {t("Saved addresses")}
                      <select
                        value={selectedAddressId}
                        onChange={(event) => {
                          const address = savedAddresses.find(
                            (item) => item.id === event.target.value,
                          );
                          if (address) applySavedAddress(address);
                          else setSelectedAddressId("");
                        }}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">{t("Enter address manually")}</option>
                        {savedAddresses.map((address, index) => (
                          <option
                            key={`${address.id || "saved-address"}-${index}`}
                            value={address.id}
                          >
                            {address.label} · {address.city}, CA {address.zip}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-slate-600 sm:col-span-2">
                      {t("Street address")}
                      <input
                        value={customerAddress}
                        onChange={(event) => {
                          setCustomerAddress(event.target.value);
                          setSelectedAddressId("");
                        }}
                        maxLength={120}
                        autoComplete="street-address"
                        placeholder={t("Street address")}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      {t("City")}
                      <input
                        value={customerCity}
                        onChange={(event) => {
                          setCustomerCity(event.target.value);
                          setSelectedAddressId("");
                        }}
                        maxLength={80}
                        autoComplete="address-level2"
                        placeholder={t("City")}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      {t("Los Angeles ZIP code")}
                      <input
                        value={customerZip}
                        onChange={(event) => {
                          setCustomerZip(event.target.value);
                          setSelectedAddressId("");
                        }}
                        maxLength={5}
                        inputMode="numeric"
                        autoComplete="postal-code"
                        placeholder="90012"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm max-sm:text-base"
                      />
                    </label>
                  </div>
                </section>

                {statusMsg && (
                  <p
                    role="status"
                    className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900"
                  >
                    {displayNotice(statusMsg)}
                  </p>
                )}

                {/* 14-day scheduling */}
                <div className="rounded-2xl border border-emerald-200 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {t("Preferred date & time")}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {t("Pick an open day, then an available time slot")}
                      </p>
                    </div>
                    <span className="text-xs font-bold text-emerald-700">
                      {t("1st choice")}
                    </span>
                  </div>
                  <p className="mt-3 text-xs text-slate-500" aria-live="polite">
                    {t(
                      availabilityLoading
                        ? "Checking availability…"
                        : "Booked and unavailable days are disabled.",
                    )}
                  </p>
                  <div className="mt-2">
                    <AvailabilityCalendar
                      label={t("Preferred date")}
                      availability={proAvailability}
                      minDate={bookingWindow.min}
                      maxDate={bookingWindow.max}
                      date={preferredDate}
                      slot={preferredTimeSlot}
                      onChange={(date, slot) => {
                        setPreferredDate(date);
                        setPreferredTimeSlot(slot);
                      }}
                    />
                  </div>

                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900">
                          {t("Alternate date & time")}
                        </h4>
                        <p className="text-xs text-slate-500">
                          {t("Optional backup choice")}
                        </p>
                      </div>
                      {alternateDate && (
                        <button
                          type="button"
                          onClick={() => {
                            setAlternateDate("");
                            setAlternateTimeSlot("");
                          }}
                          className="text-xs font-semibold text-slate-500"
                        >
                          {t("Clear")}
                        </button>
                      )}
                    </div>
                    <div className="mt-2">
                      <AvailabilityCalendar
                        label={t("Alternate date")}
                        tone="sky"
                        availability={proAvailability}
                        minDate={bookingWindow.min}
                        maxDate={bookingWindow.max}
                        date={alternateDate}
                        slot={alternateTimeSlot}
                        onChange={(date, slot) => {
                          setAlternateDate(date);
                          setAlternateTimeSlot(slot);
                        }}
                      />
                    </div>
                    <ImageLightbox
                      src={imagePreview}
                      onClose={() => setImagePreview(null)}
                    />
                  </div>
                </div>

                {/* In-app communication */}
                <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {t("Message {name}", { name: selectedPro.full_name })}
                      </h3>
                      <p className="mt-1 text-xs text-sky-900">
                        <BrandText text={t(
                          "All messages, quotes, and bookings stay inside LifeCrew to protect your CSLB/insurance coverage and cancellation guarantee",
                        )} />
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-white px-2 py-1 text-[11px] font-bold text-sky-700">
                      {t("In-app chat")}
                    </span>
                  </div>
                  <textarea
                    value={inAppMessage}
                    onChange={(event) =>
                      handleInAppMessageChange(event.target.value)
                    }
                    rows={3}
                    placeholder={t(
                      "Ask about availability, scope, or timing...",
                    )}
                    className="mt-3 w-full resize-y rounded-xl border border-sky-200 bg-white px-3 py-2 text-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
                    aria-describedby={
                      contactWarning ? "contact-sharing-warning" : undefined
                    }
                  />
                  <ImagePicker
                    value={bookingDraftAttachments}
                    onChange={setBookingDraftAttachments}
                    onPreview={setImagePreview}
                    compact
                  />
                  {contactWarning && (
                    <p
                      id="contact-sharing-warning"
                      role="alert"
                      className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800"
                    >
                      <BrandText text={contactWarning} />
                    </p>
                  )}
                </div>

                {/* Add-ons */}
                <fieldset className="rounded-2xl border border-slate-200 p-4">
                  <legend className="px-1 text-xs font-bold uppercase tracking-wide text-slate-500">
                    {t("Add-ons (optional)")}
                  </legend>
                  <div className="space-y-2">
                    {effectiveAddOns(selectedPro).map((addOn, index) => (
                      <label
                        key={`${addOn.id || "booking-addon"}-${index}`}
                        className="flex cursor-pointer items-center justify-between gap-2 text-sm text-slate-700"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedAddOnIds.includes(addOn.id)}
                            onChange={() =>
                              toggleAddOn(selectedPro.id, addOn.id)
                            }
                            className="h-4 w-4 rounded accent-emerald-600"
                          />
                          {known(addOn.label)}
                        </span>
                        <span className="font-semibold text-slate-900">
                          +{fmtBasePrice(addOn.price)}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
                  <h3 className="font-bold text-slate-900">
                    {t("Booking Summary")}
                  </h3>
                  <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                    <div>
                      <dt className="text-xs font-semibold text-slate-600">
                        {t("Preferred date & time")}
                      </dt>
                      <dd className="font-medium text-slate-900">
                        {preferredDate
                          ? new Date(
                              `${preferredDate}T12:00:00`,
                            ).toLocaleDateString(locale, {
                              weekday: "short",
                              year: "numeric",
                              month: "short",
                              day: "numeric",
                            })
                          : t("Not selected")}{" "}
                        · {known(timeSlotLabel(preferredTimeSlot))}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold text-slate-600">
                        {t("Service address")}
                      </dt>
                      <dd className="font-medium text-slate-900">
                        {[
                          customerAddress.trim(),
                          customerCity.trim() || "Los Angeles",
                          customerZip.trim(),
                        ]
                          .filter(Boolean)
                          .join(", ")}
                        {!customerAddress.trim() &&
                          ` · ${t("Street address not provided")}`}
                      </dd>
                    </div>
                  </dl>
                </section>

                {/* Price breakdown */}
                <div className="space-y-1 rounded-2xl bg-slate-50 p-4 text-sm text-slate-700">
                  {checkoutMode === "preview" && (
                    <p className="pb-2 font-bold text-amber-800">
                      {t(
                        "Stripe Test/Preview Mode (API Key not configured) — no real payment",
                      )}
                    </p>
                  )}
                  {checkoutMode === "error" && (
                    <p role="alert" className="pb-2 font-bold text-red-700">
                      {checkoutError ||
                        "Checkout configuration is unavailable. Reload to try again."}
                    </p>
                  )}
                  {checkoutWarning && (
                    <p
                      role="status"
                      className="pb-2 font-semibold text-amber-800"
                    >
                      {known(checkoutWarning)}
                    </p>
                  )}
                  <div className="flex justify-between">
                    <span>
                      {t("Labor base")} (
                      {fmtMoney(Number(selectedPro.hourly_rate))}/hr × {hours}h)
                    </span>
                    <span>{fmtMoney(selectedQuote.laborBase)}</span>
                  </div>
                  {selectedQuote.selectedAddOns.map((addOn, index) => (
                    <div
                      key={`${addOn.id || "price-addon"}-${index}`}
                      className="flex justify-between text-slate-600"
                    >
                      <span>+ {known(addOn.label)}</span>
                      <span>{fmtMoney(addOn.price)}</span>
                    </div>
                  ))}
                  {selectedQuote.selectedAddOns.length > 0 && (
                    <div className="flex justify-between font-medium">
                      <span>{t("Add-ons subtotal")}</span>
                      <span>{fmtMoney(selectedQuote.addOnsTotal)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>{t("Platform Fee (3% of subtotal, min $3)")}</span>
                    <span>{fmtMoney(selectedQuote.platformFee)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t("Protection Fee (2% of subtotal, min $2)")}</span>
                    <span>{fmtMoney(selectedQuote.protectionFee)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>{t("Estimated Pro payout (not automatic)")}</span>
                    <span>
                      {fmtMoney(
                        selectedQuote.laborBase +
                          selectedQuote.addOnsTotal -
                          selectedQuote.commissionAmount,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-extrabold text-slate-900">
                    <span>{t("Total Amount")}</span>
                    <span>{fmtMoney(selectedQuote.totalAmount)}</span>
                  </div>
                </div>

                {selectedQuote.totalAmount >= 1000 ? (
                  <div className="rounded-xl border-2 border-amber-300 bg-amber-50 px-4 py-3">
                    <p className="text-sm font-extrabold text-amber-900">
                      🛡️ CA CSLB Compliance Notice · $1,000+
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-amber-800">
                      {
                        cslbComplianceNotice(
                          selectedPro.categoryId,
                          selectedQuote.totalAmount,
                          selectedPro.cslb_license_number,
                        ).text
                      }
                    </p>
                  </div>
                ) : REGULATED_CATEGORIES.has(selectedPro.categoryId) ? (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
                    🛡️{" "}
                    {selectedPro.cslb_license_number &&
                    selectedPro.cslb_verified !== false
                      ? `${t("Regulated trade — this pro operates under a CA CSLB license")} (${selectedPro.cslb_license_number}).`
                      : t(
                          "Regulated trade — CSLB license not verified. Verify licensing before booking.",
                        )}
                  </p>
                ) : (
                  <p className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                    ✓{" "}
                    <BrandText text={t(
                      "Under the $1,000 CSLB threshold. Check the Pro's insurance and background check details before booking.",
                    )} />
                  </p>
                )}

                <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4">
                  <h3 className="text-sm font-bold text-slate-900">
                    {t("Stripe Checkout payment")}
                  </h3>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {[
                      [
                        "1",
                        "Reservation",
                        "No payment is taken until Stripe Checkout is completed.",
                      ],
                      [
                        "2",
                        "Payment processing",
                        "Stripe processes the completed Checkout payment.",
                      ],
                      [
                        "3",
                        "Refunds and Pro payment",
                        "Refunds follow the posted policy; Pro payments are not automatically transferred by this version.",
                      ],
                    ].map(([step, title, text]) => (
                      <div
                        key={step}
                        className="rounded-xl border border-sky-100 bg-white p-3"
                      >
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-sky-700 text-xs font-bold text-white">
                          {step}
                        </span>
                        <p className="mt-2 text-xs font-bold text-slate-900">
                          {known(title)}
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                          {known(text)}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Cancellation policy */}
                <div className="rounded-2xl border border-slate-200 p-4">
                  <h3 className="text-sm font-bold text-slate-900">
                    {t("Cancellation policy")}
                  </h3>
                  <ul className="mt-2 space-y-2 text-sm text-slate-600">
                    <li className="flex gap-2">
                      <span className="font-bold text-emerald-600">24h+</span>
                      <span>
                        {t("Free cancellation — full refund, no fee.")}
                      </span>
                    </li>
                    <li className="flex gap-2">
                      <span className="font-bold text-amber-600">&lt;24h</span>
                      <span>
                        {t("Cancellation fee of 25% of the total amount.")}
                      </span>
                    </li>
                    <li className="flex gap-2">
                      <span className="font-bold text-emerald-600">Pro</span>
                      <span>
                        {t("If your Pro cancels, you get a full refund.")}
                      </span>
                    </li>
                    <li className="flex gap-2">
                      <span className="font-bold text-slate-500">{t("On-site")}</span>
                      <span>
                        {t("Once the appointment has started it cannot be cancelled. Open a dispute to report a problem.")}
                      </span>
                    </li>
                  </ul>
                  <p className="mt-3 rounded-lg bg-sky-50 px-3 py-2 text-xs font-medium text-sky-800">
                    <BrandText text={t(
                      "All communication & payment protection stay inside LifeCrew.",
                    )} />
                  </p>
                </div>

                <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                  <input
                    type="checkbox"
                    required
                    checked={legalAcknowledged}
                    onChange={(event) =>
                      setLegalAcknowledged(event.target.checked)
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
                  />
                  <span className="text-sm leading-relaxed text-amber-950">
                    {t("I agree to the")}{" "}
                    <a
                      href="/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold underline"
                    >
                      {t("Terms of Service")}
                    </a>{" "}
                    {t("and cancellation policy, acknowledge the")}{" "}
                    <a
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold underline"
                    >
                      {t("Privacy Policy")}
                    </a>
                    ,{" "}
                    {t(
                      "and acknowledge the California CSLB compliance guidelines.",
                    )}
                  </span>
                </label>

                <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setIsBookingOpen(false)}
                    disabled={isCheckoutLoading}
                    className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60"
                  >
                    {t("Back to pros")}
                  </button>
                  <button
                    type="button"
                    onClick={handleRequestBooking}
                    disabled={
                      isCheckoutLoading ||
                      checkoutMode === "loading" ||
                      checkoutMode === "error" ||
                      selectedQuote.totalAmount <= 0 ||
                      !legalAcknowledged
                    }
                    className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {isCheckoutLoading
                      ? t("Processing…")
                      : checkoutMode === "stripe"
                        ? `${t("Book Now")} · ${fmtMoney(selectedQuote.totalAmount)}`
                        : `${t("Confirm Test Booking")} · ${fmtMoney(selectedQuote.totalAmount)}`}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

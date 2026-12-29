'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { getSupabaseClient } from '@/lib/supabase/client';
import { PLATFORM_COMMISSION_PERCENT_DEFAULTS } from '@/lib/payout';
import type { ImageAttachment, PortfolioItem } from '@/lib/lifeMarket';
import { ImageLightbox, ImagePicker } from './media-ui';
import SupabaseAccount from './supabase-account';
import { useAdminAccess } from './admin-access-provider';
import { LEGAL_VERSION } from '@/lib/lifemarket/legal';
import { useLanguage } from './language-provider';

export interface ProApplication {
  id: string;
  userId?: string;
  businessName: string;
  fullName: string;
  category: string;
  zipCodes: string[];
  hourlyRate?: number;
  cslbLicenseNumber: string;
  bio?: string;
  insuranceVerified: boolean;
  backgroundCheckCommitted: boolean;
  basePrice: number;
  serviceScope: string[];
  addOns: Array<{ label: string; price: number }>;
  portfolio?: PortfolioItem[];
  avatarUrl?: string | null;
  verificationPhotoUrl?: string | null;
  verificationPhotoPath?: string | null;
  status: 'Pending Verification' | 'Approved & Published' | 'Info Requested' | 'Rejected';
  submittedAt: string;
  legalAcceptedAt?: string;
  legalVersion?: string;
  identityConsentAt?: string;
}

interface MaskedEvent {
  id: string;
  bookingCode: string;
  customer: string;
  pro: string;
  category: string;
  content: string;
  createdAt: string;
}

interface DbProApplicationRow {
  id: string;
  user_id: string | null;
  business_name: string;
  full_name: string;
  category: string;
  zip_codes: string[] | null;
  cslb_license_number: string | null;
  insurance_verified: boolean;
  background_check_committed: boolean;
  hourly_rate: number;
  base_price: number;
  bio: string | null;
  service_scope: string[] | null;
  custom_addons: ProApplication['addOns'] | null;
  portfolio: PortfolioItem[] | null;
  avatar_url: string | null;
  verification_photo_path: string | null;
  status: string;
  created_at: string;
}

const APPLICATIONS_KEY = 'life-market-pro-applications';
const COMMISSION_TIERS = [
  { label: 'Bronze Pro', percent: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Bronze },
  { label: 'Silver Pro', percent: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Silver },
  { label: 'Gold Pro', percent: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Gold },
] as const;
const CATEGORY_LABELS: Record<string, string> = {
  'home-cleaning': 'Home Cleaning',
  hvac: 'AC & HVAC',
  plumbing: 'Plumbing',
  electrical: 'Electrical & EV Charger',
  'handyman-tv': 'Handyman & TV Mounting',
  'junk-yard': 'Junk Removal & Yard Care',
};

type IdentityDocumentType = 'drivers_license' | 'passport';

const IDENTITY_DOCUMENT_OPTIONS: Array<{ value: IdentityDocumentType; label: string; hint: string }> = [
  { value: 'drivers_license', label: "Driver's License", hint: 'Front and back images are required.' },
  { value: 'passport', label: 'Passport', hint: 'One photo page image is required.' },
];

// Re-encodes any picked image as a bounded JPEG so it fits the private bucket rules.
async function imageFileToJpegDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This image could not be processed.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    bitmap.close();
  }
}

function IdentityImageInput({
  label,
  value,
  onChange,
  onError,
}: {
  label: string;
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  onError: (message: string) => void;
}) {
  const { t } = useLanguage();
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <p className="text-sm font-bold">{label}</p>
      {value && (
        <Image src={value} alt={label} width={480} height={300} unoptimized className="mt-2 h-32 w-full rounded-lg bg-slate-100 object-contain" />
      )}
      <label className="mt-2 inline-flex cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold hover:border-emerald-400">
        {t(value ? 'Replace image' : 'Upload or take photo')}
        <input
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            imageFileToJpegDataUrl(file).then(
              (dataUrl) => { onError(''); onChange(dataUrl); },
              (error: unknown) => onError(error instanceof Error ? error.message : 'This image could not be read.'),
            );
          }}
        />
      </label>
    </div>
  );
}

function readApplications(): ProApplication[] {
  if (typeof window === 'undefined') return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(APPLICATIONS_KEY) ?? '[]');
    return Array.isArray(value)
      ? (value as ProApplication[]).map((application) => {
          const { verificationPhotoUrl, ...rest } = application;
          return {
            ...rest,
            avatarUrl: application.avatarUrl ?? verificationPhotoUrl ?? null,
          };
        })
      : [];
  } catch {
    return [];
  }
}

export default function ProAdminConsole() {
  const { t, known } = useLanguage();
  const canAccessAdmin = useAdminAccess();
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [isSubmittingApplication, setIsSubmittingApplication] = useState(false);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [existingProId, setExistingProId] = useState<string | null>(null);
  const [livePhotoDataUrl, setLivePhotoDataUrl] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState('');
  const [identityType, setIdentityType] = useState<IdentityDocumentType | ''>('');
  const [identityFront, setIdentityFront] = useState<string | null>(null);
  const [identityBack, setIdentityBack] = useState<string | null>(null);
  const [proLegalConsent, setProLegalConsent] = useState(false);
  const [identityConsentAt, setIdentityConsentAt] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const isMountedRef = useRef(true);

  const stopCamera = useCallback(() => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setIsCameraActive(false);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  const [applications, setApplications] = useState<ProApplication[]>(readApplications);
  const [maskedEvents, setMaskedEvents] = useState<MaskedEvent[]>([]);
  const [notice, setNotice] = useState('');
  const [portfolioDraft, setPortfolioDraft] = useState<ImageAttachment[]>([]);
  const [portfolioCaption, setPortfolioCaption] = useState('');
  const [portfolioPreview, setPortfolioPreview] = useState<string | null>(null);
  const [form, setForm] = useState({
    businessName: '',
    fullName: '',
    category: 'home-cleaning',
    zipCodes: '',
    hourlyRate: '',
    bio: '',
    cslbLicenseNumber: '',
    insuranceVerified: false,
    backgroundCheckCommitted: false,
    basePrice: '',
    serviceScope: '',
    addOnLabel: '',
    addOnPrice: '',
    platformCommunication: false,
    loyaltyRules: false,
  });

  const closeOnboarding = useCallback(() => {
    stopCamera();
    setLivePhotoDataUrl(null);
    setIdentityType('');
    setIdentityFront(null);
    setIdentityBack(null);
    setProLegalConsent(false);
    setIdentityConsentAt(null);
    setCameraError('');
    setIsOnboardingOpen(false);
    setStep(1);
    setNotice('');
    setExistingProId(null);
  }, [stopCamera]);

  async function startCamera() {
    setCameraError('');
    setIsStartingCamera(true);
    if (!isMountedRef.current) return;
    if (!window.isSecureContext) {
      setIsStartingCamera(false);
      setCameraError('Camera access requires a secure connection. Open this page over HTTPS or on localhost (http://localhost) and try again.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setIsStartingCamera(false);
      setCameraError('This browser does not support live camera capture. Use a supported browser on a secure connection (HTTPS or localhost).');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (!isMountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraStreamRef.current = stream;
      if (!videoRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        cameraStreamRef.current = null;
        setCameraError('The camera viewfinder is not ready. Try starting the camera again.');
        return;
      }
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      if (!isMountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        cameraStreamRef.current = null;
        return;
      }
      setIsCameraActive(true);
    } catch (error) {
      if (!isMountedRef.current) return;
      stopCamera();
      setCameraError(
        error instanceof Error
          ? `Could not start the front camera: ${error.message}`
          : 'Could not start the front camera. Check camera permissions and try again.'
      );
    } finally {
      if (isMountedRef.current) setIsStartingCamera(false);
    }
  }

  function takeLivePhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || !cameraStreamRef.current) {
      setCameraError('Wait for the live camera preview, then take your photo.');
      return;
    }
    const scale = Math.min(1, 720 / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError('Could not capture the live photo. Try again.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setLivePhotoDataUrl(canvas.toDataURL('image/jpeg', 0.82));
    setCameraError('');
    stopCamera();
  }

  useEffect(() => () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    const openOnboarding = () => {
      stopCamera();
      setStep(1);
      setLivePhotoDataUrl(null);
      setIdentityType('');
      setIdentityFront(null);
      setIdentityBack(null);
      setProLegalConsent(false);
      setIdentityConsentAt(null);
      setCameraError('');
      setNotice('');
      setIsOnboardingOpen(true);
    };
    function prefillApplication(event: Event) {
      const detail = event instanceof CustomEvent
        ? event.detail as Record<string, unknown>
        : {};
      setForm((current) => ({
        ...current,
        businessName: typeof detail.businessName === 'string' ? detail.businessName : current.businessName,
        fullName: typeof detail.fullName === 'string' ? detail.fullName : current.fullName,
        category: typeof detail.category === 'string' ? detail.category : current.category,
        zipCodes: typeof detail.zipCodes === 'string' ? detail.zipCodes : current.zipCodes,
        hourlyRate: typeof detail.hourlyRate === 'number' ? String(detail.hourlyRate) : current.hourlyRate,
        basePrice: typeof detail.basePrice === 'number' ? String(detail.basePrice) : current.basePrice,
        bio: typeof detail.bio === 'string' ? detail.bio : current.bio,
        insuranceVerified: typeof detail.insuranceVerified === 'boolean'
          ? detail.insuranceVerified
          : current.insuranceVerified,
        backgroundCheckCommitted: typeof detail.backgroundCheckCommitted === 'boolean'
          ? detail.backgroundCheckCommitted
          : current.backgroundCheckCommitted,
        serviceScope: Array.isArray(detail.serviceScope)
          ? detail.serviceScope.filter((item): item is string => typeof item === 'string').join('\n')
          : current.serviceScope,
        cslbLicenseNumber: typeof detail.cslbLicenseNumber === 'string'
          ? detail.cslbLicenseNumber
          : current.cslbLicenseNumber,
        addOnLabel: Array.isArray(detail.addOns) && detail.addOns[0] &&
          typeof detail.addOns[0] === 'object' &&
          typeof (detail.addOns[0] as Record<string, unknown>).label === 'string'
          ? String((detail.addOns[0] as { label: string }).label)
          : current.addOnLabel,
        addOnPrice: Array.isArray(detail.addOns) && detail.addOns[0] &&
          typeof detail.addOns[0] === 'object' &&
          typeof (detail.addOns[0] as Record<string, unknown>).price === 'number'
          ? String((detail.addOns[0] as { price: number }).price)
          : current.addOnPrice,
      }));
      setExistingProId(typeof detail.id === 'string' ? detail.id : null);
    }
    const openAdmin = () => {
      if (canAccessAdmin) setIsAdminOpen(true);
    };
    const closeAdmin = () => setIsAdminOpen(false);
    window.addEventListener('life-market:open-pro-onboarding', openOnboarding);
    window.addEventListener('life-market:close-pro-onboarding', closeOnboarding);
    window.addEventListener('life-market:prefill-pro-application', prefillApplication);
    window.addEventListener('life-market:open-admin-console', openAdmin);
    window.addEventListener('life-market:close-admin-console', closeAdmin);
    return () => {
      window.removeEventListener('life-market:open-pro-onboarding', openOnboarding);
      window.removeEventListener('life-market:close-pro-onboarding', closeOnboarding);
      window.removeEventListener('life-market:prefill-pro-application', prefillApplication);
      window.removeEventListener('life-market:open-admin-console', openAdmin);
      window.removeEventListener('life-market:close-admin-console', closeAdmin);
    };
  }, [canAccessAdmin, closeOnboarding, stopCamera]);

  useEffect(() => {
    if (!isAdminOpen) return;
    async function loadRemoteApplications() {
      const supabase = getSupabaseClient();
      if (!supabase) return;
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || !authData.user) {
        if (authError) setNotice(`Could not check admin access: ${authError.message}`);
        return;
      }
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', authData.user.id)
        .maybeSingle();
      if (profileError) {
        setNotice(`Could not check admin access: ${profileError.message}`);
        return;
      }
      if (profile?.role !== 'admin') return;

      const { data, error } = await supabase
        .from('pros')
        .select('id, user_id, business_name, full_name, category, zip_codes, cslb_license_number, insurance_verified, background_check_committed, hourly_rate, base_price, bio, service_scope, custom_addons, portfolio, avatar_url, verification_photo_path, status, created_at')
        .order('created_at', { ascending: false });
      if (error) {
        setNotice(`Could not load the live verification queue: ${error.message}`);
        return;
      }
      const statusMap: Record<string, ProApplication['status']> = {
        pending: 'Pending Verification',
        approved: 'Approved & Published',
        info_requested: 'Info Requested',
        rejected: 'Rejected',
      };
      const remoteApplications = await Promise.all(((data ?? []) as DbProApplicationRow[]).map(async (row) => {
        let avatarUrl = row.avatar_url;
        if (!avatarUrl && row.verification_photo_path) {
          const { data: photoData, error: photoError } = await supabase.storage
            .from('life-market-pro-verification')
            .createSignedUrl(row.verification_photo_path, 300);
          if (photoError) {
            setNotice(`Could not load a Pro verification photo: ${photoError.message}`);
          } else {
            avatarUrl = photoData.signedUrl;
          }
        }
        return {
          id: row.id,
          userId: row.user_id ?? undefined,
          businessName: row.business_name,
          fullName: row.full_name,
          category: row.category,
          zipCodes: row.zip_codes ?? [],
          hourlyRate: Number(row.hourly_rate) || 0,
          cslbLicenseNumber: row.cslb_license_number ?? '',
          bio: row.bio ?? '',
          insuranceVerified: row.insurance_verified,
          backgroundCheckCommitted: row.background_check_committed,
          basePrice: Number(row.base_price) || 0,
          serviceScope: row.service_scope ?? [],
          addOns: row.custom_addons ?? [],
          portfolio: row.portfolio ?? [],
          verificationPhotoPath: row.verification_photo_path ?? undefined,
          avatarUrl,
          status: statusMap[row.status] ?? 'Pending Verification',
          submittedAt: row.created_at,
        };
      }));
      setApplications((current) => {
        const merged = new Map(current.map((application) => [application.id, application]));
        for (const application of remoteApplications) {
          merged.set(application.id, application);
        }
        return [...merged.values()];
      });
    }

    async function loadMaskedEvents() {
      const supabase = getSupabaseClient();
      if (supabase) {
        const { data: authData, error: authError } = await supabase.auth.getUser();
        if (authError) {
          setNotice(`Could not check admin access: ${authError.message}`);
        } else if (authData.user) {
          const { data: profile, error: profileError } = await supabase
            .from('profiles')
            .select('role')
            .eq('id', authData.user.id)
            .maybeSingle();
          if (profileError) {
            setNotice(`Could not check admin access: ${profileError.message}`);
          } else if (profile?.role === 'admin') {
            const { data, error } = await supabase
              .from('messages')
              .select('id, content, created_at, sender_role, has_masked_contact, bookings(code, customer_name, provider_name, category)')
              .eq('has_masked_contact', true)
              .order('created_at', { ascending: false })
              .limit(100);
            if (error) {
              setNotice(`Could not load the live masked-contact log: ${error.message}`);
            } else {
              const rows = (data ?? []) as unknown as Array<{
                id: string; content: string; created_at: string; sender_role: string;
                bookings?: { code?: string; customer_name?: string; provider_name?: string; category?: string } | null;
              }>;
              setMaskedEvents(rows.map((row) => ({
                id: row.id,
                bookingCode: row.bookings?.code ?? 'Unknown',
                customer: row.bookings?.customer_name ?? 'Unknown',
                pro: row.bookings?.provider_name ?? 'Unknown',
                category: row.bookings?.category ?? 'Unknown',
                content: row.content,
                createdAt: row.created_at,
              })));
              return;
            }
          }
        }
      }
      const bookingsValue = JSON.parse(window.localStorage.getItem('life-market-bookings') ?? '[]');
      const events: MaskedEvent[] = Array.isArray(bookingsValue)
        ? bookingsValue.flatMap((booking: Record<string, unknown>) =>
            (Array.isArray(booking.messages) ? booking.messages as unknown[] : [])
              .map((message) => typeof message === 'string'
                ? message
                : message && typeof message === 'object' && 'text' in message
                  ? String((message as { text: unknown }).text)
                  : '')
              .filter((message) => message.includes('[phone hidden') || message.includes('[email hidden'))
              .map((message, index) => ({
                id: `${String(booking.code)}-${index}`,
                bookingCode: String(booking.code ?? 'Unknown'),
                customer: String(booking.providerName ?? 'Unknown'),
                pro: String(booking.businessName ?? 'Unknown'),
                category: String(booking.category ?? 'Unknown'),
                content: message,
                createdAt: String(booking.createdAt ?? new Date().toISOString()),
              }))
          )
        : [];
      setMaskedEvents(events);
    }
    void loadRemoteApplications();
    void loadMaskedEvents();
  }, [isAdminOpen]);

  function persistApplications(next: ProApplication[]) {
    setApplications(next);
    window.localStorage.setItem(APPLICATIONS_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('life-market:applications-change'));
  }

  function validateApplicationDetails(): { zipCodes: string[]; serviceScope: string[] } | null {
    const regulated = ['hvac', 'plumbing', 'electrical'].includes(form.category);
    if (!form.businessName.trim() || !form.fullName.trim() || !form.zipCodes.trim()) {
      setNotice('Business name, primary contact, and service ZIP codes are required.');
      return null;
    }
    if (!form.bio.trim()) {
      setNotice('Add a short business bio before continuing.');
      return null;
    }
    if (!Number.isFinite(Number(form.hourlyRate)) || Number(form.hourlyRate) <= 0 ||
      !Number.isFinite(Number(form.basePrice)) || Number(form.basePrice) <= 0) {
      setNotice('Enter a valid hourly rate and base service price greater than zero.');
      return null;
    }
    if (regulated && !form.cslbLicenseNumber.trim()) {
      setNotice('A CSLB license number is required for HVAC, Plumbing, and Electrical.');
      return null;
    }
    if (!form.insuranceVerified || !form.backgroundCheckCommitted) {
      setNotice('Insurance confirmation and a background-check commitment are required.');
      return null;
    }
    const scope = form.serviceScope.split('\n').map((item) => item.trim()).filter(Boolean);
    const addOnPrice = Number(form.addOnPrice);
    if (!scope.length || !form.addOnLabel.trim() || !Number.isFinite(addOnPrice) || addOnPrice <= 0) {
      setNotice('Add service scope details and at least one paid add-on.');
      return null;
    }
    if (!form.platformCommunication || !form.loyaltyRules) {
      setNotice('Accept the in-platform communication and loyalty commission policies.');
      return null;
    }
    const enteredZipCodes = [...new Set(form.zipCodes.split(',').map((zip) => zip.trim()).filter(Boolean))];
    if (!enteredZipCodes.length || enteredZipCodes.some((zip) => !/^\d{5}$/.test(zip))) {
      setNotice('Enter valid five-digit Los Angeles ZIP codes, separated by commas.');
      return null;
    }
    setNotice('');
    return { zipCodes: enteredZipCodes, serviceScope: scope };
  }

  function continueToLivePhotoVerification() {
    if (!validateApplicationDetails()) return;
    setStep(2);
  }

  async function submitApplication() {
    const details = validateApplicationDetails();
    if (!details) return;
    if (!proLegalConsent || !identityConsentAt) {
      setNotice('Accept the Pro agreement and consent to identity verification before submitting.');
      return;
    }
    if (!livePhotoDataUrl) {
      setNotice('Take a live camera photo before completing Pro registration.');
      return;
    }
    if (!identityType || !identityFront || (identityType === 'drivers_license' && !identityBack)) {
      setNotice(identityType === 'drivers_license'
        ? "Upload both the front and back of your driver's license."
        : 'Choose an identity document and upload its image.');
      return;
    }
    setIsSubmittingApplication(true);
    const application: ProApplication = {
      id: existingProId ?? `pro-${globalThis.crypto?.randomUUID?.() ?? Date.now()}`,
      businessName: form.businessName.trim(),
      fullName: form.fullName.trim(),
      category: form.category,
      zipCodes: details.zipCodes,
      hourlyRate: Number(form.hourlyRate),
      cslbLicenseNumber: form.cslbLicenseNumber.trim(),
      bio: form.bio.trim(),
      insuranceVerified: form.insuranceVerified,
      backgroundCheckCommitted: form.backgroundCheckCommitted,
      basePrice: Number(form.basePrice),
      serviceScope: details.serviceScope,
      addOns: [{ label: form.addOnLabel.trim(), price: Number(form.addOnPrice) }],
      portfolio: portfolioDraft[0] && portfolioCaption.trim()
        ? [{
            id: `portfolio-${Date.now()}`,
            imageDataUrl: portfolioDraft[0].dataUrl,
            caption: portfolioCaption.trim(),
          }]
        : [],
      avatarUrl: livePhotoDataUrl,
      status: 'Pending Verification',
      submittedAt: new Date().toISOString(),
      legalAcceptedAt: new Date().toISOString(),
      legalVersion: LEGAL_VERSION,
      identityConsentAt,
    };
    try {
      persistApplications([
        application,
        ...applications.filter((item) => item.id !== application.id),
      ]);
    } catch (error) {
      setNotice(error instanceof Error
        ? `Could not save your application on this device: ${error.message}`
        : 'Could not save your application on this device.');
      setIsSubmittingApplication(false);
      return;
    }

    let submissionNotice = 'Application saved locally. Sign in to submit it to the live review queue.';
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data: authData, error: authError } = await supabase.auth.getSession();
        if (authError) {
          submissionNotice = `Application saved locally, but sign-in could not be checked: ${authError.message}`;
        } else if (authData.session) {
          const userId = authData.session.user.id;
          const verificationPhotoPath = `${userId}/${application.id}.jpg`;
          const identityFrontPath = `${userId}/identity/${application.id}-front.jpg`;
          const identityBackPath = identityType === 'drivers_license'
            ? `${userId}/identity/${application.id}-back.jpg`
            : null;
          const uploads: Array<{ path: string; dataUrl: string }> = [
            { path: verificationPhotoPath, dataUrl: livePhotoDataUrl },
            { path: identityFrontPath, dataUrl: identityFront },
            ...(identityBackPath && identityBack ? [{ path: identityBackPath, dataUrl: identityBack }] : []),
          ];
          const uploadedPaths: string[] = [];
          let uploadFailure = '';
          for (const upload of uploads) {
            const response = await fetch(upload.dataUrl);
            if (!response.ok) {
              throw new Error('A captured image could not be prepared for upload.');
            }
            const { error: uploadError } = await supabase.storage
              .from('life-market-pro-verification')
              .upload(upload.path, await response.blob(), {
                contentType: 'image/jpeg',
                upsert: true,
              });
            if (uploadError) {
              uploadFailure = uploadError.message;
              break;
            }
            uploadedPaths.push(upload.path);
          }
          if (uploadFailure) {
            if (uploadedPaths.length) {
              await supabase.storage.from('life-market-pro-verification').remove(uploadedPaths);
            }
            submissionNotice = `Application saved locally, but the verification images could not sync: ${uploadFailure}`;
          } else {
            const { error: profileError } = await supabase.from('pros').upsert({
              id: application.id,
              user_id: userId,
              full_name: application.fullName,
              business_name: application.businessName,
              category: application.category,
              zip_codes: application.zipCodes,
              bio: application.bio,
              service_scope: application.serviceScope,
              base_price: application.basePrice,
              hourly_rate: application.hourlyRate,
              custom_addons: application.addOns,
              portfolio: application.portfolio ?? [],
              avatar_url: null,
              verification_photo_path: verificationPhotoPath,
              identity_document_type: identityType,
              identity_document_front_path: identityFrontPath,
              identity_document_back_path: identityBackPath,
              identity_selfie_path: verificationPhotoPath,
              verification_status: 'pending_review',
              verification_provider: 'manual_admin',
              legal_accepted_at: application.legalAcceptedAt,
              legal_version: application.legalVersion,
              identity_consent_at: application.identityConsentAt,
              cslb_license_number: application.cslbLicenseNumber || null,
              cslb_verified: false,
              insurance_verified: application.insuranceVerified,
              background_check_committed: application.backgroundCheckCommitted,
              status: 'pending',
            });
            if (profileError) {
              const { error: cleanupError } = await supabase.storage
                .from('life-market-pro-verification')
                .remove(uploadedPaths);
              submissionNotice = cleanupError
                ? `Application saved locally, but the profile could not sync and the uploaded photo needs cleanup: ${profileError.message}; ${cleanupError.message}`
                : `Application saved locally, but the profile could not sync: ${profileError.message}`;
            } else {
              application.userId = userId;
              application.verificationPhotoPath = verificationPhotoPath;
              persistApplications([
                application,
                ...applications.filter((item) => item.id !== application.id),
              ]);
              submissionNotice = 'Your Pro profile, live selfie, and identity document were submitted for review.';
            }
          }
        }
      } catch (error) {
        submissionNotice = error instanceof Error
          ? `Application saved locally, but could not sync: ${error.message}`
          : 'Application saved locally, but could not sync to Supabase.';
      }
    }
    setNotice(submissionNotice);
    setStep(3);
    setExistingProId(null);
    setIsSubmittingApplication(false);
  }

  async function updateApplication(application: ProApplication, status: ProApplication['status']) {
    const supabase = getSupabaseClient();
    if (!supabase) {
      persistApplications(applications.map((item) => item.id === application.id ? { ...item, status } : item));
      return;
    }

    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) {
      persistApplications(applications.map((item) => item.id === application.id ? { ...item, status } : item));
      setNotice(authError
        ? `Saved locally, but sign-in could not be checked: ${authError.message}`
        : 'Saved in this browser only. Sign in with an admin account to update the live queue.');
      return;
    }
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', authData.user.id)
      .maybeSingle();
    if (profileError || profile?.role !== 'admin') {
      persistApplications(applications.map((item) => item.id === application.id ? { ...item, status } : item));
      setNotice(
        profileError
          ? `Saved locally, but admin access could not be checked: ${profileError.message}`
          : 'Saved in this browser only. Live queue changes require an admin account.'
      );
      return;
    }

    let avatarUrl = application.avatarUrl ?? null;
    if (status === 'Approved & Published') {
      let photoBlob: Blob;
      if (application.verificationPhotoPath) {
        const { data, error } = await supabase.storage
          .from('life-market-pro-verification')
          .download(application.verificationPhotoPath);
        if (error || !data) {
          setNotice(error
            ? `Could not prepare the live photo for publication: ${error.message}`
            : 'Could not prepare the live photo for publication. The stored image is unavailable.');
          return;
        }
        photoBlob = data;
      } else if (avatarUrl) {
        try {
          const photoResponse = await fetch(avatarUrl);
          if (!photoResponse.ok) {
            setNotice('Could not prepare the live photo for publication. Please ask the Pro to retake it.');
            return;
          }
          photoBlob = await photoResponse.blob();
        } catch (error) {
          setNotice(error instanceof Error
            ? `Could not retrieve the live photo: ${error.message}`
            : 'Could not retrieve the live photo. Please try again.');
          return;
        }
      } else {
        setNotice('This Pro application has no captured live photo to publish.');
        return;
      }

      const avatarPath = `${application.id}.jpg`;
      const { error: avatarUploadError } = await supabase.storage
        .from('life-market-pro-avatars')
        .upload(avatarPath, photoBlob, {
          contentType: 'image/jpeg',
          upsert: true,
        });
      if (avatarUploadError) {
        setNotice(`Could not publish the Pro photo: ${avatarUploadError.message}`);
        return;
      }
      avatarUrl = supabase.storage.from('life-market-pro-avatars').getPublicUrl(avatarPath).data.publicUrl;
    }

    const { data: updatedPro, error } = await supabase.from('pros').update({
      status: status === 'Approved & Published' ? 'approved' : status === 'Rejected' ? 'rejected' : status === 'Info Requested' ? 'info_requested' : 'pending',
      cslb_verified: status === 'Approved & Published',
      ...(status === 'Approved & Published' ? { avatar_url: avatarUrl } : {}),
    }).eq('id', application.id).select('id').maybeSingle();
    if (error || !updatedPro) {
      setNotice(error
        ? `Could not update the live queue: ${error.message}`
        : 'No matching live application was found. The local queue was not changed.');
      return;
    }

    const nextApplication = { ...application, status, avatarUrl };
    persistApplications(applications.map((item) =>
      item.id === application.id ? nextApplication : item
    ));
    if (status === 'Approved & Published' && application.userId) {
      const { error: roleError } = await supabase
        .from('profiles')
        .update({ role: 'pro' })
        .eq('id', application.userId)
        .eq('role', 'customer');
      if (roleError) {
        setNotice(`Pro approved, but the account role could not be updated: ${roleError.message}`);
        return;
      }
    }
    setNotice('Live verification queue updated.');
  }

  const totalBookings = (() => {
    try {
      const value = JSON.parse(window.localStorage.getItem('life-market-bookings') ?? '[]');
      return Array.isArray(value) ? value.length : 0;
    } catch { return 0; }
  })();
  const activeCount = applications.filter((application) => application.status === 'Approved & Published').length;
  const pendingCount = applications.filter((application) => application.status === 'Pending Verification').length;

  return (
    <>
      {isOnboardingOpen && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={t('Become a Pro')}>
          <button type="button" aria-label="Close onboarding" onClick={closeOnboarding} className="absolute inset-0 bg-slate-900/60" />
          <div className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white shadow-xl sm:rounded-3xl">
            <div className="sticky top-0 z-10 border-b border-slate-100 bg-white px-5 py-4 sm:px-6">
              <div className="flex items-center justify-between">
                <div><p className="text-xs font-bold uppercase text-emerald-700">{t("Become a Pro")}</p><h2 className="text-xl font-extrabold">{t("Pro Application")}</h2></div>
                <button type="button" onClick={closeOnboarding} className="rounded-full border px-2.5 py-1 text-lg text-slate-500">×</button>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2">
                {[1, 2].map((number) => <div key={number} className={`h-1.5 rounded-full ${step >= number ? 'bg-emerald-600' : 'bg-slate-200'}`} />)}
              </div>
            </div>
            <div className="px-5 py-5 sm:px-6">
              {step === 3 ? (
                <div className="py-10 text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-2xl">✓</div>
                  <h3 className="mt-4 text-xl font-extrabold">{t("Registration submitted")}</h3>
                  <p className="mt-2 text-sm font-semibold text-emerald-800">{t("Your application is under review. We'll notify you once it's verified.")}</p>
                  <p className="mt-2 text-sm text-slate-600">Your application is <b>{t("Pending Verification")}</b> and will appear in the Admin Console review queue when synced.</p>
                  {notice && <p role="status" className="mx-auto mt-4 max-w-lg rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{notice}</p>}
                  <button type="button" onClick={closeOnboarding} className="mt-5 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white">{t("Close")}</button>
                </div>
              ) : (
                <>
                  {step === 1 && (
                    <div className="space-y-4">
                      <div>
                        <h3 className="text-lg font-bold">{t("Step 1 — Business & Service Details")}</h3>
                        <p className="mt-1 text-sm text-slate-600">{t("Complete your profile and service package before the final live-photo verification.")}</p>
                      </div>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block text-sm font-semibold">{t("Business Name")}<input value={form.businessName} onChange={(event) => setForm({ ...form, businessName: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label>
                        <label className="block text-sm font-semibold">{t("Your Name")}<input value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label>
                      </div>
                      <label className="block text-sm font-semibold">{t("Service Category")}<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5">{[['home-cleaning','Home Cleaning'],['hvac','AC & HVAC'],['plumbing','Plumbing'],['electrical','Electrical & EV Charger'],['handyman-tv','Handyman & TV Mounting'],['junk-yard','Junk Removal & Yard Care']].map(([category, label]) => <option key={category} value={category}>{known(label)}</option>)}</select></label>
                      <label className="block text-sm font-semibold">{t("Los Angeles Service ZIP Codes")}<textarea value={form.zipCodes} onChange={(event) => setForm({ ...form, zipCodes: event.target.value })} placeholder="90001, 90012" className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block text-sm font-semibold">{t("Hourly Rate ($)")}<input type="number" min="1" step="1" value={form.hourlyRate} onChange={(event) => setForm({ ...form, hourlyRate: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label>
                        <label className="block text-sm font-semibold">{t("Base Service Price ($)")}<input type="number" min="1" step="1" value={form.basePrice} onChange={(event) => setForm({ ...form, basePrice: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label>
                      </div>
                      <label className="block text-sm font-semibold">{t("Business Bio")}<textarea rows={3} maxLength={500} value={form.bio} onChange={(event) => setForm({ ...form, bio: event.target.value })} placeholder={t('Briefly describe your experience and the services you provide.')} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label>
                      <div className="rounded-2xl border border-slate-200 p-4">
                        <h4 className="font-bold">{t("License & Trust Verification")}</h4>
                        <p className="mt-2 text-xs leading-relaxed text-slate-600">Background check pending — upload your consent or wait for review to start. Verification status is shown as reported.</p>
                        {['hvac','plumbing','electrical'].includes(form.category) && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{t("A CA CSLB license number is required for this category.")}</p>}
                        <label className="mt-3 block text-sm font-semibold">{t("CA CSLB License Number")}<input value={form.cslbLicenseNumber} onChange={(event) => setForm({ ...form, cslbLicenseNumber: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label>
                        <label className="mt-3 flex gap-3 rounded-xl border p-3 text-sm"><input type="checkbox" checked={form.insuranceVerified} onChange={(event) => setForm({ ...form, insuranceVerified: event.target.checked })} /> {t("I have active general liability insurance and can provide proof.")}</label>
                        <label className="mt-2 flex gap-3 rounded-xl border p-3 text-sm"><input type="checkbox" checked={form.backgroundCheckCommitted} onChange={(event) => setForm({ ...form, backgroundCheckCommitted: event.target.checked })} /> {t("I agree to complete the background-check process.")}</label>
                      </div>
                      <p className="text-xs font-semibold text-slate-700">Gold Pro is the highest badge tier. Maintaining required licenses and insurance is the Pro&apos;s responsibility.</p>
                      <div className="rounded-2xl border border-slate-200 p-4">
                        <h4 className="font-bold">{t("Storefront Package")}</h4>
                        <label className="mt-3 block text-sm font-semibold">{t("Service Scope (one item per line)")}<textarea rows={3} value={form.serviceScope} onChange={(event) => setForm({ ...form, serviceScope: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label>
                        <div className="mt-3 grid grid-cols-[1fr_120px] gap-2"><label className="text-sm font-semibold">{t("Add-on Name")}<input value={form.addOnLabel} onChange={(event) => setForm({ ...form, addOnLabel: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label><label className="text-sm font-semibold">{t("Price ($)")}<input type="number" min="1" value={form.addOnPrice} onChange={(event) => setForm({ ...form, addOnPrice: event.target.value })} className="mt-1 w-full rounded-xl border px-3 py-2.5" /></label></div>
                      </div>
                      <div className="rounded-xl border border-dashed p-3">
                        <p className="text-sm font-semibold">{t("Portfolio Sample (Optional)")}</p>
                        <p className="mt-1 text-xs text-slate-500">{t("Share one example of your work in your storefront gallery.")}</p>
                        <ImagePicker value={portfolioDraft} onChange={setPortfolioDraft} onPreview={setPortfolioPreview} compact />
                        <input value={portfolioCaption} onChange={(event) => setPortfolioCaption(event.target.value)} maxLength={100} placeholder={t('Short project caption')} className="mt-2 w-full rounded-lg border px-3 py-2 text-sm" />
                      </div>
                      <div className="rounded-2xl border border-slate-200 p-4">
                        <h4 className="font-bold">{t("Platform Rules")}</h4>
                        <label className="mt-3 flex gap-3 rounded-xl border p-3 text-sm"><input type="checkbox" checked={form.platformCommunication} onChange={(event) => setForm({ ...form, platformCommunication: event.target.checked })} /> {t("I will keep all customer communication on Life Market and will not share direct contact details such as phone numbers or email addresses.")}</label>
                        <label className="mt-2 flex gap-3 rounded-xl border p-3 text-sm"><input type="checkbox" checked={form.loyaltyRules} onChange={(event) => setForm({ ...form, loyaltyRules: event.target.checked })} /> {t("I agree to the tiered Pro Loyalty commission rates and platform policies.")}</label>
                        <label className="mt-2 flex gap-3 rounded-xl border p-3 text-sm">
                          <input type="checkbox" required checked={proLegalConsent} onChange={(event) => setProLegalConsent(event.target.checked)} />
                          <span>{t("I agree to the")} <a href="/pro-compliance" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-800 underline">{t("Pro Independent Contractor & Compliance Agreement")}</a> {t("and")} <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-800 underline">{t("Terms of Service")}</a>, {t('and acknowledge the')} <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-800 underline">{t("Privacy Policy")}</a>.</span>
                        </label>
                      </div>
                    </div>
                  )}
                  {step === 2 && (
                    <div className="space-y-4">
                      <div>
                        <h3 className="text-lg font-bold">                        {t("Step 2 — Identity Verification")}</h3>
                        <p className="mt-1 text-sm text-slate-600">{t("Take a live selfie with your front camera (gallery uploads are not accepted for the selfie), then provide a government ID.")}</p>
                        <p className="mt-2 text-xs text-slate-600">Background check pending — upload your consent or wait for review to start. Verification status is shown as reported.</p>
                        <p className="mt-1 text-xs text-slate-500">{t("Desktop or no working camera? Use a phone with a front camera to take the live selfie.")}</p>
                        <p className="mt-1 text-xs font-semibold text-slate-700">Gold Pro is the highest badge tier. Maintaining required licenses and insurance is the Pro&apos;s responsibility.</p>
                      </div>
                      <label className="flex items-start gap-3 rounded-xl border p-3 text-sm">
                        <input type="checkbox" required checked={Boolean(identityConsentAt)} onChange={(event) => {
                          setIdentityConsentAt(event.target.checked ? new Date().toISOString() : null);
                          if (!event.target.checked) {
                            stopCamera();
                            setLivePhotoDataUrl(null);
                            setIdentityFront(null);
                            setIdentityBack(null);
                          }
                        }} />
                        <span>{t("I consent to the collection and authorized manual review of my live selfie and identity document for Pro verification, as described in the")} <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-800 underline">{t("Privacy Policy")}</a>.</span>
                      </label>
                      <fieldset disabled={!identityConsentAt} className="space-y-4 disabled:opacity-60">
                      <div className="grid gap-4 md:grid-cols-[1fr_1.2fr]">
                        <div className="rounded-2xl bg-slate-50 p-4">
                          <h4 className="font-bold">{t("Profile Summary")}</h4>
                          <dl className="mt-3 space-y-2 text-sm">
                            <div><dt className="text-xs text-slate-500">{t("Business")}</dt><dd className="font-semibold">{form.businessName || t('Not provided')}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t("Name")}</dt><dd className="font-semibold">{form.fullName || t('Not provided')}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t("Service")}</dt><dd className="font-semibold">{known(CATEGORY_LABELS[form.category] ?? form.category)}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t("Los Angeles ZIP codes")}</dt><dd className="font-semibold">{form.zipCodes || t('Not provided')}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t('Hourly rate · Base price')}</dt><dd className="font-semibold">${form.hourlyRate || '—'} · ${form.basePrice || '—'}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t('CSLB license')}</dt><dd className="font-semibold">{form.cslbLicenseNumber || t('Not provided')}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t('Business bio')}</dt><dd className="font-semibold">{form.bio || t('Not provided')}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t('Service scope')}</dt><dd className="font-semibold">{form.serviceScope.split('\n').filter(Boolean).join(' · ') || t('Not provided')}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t('Add-on')}</dt><dd className="font-semibold">{form.addOnLabel || t('Not provided')}{form.addOnPrice ? ` · $${form.addOnPrice}` : ''}</dd></div>
                            <div><dt className="text-xs text-slate-500">{t('Trust commitments')}</dt><dd className="font-semibold">{t('Insurance')} {t(form.insuranceVerified ? 'confirmed' : 'not confirmed')} · {t('Background check')} {t(form.backgroundCheckCommitted ? 'accepted' : 'not accepted')}</dd></div>
                          </dl>
                        </div>
                        <div>
                          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-slate-900">
                            {livePhotoDataUrl
                              ? <Image src={livePhotoDataUrl} alt="Captured live verification photo" width={720} height={540} unoptimized className="h-full w-full object-cover" />
                              : <video ref={videoRef} autoPlay muted playsInline className={`h-full w-full object-cover ${isCameraActive ? '' : 'hidden'}`} />}
                            {!livePhotoDataUrl && !isCameraActive && <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white/80">{t("Your live camera preview will appear here.")}</div>}
                          </div>
                          <p className="mt-2 text-xs text-slate-500">{t("The photo is submitted privately for identity review and is not shown on your public storefront.")}</p>
                          {cameraError && <p role="alert" className="mt-2 rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-700">{cameraError.startsWith('Could not start the front camera: ')
                            ? t('Could not start the front camera: {error}', { error: cameraError.slice('Could not start the front camera: '.length) })
                            : known(cameraError)}</p>}
                          <div className="mt-3 flex flex-wrap gap-2">
                            {!livePhotoDataUrl && !isCameraActive && <button type="button" disabled={isStartingCamera} onClick={() => void startCamera()} className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{t(isStartingCamera ? 'Starting Camera…' : 'Start Camera')}</button>}
                            {!livePhotoDataUrl && isCameraActive && <button type="button" onClick={takeLivePhoto} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white">{t("Take Live Photo")}</button>}
                            {livePhotoDataUrl && <button type="button" onClick={() => { setLivePhotoDataUrl(null); setCameraError(''); void startCamera(); }} className="rounded-xl border px-4 py-2.5 text-sm font-bold">{t("Retake")}</button>}
                          </div>
                        </div>
                      </div>
                      <div className="rounded-2xl border border-slate-200 p-4">
                        <h4 className="font-bold">{t("Identity Document")}</h4>
                        <p className="mt-1 text-xs text-slate-500">{t("Documents are stored privately and reviewed only by Life Market admins. You can upload from your gallery, files, or take a photo.")}</p>
                        <div role="radiogroup" aria-label={t('Identity document type')} className="mt-3 grid gap-2 sm:grid-cols-2">
                          {IDENTITY_DOCUMENT_OPTIONS.map((option) => (
                            <label key={option.value} className={`cursor-pointer rounded-xl border p-3 text-sm ${identityType === option.value ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200'}`}>
                              <input
                                type="radio"
                                name="identity-document-type"
                                className="mr-2"
                                checked={identityType === option.value}
                                onChange={() => {
                                  setIdentityType(option.value);
                                  if (option.value === 'passport') setIdentityBack(null);
                                }}
                              />
                              <span className="font-bold">{known(option.label)}</span>
                              <span className="mt-1 block text-xs text-slate-500">{known(option.hint)}</span>
                            </label>
                          ))}
                        </div>
                        {identityType && (
                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <IdentityImageInput label={t(identityType === 'passport' ? 'Passport photo page' : "Driver's license — front")} value={identityFront} onChange={setIdentityFront} onError={setNotice} />
                            {identityType === 'drivers_license' && <IdentityImageInput label={t("Driver's license — back")} value={identityBack} onChange={setIdentityBack} onError={setNotice} />}
                          </div>
                        )}
                      </div>
                      </fieldset>
                    </div>
                  )}
                  {notice && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{known(notice)}</p>}
                  <div className="mt-6 flex justify-between">
                    <button type="button" disabled={step === 1 || isSubmittingApplication} onClick={() => { stopCamera(); setLivePhotoDataUrl(null); setIdentityType(''); setIdentityFront(null); setIdentityBack(null); setCameraError(''); setStep(1); }} className="rounded-xl border px-4 py-2.5 text-sm font-bold disabled:opacity-40">{t("Back")}</button>
                    {step === 1
                      ? <button type="button" onClick={continueToLivePhotoVerification} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white">{t("Continue to Live Photo Verification")}</button>
                      : <button type="button" disabled={!proLegalConsent || !identityConsentAt || !livePhotoDataUrl || !identityType || !identityFront || (identityType === 'drivers_license' && !identityBack) || isSubmittingApplication} onClick={() => void submitApplication()} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{t(isSubmittingApplication ? 'Submitting…' : 'Complete Pro Registration')}</button>}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {isAdminOpen && canAccessAdmin && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Admin Console">
          <button type="button" aria-label="Close admin console" onClick={() => setIsAdminOpen(false)} className="absolute inset-0 bg-slate-900/60" />
          <div className="relative max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-t-3xl bg-white shadow-xl sm:rounded-3xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-white px-5 py-4 sm:px-6"><div><p className="text-xs font-bold uppercase text-violet-700">Platform Management</p><h2 className="text-xl font-extrabold">Admin Console</h2></div><button type="button" onClick={() => setIsAdminOpen(false)} className="rounded-full border px-2.5 py-1 text-lg text-slate-500">×</button></div>
            <div className="space-y-5 p-5 sm:p-6">
              <SupabaseAccount />
              {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-xs font-semibold text-amber-800">{notice}</p>}
              <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[['Active Pros', activeCount], ['Pending Applications', pendingCount], ['Total Bookings', totalBookings], ['Masked Contact Events', maskedEvents.length]].map(([label, value]) => <div key={String(label)} className="rounded-2xl border border-slate-200 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-extrabold text-slate-900">{String(value)}</p></div>)}
              </section>

              <section className="rounded-2xl border border-slate-200 p-4">
                <h3 className="font-extrabold">Pro Verification Queue</h3>
                <div className="mt-3 space-y-3">
                  {applications.length === 0 && <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-500">No applications have been submitted yet.</p>}
                  {applications.map((application, index) => (
                    <article key={`${application.id || 'application'}-${index}`} className="grid gap-3 rounded-2xl border p-4 lg:grid-cols-[1fr_auto]">
                      <div>
                        <div className="flex flex-wrap items-center gap-2"><h4 className="font-bold">{application.businessName}</h4><span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold">{application.status}</span></div>
                        <p className="mt-1 text-xs text-slate-500">{application.fullName} · {CATEGORY_LABELS[application.category] ?? application.category} · ZIP {application.zipCodes.join(', ')}</p>
                        <div className="mt-2 flex flex-wrap gap-2 text-[11px]"><span className="rounded bg-amber-50 px-2 py-1">CSLB License: {application.cslbLicenseNumber || 'N/A'}</span><span className="rounded bg-emerald-50 px-2 py-1">Insurance: {application.insuranceVerified ? 'Confirmed' : 'Pending'}</span><span className="rounded bg-violet-50 px-2 py-1">Base Price: ${application.basePrice}</span><span className="rounded bg-sky-50 px-2 py-1">Hourly Rate: ${application.hourlyRate ?? 0}</span></div>
                        {application.bio && <p className="mt-2 max-w-3xl text-sm text-slate-600">{application.bio}</p>}
                        <p className="mt-2 text-xs text-slate-600">Scope: {application.serviceScope.join(' · ') || 'Not provided'}</p>
                        <p className="mt-1 text-xs text-slate-600">Add-ons: {application.addOns.map((addOn) => `${addOn.label} ($${addOn.price})`).join(', ') || 'None'}</p>
                        {application.avatarUrl && <a href={application.avatarUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-3 rounded-xl border p-2 text-xs font-semibold text-emerald-800"><Image src={application.avatarUrl} alt="Pro profile photo for verification review" width={64} height={64} unoptimized className="h-16 w-16 rounded-lg object-cover" />View photo for verification review</a>}
                      </div>
                      {application.status === 'Pending Verification' && <div className="flex flex-wrap items-end gap-2 lg:flex-col"><button type="button" onClick={() => void updateApplication(application, 'Approved & Published')} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Approve & Publish to Marketplace</button><button type="button" onClick={() => void updateApplication(application, 'Info Requested')} className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold text-amber-800">Request Info</button><button type="button" onClick={() => void updateApplication(application, 'Rejected')} className="rounded-lg border border-red-300 px-3 py-2 text-xs font-bold text-red-700">Reject</button></div>}
                    </article>
                  ))}
                </div>
              </section>

              <section className="grid gap-5 lg:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 p-4">
                  <h3 className="font-extrabold">Anti-Circumvention &amp; Masked Contact Monitor</h3>
                  <div className="mt-3 max-h-72 space-y-2 overflow-y-auto">
                    {maskedEvents.length === 0 && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No masked contact events found.</p>}
                    {maskedEvents.map((event, index) => <article key={`${event.id || 'masked-event'}-${index}`} className="rounded-xl border p-3"><div className="flex justify-between gap-2 text-[11px]"><b>{event.bookingCode}</b><span className="text-slate-400">{new Date(event.createdAt).toLocaleString()}</span></div><p className="mt-1 text-xs text-slate-600">{event.customer} · {event.category}</p><p className="mt-1 text-xs text-amber-800">{event.content}</p></article>)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 p-4">
                  <h3 className="font-extrabold">Fixed Pro Loyalty Commission Rates</h3>
                  <div className="mt-3 space-y-2">
                    {COMMISSION_TIERS.map(({ label, percent }) => (
                      <div key={label} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
                        <span className="font-semibold">{label}</span>
                        <span>{percent}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
      <ImageLightbox src={portfolioPreview} onClose={() => setPortfolioPreview(null)} />
    </>
  );
}

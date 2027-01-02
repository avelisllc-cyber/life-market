'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Session } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { loadAccountProfile, type AccountProfile, type ProAccount } from '@/lib/supabase/account-profile';
import { isValidLosAngelesZip } from '@/lib/lifemarket/ca-compliance';
import { LEGAL_VERSION } from '@/lib/lifemarket/legal';
import { backgroundCheckDisclosure } from '@/lib/lifemarket/background-check';
import { useLanguage } from './language-provider';
import { BrandText, BrandWordmark } from './brand-wordmark';

const PRO_CATEGORIES = [
  { value: 'home-cleaning', label: 'Home Cleaning' },
  { value: 'hvac', label: 'AC & HVAC' },
  { value: 'plumbing', label: 'Plumbing' },
  { value: 'electrical', label: 'Electrical & EV Charger' },
  { value: 'handyman-tv', label: 'Handyman & TV Mounting' },
  { value: 'junk-yard', label: 'Junk Removal & Yard Care' },
] as const;

function announceProfileChange(
  userId: string | null,
  profile: AccountProfile | null,
  pro: ProAccount | null
) {
  window.dispatchEvent(new CustomEvent('life-market:profile-change', {
    detail: { userId, profile, pro },
  }));
}

function announceAuthChange() {
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent('life-market:auth-change'));
  }, 0);
}

export default function SupabaseAccount({
  compact = false,
  menu = false,
  menuOpen = false,
}: {
  compact?: boolean;
  menu?: boolean;
  menuOpen?: boolean;
}) {
  const { t, known } = useLanguage();
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [isLoading, setIsLoading] = useState(isSupabaseConfigured);
  const [isSendingLink, setIsSendingLink] = useState(false);
  const [isSendingPasswordReset, setIsSendingPasswordReset] = useState(false);
  const [authMode, setAuthMode] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [isPasswordResetMode, setIsPasswordResetMode] = useState(false);
  const [signupConsent, setSignupConsent] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [isDatabaseReachable, setIsDatabaseReachable] = useState(false);
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [proAccount, setProAccount] = useState<ProAccount | null>(null);
  const [fullName, setFullName] = useState('');
  const [defaultZip, setDefaultZip] = useState('');
  const [phone, setPhone] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [serviceCategory, setServiceCategory] = useState<string>(PRO_CATEGORIES[0].value);
  const [serviceZipCodes, setServiceZipCodes] = useState('');
  const [cslbLicenseNumber, setCslbLicenseNumber] = useState('');
  const [profileNotice, setProfileNotice] = useState('');
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isSubmittingProApplication, setIsSubmittingProApplication] = useState(false);

  useEffect(() => {
    const supabase = getSupabaseClient();
    let active = true;
    let profileUserId: string | null | undefined;
    let profileRequest = 0;
    let authEventReceived = false;

    async function syncProfile(nextSession: Session | null, request: number) {
      if (!nextSession || !supabase) {
        if (active) {
          setProfile(null);
          setProAccount(null);
          announceProfileChange(null, null, null);
        }
        return;
      }

      let result: Awaited<ReturnType<typeof loadAccountProfile>>;
      try {
        result = await loadAccountProfile(supabase, nextSession);
      } catch (error) {
        if (active && request === profileRequest) {
          profileUserId = undefined;
          setIsDatabaseReachable(false);
          console.error('Could not load your account profile.', error);
          setNotice('Could not load your account profile. Please try again.');
        }
        return;
      }
      if (!active || request !== profileRequest) return;
      if (!result.ok) {
        profileUserId = undefined;
        setIsDatabaseReachable(false);
        setNotice(result.error);
        return;
      }

      const nextProfile = result.profile;
      const nextPro = result.pro;
      setIsDatabaseReachable(navigator.onLine);
      setNotice('');
      setProfile(nextProfile);
      setFullName(nextProfile.full_name ?? '');
      setDefaultZip(nextProfile.default_zip ?? '');
      setPhone(nextProfile.phone ?? '');
      setProAccount(nextPro);
      setBusinessName(nextPro?.business_name ?? '');
      setServiceCategory(nextPro?.category ?? PRO_CATEGORIES[0].value);
      setServiceZipCodes(
        (nextPro?.zip_codes ?? (nextProfile.default_zip ? [nextProfile.default_zip] : [])).join(', ')
      );
      setCslbLicenseNumber(nextPro?.cslb_license_number ?? '');
      announceProfileChange(nextSession.user.id, nextProfile, nextPro);
    }

    function scheduleProfileSync(nextSession: Session | null, force = false) {
      const userId = nextSession?.user.id ?? null;
      if (!force && profileUserId === userId) return;
      profileUserId = userId;
      const request = ++profileRequest;
      window.setTimeout(() => {
        if (active && request === profileRequest) void syncProfile(nextSession, request);
      }, 0);
    }

    async function checkDatabase(session: Session | null) {
      if (!session || !navigator.onLine || !supabase) {
        setIsDatabaseReachable(false);
        return;
      }
      const { error } = await supabase
        .from('profiles')
        .select('id')
        .eq('id', session.user.id)
        .maybeSingle();
      setIsDatabaseReachable(!error);
      setNotice(
        error
          ? `Supabase is unavailable; using local data. ${error.message}`
          : ''
      );
    }

    const updateOnlineStatus = () => {
      const online = navigator.onLine;
      setIsOnline(online);
      if (!online) {
        setIsDatabaseReachable(false);
        return;
      }
      if (supabase) {
        void supabase.auth.getSession().then(({ data }) => {
          if (!active) return;
          void checkDatabase(data.session);
          if (profileUserId === undefined) scheduleProfileSync(data.session);
        });
      }
    };
    const onlineStatusTimer = window.setTimeout(() => {
      setIsOnline(navigator.onLine);
      if (!navigator.onLine) setIsDatabaseReachable(false);
    }, 0);
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);

    if (!supabase) {
      return () => {
        window.clearTimeout(onlineStatusTimer);
        window.removeEventListener('online', updateOnlineStatus);
        window.removeEventListener('offline', updateOnlineStatus);
      };
    }

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active || authEventReceived) return;
      if (error) {
        setNotice(`Could not check your sign-in status: ${error.message}`);
      } else {
        setSession(data.session);
        scheduleProfileSync(data.session);
      }
      setIsLoading(false);
    });

    const { data: authData } = supabase.auth.onAuthStateChange((event, nextSession) => {
      authEventReceived = true;
      setSession(nextSession);
      scheduleProfileSync(nextSession, event === 'USER_UPDATED');
      setIsLoading(false);
      if (menu && (event === 'SIGNED_IN' || event === 'SIGNED_OUT')) {
        announceAuthChange();
      }
    });

    return () => {
      active = false;
      authData.subscription.unsubscribe();
      window.clearTimeout(onlineStatusTimer);
      window.removeEventListener('online', updateOnlineStatus);
      window.removeEventListener('offline', updateOnlineStatus);
    };
  }, [menu]);

  async function saveAccountProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase || !session) {
      setProfileNotice('Sign in to save your account profile.');
      return;
    }
    const normalizedZip = defaultZip.trim();
    if (normalizedZip && !isValidLosAngelesZip(normalizedZip)) {
      setProfileNotice('Enter a valid five-digit Los Angeles ZIP code.');
      return;
    }

    setIsSavingProfile(true);
    setProfileNotice('');
    const { data, error } = await supabase
      .from('profiles')
      .update({
        full_name: fullName.trim(),
        default_zip: normalizedZip || null,
        phone: phone.trim() || null,
      })
      .eq('id', session.user.id)
      .select('id, email, full_name, role, default_zip, phone')
      .maybeSingle();
    if (error || !data) {
      setProfileNotice(error
        ? `Could not save your profile: ${error.message}`
        : 'Your profile could not be found. Sign out and sign in again.');
      setIsSavingProfile(false);
      return;
    }
    const saved = data as AccountProfile;
    const nextProfile = { ...saved, email: session.user.email ?? saved.email };
    setProfile(nextProfile);
    announceProfileChange(session.user.id, nextProfile, proAccount);
    setProfileNotice('Profile saved. Your phone number is private and is not shared with Pros before payment authorization is confirmed.');
    setIsSavingProfile(false);
  }

  async function submitProApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase || !session) {
      setProfileNotice('Sign in to apply for Pro status.');
      return;
    }
    if (profile?.role === 'pro' || proAccount?.status === 'approved') {
      setProfileNotice('Your Pro account is already approved.');
      return;
    }
    const zipCodes = [...new Set(serviceZipCodes.split(',').map((zip) => zip.trim()).filter(Boolean))];
    if (!zipCodes.length || zipCodes.some((zip) => !isValidLosAngelesZip(zip))) {
      setProfileNotice('Enter one or more valid five-digit Los Angeles service ZIP codes, separated by commas.');
      return;
    }
    if (
      ['hvac', 'plumbing', 'electrical'].includes(serviceCategory) &&
      !cslbLicenseNumber.trim()
    ) {
      setProfileNotice('A CSLB license number is required for AC & HVAC, Plumbing, and Electrical.');
      return;
    }

    setIsSubmittingProApplication(true);
    setProfileNotice('');
    if (!businessName.trim()) {
      setProfileNotice('Enter your business name before applying.');
      setIsSubmittingProApplication(false);
      return;
    }
    window.dispatchEvent(new CustomEvent('life-market:prefill-pro-application', {
      detail: {
        id: proAccount?.status === 'pending' ? proAccount.id : undefined,
        businessName: businessName.trim(),
        fullName: fullName.trim() || profile?.full_name || '',
        category: serviceCategory,
        zipCodes: zipCodes.join(', '),
        cslbLicenseNumber: cslbLicenseNumber.trim(),
        hourlyRate: typeof proAccount?.hourly_rate === 'number' ? proAccount.hourly_rate : undefined,
        basePrice: typeof proAccount?.base_price === 'number' ? proAccount.base_price : undefined,
        bio: typeof proAccount?.bio === 'string' ? proAccount.bio : undefined,
        serviceScope: Array.isArray(proAccount?.service_scope) ? proAccount.service_scope : undefined,
        insuranceVerified: typeof proAccount?.insurance_verified === 'boolean'
          ? proAccount.insurance_verified
          : undefined,
        backgroundCheckCommitted: typeof proAccount?.background_check_committed === 'boolean'
          ? proAccount.background_check_committed
          : undefined,
        addOns: Array.isArray(proAccount?.custom_addons) ? proAccount.custom_addons : undefined,
      },
    }));
    setIsProfileModalOpen(false);
    window.dispatchEvent(new Event('life-market:open-pro-onboarding'));
    setIsSubmittingProApplication(false);
  }

  useEffect(() => {
    if (!menu) return;
    function closeAuthModal() {
      setIsAuthModalOpen(false);
      setIsProfileModalOpen(false);
    }
    window.addEventListener('life-market:close-auth-modal', closeAuthModal);
    return () => window.removeEventListener('life-market:close-auth-modal', closeAuthModal);
  }, [menu]);

  async function sendSignInLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase || !email.trim()) return;

    setIsSendingLink(true);
    setNotice('');
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
        shouldCreateUser: signupConsent,
        ...(signupConsent ? { data: { legal_consent_version: LEGAL_VERSION } } : {}),
      },
    });
    setNotice(
      error
        ? `Could not send a sign-in link: ${error.message}`
        : 'Check your email for a secure sign-in link.'
    );
    setIsSendingLink(false);
  }

  async function sendPasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase) {
      setNotice('Supabase is not configured. Continue as a guest or add the required environment variables.');
      return;
    }

    setIsSendingPasswordReset(true);
    setNotice('');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      setNotice(
        error
          ? `Could not send a password reset email: ${error.message}`
          : 'If an account exists for this email, you’ll receive a password reset link shortly.'
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? `Could not send a password reset email: ${error.message}`
          : 'Could not send a password reset email. Check your connection and try again.'
      );
    } finally {
      setIsSendingPasswordReset(false);
    }
  }

  async function signOut() {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    setNotice(error ? `Could not sign out: ${error.message}` : 'You are signed out.');
  }

  async function submitPasswordAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase) {
      setNotice('Supabase is not configured. Continue as a guest or add the required environment variables.');
      return;
    }
    if (authMode === 'sign-up' && !signupConsent) {
      setNotice('Please accept the Terms of Service and acknowledge the Privacy Policy.');
      return;
    }

    setIsAuthenticating(true);
    setNotice('');
    const normalizedEmail = email.trim();
    try {
      if (authMode === 'sign-in') {
        const { error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });
        if (error) {
          const message = error.message.toLowerCase();
          setNotice(
            message.includes('invalid login credentials')
              ? 'The email or password is incorrect. Check your details and try again.'
              : message.includes('email not confirmed')
                ? 'Confirm your email using the link we sent before signing in.'
                : `Could not sign in: ${error.message}`
          );
        } else {
          setPassword('');
          setIsAuthModalOpen(false);
        }
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
            data: { legal_consent_version: LEGAL_VERSION },
          },
        });
        if (error) {
          setNotice(`Could not create your account: ${error.message}`);
        } else if (!data.session) {
          setNotice('Account created. Check your email to confirm your address, then sign in.');
          setAuthMode('sign-in');
          setPassword('');
        } else {
          setPassword('');
          setIsAuthModalOpen(false);
        }
      }
    } catch (error) {
      setNotice(
        error instanceof Error
          ? `Could not reach Supabase: ${error.message}`
          : 'Could not reach Supabase. Check your connection and try again.'
      );
    } finally {
      setIsAuthenticating(false);
    }
  }

  const isLive = Boolean(session && isOnline && isDatabaseReachable);
  const modeLabel = !session ? t('Guest Mode') : isLive ? t('Synced') : t('Saved on this device');
  function displayAccountNotice(message: string) {
    const prefixes = [
      ['Could not send a sign-in link: ', 'Could not send a sign-in link: {error}'],
      ['Could not send a password reset email: ', 'Could not send a password reset email: {error}'],
      ['Could not sign out: ', 'Could not sign out: {error}'],
      ['Supabase is unavailable; using local data. ', 'Supabase is unavailable; using local data. {error}'],
      ['Could not check your sign-in status: ', 'Could not check your sign-in status: {error}'],
      ['Could not sync your account profile: ', 'Could not sync your account profile: {error}'],
      ['Could not load your account profile: ', 'Could not load your account profile: {error}'],
      ['Could not load your Pro profile: ', 'Could not load your Pro profile: {error}'],
    ] as const;
    const matched = prefixes.find(([prefix]) => message.startsWith(prefix));
    return matched ? t(matched[1], { error: message.slice(matched[0].length) }) : known(message);
  }

  if (menu) {
    return (
      <section role="group" aria-label={t('Account')} className="rounded-xl bg-slate-50 p-3">
        <div className="flex items-center justify-between gap-2">
          {session ? (
            <span className="min-w-0 truncate text-xs font-semibold text-slate-800">
              {session.user.email ?? 'Signed-in account'}
            </span>
          ) : (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
              {t('Guest Mode')}
            </span>
          )}
          {session && (
            <span
              className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                isLive
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-200 text-slate-600'
              }`}
            >
              {isLoading ? t('Checking…') : modeLabel}
            </span>
          )}
        </div>
        {session ? (
          <div className="mt-2 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setProfileNotice('');
                setIsProfileModalOpen(true);
              }}
              className="text-xs font-bold text-emerald-800 underline underline-offset-2 hover:text-emerald-900"
            >
              {t("Account & Profile")}
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="text-xs font-semibold text-slate-600 underline underline-offset-2 hover:text-slate-900"
            >
              {t("Sign Out")}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setAuthMode('sign-in');
              setIsPasswordResetMode(false);
              setNotice('');
              setIsAuthModalOpen(true);
            }}
            className="mt-2 w-full rounded-lg bg-emerald-700 px-3 py-2 text-left text-sm font-bold text-white transition-colors hover:bg-emerald-800"
          >
            {t("Sign In / Create Account")}
          </button>
        )}
        {session && !isLive && !isLoading && (
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            Your account is signed in, but the database is unavailable. Changes remain on this device for now.
          </p>
        )}
        {menuOpen && isAuthModalOpen && typeof document !== 'undefined' && createPortal(
          <div
            data-life-market-auth-modal
            className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          >
            <button
              type="button"
              aria-label="Close sign-in dialog"
              onClick={() => setIsAuthModalOpen(false)}
              className="absolute inset-0 bg-slate-950/50"
            />
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="life-market-auth-title"
              className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="life-market-auth-title" className="text-lg font-extrabold text-slate-900">
                    <BrandText text={t("Your LifeCrew Account")} />
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {t("Sign in to sync your bookings and saved details.")}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setIsAuthModalOpen(false)}
                  className="rounded-full border border-slate-200 px-2.5 py-1 text-lg text-slate-500 hover:bg-slate-50"
                >
                  ×
                </button>
              </div>

              {!isSupabaseConfigured && (
                <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                  {t('Supabase is not configured. Your data stays in local storage on this device.')}
                </p>
              )}

              {!isPasswordResetMode && (
              <div className="mt-4 grid grid-cols-2 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  aria-pressed={authMode === 'sign-in'}
                  onClick={() => {
                    setAuthMode('sign-in');
                    setNotice('');
                  }}
                  className={`rounded-lg px-3 py-2 text-sm font-bold ${
                    authMode === 'sign-in'
                      ? 'bg-white text-emerald-800 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  {t("Sign In")}
                </button>
                <button
                  type="button"
                  aria-pressed={authMode === 'sign-up'}
                  onClick={() => {
                    setAuthMode('sign-up');
                    setNotice('');
                  }}
                  className={`rounded-lg px-3 py-2 text-sm font-bold ${
                    authMode === 'sign-up'
                      ? 'bg-white text-emerald-800 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  {t("Create Account")}
                </button>
              </div>
              )}

              {isPasswordResetMode ? (
                <form onSubmit={sendPasswordReset} className="mt-4 space-y-3">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t("Email address")}
                    <input
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                      placeholder="you@example.com"
                    />
                  </label>
                  {notice && (
                    <p
                      role={
                        notice.startsWith('Could not') || notice.startsWith('Supabase is not configured')
                          ? 'alert'
                          : 'status'
                      }
                      className="rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700"
                    >
                      {displayAccountNotice(notice)}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={isSendingPasswordReset || !isOnline || !isSupabaseConfigured}
                    className="w-full rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSendingPasswordReset ? t('Please wait…') : t('Send password reset link')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPasswordResetMode(false);
                      setAuthMode('sign-in');
                      setNotice('');
                    }}
                    className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                  >
                    {t('Back to sign-in')}
                  </button>
                </form>
              ) : (
              <form onSubmit={submitPasswordAuth} className="mt-4 space-y-3">
                <label className="block text-xs font-semibold text-slate-700">
                  {t("Email address")}
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    placeholder="you@example.com"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  {t("Password")}
                  <input
                    type="password"
                    autoComplete={authMode === 'sign-in' ? 'current-password' : 'new-password'}
                    minLength={6}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    placeholder={t('At least 6 characters')}
                  />
                </label>
                {authMode === 'sign-in' && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsPasswordResetMode(true);
                      setNotice('');
                    }}
                    className="text-xs font-semibold text-emerald-800 underline underline-offset-2 hover:text-emerald-900"
                  >
                    {t('Forgot password?')}
                  </button>
                )}
                {authMode === 'sign-up' && (
                  <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-700">
                    <input type="checkbox" required checked={signupConsent} onChange={(event) => setSignupConsent(event.target.checked)} className="mt-0.5" />
                    <span>
                      {t("I agree to the")} <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-800 underline">{t("Terms of Service")}</a> {t('and acknowledge the')}{' '}
                      <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-800 underline">{t("Privacy Policy")}</a>.
                    </span>
                  </label>
                )}
                {notice && (
                  <p role="alert" className="rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                    {known(notice)}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={isAuthenticating || !isOnline || !isSupabaseConfigured}
                  className="w-full rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isAuthenticating
                    ? t('Please wait…')
                    : authMode === 'sign-in'
                      ? t('Sign In')
                      : t('Create Account')}
                </button>
              </form>
              )}

              <div className="my-4 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                <span className="h-px flex-1 bg-slate-200" />
                or
                <span className="h-px flex-1 bg-slate-200" />
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAuthModalOpen(false);
                  setNotice('');
                }}
                className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
              >
                {t("Quick Demo: Continue as Guest")}
              </button>
            </section>
          </div>,
          document.body
        )}
        {menuOpen && isProfileModalOpen && typeof document !== 'undefined' && createPortal(
          <div
            data-life-market-profile-modal
            className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          >
            <button
              type="button"
              aria-label="Close account and profile"
              onClick={() => setIsProfileModalOpen(false)}
              className="absolute inset-0 bg-slate-950/50"
            />
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="life-market-profile-title"
              className="relative z-10 max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="life-market-profile-title" className="text-lg font-extrabold text-slate-900">
                    {t("Account & Profile")}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {t("Your profile is private to your account.")}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setIsProfileModalOpen(false)}
                  className="rounded-full border border-slate-200 px-2.5 py-1 text-lg text-slate-500 hover:bg-slate-50"
                >
                  ×
                </button>
              </div>

              <form onSubmit={saveAccountProfile} className="mt-4 space-y-3">
                <label className="block text-xs font-semibold text-slate-700">
                  {t("Email address")}
                  <input
                    type="email"
                    value={profile?.email ?? session?.user.email ?? ''}
                    readOnly
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-500"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  {t("Display name")}
                  <input
                    type="text"
                    autoComplete="name"
                    maxLength={100}
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                    placeholder="Your name"
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t("Default Los Angeles ZIP code")}
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="postal-code"
                      maxLength={5}
                      value={defaultZip}
                      onChange={(event) => setDefaultZip(event.target.value.replace(/\D/g, '').slice(0, 5))}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 max-sm:text-base"
                      placeholder="90012"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    {t("Phone number")}
                    <input
                      type="tel"
                      autoComplete="tel"
                      maxLength={32}
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                      placeholder="(555) 555-0123"
                    />
                    <span className="mt-1 block font-normal text-slate-500">
                      Private until payment authorization is confirmed; never shown in the public Pro directory.
                    </span>
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="w-full rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
                >
                  {isSavingProfile ? 'Saving…' : 'Save Profile'}
                </button>
              </form>

              <div className="my-5 border-t border-slate-100" />
              <section aria-labelledby="life-market-pro-profile-title">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 id="life-market-pro-profile-title" className="text-sm font-extrabold text-slate-900">
                      Pro Status
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Account role: {profile?.role === 'pro' ? 'Verified Pro' : profile?.role === 'admin' ? 'Platform Admin' : 'Customer'}
                    </p>
                  </div>
                  {proAccount && (
                    <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                      {proAccount.status === 'approved'
                        ? 'Verified'
                        : proAccount.status === 'rejected'
                          ? 'Rejected'
                          : proAccount.status === 'info_requested'
                            ? 'Info Requested'
                            : 'Pending Verification'}
                    </span>
                  )}
                </div>
                <p className="mt-3 text-xs leading-relaxed text-slate-600">
                  {backgroundCheckDisclosure(proAccount?.background_check_status)}
                </p>
                {proAccount?.background_check_status === 'completed' && (
                  <p className="mt-1 text-xs text-slate-600">
                    Background check date: {proAccount.background_check_checked_at
                      ? new Date(proAccount.background_check_checked_at).toLocaleDateString()
                      : 'Not recorded'}
                  </p>
                )}
                <p className="mt-2 text-xs font-semibold text-slate-700">
                  Gold Pro is the highest badge tier. Maintaining required licenses and insurance is the Pro&apos;s responsibility.
                </p>
                {profile?.role !== 'pro' && profile?.role !== 'admin' && (
                  <form onSubmit={submitProApplication} className="mt-3 space-y-3">
                    <p className="text-xs leading-relaxed text-slate-600">
                      Apply for Pro status. New applications remain private and pending until verified by <BrandWordmark />.
                    </p>
                    <label className="block text-xs font-semibold text-slate-700">
                      {t("Business name")}
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={businessName}
                        onChange={(event) => setBusinessName(event.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                        placeholder="Your business name"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      {t("Service category")}
                      <select
                        value={serviceCategory}
                        onChange={(event) => setServiceCategory(event.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                      >
                        {PRO_CATEGORIES.map((category) => (
                          <option key={category.value} value={category.value}>{category.label}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      {t("Service ZIP codes")}
                      <input
                        type="text"
                        required
                        value={serviceZipCodes}
                        onChange={(event) => setServiceZipCodes(event.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 max-sm:text-base"
                        placeholder="90012, 90001"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      {t("CSLB license number")}
                      <input
                        type="text"
                        maxLength={32}
                        value={cslbLicenseNumber}
                        onChange={(event) => setCslbLicenseNumber(event.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                        placeholder="Required for AC & HVAC, Plumbing, and Electrical"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={isSubmittingProApplication || proAccount?.status === 'approved'}
                      className="w-full rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {isSubmittingProApplication
                        ? 'Opening Registration…'
                        : proAccount?.status === 'pending'
                          ? 'Continue Pending Pro Registration'
                          : 'Continue to Pro Registration'}
                    </button>
                  </form>
                )}
              </section>

              {profileNotice && (
                <p role="status" className="mt-3 rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                  {profileNotice}
                </p>
              )}
            </section>
          </div>,
          document.body
        )}
        {menuOpen && notice && !isAuthModalOpen && (
          <p role="status" className="mt-2 text-[11px] leading-relaxed text-slate-600">
            {notice}
          </p>
        )}
      </section>
    );
  }

  if (compact) {
    return (
      <span
        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold sm:text-xs ${
          isLive
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-amber-200 bg-amber-50 text-amber-700'
        }`}
      >
        {isLoading ? t('Checking…') : modeLabel}
      </span>
    );
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">{t("Data Connection")}</h3>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
            isLive
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-slate-100 text-slate-600'
          }`}
        >
          {isLoading ? t('Checking…') : modeLabel}
        </span>
      </div>

      {!isSupabaseConfigured ? (
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          {t("Supabase is not configured. Your data stays in local storage on this device.")}
        </p>
      ) : session ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-600">
            {t(isLive ? 'Signed in as {email}' : 'Connection unavailable — saved on this device · {email}', {
              email: session.user.email ?? t('your account'),
            })}
          </p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="text-xs font-semibold text-slate-600 underline underline-offset-2"
          >
            {t("Sign out")}
          </button>
        </div>
      ) : (
        <>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            {t('Sign in with an email link to sync your bookings, reviews, notifications, and saved addresses. To create an account with this link, accept the terms below.')}
          </p>
          <form onSubmit={sendSignInLink} className="mt-3 space-y-2">
            <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-700">
              <input type="checkbox" checked={signupConsent} onChange={(event) => setSignupConsent(event.target.checked)} className="mt-0.5" />
              <span>
                {t("To create an account, I agree to the")} <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-800 underline">{t("Terms of Service")}</a> {t('and acknowledge the')}{' '}
                <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-800 underline">{t("Privacy Policy")}</a>.
              </span>
            </label>
            <div className="flex gap-2">
            <input
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t('Email address')}
              aria-label={t('Email address for sign-in link')}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={isSendingLink || !isOnline}
              className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              {t(isSendingLink ? 'Sending…' : 'Email me a link')}
            </button>
            </div>
          </form>
        </>
      )}

      {notice && (
        <p role="status" className="mt-2 text-xs font-medium text-slate-600">
          {displayAccountNotice(notice)}
        </p>
      )}
    </section>
  );
}

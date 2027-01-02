'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLanguage } from './language-provider';
import { BrandText, BrandWordmark } from './brand-wordmark';

const MOBILE_QUERY = '(max-width: 767px)';

const STEPS = [
  {
    eyebrow: 'Local home services',
    title: 'Find Local Pros Fast',
    body: 'Browse nearby pros for home cleaning, AC, plumbing, and electrical work.',
    accent: 'text-[#0D9458]',
    badge: 'bg-[#0D9458]',
  },
  {
    eyebrow: 'Easy Tracking',
    title: 'Track Your Booking Status',
    body: 'Follow each booking from Pro confirmation to completion in My Bookings.',
    accent: 'text-[#F97316]',
    badge: 'bg-[#F97316]',
  },
  {
    eyebrow: 'Verified & Transparent',
    title: 'Los Angeles Pros, Fees Shown Upfront',
    body: 'Book verified LA pros on LifeCrew and see the total before you pay.',
    accent: 'text-[#0D9458]',
    badge: 'bg-[#0D9458]',
  },
] as const;

// Brand splash duration before the slides cross-fade in.
const SPLASH_MS = 1400;

const KEYFRAMES = `
@keyframes lm-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes lm-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
@keyframes lm-draw{to{stroke-dashoffset:0}}
@keyframes lm-ping{0%{transform:scale(.6);opacity:.8}100%{transform:scale(2.4);opacity:0}}
@keyframes lm-logo-in{0%{opacity:0;transform:scale(.94)}60%{opacity:1;transform:scale(1.02)}100%{opacity:1;transform:scale(1)}}
@keyframes lm-shine{0%{transform:translateX(-100%) skewX(-20deg)}100%{transform:translateX(300%) skewX(-20deg)}}
@media (prefers-reduced-motion: reduce){.lm-anim{animation:none!important;transition:none!important}.lm-ping,.lm-shine{display:none!important}}
`;

type CapacitorGlobal = { isNativePlatform?: () => boolean };

// Shown only on native Capacitor (Android/iOS) or narrow mobile viewports.
function isMobileContext(): boolean {
  if (typeof window === 'undefined') return false;
  const capacitor = (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor;
  if (capacitor?.isNativePlatform?.()) return true;
  return window.matchMedia(MOBILE_QUERY).matches;
}

function subscribeMobile(callback: () => void) {
  const media = window.matchMedia(MOBILE_QUERY);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

function serverMobileSnapshot(): boolean {
  return false;
}

// Set by ONBOARDING_SCRIPT when the page loads, so it cannot change later
// even after the app removes the Stripe parameters from the address.
function subscribeSkip() {
  return () => {};
}

function skipSnapshot(): boolean {
  return (window as Window & { __lmSkipOnboarding?: boolean }).__lmSkipOnboarding === true;
}

// Animated SVG scene: pro team badge with avatar bubbles.
function TeamScene() {
  return (
    <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
      <rect width="320" height="240" fill="#E6F6EF" />
      <circle cx="160" cy="120" r="88" fill="#D1FAE5" />
      <g className="lm-anim" style={{ animation: 'lm-float 4s ease-in-out infinite' }}>
        <path
          d="M160 66 L202 82 V118 C202 146 184 166 160 178 C136 166 118 146 118 118 V82 Z"
          fill="#0D9458"
        />
        <path
          d="M146 120 L157 131 L176 110"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          className="lm-anim"
          style={{ strokeDasharray: 1, strokeDashoffset: 1, animation: 'lm-draw 1s ease-out .4s forwards' }}
        />
      </g>
      {[
        { cx: 66, cy: 84, fill: '#F97316', delay: '.2s' },
        { cx: 256, cy: 80, fill: '#112233', delay: '.35s' },
        { cx: 70, cy: 170, fill: '#F59E0B', delay: '.5s' },
        { cx: 252, cy: 168, fill: '#0EA5E9', delay: '.65s' },
      ].map((avatar) => (
        <circle
          key={`${avatar.cx}-${avatar.cy}`}
          cx={avatar.cx}
          cy={avatar.cy}
          r="18"
          fill={avatar.fill}
          stroke="#FFFFFF"
          strokeWidth="4"
          className="lm-anim"
          style={{ animation: `lm-rise .6s ease-out ${avatar.delay} both` }}
        />
      ))}
    </svg>
  );
}

// Animated SVG scene: LifeMarket booking status card (Pending → Confirmed → Completed).
function StatusScene() {
  const steps = [
    { y: 62, color: '#0D9458', delay: '.2s' },
    { y: 108, color: '#F97316', delay: '.5s' },
    { y: 154, color: '#CBD5E1', delay: '.8s' },
  ];
  return (
    <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
      <rect width="320" height="240" fill="#F8FAFC" />
      <g className="lm-anim" style={{ animation: 'lm-rise .6s ease-out .1s both' }}>
        <rect x="64" y="34" width="192" height="172" rx="20" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="2" />
        <rect x="84" y="50" width="78" height="8" rx="4" fill="#94A3B8" />
      </g>
      {steps.map((step) => (
        <g
          key={step.y}
          className="lm-anim"
          style={{ animation: `lm-rise .5s ease-out ${step.delay} both` }}
        >
          <circle cx="100" cy={step.y + 14} r="12" fill={step.color} />
          <rect x="124" y={step.y + 8} width="112" height="10" rx="5" fill="#CBD5E1" />
          <rect x="124" y={step.y + 24} width="72" height="8" rx="4" fill="#E2E8F0" />
        </g>
      ))}
      <g className="lm-anim" style={{ animation: 'lm-float 4.5s ease-in-out infinite' }}>
        <rect x="150" y="178" width="92" height="22" rx="11" fill="#0D9458" />
        <path
          d="M164 189 L168 193 L176 184"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="182" y="186" width="48" height="6" rx="3" fill="#FFFFFF" />
      </g>
    </svg>
  );
}

// Animated SVG scene: transparent price and booking card with a guarantee badge.
function PriceScene() {
  return (
    <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
      <rect width="320" height="240" fill="#F8FAFC" />
      <g className="lm-anim" style={{ animation: 'lm-rise .6s ease-out .1s both' }}>
        <rect x="78" y="44" width="164" height="150" rx="20" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="2" />
        <rect x="96" y="66" width="60" height="8" rx="4" fill="#94A3B8" />
        <rect x="96" y="90" width="128" height="10" rx="5" fill="#CBD5E1" className="lm-anim" style={{ animation: 'lm-rise .5s ease-out .4s both' }} />
        <rect x="96" y="112" width="104" height="10" rx="5" fill="#CBD5E1" className="lm-anim" style={{ animation: 'lm-rise .5s ease-out .55s both' }} />
        <rect x="96" y="134" width="128" height="10" rx="5" fill="#CBD5E1" className="lm-anim" style={{ animation: 'lm-rise .5s ease-out .7s both' }} />
        <line x1="96" y1="158" x2="224" y2="158" stroke="#E2E8F0" strokeWidth="2" />
        <rect x="96" y="168" width="72" height="12" rx="6" fill="#0D9458" />
      </g>
      <g className="lm-anim" style={{ animation: 'lm-float 4.5s ease-in-out infinite' }}>
        <path d="M248 28 L272 37 V56 C272 70 262 80 248 86 C234 80 224 70 224 56 V37 Z" fill="#F97316" />
        <path
          d="M238 56 L246 64 L260 48"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
          pathLength={1}
          className="lm-anim"
          style={{ strokeDasharray: 1, strokeDashoffset: 1, animation: 'lm-draw .8s ease-out .9s forwards' }}
        />
      </g>
    </svg>
  );
}

const SCENES = [TeamScene, StatusScene, PriceScene] as const;

export default function OnboardingFlow() {
  const { t } = useLanguage();
  const isMobile = useSyncExternalStore(subscribeMobile, isMobileContext, serverMobileSnapshot);
  const skipped = useSyncExternalStore(subscribeSkip, skipSnapshot, serverMobileSnapshot);
  const [finished, setFinished] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [splashComplete, setSplashComplete] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);

  // Opaque layer covers the home page from first paint until the splash ends.
  // After the splash, mobile keeps the slides up until the user finishes them.
  // Desktop never shows the layer (md:hidden) and is released once the splash ends.
  // Neither shows again in the same session, or on Stripe or password-reset returns.
  const blocking = !skipped && !finished && (!splashComplete || isMobile);

  const handleFinish = useCallback(() => {
    setFinished(true);
    // Land at the very top of the home page; never anchor to #categories.
    if (window.location.hash === '#categories') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);

  const goToStep = useCallback((index: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTo({ left: scroller.clientWidth * index, behavior: 'smooth' });
  }, []);

  const handleScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.clientWidth === 0) return;
    setActiveIndex(Math.round(scroller.scrollLeft / scroller.clientWidth));
  }, []);

  // Splash runs for SPLASH_MS once per session, then cross-fades into the slides.
  // Timer is set once on mount so hydration or re-renders (including StrictMode) never cancel it.
  useEffect(() => {
    const timer = window.setTimeout(() => setSplashComplete(true), SPLASH_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // Body scroll lock while the opaque layer is visible on mobile only.
  useEffect(() => {
    if (!blocking || !isMobile) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [blocking, isMobile]);

  if (!blocking) return null;

  const showSlides = splashComplete;
  const isLast = activeIndex === STEPS.length - 1;

  return (
    <div
      role="dialog"
      data-lm-onboarding-layer
      aria-modal="true"
      aria-labelledby="onboarding-title"
      className="fixed inset-0 z-[100] overflow-hidden bg-[#FAF8F5] md:hidden"
    >
      <style>{KEYFRAMES}</style>

      <div
        aria-hidden={showSlides}
        className={`absolute inset-0 flex flex-col items-center justify-center transition-opacity duration-300 ${
          showSlides ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
      >
        <div className="flex flex-col items-center gap-0">
          <div className="relative flex h-[180px] w-[180px] items-center justify-center">
            <span
              aria-hidden="true"
              className="lm-ping absolute inset-0 rounded-full border-2 border-[#0D9458]/40"
              style={{ animation: 'lm-ping 1.2s ease-out .15s both' }}
            />
            <div
              className="lm-anim relative h-full w-full overflow-hidden"
              style={{ animation: 'lm-logo-in .6s ease-out both' }}
            >
              <img
                src="/images/life-market-mark.webp"
                alt={t('LifeCrew logo')}
                width={180}
                height={180}
                fetchPriority="high"
                className="h-full w-full object-contain"
              />
              <span
                aria-hidden="true"
                className="lm-shine pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/60 to-transparent"
                style={{ animation: 'lm-shine .8s ease-in-out .6s both' }}
              />
            </div>
          </div>
          <span className="-mt-4 text-[26px] font-bold tracking-tight">
            <BrandWordmark />
          </span>
        </div>
      </div>

      <div
          aria-hidden={!showSlides}
          className={`absolute inset-0 flex flex-col transition-opacity duration-500 ${
            showSlides ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <div className="flex items-center justify-between gap-3 px-5 pt-[max(1rem,env(safe-area-inset-top))]">
            <div className="inline-flex w-fit items-center gap-1">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden">
                <Image
                  src="/images/life-market-mark.webp"
                  alt={t('LifeCrew logo')}
                  width={64}
                  height={64}
                  className="h-16 w-16 shrink-0 object-contain"
                  style={{ maxWidth: 'none' }}
                />
              </div>
              <span className="whitespace-nowrap text-sm font-bold leading-none tracking-tight">
                <BrandWordmark />
              </span>
            </div>
            <button
              type="button"
              onClick={handleFinish}
              className="-mr-3 min-h-11 min-w-11 shrink-0 rounded-full px-3 text-sm font-semibold text-slate-600 transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300"
            >
              {t('Skip')}
            </button>
          </div>

          <div
            ref={scrollerRef}
            onScroll={handleScroll}
            className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {STEPS.map((step, index) => {
              const Scene = SCENES[index];
              return (
                <section
                  key={step.title}
                  aria-label={t('Step {current} of {total}', { current: index + 1, total: STEPS.length })}
                  className="flex w-full shrink-0 snap-center flex-col items-center justify-center px-8 text-center"
                >
                  <div className="relative mb-6 aspect-[4/3] w-full max-w-sm overflow-hidden rounded-[28px] shadow-lg ring-1 ring-slate-200/70">
                    <Scene />
                  </div>
                  <p className={`mb-2 text-xs font-bold uppercase tracking-wide ${step.accent}`}>{t(step.eyebrow)}</p>
                  <h2
                    id={index === 0 ? 'onboarding-title' : undefined}
                    className="max-w-sm text-2xl font-extrabold tracking-tight text-slate-900"
                  >
                    {t(step.title)}
                  </h2>
                  <p className="mt-3 max-w-sm text-base text-slate-600"><BrandText text={t(step.body)} /></p>
                </section>
              );
            })}
          </div>

          <div className="px-5 pb-[env(safe-area-inset-bottom)]">
            <div className="mb-4 flex items-center justify-center gap-2" role="tablist" aria-label={t('Onboarding pages')}>
              {STEPS.map((step, index) => (
                <button
                  key={step.title}
                  type="button"
                  role="tab"
                  aria-selected={index === activeIndex}
                  aria-label={t('Go to step {step}', { step: index + 1 })}
                  onClick={() => goToStep(index)}
                  className={`h-2.5 rounded-full transition-all ${
                    index === activeIndex ? `w-6 ${step.badge}` : 'w-2.5 bg-slate-300'
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={isLast ? handleFinish : () => goToStep(activeIndex + 1)}
              className="mb-4 w-full rounded-2xl bg-[#F97316] px-6 py-3.5 text-base font-bold text-white shadow-sm transition-colors hover:bg-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-300 focus-visible:ring-offset-2"
            >
              {t('Get started')}
            </button>
          </div>
      </div>
    </div>
  );
}


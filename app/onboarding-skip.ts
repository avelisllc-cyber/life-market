// Decides, before the first paint, whether the splash and slides are shown.
// Kept outside the client component so the root layout can inline the script.

const SESSION_KEY = 'lifecrew_onboarding_seen';

// Shown once per session: sessionStorage is cleared when the app or tab closes.
// Never shown on a password reset or a Stripe return, nor on the legal pages,
// which forms open in a new tab (a new tab starts a new session).
// 'native' lets the Android and iOS apps show it on wide screens too.
export const ONBOARDING_SCRIPT = `(function(){var skip=/^\\/(reset-password|terms|privacy|pro-compliance|legal)(\\/|$)/.test(location.pathname)||/[?&](checkout|stripeconnect)=/.test(location.search);try{skip=skip||sessionStorage.getItem('${SESSION_KEY}')==='true';sessionStorage.setItem('${SESSION_KEY}','true')}catch(e){}var root=document.documentElement;if(skip){window.__lmSkipOnboarding=true;root.setAttribute('data-lm-onboarding','skip')}else if(window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform()){root.setAttribute('data-lm-onboarding','native')}})()`;

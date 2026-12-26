import { BookingQuote, ServiceCategory } from '@/types/lifemarket';
import { DEFAULT_PLATFORM_COMMISSION_RATE, roundMoney } from '@/lib/payout';
export const LA_ZIP_MIN = 90001;
export const LA_ZIP_MAX = 91607;
export const CA_ZIP_MIN = 90001;
export const CA_ZIP_MAX = 91607;
export const CSLB_MONETARY_THRESHOLD = 1000.0;
export const PLATFORM_FEE_RATE = DEFAULT_PLATFORM_COMMISSION_RATE;
export const CA_PROTECTION_FEE_RATE = 0.05;
export function isValidLosAngelesZip(zip: string): boolean { if (!/^\d{5}$/.test(zip.trim())) return false; const z = parseInt(zip.trim(), 10); return z >= LA_ZIP_MIN && z <= LA_ZIP_MAX; }
export const isValidCaliforniaZip = isValidLosAngelesZip;
export function checkCslbRequirement(category: ServiceCategory, totalAmount: number): { requiresCslb: boolean; reason: string } { const constructionCategories: ServiceCategory[] = ['tv-mounting', 'security-camera', 'smart-lock-install']; const isRegulatedTrade = constructionCategories.includes(category); if (isRegulatedTrade && totalAmount >= CSLB_MONETARY_THRESHOLD) return { requiresCslb: true, reason: 'California B&P Code 7048: Active CSLB licensure is required for projects of $1,000 or more.' }; return { requiresCslb:false, reason: 'This project falls within the California small-job exemption.' }; }
export function calculateBookingQuote(hourlyRate: number, hours: number, category: ServiceCategory): BookingQuote { const safeHours = Math.max(1, hours); const baseAmount = roundMoney(hourlyRate * safeHours); const platformFee = roundMoney(baseAmount * PLATFORM_FEE_RATE); const protectionFee = roundMoney(baseAmount * CA_PROTECTION_FEE_RATE); const totalAmount = roundMoney(baseAmount + platformFee + protectionFee); const cslbCheck = checkCslbRequirement(category, totalAmount); return { hours: safeHours, hourly_rate: hourlyRate, base_amount: baseAmount, platform_fee: platformFee, protection_fee: protectionFee, total_amount: totalAmount, requires_cslb: cslbCheck.requiresCslb, cslb_threshold_triggered: totalAmount >= CSLB_MONETARY_THRESHOLD }; }
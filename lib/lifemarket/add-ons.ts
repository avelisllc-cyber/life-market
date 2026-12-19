export type CategoryId = 'home-cleaning' | 'hvac' | 'plumbing' | 'electrical' | 'handyman-tv' | 'junk-yard';

export interface AddOn {
  id: string;
  label: string;
  price: number;
}

export const CATEGORY_ADD_ONS: Record<CategoryId, AddOn[]> = {
  'home-cleaning': [
    { id: 'deep-oven-clean', label: 'Deep Oven Clean', price: 35 },
    { id: 'inside-fridge-clean', label: 'Inside Fridge Clean', price: 25 },
    { id: 'same-day-priority', label: 'Same-Day Priority', price: 30 },
  ],
  hvac: [
    { id: 'condenser-wash', label: 'Outdoor Condenser Wash', price: 40 },
    { id: 'thermostat-setup', label: 'Smart Thermostat Setup', price: 45 },
    { id: 'same-day-priority', label: 'Same-Day Priority', price: 30 },
  ],
  plumbing: [
    { id: 'drain-camera', label: 'Drain Camera Inspection', price: 60 },
    { id: 'water-heater-flush', label: 'Water Heater Flush', price: 55 },
    { id: 'same-day-priority', label: 'Same-Day Priority', price: 30 },
  ],
  electrical: [
    { id: 'ev-permit', label: 'EV Charger Permit Handling', price: 75 },
    { id: 'smart-panel', label: 'Smart Panel Setup', price: 65 },
    { id: 'same-day-priority', label: 'Same-Day Priority', price: 30 },
  ],
  'handyman-tv': [
    { id: 'tv-bracket', label: 'TV Wall Mount Bracket', price: 35 },
    { id: 'furniture-assembly', label: 'Furniture Assembly (2 items)', price: 40 },
    { id: 'same-day-priority', label: 'Same-Day Priority', price: 30 },
  ],
  'junk-yard': [
    { id: 'hard-access-haul', label: 'Stairs / Hard Access Haul', price: 30 },
    { id: 'green-waste', label: 'Green Waste Recycling', price: 20 },
    { id: 'same-day-priority', label: 'Same-Day Priority', price: 30 },
  ],
};

const LEGACY_CATEGORY_MAP: Record<string, CategoryId> = {
  'deep-cleaning': 'home-cleaning',
  'home-cleaning': 'home-cleaning',
  hvac: 'hvac',
  plumbing: 'plumbing',
  electrical: 'electrical',
  'security-camera': 'electrical',
  'smart-lock-install': 'electrical',
  handyman: 'handyman-tv',
  'handyman-tv': 'handyman-tv',
  'tv-mounting': 'handyman-tv',
  'furniture-assembly': 'handyman-tv',
  'junk-removal': 'junk-yard',
  'yard-care': 'junk-yard',
  'junk-yard': 'junk-yard',
};

export function normalizeCategory(rawCategory: string): CategoryId {
  return LEGACY_CATEGORY_MAP[rawCategory] ?? 'handyman-tv';
}

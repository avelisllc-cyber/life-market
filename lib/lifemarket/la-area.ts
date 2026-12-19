// Service-area rules: Life Market currently serves City of Los Angeles neighborhoods only.

export interface LosAngelesNeighborhood {
  id: string;
  name: string;
  zips: readonly string[];
}

export const LA_NEIGHBORHOODS: readonly LosAngelesNeighborhood[] = [
  { id: 'downtown', name: 'Downtown LA', zips: ['90012', '90013', '90014', '90015', '90017', '90021'] },
  { id: 'hollywood', name: 'Hollywood', zips: ['90028', '90038', '90068'] },
  { id: 'koreatown', name: 'Koreatown', zips: ['90005', '90010', '90020'] },
  { id: 'silver-lake', name: 'Silver Lake / Echo Park', zips: ['90026', '90039'] },
  { id: 'los-feliz', name: 'Los Feliz', zips: ['90027'] },
  { id: 'mid-city', name: 'Mid-City / Hancock Park', zips: ['90004', '90019', '90035', '90036'] },
  { id: 'west-la', name: 'West LA / Westwood', zips: ['90024', '90025', '90064'] },
  { id: 'brentwood', name: 'Brentwood / Bel Air', zips: ['90049', '90077'] },
  { id: 'venice', name: 'Venice / Mar Vista', zips: ['90066', '90291'] },
  { id: 'palisades', name: 'Pacific Palisades', zips: ['90272'] },
  { id: 'westchester', name: 'Westchester / Playa Vista', zips: ['90045', '90094'] },
  { id: 'south-la', name: 'South LA / Watts', zips: ['90002', '90003', '90037', '90044'] },
  { id: 'highland-park', name: 'Highland Park / Eagle Rock', zips: ['90041', '90042'] },
  { id: 'san-pedro', name: 'San Pedro / Wilmington', zips: ['90731', '90744'] },
  { id: 'sherman-oaks', name: 'Sherman Oaks / Studio City', zips: ['91403', '91423', '91604'] },
  { id: 'north-hollywood', name: 'North Hollywood / Van Nuys', zips: ['91401', '91405', '91406', '91601', '91605', '91606'] },
  { id: 'encino', name: 'Encino / Woodland Hills', zips: ['91316', '91364', '91367', '91436'] },
  { id: 'northridge', name: 'Northridge / Chatsworth', zips: ['91311', '91324', '91325'] },
];

// Inclusive ranges of ZIP codes that fall within the City of Los Angeles.
const LA_ZIP_RANGES: ReadonlyArray<readonly [number, number]> = [
  [90001, 90089], [90094, 90095], [90272, 90272], [90291, 90293], [90731, 90732], [90744, 90744],
  [91040, 91043], [91303, 91307], [91311, 91311], [91316, 91316], [91324, 91328], [91331, 91331],
  [91335, 91335], [91342, 91346], [91352, 91352], [91356, 91356], [91364, 91367], [91401, 91411],
  [91423, 91423], [91436, 91436], [91601, 91607],
];

export const LA_AREA_MESSAGE =
  'Life Market currently serves Los Angeles only. Enter a Los Angeles ZIP code (for example 90012) or choose an LA neighborhood.';

export function isValidLosAngelesZip(zip: string): boolean {
  const value = zip.trim();
  if (!/^\d{5}$/.test(value)) return false;
  const numeric = Number(value);
  return LA_ZIP_RANGES.some(([min, max]) => numeric >= min && numeric <= max);
}

export function providerMatchesLosAngelesArea(
  provider: { zip_code: string; zip_codes?: readonly string[] | null },
  zip: string,
  neighborhoodZips?: readonly string[],
): boolean {
  const serviceZips = provider.zip_codes?.length ? provider.zip_codes : [provider.zip_code];
  return serviceZips.some((entry) => {
    const serviceZip = entry.trim();
    return isValidLosAngelesZip(serviceZip) &&
      (!zip || serviceZip === zip) &&
      (!neighborhoodZips || neighborhoodZips.includes(serviceZip));
  });
}

export function neighborhoodById(id: string): LosAngelesNeighborhood | undefined {
  return LA_NEIGHBORHOODS.find((neighborhood) => neighborhood.id === id);
}

export function neighborhoodForZip(zip: string): LosAngelesNeighborhood | undefined {
  return LA_NEIGHBORHOODS.find((neighborhood) => neighborhood.zips.includes(zip.trim()));
}

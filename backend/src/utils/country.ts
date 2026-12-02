/**
 * Country name helpers.
 *
 * Discovery providers return country codes (Google Maps gives an ISO-3166-1
 * alpha-2 code, LinkedIn mixes a code and a free-text region). The ICP stores a
 * country name, so codes are translated before they are compared. Unknown codes
 * are returned unchanged - the data is never invented.
 */

const ISO2_TO_NAME: Record<string, string> = {
  ae: 'United Arab Emirates', ar: 'Argentina', at: 'Austria', au: 'Australia', be: 'Belgium',
  bg: 'Bulgaria', br: 'Brazil', ca: 'Canada', ch: 'Switzerland', cl: 'Chile', cn: 'China',
  co: 'Colombia', cz: 'Czechia', de: 'Germany', dk: 'Denmark', eg: 'Egypt', es: 'Spain',
  fi: 'Finland', fr: 'France', gb: 'United Kingdom', gr: 'Greece', hk: 'Hong Kong',
  hr: 'Croatia', hu: 'Hungary', id: 'Indonesia', ie: 'Ireland', il: 'Israel', in: 'India',
  is: 'Iceland', it: 'Italy', jp: 'Japan', ke: 'Kenya', kr: 'South Korea', lt: 'Lithuania',
  lu: 'Luxembourg', lv: 'Latvia', ma: 'Morocco', mx: 'Mexico', my: 'Malaysia', nl: 'Netherlands',
  no: 'Norway', nz: 'New Zealand', pe: 'Peru', ph: 'Philippines', pl: 'Poland', pt: 'Portugal',
  ro: 'Romania', rs: 'Serbia', ru: 'Russia', sa: 'Saudi Arabia', se: 'Sweden', sg: 'Singapore',
  sk: 'Slovakia', th: 'Thailand', tr: 'Turkey', tw: 'Taiwan', ua: 'Ukraine', us: 'United States',
  vn: 'Vietnam', za: 'South Africa',
};

const NAME_TO_ISO2: Record<string, string> = Object.fromEntries(
  Object.entries(ISO2_TO_NAME).map(([code, name]) => [name.toLowerCase(), code]),
);

const EXTRA_NAME_TO_ISO2: Record<string, string> = {
  'united states of america': 'us',
  usa: 'us',
  uk: 'gb',
  'great britain': 'gb',
  england: 'gb',
  scotland: 'gb',
  wales: 'gb',
  'northern ireland': 'gb',
  'russian federation': 'ru',
  'korea, republic of': 'kr',
  'republic of korea': 'kr',
  'czech republic': 'cz',
  'the netherlands': 'nl',
  holland: 'nl',
  uae: 'ae',
  'cape verde': 'cv',
};

/** Translate an ISO-3166-1 alpha-2 code into a country name. */
export function countryNameFromCode(code: string | null | undefined): string | null {
  if (!code) return null;
  const key = code.trim().toLowerCase();
  if (!key) return null;
  if (ISO2_TO_NAME[key]) return ISO2_TO_NAME[key];
  // Unknown code: keep the raw value so nothing is fabricated or lost.
  return key;
}

/** Translate a country name into its ISO-3166-1 alpha-2 code when known. */
export function countryCodeFromName(name: string | null | undefined): string | null {
  if (!name) return null;
  const key = name.trim().toLowerCase();
  if (!key) return null;
  return NAME_TO_ISO2[key] ?? EXTRA_NAME_TO_ISO2[key] ?? null;
}

/** Lowercase comparison key used when matching a company country to an ICP country. */
export function normalizeCountryValue(value: string | null | undefined): string {
  if (!value) return '';
  const key = value.trim().toLowerCase();
  if (!key) return '';
  if (ISO2_TO_NAME[key]) return key;
  const code = countryCodeFromName(key);
  return code ? code : key;
}

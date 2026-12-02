/**
 * Shapes of the two optional Apify Actors used by OpenGTM.
 *
 * Source ids are deliberately distinct so every value that comes from Apify is
 * traceable in the field-evidence trail:
 *   - google_maps_apify -> vortex_data/google-maps
 *   - linkedin_apify    -> bebity/linkedin-premium-actor
 */

export const APIFY_SOURCE_MAPS = 'google_maps_apify';
export const APIFY_SOURCE_LINKEDIN = 'linkedin_apify';

export type ApifyProviderId = typeof APIFY_SOURCE_MAPS | typeof APIFY_SOURCE_LINKEDIN;

/** Terminal Actor run states. */
export const TERMINAL_RUN_STATUSES = ['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT', 'TIMED_OUT'];

// --------------------------------------------------------------- Google Maps
export interface GoogleMapsPlace {
  title?: string;
  localTitle?: string;
  categoryName?: string;
  categories?: string[];
  description?: string;
  address?: string;
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  countryCode?: string;
  neighborhood?: string;
  timezone?: string;
  phone?: string;
  phoneUnformatted?: string;
  website?: string;
  websiteDisplay?: string;
  totalScore?: number;
  reviewsCount?: number;
  currentStatus?: string;
  permanentlyClosed?: boolean;
  placeId?: string;
  url?: string;
  searchString?: string;
  scrapedAt?: string;
  location?: { lat?: number; lng?: number };
  /** Only present when extractContactsFromWebsite is enabled. */
  emails?: string[];
}

export interface GoogleMapsActorInput {
  searchStringsArray?: string[];
  locationQueries?: string[];
  maxCrawledPlacesPerSearch?: number;
  languages?: string[];
  skipClosedPlaces?: boolean;
  skipPlacesNotMatchingSearch?: boolean;
  geoStrictMatch?: boolean;
  extractContactsFromWebsite?: boolean;
  extractPlaceDetails?: boolean;
  maxReviewsPerPlace?: number;
}

// ------------------------------------------------------------------ LinkedIn
export interface LinkedInExperience {
  title?: string;
  companyName?: string;
  companyId?: string;
  companyUrl?: string;
  employmentType?: string;
  startDate?: string;
  endDate?: string;
  startDateISO?: string | null;
  endDateISO?: string | null;
  duration?: string;
  location?: string;
  description?: string;
}

export interface LinkedInContactInfo {
  profileUrl?: string;
  email?: string | string[] | null;
  phones?: string | string[] | null;
  websites?: { url?: string; label?: string; type?: string }[];
}

export interface LinkedInProfileRow {
  input?: string;
  status?: string;
  reason?: string | null;
  vanityName?: string;
  linkedinUrl?: string;
  profileId?: string;
  firstName?: string;
  lastName?: string;
  headline?: string;
  location?: string;
  industry?: string;
  urn?: string;
  summary?: string;
  currentTitle?: string;
  currentCompany?: string;
  careerStartYear?: number;
  experience?: LinkedInExperience[];
  skills?: string[];
  contactInfo?: LinkedInContactInfo;
}

export interface LinkedInCompanyRow {
  input?: string;
  status?: string;
  reason?: string | null;
  vanityName?: string;
  linkedinUrl?: string;
  companyId?: string;
  name?: string;
  tagline?: string;
  description?: string;
  websiteUrl?: string;
  phone?: { number?: string } | string | null;
  industry?: string;
  industryId?: string;
  employeeCount?: number;
  employeeCountRange?: { start?: number; end?: number };
  foundedYear?: number;
  specialities?: string[];
  headquarter?: { city?: string; geographicArea?: string; postalCode?: string; country?: string };
  locations?: { localizedName?: string; city?: string; country?: string }[];
  followersCount?: number;
  pageType?: string;
}

export interface LinkedInActorInput {
  action: 'get-profiles' | 'get-companies';
  keywords: string[];
  limit?: number;
  location?: string[];
  company?: string;
  jobTitle?: string;
  profileFields?: string[];
}

// ------------------------------------------------------------- Run envelopes
export interface ApifyRunRecord {
  id: string;
  actId?: string;
  status: string;
  statusMessage?: string | null;
  defaultDatasetId?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  usageTotalUsd?: number | null;
  chargedEventCounts?: Record<string, number>;
  error?: { message?: string; type?: string } | null;
}

export interface ApifyMonthlyUsage {
  usageCycle?: { startAt?: string; endAt?: string };
  totalUsageCreditsUsdAfterVolumeDiscount?: number;
  totalUsageCreditsUsdBeforeVolumeDiscount?: number;
}

export interface ApifyAccountLimits {
  maxMonthlyUsageUsd?: number;
  maxActorMemoryGbytes?: number;
}

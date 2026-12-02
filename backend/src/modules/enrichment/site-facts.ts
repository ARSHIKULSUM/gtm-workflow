/**
 * Facts a company publishes about itself on its own website.
 *
 * The website is often the only source that describes a company the way the
 * market sees it: what it sells, how big the team is and where it is based.
 * Every value produced here is an inference from the page text, so it is
 * labelled as such by the caller and always keeps the page it came from.
 */

/** Countries that are written out on a company page. */
const COUNTRIES: { pattern: string; name: string }[] = [
  { pattern: 'United States(?: of America)?|U\\.S\\.A\\.|USA|US', name: 'United States' },
  { pattern: 'United Kingdom|Great Britain|England|Scotland|Wales', name: 'United Kingdom' },
  { pattern: 'Canada', name: 'Canada' },
  { pattern: 'Germany|German', name: 'Germany' },
  { pattern: 'France|French', name: 'France' },
  { pattern: 'Australia|Australian', name: 'Australia' },
  { pattern: 'Netherlands|Dutch', name: 'Netherlands' },
  { pattern: 'Ireland|Irish', name: 'Ireland' },
  { pattern: 'Spain|Spanish', name: 'Spain' },
  { pattern: 'India|Indian', name: 'India' },
  { pattern: 'Singapore', name: 'Singapore' },
  { pattern: 'Brazil|Brazilian', name: 'Brazil' },
  { pattern: 'Sweden|Swedish', name: 'Sweden' },
  { pattern: 'Norway|Norwegian', name: 'Norway' },
  { pattern: 'Finland|Finnish', name: 'Finland' },
  { pattern: 'Israel|Israeli', name: 'Israel' },
  { pattern: 'United Arab Emirates|UAE', name: 'United Arab Emirates' },
  { pattern: 'South Africa', name: 'South Africa' },
  { pattern: 'New Zealand', name: 'New Zealand' },
  { pattern: 'Switzerland', name: 'Switzerland' },
  { pattern: 'Denmark|Danish', name: 'Denmark' },
];

const COUNTRY_PATTERN = COUNTRIES.map((country) => country.pattern).join('|');

/** The two letter codes of the United States. */
const US_STATES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS',
  'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY',
  'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV',
  'WI', 'WY', 'DC',
]);

function canonicalCountry(value: string | undefined): string | null {
  if (!value) return null;
  const hit = COUNTRIES.find((country) => new RegExp('^(?:' + country.pattern + ')$', 'i').test(value.trim()));
  return hit ? hit.name : null;
}

/** A two letter code only makes sense as a state when the country is the United States. */
function isUsState(country: string, code: string | undefined): boolean {
  if (country !== 'United States') return true;
  return US_STATES.has((code ?? '').trim().toUpperCase());
}

/**
 * Does the company describe itself as a software product?
 *
 * Only a self description counts: the company has to call itself a software
 * company, a SaaS, a CRM or a platform that does software work. A page that
 * merely mentions the word "platform" in passing is not enough.
 */
export function inferIndustryFromSelfDescription(text: string): string | null {
  if (!text) return null;
  const normalized = text.replace(/\s+/g, ' ');

  // "Copado is the #1 DevOps platform for Salesforce" / "X is a customer
  // engagement platform for creating personalized journeys"
  if (/\b(?:is|are|was|were)\s+(?:an?\s+|the\s+)?[^.]{0,50}\b(?:software|saas|crm|devops|api)\b/i.test(normalized)) {
    return 'software';
  }
  // "... is a platform for ..." only counts when the platform does software
  // work: integration, workflow, automation, data, code or analytics.
  if (
    /\b(?:is|are)\s+(?:an?\s+|the\s+)?[^.]{0,40}\bplatform\b/i.test(normalized) &&
    /\b(?:api|integration|integrations|workflow|automation|analytics|data|campaign|engagement|code|deploy|dashboard|app)\b/i.test(normalized)
  ) {
    return 'software';
  }
  return null;
}

/**
 * A postal address published on the page.
 *
 * The city and the state are only accepted together with a country that the
 * page spells out, so a mention of a customer city never becomes the
 * headquarters of the company.
 */
export function extractPublishedAddress(text: string): { city: string; state: string | null; country: string } | null {
  if (!text) return null;
  const normalized = text.replace(/[ \t]+/g, ' ');

  // Form one: "Waltham, MA 02451 United States". The city is written in
  // capitals, so the pattern is case sensitive: a sentence such as "the right
  // to choose to provide" is not an address.
  const withZip = new RegExp(
    '([A-Z][A-Za-z\'.-]+(?: [A-Z][A-Za-z\'.-]+){0,2})[, ]+([A-Z]{2})[ ]+\\d{5}(?:-\\d{4})?[, ]+(' +
      COUNTRY_PATTERN +
      ')(?![a-z])',
  ).exec(normalized);
  if (withZip) {
    const country = canonicalCountry(withZip[3]);
    if (country && isUsState(country, withZip[2])) {
      return { city: withZip[1].trim(), state: withZip[2].trim().toUpperCase(), country };
    }
  }

  // Form two: "Portland, OR, United States".
  const withoutZip = new RegExp(
    '([A-Z][A-Za-z\'.-]+(?: [A-Z][A-Za-z\'.-]+){0,2})[, ]+([A-Z]{2})[, ]+(' +
      COUNTRY_PATTERN +
      ')(?![a-z])',
  ).exec(normalized);
  if (withoutZip) {
    const country = canonicalCountry(withoutZip[3]);
    if (country && isUsState(country, withoutZip[2])) {
      return { city: withoutZip[1].trim(), state: withoutZip[2].trim().toUpperCase(), country };
    }
  }

  // Form three: the company states where it is based and then gives the
  // address, for example "headquartered in the United States at 890 Winter
  // Street, Waltham, MA 02451".
  const stated = new RegExp(
    '(?:headquartered|based|located|offices?)\\s+in\\s+(?:the\\s+)?(' +
      COUNTRY_PATTERN +
      ')(?![a-z])[^.]{0,140}?([A-Z][A-Za-z\'.-]+(?: [A-Z][A-Za-z\'.-]+){0,2})[, ]+([A-Z]{2})[ ]+\\d{5}',
  ).exec(normalized);
  if (stated) {
    const country = canonicalCountry(stated[1]);
    if (country && isUsState(country, stated[3])) {
      return { city: stated[2].trim(), state: stated[3].trim().toUpperCase(), country };
    }
  }

  return null;
}

/**
 * The team size a company states on its own pages.
 *
 * The patterns are deliberately narrow: a number only counts when the page
 * calls it employees, staff or team members. Customer counts ("11,000+
 * brands") never match.
 */
export function extractEmployeeHint(text: string): number | null {
  if (!text) return null;
  const patterns = [
    /over\s+([\d,]+)\s+(?:full[- ]time\s+)?employees/i,
    /([\d,]+)\+?\s*(?:team members|employees|staff)\b/i,
    /team of\s+([\d,]+)/i,
    /([\d,]+)[- ]person\s+(?:team|company|organisation|organization)/i,
    /more than\s+([\d,]+)\s+(?:people|employees|staff)/i,
    /we are\s+([\d,]+)\s+(?:people|employees|team members)/i,
    /([\d,]+)\s+employees\s+(?:worldwide|across|in)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match && match[1]) {
      const value = Number(match[1].replace(/,/g, ''));
      if (Number.isFinite(value) && value > 0 && value < 1_000_000) return value;
    }
  }
  return null;
}

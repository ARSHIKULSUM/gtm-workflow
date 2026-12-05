/**
 * The classifier that says whether a company sells software as a service.
 *
 * There is one classifier and it is used everywhere: by the filter of the
 * company list, by the funnel of the dashboard and by the criterion of the
 * profile that asks for a business model. Before there was one, the industry
 * field was checked in one place, the description in another and the tags in
 * a third, so a company was a SaaS company in one view of the workspace and
 * something else in the next.
 *
 * The classifier never guesses. A company that says it sells software but
 * never says how it charges is a company that needs a review, not a company
 * that is not a SaaS company.
 */

/** How sure the classifier is. */
export type SaaSConfidence = 'confirmed' | 'likely' | 'needs_review' | 'not_saas';

export interface SaaSVerdict {
  /** Whether the company is a SaaS company, on the evidence that is there. */
  isSaas: boolean;
  /** Whether the company sells software at all. */
  sellsSoftware: boolean;
  /** How sure the classifier is. */
  confidence: SaaSConfidence;
  /** Why, in words a person can check. */
  reason: string;
  /** The words the decision was made on. */
  evidence: string[];
}

export interface ClassifiableCompany {
  name?: string | null;
  industry?: string | null;
  subIndustry?: string | null;
  description?: string | null;
  products?: string | null;
  targetCustomers?: string | null;
  technologies?: string[] | null;
  notes?: string | null;
}

/** The words a company uses when it sells software as a service. */
const SAAS_PHRASES = [
  'software as a service',
  'saas',
  'subscription software',
  'subscription platform',
  'subscription-based',
  'subscription based',
  'software subscription',
  'recurring revenue',
  'recurring subscriptions',
];

/**
 * The words that say a company builds a software product.
 *
 * A software product is sold the way a SaaS company sells, so these words
 * are what a software platform looks like.
 */
const STRONG_SOFTWARE_WORDS = ['software', 'platform'];

/**
 * The words that say a company builds something with software in it, but
 * say nothing about the product itself.
 */
const WEAK_SOFTWARE_WORDS = [
  'api',
  'toolkit',
  'devops',
  'developer tools',
  'automation',
  'dashboard',
  'workflow',
  'app',
];

/** The words that say the software is hosted and not installed. */
const HOSTED_WORDS = ['cloud', 'hosted', 'web-based', 'web based', 'browser-based', 'browser based', 'online'];

/** The words that say the company charges for the use of the software. */
const SUBSCRIPTION_WORDS = [
  'subscription',
  'recurring',
  'per seat',
  'per user',
  'per month',
  'monthly',
  'annually',
  'annual plan',
];

/**
 * The words that say the company sells a service instead of a product.
 *
 * A company that sells software also says "consulting" when it names the
 * firms that buy it, so the phrases are the ones that name the business.
 */
const SERVICE_PHRASES = [
  'marketing agency',
  'digital agency',
  'web design agency',
  'software agency',
  'software development agency',
  'it consulting',
  'consulting company',
  'consulting firm',
  'consultancy',
  'management consulting',
  'staffing agency',
  'staffing firm',
  'recruitment agency',
  'recruitment firm',
  'outsourcing company',
  'offshore development',
  'freelance marketplace',
  'custom websites for',
  'websites for clients',
  'custom software for clients',
];

function textOf(company: ClassifiableCompany): string {
  return [company.name, company.industry, company.subIndustry, company.description, company.products, company.targetCustomers]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * What the company says about itself.
 *
 * The industry of a source is a coarse label ("Software", "software
 * industry"), so it cannot tell a SaaS company from a software house that
 * installs what it sells. The words of the company can.
 */
function describedTextOf(company: ClassifiableCompany): string {
  return [company.description, company.products, company.targetCustomers]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** The industry the source gave the company. */
function classTextOf(company: ClassifiableCompany): string {
  return [company.industry, company.subIndustry].filter(Boolean).join(' ').toLowerCase();
}

/** The name of the company. */
function nameTextOf(company: ClassifiableCompany): string {
  return (company.name ?? '').toLowerCase();
}

/** The first phrase of the list that the text holds. */
function firstMatch(text: string, phrases: string[]): string | null {
  for (const phrase of phrases) {
    if (text.includes(phrase)) return phrase;
  }
  return null;
}

/**
 * Say whether a company sells software as a service.
 *
 * The decision is made on what the company says about itself and on the
 * industry its source gave it. Four answers are possible:
 *
 * - confirmed: the company says it sells software as a service.
 * - likely: the company sells a software product, or sells software that is
 *   hosted or sold by subscription.
 * - needs_review: the company builds something with software in it but says
 *   nothing about the product, so a person has to look.
 * - not_saas: the company sells a service, or says what it does and it is
 *   not software.
 */
export function classifySaaS(company: ClassifiableCompany): SaaSVerdict {
  const text = textOf(company);
  const described = describedTextOf(company);
  const classText = classTextOf(company);
  const name = nameTextOf(company);

  const service = firstMatch(text, SERVICE_PHRASES);
  if (service) {
    return {
      isSaas: false,
      sellsSoftware: false,
      confidence: 'not_saas',
      reason: 'the company is a "' + service + '" business, so it sells a service instead of software',
      evidence: [service],
    };
  }

  // The source named the company a SaaS company, so it is one.
  const named = firstMatch(classText, ['saas', 'software as a service']);
  if (named) {
    return {
      isSaas: true,
      sellsSoftware: true,
      confidence: 'confirmed',
      reason: 'the source named the company a "' + named + '" company',
      evidence: [named],
    };
  }

  const phrase = firstMatch(described, SAAS_PHRASES);
  if (phrase) {
    return {
      isSaas: true,
      sellsSoftware: true,
      confidence: 'confirmed',
      reason: 'the company says it sells "' + phrase + '"',
      evidence: [phrase],
    };
  }

  const hosted = firstMatch(described, HOSTED_WORDS);
  const subscription = firstMatch(described, SUBSCRIPTION_WORDS);
  const strong = firstMatch(described, STRONG_SOFTWARE_WORDS);
  const weak = firstMatch(described, WEAK_SOFTWARE_WORDS);

  if (strong) {
    const evidence = [strong];
    if (hosted) evidence.push(hosted);
    if (subscription) evidence.push(subscription);
    const reason = hosted
      ? 'the company sells "' + strong + '" and is "' + hosted + '"'
      : subscription
        ? 'the company sells "' + strong + '" and charges a "' + subscription + '"'
        : 'the company sells "' + strong + '"';
    return { isSaas: true, sellsSoftware: true, confidence: 'likely', reason, evidence };
  }

  if (weak) {
    if (hosted || subscription) {
      const evidence = [weak, hosted ?? subscription!];
      return {
        isSaas: true,
        sellsSoftware: true,
        confidence: 'likely',
        reason: 'the company builds with software ("' + weak + '") and is "' + (hosted ?? subscription!) + '"',
        evidence,
      };
    }
    return {
      isSaas: false,
      sellsSoftware: true,
      confidence: 'needs_review',
      reason: 'the company builds with software ("' + weak + '") but never says what it sells, so a person has to look',
      evidence: [weak],
    };
  }

  // A name that says so is a claim, but a weaker one than the words of the
  // company.
  const namedAfter = firstMatch(name, SAAS_PHRASES);
  if (namedAfter) {
    return {
      isSaas: true,
      sellsSoftware: true,
      confidence: 'likely',
      reason: 'the company calls itself "' + namedAfter + '"',
      evidence: [namedAfter],
    };
  }

  if (!described) {
    return {
      isSaas: false,
      sellsSoftware: false,
      confidence: 'needs_review',
      reason: 'the company says nothing about itself, so a person has to look',
      evidence: [],
    };
  }

  return {
    isSaas: false,
    sellsSoftware: false,
    confidence: 'not_saas',
    reason: 'the company says what it does and it is not software',
    evidence: [],
  };
}

/** The companies of a list that are SaaS companies. */
export function selectSaaS<T extends ClassifiableCompany>(companies: T[]): T[] {
  return companies.filter((company) => classifySaaS(company).isSaas);
}

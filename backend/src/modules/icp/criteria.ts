import { schema } from '../../database/client.js';
import { defaultWeights } from './icp.service.js';
import { classifySaaS } from '../classification/saas.js';
import { countryCodeFromName, countryNameFromCode } from '../../utils/country.js';
import { jobTitleMatches, readJobTitle } from '../../utils/job-title.js';

/**
 * The business models that are decided by the SaaS classifier.
 *
 * A profile that asks for a subscription business or for software as a
 * service asks the same question the classifier answers, so it is not
 * answered twice in two ways.
 */
const SAAS_BUSINESS_MODEL = /saas|subscription|recurring|software as a service/i;

/**
 * The ICP criterion engine.
 *
 * An ICP profile stores more than the score looked at: the stage, the funding
 * stage, the business model, the state and the city, the contact location, the
 * keywords, the seniority levels, the departments and the decision-maker types
 * were all stored and shown in the form, but none of them changed a score.
 * Every criterion the profile stores is executed here.
 *
 * A criterion that cannot be judged is reported as "unknown" and never as a
 * pass. A company without an employee count is not a small company, it is a
 * company nobody measured, and saying so is the whole point of the engine.
 *
 * The functions are pure: the same company, profile and contact always give
 * the same verdicts.
 */

type CompanyRow = typeof schema.companies.$inferSelect;
type IcpRow = typeof schema.icpProfiles.$inferSelect;
type ContactRow = typeof schema.contacts.$inferSelect;

export type CriterionStatus = 'pass' | 'fail' | 'unknown' | 'not_configured';
export type CriterionScope = 'company' | 'contact';
export type EvaluationVerdict = 'match' | 'no_match' | 'needs_more_data';

export interface CriterionVerdict {
  /** The key the criterion is stored under in the profile. */
  key: string;
  label: string;
  scope: CriterionScope;
  status: CriterionStatus;
  /** Why the criterion came to this verdict, in words. */
  reason: string;
  weight: number;
  /** What the company or the contact actually has. */
  observed: string | null;
  /** What the profile asks for. */
  expected: string | null;
  /** An exclusion rule that fired. */
  exclusion: boolean;
}

export interface CompanyEvaluation {
  icpId: string;
  companyId: string;
  contactId: string | null;
  verdict: EvaluationVerdict;
  /** 0-100 over the criteria that could be judged. */
  score: number;
  criteria: CriterionVerdict[];
  passed: number;
  failed: number;
  unknown: number;
  notConfigured: number;
  /** The criteria that could be judged, judged ones plus the unknown ones. */
  judged: number;
  excludedReason: string | null;
  evaluatedAt: string;
}

/** The signals of a company, as far as the criteria need them. */
export interface CompanySignals {
  count: number;
  types: string[];
  bestPriority: number;
  /** The negative signals, e.g. a careers page that is gone. */
  negativeTypes: string[];
  /** Whether the careers page of the company was ever checked. */
  careersChecked: boolean;
}

const DEFAULT_CRITERION_WEIGHT = 10;

const COUNTRY_ALIASES: Record<string, string> = {
  us: 'united states',
  usa: 'united states',
  'united states of america': 'united states',
  uk: 'united kingdom',
  'great britain': 'united kingdom',
};

function normalizeCountry(value: string | null | undefined): string {
  if (!value) return '';
  const lower = value.trim().toLowerCase();
  return COUNTRY_ALIASES[lower] || lower;
}

/** How well a value matches one of the wanted values. 0 is no match. */
function listMatch(targets: string[] | undefined | null, value: string | null | undefined): number {
  if (!targets || !targets.length || !value) return 0;
  const lower = value.toLowerCase();
  for (const target of targets) {
    const needle = target.toLowerCase().trim();
    if (!needle) continue;
    if (lower === needle) return 1;
    if (lower.includes(needle) || needle.includes(lower)) return 0.9;
  }
  return 0;
}

/**
 * The funding stage of a company and the stage a profile asks for.
 *
 * Apollo writes "Series A", a profile may store "series_a" and a person may
 * write "series a". They are the same stage. "Pre-Seed" is not "Seed", so the
 * comparison is an equality and not a containment.
 */
function normalizeStage(value: string | null | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_round$/, '');
}

/**
 * The stages of a company, from the first money to the last.
 *
 * The order is what makes "Series A or later" a question with an answer: a
 * company that raised more money sits further along the line.
 */
const STAGE_ORDER = [
  'bootstrap',
  'pre_seed',
  'seed',
  'series_a',
  'series_b',
  'series_c',
  'series_d',
  'series_e',
  'series_f',
  'ipo',
];

/** Where a stage sits on the line, when it is a stage the line knows. */
function stageRank(value: string | null | undefined): number {
  const key = normalizeStage(value);
  if (!key) return -1;
  const index = STAGE_ORDER.indexOf(key);
  if (index >= 0) return index;
  // A stage the line does not name is still a stage, and it is not on the
  // line, so it cannot be ordered against one.
  return -1;
}

/**
 * Whether the stage of a company answers the stage a profile asks for.
 *
 * "exact" asks for that stage and no other. "or_later" also accepts every
 * stage after it, because a company that raised more money is still the
 * company the profile is looking for. The other way round is never true: a
 * company that raised less is not a company at Series A.
 */
function stageMatches(
  observed: string | null | undefined,
  expected: string | null | undefined,
  mode: 'exact' | 'or_later' = 'or_later',
): boolean {
  const left = normalizeStage(observed);
  const right = normalizeStage(expected);
  if (!left || !right) return false;
  if (left === right) return true;
  if (mode === 'exact') return false;
  const observedRank = stageRank(observed);
  const expectedRank = stageRank(expected);
  if (observedRank < 0 || expectedRank < 0) return false;
  return observedRank >= expectedRank;
}

/**
 * The business models a profile can ask for and the words that stand for them.
 *
 * A profile says "B2B SaaS" and almost no company writes those two words in
 * its own description, so the words that mean the same thing are read
 * instead: a company that calls itself SaaS, or that sells a subscription,
 * or that earns recurring revenue, is the kind of company the profile asks
 * for.
 */
const BUSINESS_MODEL_FAMILIES: Record<string, string[]> = {
  'b2b saas': ['b2b saas', 'saas', 'software as a service', 'subscription', 'subscription-based', 'recurring revenue', 'recurring', 'cloud'],
  saas: ['saas', 'software as a service', 'subscription', 'subscription-based', 'recurring', 'cloud'],
  subscription: ['subscription', 'subscription-based', 'recurring', 'recurring revenue', 'saas'],
  recurring: ['recurring', 'recurring revenue', 'subscription', 'saas'],
  'software as a service': ['software as a service', 'saas', 'subscription', 'recurring', 'cloud'],
};

/** The words that stand for the business model a profile asks for. */
export function businessModelTerms(expected: string): string[] {
  const key = expected.trim().toLowerCase();
  const family = BUSINESS_MODEL_FAMILIES[key];
  if (family) return family;
  const words = key.split(/[^a-z0-9]+/).filter((word) => word.length > 2);
  return words.length ? words : [key];
}

/**
 * The signal types that mean the same thing to a profile.
 *
 * A signal that says a company is hiring is the same claim as a signal that
 * says the team is growing, so both answer the same question.
 */
const SIGNAL_TYPE_ALIASES: Record<string, string[]> = {
  expanding_teams: ['expanding_teams', 'hiring_expansion'],
  hiring_expansion: ['hiring_expansion', 'expanding_teams'],
};

/** Whether a signal of this type answers what the profile asks for. */
export function signalTypeMatches(wanted: string, observed: string): boolean {
  if (wanted.toLowerCase() === observed.toLowerCase()) return true;
  return (SIGNAL_TYPE_ALIASES[wanted.toLowerCase()] ?? []).some((alias) => alias.toLowerCase() === observed.toLowerCase());
}

function containsTerm(text: string | null | undefined, terms: string[]): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const term of terms) {
    const needle = term.toLowerCase().trim();
    if (needle && lower.includes(needle)) return term;
  }
  return null;
}

/** The text of a company that a keyword or a business model can be read in. */
function companyText(company: CompanyRow): string {
  return [company.name, company.industry, company.subIndustry, company.description, company.products, company.targetCustomers]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The text that describes what the company does.
 *
 * A name and an industry say little about a company, so the text criteria are
 * only judged when the company says something about itself.
 */
function descriptiveText(company: CompanyRow): string {
  return [company.description, company.products, company.targetCustomers].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * The text a business model is read in.
 *
 * The industry below the main one is part of it, because a source that names
 * a company a SaaS company has said what the business model is.
 */
function businessModelText(company: CompanyRow): string {
  return [company.description, company.products, company.targetCustomers, company.subIndustry]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function verdict(
  key: string,
  label: string,
  scope: CriterionScope,
  status: CriterionStatus,
  reason: string,
  weight: number,
  observed: string | null,
  expected: string | null,
  exclusion = false,
): CriterionVerdict {
  return { key, label, scope, status, reason, weight, observed, expected, exclusion };
}

/** The weight of a criterion, from the profile when it has one. */
function weightOf(weights: Record<string, number>, key: string, fallback = DEFAULT_CRITERION_WEIGHT): number {
  const value = weights[key];
  return typeof value === 'number' && value > 0 ? value : fallback;
}

/**
 * The decision-maker type of a person, read from the seniority that was
 * measured. The profile asks for types such as "economic_buyer" or "champion".
 */
export function decisionMakerTypeFor(contact: ContactRow | null | undefined): string | null {
  if (!contact) return null;
  const seniority = contact.seniority ?? '';
  if (seniority === 'founder' || seniority === 'c_suite') return 'economic_buyer';
  if (seniority === 'vp' || seniority === 'director') return 'champion';
  if (seniority === 'manager') return 'influencer';
  if (seniority) return 'user';
  // No seniority was measured, so the title is read instead.
  const title = (contact.jobTitle ?? '').toLowerCase();
  if (!title) return null;
  if (/\b(founder|co-?founder|ceo|chief|president)\b/.test(title)) return 'economic_buyer';
  if (/\b(vp|vice president|head|director)\b/.test(title)) return 'champion';
  if (/\b(manager|lead)\b/.test(title)) return 'influencer';
  return 'user';
}

/**
 * Every criterion of the profile that is about the company.
 *
 * Exclusions come first, because a company that is excluded does not need to
 * be scored against the other rules.
 */
export function companyCriteria(
  company: CompanyRow,
  icp: IcpRow,
  weights: Record<string, number>,
  signals?: CompanySignals | null,
): CriterionVerdict[] {
  const out: CriterionVerdict[] = [];
  const negativeTypes = signals?.negativeTypes ?? [];
  const careersChecked = signals?.careersChecked ?? false;
  const haystack = [company.industry, company.subIndustry, company.description, company.name].filter(Boolean).join(' ').toLowerCase();

  // ---- Exclusions -------------------------------------------------------
  for (const [key, label, terms] of [
    ['excludedIndustries', 'Excluded industries', icp.excludedIndustries],
    ['excludedCompanyTypes', 'Excluded company types', icp.excludedCompanyTypes],
  ] as const) {
    const list = (terms ?? []) as string[];
    if (!list.length) continue;
    const hit = list.find((term) => {
      const needle = term.toLowerCase().trim();
      return needle ? haystack.includes(needle) : false;
    });
    out.push(
      verdict(
        key,
        label,
        'company',
        hit ? 'fail' : 'pass',
        hit ? 'the company matches the excluded rule "' + hit + '"' : 'the company matches no excluded rule',
        weightOf(weights, key),
        hit ?? null,
        list.join(', '),
        true,
      ),
    );
  }

  // ---- Industry ---------------------------------------------------------
  if (icp.industry) {
    const match = Math.max(listMatch([icp.industry], company.industry), 0.85 * listMatch([icp.subIndustry ?? ''], company.subIndustry));
    if (!company.industry && !company.subIndustry) {
      out.push(verdict('industry', 'Industry match', 'company', 'unknown', 'the industry of the company is unknown', weightOf(weights, 'industry'), null, icp.industry));
    } else {
      out.push(
        verdict(
          'industry',
          'Industry match',
          'company',
          match > 0 ? 'pass' : 'fail',
          match > 0 ? 'the industry ' + (company.industry ?? company.subIndustry) + ' matches ' + icp.industry : 'the industry ' + (company.industry ?? 'is unknown') + ' does not match ' + icp.industry,
          weightOf(weights, 'industry'),
          company.industry ?? company.subIndustry ?? null,
          icp.industry,
        ),
      );
    }
  }

  // ---- Company size -----------------------------------------------------
  if (icp.employeeMin !== null || icp.employeeMax !== null) {
    const min = icp.employeeMin ?? 0;
    const max = icp.employeeMax ?? Number.MAX_SAFE_INTEGER;
    if (company.employeeCount === null || company.employeeCount === undefined) {
      out.push(
        verdict(
          'companySize',
          'Company size match',
          'company',
          'unknown',
          'the employee count of the company is unknown, so the range ' + min + '-' + max + ' cannot be checked',
          weightOf(weights, 'companySize'),
          null,
          min + '-' + max,
        ),
      );
    } else {
      const inside = company.employeeCount >= min && company.employeeCount <= max;
      out.push(
        verdict(
          'companySize',
          'Company size match',
          'company',
          inside ? 'pass' : 'fail',
          inside
            ? company.employeeCount + ' employees is within ' + min + '-' + max
            : company.employeeCount + ' employees is outside ' + min + '-' + max,
          weightOf(weights, 'companySize'),
          String(company.employeeCount),
          min + '-' + max,
        ),
      );
    }
  }

  // ---- Geography --------------------------------------------------------
  if (icp.country || icp.state || icp.city) {
    const expected = [icp.country, icp.state, icp.city].filter(Boolean).join(', ');
    if (!company.country) {
      out.push(verdict('geography', 'Geography match', 'company', 'unknown', 'the country of the company is unknown', weightOf(weights, 'geography'), null, expected));
    } else {
      const countryOk = !icp.country || normalizeCountry(company.country) === normalizeCountry(icp.country);
      const stateOk = !icp.state || !company.state || company.state.toLowerCase().includes(icp.state.toLowerCase());
      const cityOk = !icp.city || !company.city || company.city.toLowerCase().includes(icp.city.toLowerCase());
      const ok = countryOk && stateOk && cityOk;
      out.push(
        verdict(
          'geography',
          'Geography match',
          'company',
          ok ? 'pass' : 'fail',
          ok
            ? 'the company is based in ' + [company.city, company.state, company.country].filter(Boolean).join(', ')
            : 'the company is based in ' + [company.city, company.state, company.country].filter(Boolean).join(', ') + ', the profile asks for ' + expected,
          weightOf(weights, 'geography'),
          [company.city, company.state, company.country].filter(Boolean).join(', '),
          expected,
        ),
      );
    }
  }

  // ---- Revenue ----------------------------------------------------------
  if (icp.revenueMin !== null || icp.revenueMax !== null) {
    const min = icp.revenueMin ?? 0;
    const max = icp.revenueMax ?? Number.MAX_SAFE_INTEGER;
    if (company.revenueEstimate === null || company.revenueEstimate === undefined) {
      out.push(
        verdict(
          'revenue',
          'Revenue match',
          'company',
          'unknown',
          'no revenue is known for the company, so the range ' + min + '-' + max + ' cannot be checked',
          weightOf(weights, 'revenue'),
          null,
          min + '-' + max,
        ),
      );
    } else {
      const ok = company.revenueEstimate >= min && company.revenueEstimate <= max;
      out.push(
        verdict(
          'revenue',
          'Revenue match',
          'company',
          ok ? 'pass' : 'fail',
          'the estimated revenue ' + company.revenueEstimate + (ok ? ' is within ' : ' is outside ') + min + '-' + max,
          weightOf(weights, 'revenue'),
          String(company.revenueEstimate),
          min + '-' + max,
        ),
      );
    }
  }

  // ---- Technology -------------------------------------------------------
  const icpTech = icp.technologies ?? [];
  if (icpTech.length) {
    const detected = (company.technologies ?? []) as string[];
    if (!detected.length) {
      out.push(
        verdict('technology', 'Technology match', 'company', 'unknown', 'no technology was detected for the company, so the target stack cannot be checked', weightOf(weights, 'technology'), null, icpTech.join(', ')),
      );
    } else {
      const hits = icpTech.filter((tech) => detected.some((found) => found.toLowerCase() === tech.toLowerCase()));
      out.push(
        verdict(
          'technology',
          'Technology match',
          'company',
          hits.length ? 'pass' : 'fail',
          hits.length
            ? hits.length + ' of ' + icpTech.length + ' target technologies detected (' + hits.join(', ') + ')'
            : 'none of the target technologies were detected (' + icpTech.join(', ') + ')',
          weightOf(weights, 'technology'),
          detected.slice(0, 12).join(', '),
          icpTech.join(', '),
        ),
      );
    }
  }

  // ---- Keywords ---------------------------------------------------------
  const icpKeywords = icp.keywords ?? [];
  if (icpKeywords.length) {
    const text = companyText(company);
    if (!descriptiveText(company)) {
      out.push(verdict('keywords', 'Keywords match', 'company', 'unknown', 'the company says nothing about itself, so the keywords cannot be checked', weightOf(weights, 'keywords'), null, icpKeywords.join(', ')));
    } else {
      const hit = containsTerm(text, icpKeywords);
      out.push(
        verdict(
          'keywords',
          'Keywords match',
          'company',
          hit ? 'pass' : 'unknown',
          hit
            ? 'the company text mentions "' + hit + '"'
            : 'the company does not mention ' +
              icpKeywords.join(', ') +
              ' in its own words, which is not proof that it does not sell them',
          weightOf(weights, 'keywords'),
          text.slice(0, 240),
          icpKeywords.join(', '),
        ),
      );
    }
  }

  // ---- Funding stage ----------------------------------------------------
  if (icp.fundingStage) {
    if (!company.fundingStage) {
      out.push(
        verdict(
          'fundingStage',
          'Funding stage match',
          'company',
          'unknown',
          'no source has recorded a funding stage for the company, so "' + icp.fundingStage + '" cannot be checked',
          weightOf(weights, 'fundingStage'),
          null,
          icp.fundingStage,
        ),
      );
    } else {
      const stageMode = icp.fundingStageMode === 'exact' ? 'exact' : 'or_later';
      const ok = stageMatches(company.fundingStage, icp.fundingStage, stageMode);
      const wanted = stageMode === 'exact' ? icp.fundingStage : icp.fundingStage + ' or later';
      out.push(
        verdict(
          'fundingStage',
          'Funding stage match',
          'company',
          ok ? 'pass' : 'fail',
          'the company is at ' + company.fundingStage + (ok ? ', which matches ' : ', which does not match ') + wanted,
          weightOf(weights, 'fundingStage'),
          company.fundingStage,
          icp.fundingStage,
        ),
      );
    }
  }

  // ---- Company stage ----------------------------------------------------
  if (icp.companyStage) {
    const observed = company.companyStatus ?? company.sizeBucket ?? null;
    if (!observed) {
      out.push(
        verdict(
          'companyStage',
          'Company stage match',
          'company',
          'unknown',
          'no source has recorded a stage for the company, so "' + icp.companyStage + '" cannot be checked',
          weightOf(weights, 'companyStage'),
          null,
          icp.companyStage,
        ),
      );
    } else {
      const ok = observed.toLowerCase().includes(icp.companyStage.toLowerCase());
      out.push(
        verdict(
          'companyStage',
          'Company stage match',
          'company',
          ok ? 'pass' : 'fail',
          'the company is at ' + observed + (ok ? ', which matches ' : ', which does not match ') + icp.companyStage,
          weightOf(weights, 'companyStage'),
          observed,
          icp.companyStage,
        ),
      );
    }
  }

  // ---- Business model ---------------------------------------------------
  if (icp.businessModel) {
    if (SAAS_BUSINESS_MODEL.test(icp.businessModel)) {
      // The profile asks for a business model of software as a service, so
      // the classifier that says which companies sell it is the judge. A
      // company that sells software but never says how it charges is not a
      // failure, it is a company nobody looked at.
      const classification = classifySaaS(company);
      const status: CriterionStatus =
        classification.confidence === 'confirmed' || classification.confidence === 'likely'
          ? 'pass'
          : classification.confidence === 'needs_review'
            ? 'unknown'
            : 'fail';
      out.push(
        verdict('businessModel', 'Business model match', 'company', status, classification.reason, weightOf(weights, 'businessModel'), classification.evidence.join(', ') || null, icp.businessModel),
      );
    } else {
      // The business model is described, not named, so the words of the
      // company are what is read. A company that sells a subscription is the
      // kind of company a profile calls a subscription business, even when it
      // never writes those words itself.
      const text = businessModelText(company);
      if (!text) {
        out.push(verdict('businessModel', 'Business model match', 'company', 'unknown', 'the company has no description, so the business model cannot be checked', weightOf(weights, 'businessModel'), null, icp.businessModel));
      } else {
        const terms = businessModelTerms(icp.businessModel);
        const hit = containsTerm(text, terms);
        out.push(
          verdict(
            'businessModel',
            'Business model match',
            'company',
            hit ? 'pass' : 'fail',
            hit
              ? 'the company text mentions "' + hit + '", which is the business model the profile asks for'
              : 'the company text mentions none of ' + terms.join(', '),
            weightOf(weights, 'businessModel'),
            text.slice(0, 240),
            icp.businessModel,
          ),
        );
      }
    }
  }

  // ---- Buying signals the profile asks for ------------------------------
  const wantedSignals = icp.buyingSignals ?? [];
  if (wantedSignals.length) {
    const types = signals?.types ?? [];
    if (!types.length) {
      out.push(
        verdict(
          'buyingSignal',
          'Buying signals match',
          'company',
          'unknown',
          'no buying signal has been detected for the company, so ' + wantedSignals.join(', ') + ' cannot be checked',
          weightOf(weights, 'buyingSignal'),
          null,
          wantedSignals.join(', '),
        ),
      );
    } else {
      const hit = types.find((type) => wantedSignals.some((wanted) => signalTypeMatches(wanted, type)));
      out.push(
        verdict(
          'buyingSignal',
          'Buying signals match',
          'company',
          hit ? 'pass' : 'fail',
          hit
            ? 'the company has the buying signal "' + hit + '"'
            : 'the company has the signals ' + types.join(', ') + ', none of which the profile asks for',
          weightOf(weights, 'buyingSignal'),
          types.join(', '),
          wantedSignals.join(', '),
        ),
      );
    }
  }

  // ---- Negative signals -------------------------------------------------
  // A company that no longer shows a careers page is not hiring now, and that
  // is evidence, not a guess. A company without a careers page has nothing to
  // check, so the criterion does not apply to it.
  if (!company.careersUrl) {
    // nothing to check
  } else if (negativeTypes.length) {
    out.push(
      verdict(
        'negativeSignal',
        'No negative signal',
        'company',
        'fail',
        'the company has the negative signal "' + negativeTypes.join(', ') + '", so it may have stopped hiring',
        weightOf(weights, 'negativeSignal'),
        negativeTypes.join(', '),
        'no negative signal',
      ),
    );
  } else if (careersChecked) {
    out.push(
      verdict(
        'negativeSignal',
        'No negative signal',
        'company',
        'pass',
        'the careers page of the company was checked and is still there',
        weightOf(weights, 'negativeSignal'),
        'the careers page is still there',
        'no negative signal',
      ),
    );
  } else {
    out.push(
      verdict(
        'negativeSignal',
        'No negative signal',
        'company',
        'unknown',
        'the careers page of the company has never been checked, so it is not known whether the company still hires',
        weightOf(weights, 'negativeSignal'),
        null,
        'no negative signal',
      ),
    );
  }

  return out;
}

/**
 * The ISO-3166 code of a place, when the place names a country.
 *
 * "United States", "USA" and "US" are one country and are read as one.
 * A city is not a country and never gets a code.
 */
function countryCodeOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const byName = countryCodeFromName(trimmed);
  if (byName) return byName;
  // A two letter code is a country, a longer string is a place that is not one.
  if (trimmed.length !== 2) return null;
  const asCode = countryNameFromCode(trimmed);
  return asCode && asCode.toLowerCase() !== trimmed.toLowerCase() ? asCode.toLowerCase() : null;
}

/**
 * Where the contact is, as far as the data says.
 *
 * A profile asks for a place, and a place can be a country, a state or a
 * city. The data of a contact is a free text place, the data of the company
 * is a country, a state and a city.
 *
 * A city never proves a country, but a contact in "San Francisco" is in the
 * United States: when the profile asks for a country, the country of the
 * company is the answer. Reading "San Francisco" as the place and asking
 * whether it contains "United States" failed every contact of a company in
 * the country, which is how a real account was thrown away by a string.
 */
function contactLocationVerdict(
  expected: string,
  contact: ContactRow | null | undefined,
  company: CompanyRow,
): { status: CriterionStatus; observed: string | null; reason: string } {
  const wanted = expected.trim();
  const contactPlace = (contact?.location ?? '').trim();
  const country = (company.country ?? '').trim();
  const state = (company.state ?? '').trim();
  const city = (company.city ?? '').trim();
  const places = [contactPlace, country, state, city].filter((place) => place.length > 0);

  if (!wanted || !places.length) {
    return { status: 'unknown', observed: null, reason: 'the location of the contact is unknown' };
  }

  // The words of the place itself, so "San Francisco, United States" answers
  // a question about the United States.
  for (const place of places) {
    if (place.toLowerCase().includes(wanted.toLowerCase())) {
      return { status: 'pass', observed: place, reason: 'the contact is in ' + place };
    }
  }

  const wantedCode = countryCodeOf(wanted);
  if (wantedCode) {
    for (const place of places) {
      if (countryCodeOf(place) === wantedCode) {
        return { status: 'pass', observed: place, reason: 'the contact is in ' + place };
      }
    }
    // The profile asks for a country and the country of the company is the
    // answer. When it is not known, the place of the contact cannot decide it.
    const known = places.find((place) => countryCodeOf(place) !== null);
    if (!known) {
      return {
        status: 'unknown',
        observed: contactPlace || city || state || country,
        reason: 'the country of the contact is unknown, so "' + wanted + '" cannot be checked',
      };
    }
    return { status: 'fail', observed: known, reason: 'the contact is in ' + known + ', the profile asks for ' + wanted };
  }

  const observed = contactPlace || city || state || country;
  return { status: 'fail', observed, reason: 'the contact is in ' + observed + ', the profile asks for ' + wanted };
}

/** Every criterion of the profile that is about one person. */
export function contactCriteria(
  contact: ContactRow | null | undefined,
  company: CompanyRow,
  icp: IcpRow,
  weights: Record<string, number>,
): CriterionVerdict[] {
  const out: CriterionVerdict[] = [];
  if (!contact) return out;
  const title = contact.jobTitle ?? '';

  // ---- Excluded job titles ----------------------------------------------
  const excludedTitles = icp.excludedJobTitles ?? [];
  if (excludedTitles.length) {
    const hit = excludedTitles.find((excluded) => excluded.toLowerCase().trim() && title.toLowerCase().includes(excluded.toLowerCase().trim()));
    out.push(
      verdict(
        'excludedJobTitles',
        'Excluded job titles',
        'contact',
        hit ? 'fail' : 'pass',
        hit ? 'the title "' + title + '" matches the excluded title "' + hit + '"' : 'the title is not an excluded title',
        weightOf(weights, 'excludedJobTitles'),
        title || null,
        excludedTitles.join(', '),
        true,
      ),
    );
  }

  // ---- Target roles -----------------------------------------------------
  const targets = icp.targetJobTitles ?? [];
  if (targets.length) {
    const read = readJobTitle(title);
    if (!title || !title.trim()) {
      out.push(verdict('decisionMakerRole', 'Target role', 'contact', 'unknown', 'the job title of the contact is unknown', weightOf(weights, 'decisionMakerRole'), null, targets.join(', ')));
    } else if (!read.readable) {
      // The text of a team page runs into the text around it, so a title
      // like "Co-FounderA former U.S" names no role and decides nothing.
      out.push(
        verdict(
          'decisionMakerRole',
          'Target role',
          'contact',
          'unknown',
          'the title "' + title + '" does not name a role, so the target roles cannot be checked',
          weightOf(weights, 'decisionMakerRole'),
          title,
          targets.join(', '),
        ),
      );
    } else {
      const match = jobTitleMatches(targets, title);
      out.push(
        verdict(
          'decisionMakerRole',
          'Target role',
          'contact',
          match ? 'pass' : 'fail',
          match
            ? 'the title "' + title + '" is one of the target roles'
            : 'the title "' + title + '" is not one of ' + targets.join(', '),
          weightOf(weights, 'decisionMakerRole'),
          title,
          targets.join(', '),
        ),
      );
    }
  }

  // ---- Seniority --------------------------------------------------------
  const levels = icp.seniorityLevels ?? [];
  if (levels.length) {
    if (!contact.seniority) {
      out.push(verdict('seniority', 'Seniority level', 'contact', 'unknown', 'the seniority of the contact is unknown', weightOf(weights, 'seniority'), null, levels.join(', ')));
    } else {
      const ok = levels.some((level) => level.toLowerCase() === contact.seniority!.toLowerCase());
      out.push(
        verdict(
          'seniority',
          'Seniority level',
          'contact',
          ok ? 'pass' : 'fail',
          ok ? 'the contact is a ' + contact.seniority : 'the contact is a ' + contact.seniority + ', the profile asks for ' + levels.join(', '),
          weightOf(weights, 'seniority'),
          contact.seniority,
          levels.join(', '),
        ),
      );
    }
  }

  // ---- Departments ------------------------------------------------------
  const departments = icp.departments ?? [];
  if (departments.length) {
    if (!contact.department) {
      out.push(verdict('department', 'Department', 'contact', 'unknown', 'the department of the contact is unknown', weightOf(weights, 'department'), null, departments.join(', ')));
    } else {
      const ok = departments.some((department) => department.toLowerCase() === contact.department!.toLowerCase());
      out.push(
        verdict(
          'department',
          'Department',
          'contact',
          ok ? 'pass' : 'fail',
          ok ? 'the contact is in ' + contact.department : 'the contact is in ' + contact.department + ', the profile asks for ' + departments.join(', '),
          weightOf(weights, 'department'),
          contact.department,
          departments.join(', '),
        ),
      );
    }
  }

  // ---- Decision-maker type ----------------------------------------------
  const types = icp.decisionMakerTypes ?? [];
  if (types.length) {
    const derived = decisionMakerTypeFor(contact);
    if (!derived) {
      out.push(verdict('decisionMakerType', 'Decision-maker type', 'contact', 'unknown', 'the title of the contact is unknown, so the decision-maker type cannot be read', weightOf(weights, 'decisionMakerType'), null, types.join(', ')));
    } else {
      const ok = types.some((type) => type.toLowerCase() === derived.toLowerCase());
      out.push(
        verdict(
          'decisionMakerType',
          'Decision-maker type',
          'contact',
          ok ? 'pass' : 'fail',
          ok ? 'the contact is a ' + derived : 'the contact is a ' + derived + ', the profile asks for ' + types.join(', '),
          weightOf(weights, 'decisionMakerType'),
          derived,
          types.join(', '),
        ),
      );
    }
  }

  // ---- Contact location --------------------------------------------------
  if (icp.contactLocation) {
    const located = contactLocationVerdict(icp.contactLocation, contact, company);
    out.push(
      verdict(
        'contactLocation',
        'Contact location',
        'contact',
        located.status,
        located.reason,
        weightOf(weights, 'contactLocation'),
        located.observed,
        icp.contactLocation,
      ),
    );
  }

  return out;
}

/**
 * Judge one company against the profile.
 *
 * The contact is optional: a company can be judged without a person, and the
 * contact criteria are then reported as unknown.
 */
export function evaluateCompany(
  company: CompanyRow,
  icp: IcpRow,
  contact?: ContactRow | null,
  signals?: CompanySignals | null,
  weights?: Record<string, number>,
): CompanyEvaluation {
  const merged = { ...defaultWeights(), ...(icp.weights ?? {}), ...(weights ?? {}) } as Record<string, number>;
  const criteria = [
    ...companyCriteria(company, icp, merged, signals),
    ...contactCriteria(contact, company, icp, merged),
  ];

  const passed = criteria.filter((c) => c.status === 'pass').length;
  const failed = criteria.filter((c) => c.status === 'fail').length;
  const unknown = criteria.filter((c) => c.status === 'unknown').length;
  const notConfigured = criteria.filter((c) => c.status === 'not_configured').length;
  const judged = criteria.filter((c) => c.status === 'pass' || c.status === 'fail').length;

  // The score is the share of the weight that passed. A criterion that could
  // not be judged earns nothing, so a company with missing data never
  // outranks a company that was measured. The verdict says which case it is.
  const possible = criteria.filter((c) => c.status === 'pass' || c.status === 'fail' || c.status === 'unknown').reduce((total, c) => total + c.weight, 0);
  const earned = criteria.filter((c) => c.status === 'pass').reduce((total, c) => total + c.weight, 0);
  const score = possible > 0 ? Math.round((earned / possible) * 100) : 0;

  const exclusion = criteria.find((c) => c.exclusion && c.status === 'fail') ?? null;

  // How a company is matched.
  //
  // "strict" asks every criterion of the profile to pass, so one missing
  // fact keeps the company out. "scored" asks that no criterion failed and
  // that the company earned enough of the weight: a company that matches
  // everything that is known about it is a match, and the companies that
  // miss a criterion are still out.
  const mode = icp.matchMode === 'strict' ? 'strict' : 'scored';
  const threshold = typeof icp.matchThreshold === 'number' && icp.matchThreshold > 0 ? icp.matchThreshold : 70;

  let verdict: EvaluationVerdict;
  if (exclusion || failed > 0) {
    // A rule the company breaks, or a criterion it fails, keeps it out.
    verdict = 'no_match';
  } else if (mode === 'strict') {
    verdict = unknown > 0 ? 'needs_more_data' : 'match';
  } else if (possible === 0) {
    // The profile asks for nothing, so there is nothing to fail and nothing
    // to earn: the company matches.
    verdict = 'match';
  } else {
    // The company failed nothing. It is a match when it earned enough of the
    // weight, and it needs more data when the missing facts are what is
    // holding it below the line.
    verdict = score >= threshold ? 'match' : unknown > 0 ? 'needs_more_data' : 'no_match';
  }

  return {
    icpId: icp.id,
    companyId: company.id,
    contactId: contact?.id ?? null,
    verdict,
    score,
    criteria,
    passed,
    failed,
    unknown,
    notConfigured,
    judged,
    excludedReason: exclusion ? exclusion.reason : null,
    evaluatedAt: new Date().toISOString(),
  };
}

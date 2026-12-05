/**
 * Job titles.
 *
 * A profile asks for "CEO" and the team page of a company says "Chief
 * Executive Officer". Those are the same role, and reading them as two
 * different ones kept real accounts out of the list. A title is read as a
 * set of words, so "VP of Sales and Marketing" answers to "VP of Sales" and
 * "Vice President of Sales" answers to "VP of Sales" as well.
 *
 * A title is read as a rank and a function. A title that names the rank only,
 * such as "VP", answers to any target with that rank, because the function is
 * not written down. A title that names a function, such as "VP Marketing",
 * answers to a target only when the function is the same one.
 *
 * A title that says too little is not a role. "Officer" is a word of
 * "Chief Revenue Officer" and not a job of its own, so it answers to nothing.
 */

/** The words that carry no role. */
const FILLER = new Set(['of', 'and', 'the', 'for', 'at', 'in', 'to', 'plus', 'a', 'an']);

/**
 * The names the same role is written with.
 *
 * The longer name is replaced first, so "Senior Vice President" is one word
 * and not "Senior VP".
 */
const TITLE_ALIASES: Record<string, string> = {
  'senior vice president': 'svp',
  'executive vice president': 'evp',
  'chief executive officer': 'ceo',
  'chief operating officer': 'coo',
  'chief financial officer': 'cfo',
  'chief marketing officer': 'cmo',
  'chief revenue officer': 'cro',
  'chief technology officer': 'cto',
  'chief information officer': 'cio',
  'chief product officer': 'cpo',
  'chief security officer': 'ciso',
  'vice president': 'vp',
};

/** The rank of a person, the part that says how high the job is. */
const TITLE_RANKS = new Set([
  'ceo', 'cto', 'cfo', 'cmo', 'cro', 'coo', 'cpo', 'cio', 'ciso', 'vp', 'svp', 'evp',
  'president', 'founder', 'head', 'director', 'manager', 'general', 'partner',
  'principal', 'owner', 'lead', 'chief',
]);

/** The function of a person, the part that says what the job is about. */
const TITLE_FUNCTIONS = new Set([
  'sales', 'marketing', 'revenue', 'growth', 'operations', 'revops', 'product',
  'engineering', 'finance', 'people', 'customer', 'success', 'business',
  'development', 'data', 'design', 'brand', 'legal', 'security', 'strategy',
  'technology', 'information', 'experience', 'supply', 'chain', 'research',
  'content', 'communications', 'partnerships', 'accounts', 'account', 'support',
  'quality', 'procurement', 'tax', 'treasury', 'compliance', 'risk', 'hr',
]);

/** The words of a title, with the abbreviations written out. */
export function jobTitleWords(title: string | null | undefined): string[] {
  const normalized = normalizeJobTitle(title);
  if (!normalized) return [];
  return normalized.split(' ').filter((word) => word.length > 1 && !FILLER.has(word));
};

/** Lowercase a title and write every abbreviation the long way round. */
export function normalizeJobTitle(title: string | null | undefined): string {
  if (!title) return '';
  // The punctuation of a title is decoration: "VP, Sales" is "VP Sales".
  let text = title
    .toLowerCase()
    .replace(/[^0-9a-z\u00c0-\u024f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [long, short] of Object.entries(TITLE_ALIASES)) {
    text = text.replace(new RegExp('\\b' + long + '\\b', 'g'), short);
  }
  return text;
}

/** What can be read in a title. */
export interface JobTitle {
  /** The words of the title. */
  words: string[];
  /** The rank of the job, when the title names one. */
  rank: string | null;
  /** Whether the title names what the job is about. */
  hasFunction: boolean;
  /** Whether the title says enough to judge the person by it. */
  readable: boolean;
}

/**
 * Read a title.
 *
 * A title that names no rank and no function is not readable: the text of a
 * team page runs into the text around it ("Co-FounderA former U.S"), and a
 * title like that cannot decide anything.
 */
export function readJobTitle(title: string | null | undefined): JobTitle {
  const words = jobTitleWords(title);
  const rank = words.find((word) => TITLE_RANKS.has(word)) ?? null;
  const hasFunction = words.some((word) => TITLE_FUNCTIONS.has(word));
  return { words, rank, hasFunction, readable: Boolean(rank) };
}

/** The rank of a title, with the levels of vice president read as one. */
function rankFamily(rank: string | null): string | null {
  if (!rank) return null;
  if (rank === 'svp' || rank === 'evp') return 'vp';
  return rank;
}

/**
 * Does the title of a person answer to one of the titles a profile asks for?
 *
 * It answers when every word of the wanted title is in the title of the
 * person, so "Co-founder" answers to "Founder" and "VP of Sales and
 * Marketing" answers to "VP of Sales". It also answers when the title names
 * the rank and no function, because a "VP" may be the "VP of Sales" the
 * profile asks for.
 */
export function jobTitleMatches(targets: string[], title: string | null | undefined): string | null {
  const observed = readJobTitle(title);
  if (!observed.readable) return null;
  for (const target of targets) {
    const wanted = (target ?? '').trim();
    if (!wanted) continue;
    if (wanted.toLowerCase() === (title ?? '').trim().toLowerCase()) return target;
    const wantedWords = jobTitleWords(wanted);
    if (!wantedWords.length) continue;
    const covered = wantedWords.every((word) =>
      observed.words.some((own) => own === word || own.endsWith('-' + word)),
    );
    if (covered) return target;
    // The title of the person names the rank and no function, so it answers
    // to any target with that rank.
    if (!observed.hasFunction) {
      const wantedRank = readJobTitle(wanted).rank;
      if (wantedRank && rankFamily(wantedRank) === rankFamily(observed.rank)) return target;
    }
  }
  return null;
}

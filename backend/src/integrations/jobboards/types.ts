import type { DiscoveredCompany } from '../types.js';

/** The free boards this provider reads. */
export type JobBoardId = 'remoteok' | 'jobicy' | 'arbeitnow' | 'hn';

export interface JobPosting {
  board: JobBoardId;
  /** The source id the evidence is stored under. */
  source: string;
  companyName: string;
  role: string;
  url: string;
  publishedAt: string | null;
  location: string | null;
  /** The posting text without the markup. */
  text: string;
  /** Every link the posting carries. */
  links: string[];
}

export interface JobBoardCompany {
  name: string;
  postings: JobPosting[];
  /** The roles of the postings that are revenue facing. */
  revenueRoles: string[];
  domain: string | null;
  domainEvidence: string | null;
  /** The number of employees, when a source states it. */
  employeeCount: number | null;
  /** True when a posting is open to the United States, false when it is not, null when unknown. */
  usCompatible: boolean | null;
  /** The ICP keywords the posting text contains. */
  keywordHits: string[];
  source: string;
  sourceUrl: string | null;
}

/** A company that is hiring revenue-facing roles. */
export interface JobBoardHiringSignal {
  companyName: string;
  /** Every revenue-facing role, with the posting that proves it. */
  roles: { title: string; url: string; publishedAt: string | null }[];
  source: string;
}

export interface JobBoardStats {
  postings: number;
  companies: number;
  withDomain: number;
  revenueCompanies: number;
  boards: string[];
}

export interface JobBoardDiscoveryResult {
  companies: DiscoveredCompany[];
  hiringSignals: JobBoardHiringSignal[];
  stats: JobBoardStats;
}

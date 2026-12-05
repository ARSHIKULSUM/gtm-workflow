export interface IcpSearchCriteria {
  industry?: string | null;
  subIndustry?: string | null;
  country?: string | null;
  state?: string | null;
  city?: string | null;
  employeeMin?: number | null;
  employeeMax?: number | null;
  keywords?: string[];
  technologies?: string[];
  excludedIndustries?: string[];
  excludedCompanyTypes?: string[];
}

export interface DiscoveredCompany {
  name: string;
  website: string | null;
  domain: string | null;
  industry: string | null;
  subIndustry: string | null;
  description: string | null;
  headquarters: string | null;
  country: string | null;
  /** The city of the company, when the source names it. */
  city?: string | null;
  /** The state or region of the company, when the source names it. */
  state?: string | null;
  /** The stage of the company, when the source names it. */
  companyStatus?: string | null;
  /** A short note the source gave about the company. */
  notes?: string | null;
  employeeCount: number | null;
  linkedinUrl: string | null;
  source: string;
  sourceUrl: string | null;
  raw: Record<string, unknown>;
}

export interface DiscoveredPerson {
  fullName: string;
  jobTitle: string | null;
  department: string | null;
  seniority: string | null;
  email: string | null;
  phone: string | null;
  profileUrl: string | null;
  location: string | null;
  source: string;
  sourceUrl: string | null;
}

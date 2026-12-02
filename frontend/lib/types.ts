export interface IcpProfile {
  id: string;
  name: string;
  description: string | null;
  industry: string | null;
  subIndustry: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  employeeMin: number | null;
  employeeMax: number | null;
  revenueMin: number | null;
  revenueMax: number | null;
  companyStage: string | null;
  fundingStage: string | null;
  businessModel: string | null;
  technologies: string[];
  keywords: string[];
  excludedIndustries: string[];
  excludedCompanyTypes: string[];
  targetJobTitles: string[];
  seniorityLevels: string[];
  departments: string[];
  decisionMakerTypes: string[];
  contactLocation: string | null;
  excludedJobTitles: string[];
  buyingSignals: string[];
  weights: Record<string, number>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Company {
  id: string;
  name: string;
  website: string | null;
  domain: string | null;
  industry: string | null;
  subIndustry: string | null;
  description: string | null;
  headquarters: string | null;
  country: string | null;
  employeeCount: number | null;
  revenueEstimate: number | null;
  fundingStage: string | null;
  technologies: string[];
  linkedinUrl: string | null;
  careersUrl: string | null;
  companyStatus: string | null;
  discoverySource: string | null;
  firstDiscoveredAt: string;
  lastUpdatedAt: string;
  enrichmentStatus: string;
  confidence: number;
  qualification: { score: number; category: string; icpProfileId: string } | null;
}

export interface Contact {
  id: string;
  companyId: string | null;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  department: string | null;
  seniority: string | null;
  email: string | null;
  emailVerificationStatus: string | null;
  emailConfidence: number | null;
  phone: string | null;
  profileUrl: string | null;
  location: string | null;
  discoverySource: string | null;
  discoveredAt: string;
  lastUpdatedAt: string;
  enrichmentStatus: string;
  confidence: number;
  companyName: string | null;
  companyDomain: string | null;
  qualification: { score: number; category: string; reasoning: string; icpProfileId: string; aiStatus: string } | null;
}

export interface FieldEvidence {
  id: string;
  field: string;
  value: string | null;
  source: string;
  sourceUrl: string | null;
  method: string;
  retrievedAt: string;
  verificationStatus: string;
  confidence: number;
  lastVerifiedAt: string | null;
  isCurrent: boolean;
  conflictingWith: string | null;
  notes: string | null;
}

export interface EmailRecord {
  id: string;
  email: string;
  status: string;
  discoveryMethod: string | null;
  discoverySource: string | null;
  discoverySourceUrl: string | null;
  syntaxStatus: string | null;
  domainStatus: string | null;
  mxStatus: string | null;
  mailboxVerificationStatus: string | null;
  disposableStatus: string | null;
  roleBasedStatus: string | null;
  verificationProvider: string | null;
  verificationDate: string | null;
  confidence: number;
}

export interface PhoneRecord {
  id: string;
  phone: string;
  countryCode: string | null;
  phoneType: string;
  sourceUrl: string | null;
  verificationStatus: string;
  lastCheckedAt: string | null;
  contactName: string | null;
  notes: string | null;
}

export interface Job {
  id: string;
  type: string;
  status: string;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  completedAt: string | null;
}

export interface DashboardOverview {
  companiesDiscovered: number;
  contactsDiscovered: number;
  enrichedContacts: number;
  verifiedFields: number;
  unverifiedFields: number;
  qualifiedLeads: number;
  rejectedLeads: number;
  pendingReviews: number;
  emailsFound: number;
  emailsPredicted: number;
  conflicts: number;
  providerUsage: { provider: string; calls: number; failures: number }[];
}

export interface ApifyActorStatus {
  id: string;
  provider: string;
  actor: string;
  enabled: boolean;
  unit: 'places' | 'profiles';
  priceNote: string;
  note: string;
}

export interface ApifyBudgetState {
  limitUsd: number;
  spentUsd: number;
  reservedUsd: number;
  remainingUsd: number;
  totalRuns: number;
}

export interface ApifyStatus {
  configured: boolean;
  requiresKey: string;
  actors: ApifyActorStatus[];
  budget: ApifyBudgetState;
  platformCredit: { usedUsd: number; limitUsd: number; remainingUsd: number } | null;
  limits: {
    maxPlacesPerRun: number;
    maxProfilesPerRun: number;
    maxRunChargeUsd: number;
    budgetUsd: number;
  };
  note: string;
}

export interface ApifyRun {
  id: string;
  provider: string;
  actorId: string;
  purpose: string;
  status: string;
  unit: string;
  estimatedUnits: number;
  actualUnits: number | null;
  estimatedCostUsd: number;
  actualCostUsd: number | null;
  maxTotalChargeUsd: number | null;
  priceBasis: string | null;
  apifyRunId: string | null;
  datasetId: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ApifyEstimate {
  provider: string;
  actorId: string;
  unit: 'places' | 'profiles';
  units: number;
  unitPriceUsd: number;
  estimatedUsd: number;
  basis: string;
}

export interface ProductProfile {
  id: string;
  name: string;
  description: string | null;
  targetCustomer: string | null;
  useCases: string[];
  problemsSolved: string[];
  keyBenefits: string[];
  differentiators: string[];
  features: string[];
  caseStudies: string[];
  valueProposition: string | null;
  preferredCta: string | null;
  brandVoice: string | null;
  emailTone: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchSource {
  id: string;
  reportId: string;
  provider: string;
  sourceType: string;
  title: string | null;
  url: string;
  publishedAt: string | null;
  snippet: string | null;
  relevance: number;
  isPersonLevel: boolean;
  retrievedAt: string;
}

export interface BuyingSignal {
  id: string;
  companyId: string;
  contactId: string | null;
  reportId: string | null;
  signalType: string;
  title: string;
  description: string | null;
  evidence: string | null;
  sourceUrl: string | null;
  sourceTitle: string | null;
  publishedAt: string | null;
  discoveredAt: string;
  interpretation: string | null;
  relevanceScore: number;
  recencyScore: number;
  evidenceQuality: number;
  confidence: number;
  priorityScore: number;
  status: string;
  aiStatus: string | null;
  createdAt: string;
}

export interface ResearchReport {
  id: string;
  companyId: string;
  contactId: string | null;
  icpProfileId: string | null;
  status: string;
  companySummary: string | null;
  personSummary: string | null;
  outreachAngle: string | null;
  missingInformation: string[];
  sourcesCount: number;
  signalsCount: number;
  aiStatus: string | null;
  aiModel: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  providers: string[];
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface EmailDraft {
  id: string;
  contactId: string;
  companyId: string | null;
  icpProfileId: string | null;
  reportId: string | null;
  signalId: string | null;
  productProfileId: string | null;
  subject: string | null;
  body: string | null;
  personalizationAngle: string | null;
  supportingEvidence: string[];
  sourceUrls: string[];
  qualityScore: number;
  qualityChecks: string[];
  status: string;
  generator: string;
  aiStatus: string | null;
  model: string | null;
  reviewRequired: boolean;
  wordCount: number;
  isCurrent: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchedContact {
  contactId: string;
  name: string;
  jobTitle: string | null;
  companyName: string | null;
  reportId: string;
  createdAt: string;
  sources: number;
  signals: number;
  aiStatus: string | null;
}

export interface ResearchOverview {
  qualifiedAwaitingResearch: number;
  leadsResearched: number;
  signalsDetected: number;
  highPrioritySignals: number;
  researchFailures: number;
  freshReports7d: number;
  freshReports30d: number;
  averageResearchAgeDays: number | null;
  signalsByType: { type: string; count: number }[];
}

export interface OutreachOverview {
  totalDrafts: number;
  requiringReview: number;
  approved: number;
  rejected: number;
  withEvidencePersonalization: number;
  averageQualityScore: number | null;
  draftsByGenerator: { generator: string; count: number }[];
}

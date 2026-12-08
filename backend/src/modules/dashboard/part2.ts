import { and, desc, eq, isNull, ne, or } from 'drizzle-orm';
import { db, schema } from '../../database/client.js';
import { logger } from '../../utils/logger.js';

const log = logger.child('dashboard-part2');

/**
 * Part 2 dashboard metrics (section 23): research overview and outreach
 * dashboard. Every number is counted from the database.
 */
export function researchOverview(): {
  qualifiedAwaitingResearch: number;
  leadsResearched: number;
  signalsDetected: number;
  highPrioritySignals: number;
  researchFailures: number;
  freshReports7d: number;
  freshReports30d: number;
  averageResearchAgeDays: number | null;
  signalsByType: { type: string; count: number }[];
} {
  const qualified = db
    .select()
    .from(schema.contacts)
    .where(ne(schema.contacts.mergedIntoId, ''))
    .all()
    .filter((contact) => contact.email);

  const reports = db.select().from(schema.researchReports).all();
  const signals = db.select().from(schema.buyingSignals).all();

  const researchedContacts = new Set(reports.map((report) => report.contactId).filter(Boolean) as string[]);
  const qualifiedContacts = db
    .select()
    .from(schema.qualificationScores)
    .all()
    .filter((row) => row.category === 'qualified' && row.isCurrent);
  const qualifiedIds = new Set(qualifiedContacts.map((row) => row.contactId).filter(Boolean) as string[]);

  const awaiting = [...qualifiedIds].filter((id) => !researchedContacts.has(id)).length;

  const now = Date.now();
  const ages = reports
    .filter((report) => report.status === 'completed')
    .map((report) => (now - new Date(report.createdAt).getTime()) / (1000 * 60 * 60 * 24));
  const fresh7 = ages.filter((age) => age <= 7).length;
  const fresh30 = ages.filter((age) => age <= 30).length;

  const byType = new Map<string, number>();
  for (const signal of signals) {
    byType.set(signal.signalType, (byType.get(signal.signalType) ?? 0) + 1);
  }

  return {
    qualifiedAwaitingResearch: awaiting,
    leadsResearched: new Set(reports.map((report) => report.contactId).filter(Boolean)).size,
    signalsDetected: signals.length,
    highPrioritySignals: signals.filter((signal) => signal.priorityScore >= 70).length,
    researchFailures: reports.filter((report) => report.status === 'failed').length,
    freshReports7d: fresh7,
    freshReports30d: fresh30,
    averageResearchAgeDays: ages.length ? Math.round((ages.reduce((a, b) => a + b, 0) / ages.length) * 10) / 10 : null,
    signalsByType: [...byType.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
  };
}

export function outreachOverview(): {
  totalDrafts: number;
  requiringReview: number;
  approved: number;
  rejected: number;
  withEvidencePersonalization: number;
  averageQualityScore: number | null;
  draftsByGenerator: { generator: string; count: number }[];
} {
  // Only the current draft of a contact counts: a draft that was replaced
  // by a newer one is not part of the current state of the workspace.
  const drafts = db.select().from(schema.emailDrafts).all().filter((draft) => draft.isCurrent);
  const evidenceBacked = drafts.filter((draft) => {
    const urls = (draft.sourceUrls ?? []) as string[];
    const checks = (draft.qualityChecks ?? []) as string[];
    const personalizationPassed = checks.some((check) => check.startsWith('Contains an evidence-backed personalization point: pass'));
    const sourcedPassed = checks.some((check) => check.startsWith('Supporting information is sourced: pass'));
    return urls.length > 0 && personalizationPassed && sourcedPassed;
  });

  const byGenerator = new Map<string, number>();
  for (const draft of drafts) {
    byGenerator.set(draft.generator, (byGenerator.get(draft.generator) ?? 0) + 1);
  }

  const scores = drafts.map((draft) => draft.qualityScore);
  const average = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;

  return {
    totalDrafts: drafts.length,
    requiringReview: drafts.filter((draft) => draft.status === 'needs_review' || (draft.reviewRequired && draft.status !== 'approved')).length,
    approved: drafts.filter((draft) => draft.status === 'approved').length,
    rejected: drafts.filter((draft) => draft.status === 'rejected').length,
    withEvidencePersonalization: evidenceBacked.length,
    averageQualityScore: average,
    draftsByGenerator: [...byGenerator.entries()].map(([generator, count]) => ({ generator, count })),
  };
}

/** Qualified leads that still need a research run. */
/** A lead that already has a research report, so its detail page can be opened. */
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

/**
 * Recently researched leads.
 *
 * A lead that has been researched drops out of the awaiting list, so it needs
 * its own list, otherwise its report can only be reached by guessing the URL.
 */
export function recentlyResearchedContacts(limit = 50): ResearchedContact[] {
  const reports = db
    .select()
    .from(schema.researchReports)
    .where(eq(schema.researchReports.status, 'completed'))
    .orderBy(desc(schema.researchReports.createdAt))
    .all();
  const rows: ResearchedContact[] = [];
  const seen = new Set<string>();
  for (const report of reports) {
    if (!report.contactId || seen.has(report.contactId)) continue;
    const contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, report.contactId)).get();
    if (!contact) continue;
    seen.add(contact.id);
    const company = contact.companyId
      ? db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get()
      : undefined;
    rows.push({
      contactId: contact.id,
      name: contact.fullName,
      jobTitle: contact.jobTitle,
      companyName: company?.name ?? null,
      reportId: report.id,
      createdAt: report.createdAt,
      sources: report.sourcesCount,
      signals: report.signalsCount,
      aiStatus: report.aiStatus,
    });
    if (rows.length >= limit) break;
  }
  return rows;
}

export function contactsAwaitingResearch(): {
  contactId: string;
  name: string;
  jobTitle: string | null;
  companyName: string | null;
  score: number;
  email: string | null;
}[] {
  const overview = researchOverview();
  const scores = db
    .select()
    .from(schema.qualificationScores)
    .where(eq(schema.qualificationScores.category, 'qualified'))
    .all();
  const researched = new Set(
    db.select().from(schema.researchReports).all().map((report) => report.contactId).filter(Boolean) as string[],
  );
  const rows: {
    contactId: string;
    name: string;
    jobTitle: string | null;
    companyName: string | null;
    score: number;
    email: string | null;
  }[] = [];
  for (const score of scores) {
    if (!score.contactId || researched.has(score.contactId)) continue;
    const contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, score.contactId)).get();
    if (!contact) continue;
    const company = contact.companyId
      ? db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get()
      : undefined;
    rows.push({
      contactId: contact.id,
      name: contact.fullName,
      jobTitle: contact.jobTitle,
      companyName: company?.name ?? null,
      score: score.score,
      email: contact.email,
    });
  }
  log.debug('contacts awaiting research', { count: rows.length, overview: overview.qualifiedAwaitingResearch });
  return rows.sort((a, b) => b.score - a.score);
}

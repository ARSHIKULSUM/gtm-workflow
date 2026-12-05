import type { FastifyInstance } from 'fastify';
import { and, desc, eq, ne } from 'drizzle-orm';
import { db, schema, sqlite } from '../database/client.js';
import { persistenceStatus, storedSnapshotInfo, readSnapshotBytes } from '../database/persistence.js';
import { providerStatus, env } from '../config/env.js';
import { startup } from '../startup-state.js';
import { createIcp, deleteIcp, getIcp, listIcps, updateIcp, type IcpInput } from '../modules/icp/icp.service.js';
import { listFieldEvidence, recordFieldEvidence } from '../modules/verification/field-store.js';
import { getOverview } from '../modules/dashboard/dashboard.js';
import { exportCompanies, exportContacts } from '../modules/export/export.js';
import { qualifyContact } from '../modules/qualification/qualification.js';
import { enrichCompany, enrichContact } from '../modules/enrichment/enrichment.js';
import { apolloRateLimitResetsInMs, areApolloCreditsExhausted, isApolloAvailable, isApolloRateLimited } from '../integrations/apollo/apollo.js';
import { discoverCompanies } from '../modules/discovery/company-discovery.js';
import { classifySaaS } from '../modules/classification/saas.js';
import { evaluateProfile, coverageReport, evaluationsForCompany, evaluateAndStore } from '../modules/icp/evaluation.js';
import { detectNegativeSignals, companiesWithoutCareersPage } from '../modules/signals/negative.js';
import { recordCareersPageRoles } from '../modules/signals/careers.js';
import { discoverPeople } from '../modules/discovery/people-discovery.js';
import { countQueuedJobs, dedupeQueuedJobs, enqueueJob, listJobs, retryJob } from '../workers/queue.js';
import { countCachedPages, pruneHttpCache } from '../integrations/http/client.js';
import { tick } from '../workers/worker.js';
import { verifyEmail } from '../integrations/email-verification/verifier.js';
import { newId } from '../utils/ids.js';
import { isSuppressed } from '../modules/suppression/suppression.js';
import { findStaleEntities } from '../modules/verification/staleness.js';
import { getApifyStatus, listApifyRuns, getBudgetState, buildMapsSearchPlan, buildLinkedinCompanyPlan, buildLinkedinPeoplePlan } from '../integrations/apify/index.js';
import { toSearchCriteria } from '../modules/icp/icp.service.js';
import { createProduct, deleteProduct, getProduct, listProducts, updateProduct, type ProductInput } from '../modules/product/product.service.js';
import { listSignalsForContact, latestReportForContact, listSourcesForReport, researchContact } from '../modules/research/agent.js';
import { researchProviderStatus } from '../integrations/research/index.js';
import { agentReachHealth, agentReachStatus } from '../integrations/agent-reach/index.js';
import {
  contactsAwaitingResearch,
  outreachOverview,
  recentlyResearchedContacts,
  researchOverview,
} from '../modules/dashboard/part2.js';
import { approveDraft, exportApprovedDrafts, getDraft, listDrafts, rejectDraft, updateDraft } from '../modules/outreach/approvals.js';
import { generateDraft } from '../modules/outreach/generator.js';

/** A store that does not answer must not hold a request for ever. */
function withStoreTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the store did not answer in ' + ms + 'ms')), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'opengtm',
    ready: startup.ready,
    time: new Date().toISOString(),
    // Which commit this function runs. The frontend that proxies to it can be
    // on a different commit, so the backend reports its own.
    commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    // Which file the entrypoint loaded, and when this instance started.
    module: startup.module,
    startedAt: startup.startedAt ? new Date(startup.startedAt).toISOString() : null,
    // How long the start-up took, and where that time went.
    boot: { ...startup.timings, totalMs: startup.loadedInMs },
    // Whether the database survives a cold start, and when it was last stored.
    persistence: persistenceStatus(),
  }));

  app.get('/api/agent-reach/status', async () => ({
    ...agentReachStatus(),
    // The worker is asked how it is doing, so a missing worker is visible
    // without reading the logs of the deployment.
    worker: await agentReachHealth(),
  }));

  app.get('/api/providers/status', async () => ({
    providers: providerStatus,
    note: 'Optional providers stay disabled until a key is configured; the system works without them.',
  }));

  // ---------------------------------------------------------------- ICP
  app.get('/api/icps', async () => ({ icps: listIcps() }));

  app.post('/api/icps', async (request, reply) => {
    const body = request.body as IcpInput;
    if (!body || !body.name) {
      return reply.status(400).send({ error: 'name is required' });
    }
    const icp = createIcp(body);
    return reply.status(201).send({ icp });
  });

  app.get('/api/icps/:id', async (request, reply) => {
    const icp = getIcp((request.params as { id: string }).id);
    if (!icp) return reply.status(404).send({ error: 'ICP profile not found' });
    return { icp };
  });

  app.patch('/api/icps/:id', async (request, reply) => {
    const icp = updateIcp((request.params as { id: string }).id, (request.body ?? {}) as Partial<IcpInput>);
    if (!icp) return reply.status(404).send({ error: 'ICP profile not found' });
    return { icp };
  });

  app.delete('/api/icps/:id', async (request, reply) => {
    const ok = deleteIcp((request.params as { id: string }).id);
    if (!ok) return reply.status(404).send({ error: 'ICP profile not found' });
    return { deleted: true };
  });

  // Judge every company of the workspace against the profile.
  //
  // The report is the funnel of the profile: what every criterion removed, and
  // how many companies could not be judged because the data is missing.
  app.post('/api/icps/:id/evaluate', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    if (!getIcp(id)) return reply.status(404).send({ error: 'ICP profile not found' });
    return evaluateProfile(id);
  });

  // How much of the workspace can be judged at all.
  app.get('/api/icps/:id/coverage', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    if (!getIcp(id)) return reply.status(404).send({ error: 'ICP profile not found' });
    return coverageReport(id);
  });

  // ---------------------------------------------------------- Discovery
  app.post('/api/discovery/companies', async (request, reply) => {
    const body = request.body as { icpId?: string; count?: number; providers?: string[] };
    if (!body || !body.icpId) return reply.status(400).send({ error: 'icpId is required' });
    const job = enqueueJob(
      'DISCOVER_COMPANIES',
      { icpId: body.icpId, count: body.count ?? 20, providers: body.providers ?? [] },
      { priority: 1 },
    );
    return reply.status(202).send({ job });
  });

  app.post('/api/discovery/companies/run', async (request, reply) => {
    const body = request.body as { icpId?: string; count?: number; providers?: string[] };
    if (!body || !body.icpId) return reply.status(400).send({ error: 'icpId is required' });
    const report = await discoverCompanies({
      icpId: body.icpId,
      count: body.count ?? 10,
      providers: body.providers ?? [],
    });
    for (const companyId of report.companyIds) {
      enqueueJob('PIPELINE_COMPANY', { companyId, icpId: body.icpId }, { priority: 2, entityType: 'company', entityId: companyId });
    }
    return { report };
  });

  app.post('/api/discovery/people', async (request, reply) => {
    const body = request.body as { companyId?: string; icpId?: string; providers?: string[] };
    if (!body || !body.companyId) return reply.status(400).send({ error: 'companyId is required' });
    const report = await discoverPeople({
      companyId: body.companyId,
      icpId: body.icpId,
      providers: body.providers ?? [],
    });
    return { report };
  });

  // -------------------------------------------------------------- Apify
  app.get('/api/apify/status', async () => {
    const status = await getApifyStatus();
    return status;
  });

  app.get('/api/apify/runs', async (request) => {
    const query = request.query as { limit?: string };
    const limit = Number(query.limit ?? 20) || 20;
    return { runs: listApifyRuns(Math.min(100, Math.max(1, limit))), budget: getBudgetState() };
  });

  app.post('/api/apify/estimate', async (request, reply) => {
    const body = request.body as {
      provider?: string;
      icpId?: string;
      companyId?: string;
      count?: number;
    };
    if (!body || !body.provider) return reply.status(400).send({ error: 'provider is required' });

    const count = body.count ?? 20;
    try {
      if (body.provider === 'google_maps_apify') {
        if (!body.icpId) return reply.status(400).send({ error: 'icpId is required' });
        const icp = getIcp(body.icpId);
        if (!icp) return reply.status(404).send({ error: 'ICP profile not found' });
        const plan = buildMapsSearchPlan(toSearchCriteria(icp), count);
        return {
          estimate: plan.estimate,
          plan: { terms: plan.terms, locations: plan.locations, estimatedPlaces: plan.estimatedPlaces },
          budget: getBudgetState(),
        };
      }
      if (body.provider === 'linkedin_apify') {
        if (!body.icpId) return reply.status(400).send({ error: 'icpId is required' });
        const icp = getIcp(body.icpId);
        if (!icp) return reply.status(404).send({ error: 'ICP profile not found' });
        const plan = buildLinkedinCompanyPlan(toSearchCriteria(icp), count);
        return {
          estimate: plan.estimate,
          plan: { terms: plan.terms, units: plan.units },
          budget: getBudgetState(),
        };
      }
      if (body.provider === 'linkedin_apify_people') {
        if (!body.companyId) return reply.status(400).send({ error: 'companyId is required' });
        const company = db.select().from(schema.companies).where(eq(schema.companies.id, body.companyId)).get();
        if (!company) return reply.status(404).send({ error: 'Company not found' });
        const titles = body.icpId ? getIcp(body.icpId)?.targetJobTitles ?? [] : [];
        const plan = buildLinkedinPeoplePlan(
          {
            companyName: company.name,
            companyLinkedinUrl: company.linkedinUrl,
            targetTitles: titles.length ? titles : ['Founder', 'CEO'],
            location: company.country,
          },
          count,
        );
        return {
          estimate: plan.estimate,
          plan: { titles: plan.titles, units: plan.units },
          budget: getBudgetState(),
        };
      }
      return reply.status(400).send({ error: 'unknown provider: ' + body.provider });
    } catch (err) {
      return reply.status(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --------------------------------------------------------- Enrichment
  //
  // Enrich many companies with the providers that are configured. The run
  // stops before the function runs out of time and reports what is left, so
  // the caller can call it again until nothing is left.
  app.post('/api/enrichment/companies/run', async (request, reply) => {
    if (!isApolloAvailable()) {
      return reply.status(400).send({ error: 'APOLLO_API_KEY is not configured' });
    }
    const body = (request.body ?? {}) as {
      limit?: number;
      icpId?: string;
      force?: boolean;
      budgetMs?: number;
      only?: string[];
    };
    const limit = Math.max(1, Math.min(body.limit ?? 25, 200));
    // Every call ends with an upload of the whole snapshot to the store, so a
    // longer run means fewer uploads. The budget stays well inside the time
    // the function is allowed to run.
    const budgetMs = Math.max(5_000, Math.min(body.budgetMs ?? 40_000, 120_000));
    const deadlineAt = Date.now() + budgetMs;

    const icpId = body.icpId ?? listIcps().find((icp) => icp.isActive)?.id ?? null;
    const all = db.select().from(schema.companies).all().filter((company) => !company.mergedIntoId);
    const waiting = all.filter((company) => (body.force ? true : !company.apolloCheckedAt));
    const batch = waiting.slice(0, limit);

    const enriched: { id: string; name: string; fields: number }[] = [];
    const failed: { id: string; name: string; error: string }[] = [];
    let rateLimited = false;
    let creditsExhausted = false;
    for (const company of batch) {
      if (Date.now() > deadlineAt) break;
      // Apollo refuses the calls when the limit of the plan is spent, so the
      // run stops instead of asking against a closed door.
      if (isApolloRateLimited()) {
        rateLimited = true;
        break;
      }
      // The credits of the billing cycle are spent: every company would be
      // asked for nothing.
      if (areApolloCreditsExhausted()) {
        creditsExhausted = true;
        break;
      }
      try {
        const report = await enrichCompany(company.id, {
          icpId,
          deadlineAt,
          only: Array.isArray(body.only) ? body.only : null,
        });
        enriched.push({ id: company.id, name: company.name, fields: report.fieldsEnriched.length });
      } catch (error) {
        failed.push({
          id: company.id,
          name: company.name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // The count is read again, so it says what is left after this run.
    const remaining = db
      .select()
      .from(schema.companies)
      .all()
      .filter((company) => !company.mergedIntoId && !company.apolloCheckedAt).length;
    return {
      enriched,
      failed,
      remaining,
      processed: enriched.length + failed.length,
      budgetExhausted: Date.now() > deadlineAt,
      rateLimited,
      creditsExhausted,
      apolloResetsInMs: apolloRateLimitResetsInMs(),
      icpId,
    };
  });

  app.post('/api/enrichment/companies/:id', async (request, reply) => {
    const report = await enrichCompany((request.params as { id: string }).id);
    return { report };
  });

  app.post('/api/enrichment/contacts/:id', async (request, reply) => {
    const report = await enrichContact((request.params as { id: string }).id);
    return { report };
  });

  app.post('/api/verification/email', async (request, reply) => {
    const body = request.body as { email?: string };
    if (!body || !body.email) return reply.status(400).send({ error: 'email is required' });
    const result = await verifyEmail(body.email);
    return { result };
  });

  // ------------------------------------------------------ Qualification
  app.post('/api/qualification/contacts/:id', async (request, reply) => {
    const body = request.body as { icpId?: string };
    const contactId = (request.params as { id: string }).id;
    if (!body || !body.icpId) return reply.status(400).send({ error: 'icpId is required' });
    const result = await qualifyContact(contactId, body.icpId);
    return { result };
  });

  // ----------------------------------------------------------- Companies
  app.get('/api/companies', async (request) => {
    const query = request.query as Record<string, string>;
    // A qualification score exists per contact and per ICP, so the scores are
    // read separately and the best one is attached. Joining them would repeat
    // a company once for every contact it has.
    const currentScores = db
      .select()
      .from(schema.qualificationScores)
      .where(eq(schema.qualificationScores.isCurrent, true))
      .all();
    const bestByCompany = new Map<string, (typeof currentScores)[number]>();
    for (const score of currentScores) {
      if (!score.companyId) continue;
      const existing = bestByCompany.get(score.companyId);
      if (!existing || score.score > existing.score) bestByCompany.set(score.companyId, score);
    }
    let companies = db
      .select()
      .from(schema.companies)
      .all()
      .map((company) => ({ ...company, qualification: bestByCompany.get(company.id) ?? null }));
    if (query.country) {
      companies = companies.filter((c) => (c.country || '').toLowerCase().includes(query.country!.toLowerCase()));
    }
    if (query.industry) {
      companies = companies.filter((c) => (c.industry || '').toLowerCase().includes(query.industry!.toLowerCase()));
    }
    if (query.minEmployees) {
      const min = Number(query.minEmployees);
      companies = companies.filter((c) => (c.employeeCount ?? 0) >= min);
    }
    if (query.maxEmployees) {
      const max = Number(query.maxEmployees);
      companies = companies.filter((c) => (c.employeeCount ?? Infinity) <= max);
    }
    if (query.enrichmentStatus) {
      companies = companies.filter((c) => c.enrichmentStatus === query.enrichmentStatus);
    }
    if (query.q) {
      const needle = query.q.toLowerCase();
      companies = companies.filter((c) =>
        (c.name || '').toLowerCase().includes(needle) || (c.domain || '').toLowerCase().includes(needle));
    }
    // The kind of company, decided by the classifier that says whether a
    // company sells software as a service. The filter reads the description
    // and the industry of the company, not only the industry field, which is
    // why it finds companies a text search in that field would miss.
    if (query.saas) {
      const want = query.saas.toLowerCase();
      companies = companies.filter((company) => {
        const verdict = classifySaaS(company);
        if (want === 'true' || want === 'yes') return verdict.isSaas;
        if (want === 'review' || want === 'needs_review') return verdict.confidence === 'needs_review';
        if (want === 'false' || want === 'no') return verdict.confidence === 'not_saas';
        return true;
      });
    }
    if (query.hiring) {
      const hiring = new Set(
        db.select().from(schema.buyingSignals).all().filter((signal) => signal.status !== 'superseded').map((signal) => signal.companyId),
      );
      companies = companies.filter((company) => hiring.has(company.id));
    }
    return { companies };
  });

  app.get('/api/companies/:id', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const company = db.select().from(schema.companies).where(eq(schema.companies.id, id)).get();
    if (!company) return reply.status(404).send({ error: 'Company not found' });
    const technologies = db.select().from(schema.companyTechnologies).where(eq(schema.companyTechnologies.companyId, id)).all();
    const evidence = listFieldEvidence('company', id);
    const contacts = db.select().from(schema.contacts).where(eq(schema.contacts.companyId, id)).all();
    const signals = db
      .select()
      .from(schema.buyingSignals)
      .where(and(eq(schema.buyingSignals.companyId, id), ne(schema.buyingSignals.status, 'superseded')))
      .orderBy(desc(schema.buyingSignals.priorityScore))
      .all();
    const qualification = db
      .select()
      .from(schema.qualificationScores)
      .where(and(eq(schema.qualificationScores.companyId, id), eq(schema.qualificationScores.isCurrent, true)))
      .all();
    // Why the company passes or fails the profile, criterion by criterion.
    const evaluations = evaluationsForCompany(id);
    return { company, technologies, evidence, contacts, signals, qualification, evaluations };
  });

  // Judge one company against a profile and keep the reason.
  app.post('/api/companies/:id/evaluate', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const body = (request.body ?? {}) as { icpId?: string };
    const company = db.select().from(schema.companies).where(eq(schema.companies.id, id)).get();
    if (!company) return reply.status(404).send({ error: 'Company not found' });
    const profiles = listIcps();
    const icpId = body.icpId ?? profiles.find((profile) => profile.isActive)?.id ?? profiles[0]?.id;
    if (!icpId) return reply.status(400).send({ error: 'There is no ICP profile to judge against' });
    const icp = getIcp(icpId);
    if (!icp) return reply.status(404).send({ error: 'ICP profile not found' });
    const contacts = db.select().from(schema.contacts).where(eq(schema.contacts.companyId, id)).all();
    const evaluation = evaluateAndStore(company, icp, contacts);
    return { evaluation };
  });

  app.patch('/api/companies/:id', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const company = db.select().from(schema.companies).where(eq(schema.companies.id, id)).get();
    if (!company) return reply.status(404).send({ error: 'Company not found' });
    const allowed = ['name', 'website', 'domain', 'industry', 'subIndustry', 'description', 'products', 'targetCustomers',
      'headquarters', 'country', 'state', 'city', 'employeeCount', 'revenueEstimate', 'fundingStage', 'linkedinUrl',
      'careersUrl', 'companyStatus', 'technologies'];
    const patch: Record<string, unknown> = { lastUpdatedAt: new Date().toISOString() };
    const candidates: { field: string; value: unknown }[] = [];
    for (const key of allowed) {
      if (!(key in body) || body[key] === undefined) continue;
      patch[key] = body[key];
      candidates.push({ field: key, value: body[key] });
    }
    db.update(schema.companies).set(patch as never).where(eq(schema.companies.id, id)).run();
    recordFieldEvidence(
      'company',
      id,
      candidates.map((c) => ({ field: c.field, value: c.value === null ? null : String(c.value), source: 'manual', method: 'observed' as const, notes: 'manual correction by user' })),
    );
    db.insert(schema.auditLogs)
      .values({ id: newId('aud'), action: 'manual_correction', entityType: 'company', entityId: id, actor: 'user', before: company, after: patch })
      .run();
    return { company: db.select().from(schema.companies).where(eq(schema.companies.id, id)).get() };
  });

  // ------------------------------------------------------------ Contacts
  app.get('/api/contacts', async (request) => {
    const query = request.query as Record<string, string>;
    // A qualification score exists per contact and per ICP, so the scores are
    // read separately and the best one is attached. Joining them would repeat
    // a contact once for every ICP it was scored against.
    const currentScores = db
      .select()
      .from(schema.qualificationScores)
      .where(eq(schema.qualificationScores.isCurrent, true))
      .all();
    const scoresByContact = new Map<string, typeof currentScores>();
    for (const score of currentScores) {
      if (!score.contactId) continue;
      const list = scoresByContact.get(score.contactId) ?? [];
      list.push(score);
      scoresByContact.set(score.contactId, list);
    }
    const rows = db
      .select()
      .from(schema.contacts)
      .leftJoin(schema.companies, eq(schema.contacts.companyId, schema.companies.id))
      .all();
    let contacts = rows.map((row) => {
      const scores = (scoresByContact.get(row.contacts.id) ?? []).slice().sort((a, b) => b.score - a.score);
      return {
        ...row.contacts,
        companyName: row.companies?.name ?? null,
        companyDomain: row.companies?.domain ?? null,
        qualification: scores[0] ?? null,
        qualificationScores: scores,
        suppressed: isSuppressed(row.contacts.email),
      };
    });
    if (query.jobTitle) {
      contacts = contacts.filter((c) => (c.jobTitle || '').toLowerCase().includes(query.jobTitle!.toLowerCase()));
    }
    if (query.emailStatus) {
      contacts = contacts.filter((c) => (c.emailVerificationStatus || '') === query.emailStatus);
    }
    if (query.category) {
      contacts = contacts.filter((c) => c.qualificationScores.some((score) => score.category === query.category));
    }
    if (query.icpId) {
      contacts = contacts.filter((c) => c.qualificationScores.some((score) => score.icpProfileId === query.icpId));
    }
    if (query.minScore) {
      const min = Number(query.minScore);
      contacts = contacts.filter((c) => (c.qualification?.score ?? 0) >= min);
    }
    if (query.enrichmentStatus) {
      contacts = contacts.filter((c) => c.enrichmentStatus === query.enrichmentStatus);
    }
    if (query.q) {
      const needle = query.q.toLowerCase();
      contacts = contacts.filter((c) =>
        (c.fullName || '').toLowerCase().includes(needle) ||
        (c.email || '').toLowerCase().includes(needle) ||
        (c.companyName || '').toLowerCase().includes(needle));
    }
    return { contacts };
  });

  app.get('/api/contacts/:id', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, id)).get();
    if (!contact) return reply.status(404).send({ error: 'Contact not found' });
    const company = contact.companyId
      ? db.select().from(schema.companies).where(eq(schema.companies.id, contact.companyId)).get()
      : undefined;
    const emails = db.select().from(schema.emailRecords).where(eq(schema.emailRecords.contactId, id)).all();
    const phones = db.select().from(schema.phoneRecords).where(eq(schema.phoneRecords.contactId, id)).all();
    const evidence = listFieldEvidence('contact', id);
    const qualification = db
      .select()
      .from(schema.qualificationScores)
      .where(and(eq(schema.qualificationScores.contactId, id), eq(schema.qualificationScores.isCurrent, true)))
      .get();
    return { contact, company, emails, phones, evidence, qualification: qualification ?? null };
  });

  app.patch('/api/contacts/:id', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const contact = db.select().from(schema.contacts).where(eq(schema.contacts.id, id)).get();
    if (!contact) return reply.status(404).send({ error: 'Contact not found' });
    const allowed = ['firstName', 'lastName', 'fullName', 'jobTitle', 'department', 'seniority', 'email', 'phone',
      'profileUrl', 'location', 'employmentStatus', 'companyId', 'emailVerificationStatus'];
    const patch: Record<string, unknown> = { lastUpdatedAt: new Date().toISOString() };
    const candidates: { field: string; value: unknown }[] = [];
    for (const key of allowed) {
      if (!(key in body) || body[key] === undefined) continue;
      patch[key] = body[key];
      candidates.push({ field: key, value: body[key] });
    }
    db.update(schema.contacts).set(patch as never).where(eq(schema.contacts.id, id)).run();
    recordFieldEvidence(
      'contact',
      id,
      candidates.map((c) => ({ field: c.field, value: c.value === null ? null : String(c.value), source: 'manual', method: 'observed' as const, notes: 'manual correction by user' })),
    );
    db.insert(schema.auditLogs)
      .values({ id: newId('aud'), action: 'manual_correction', entityType: 'contact', entityId: id, actor: 'user', before: contact, after: patch })
      .run();
    return { contact: db.select().from(schema.contacts).where(eq(schema.contacts.id, id)).get() };
  });

  // Delete a contact and its dependent records (email, phone, evidence).
  app.get('/api/jobs', async (request) => {
    const query = request.query as Record<string, string>;
    return { jobs: listJobs(query.limit ? Number(query.limit) : 50) };
  });

  // The background worker is off in a function, so the queue is drained here.
  // A discovery run leaves one pipeline job per company behind, and without
  // this they would sit in the queue for ever on a deployment.
  app.post('/api/jobs/run', async (request) => {
    const body = (request.body ?? {}) as { maxJobs?: number; maxMs?: number };
    const maxJobs = Math.max(1, Math.min(body.maxJobs ?? 4, 20));
    // The budget is bounded by the life of a function: a request that runs
    // longer is killed by the platform, and the work it had done goes with it.
    // The whole work of one request has to fit in the life of a function, and
    // the snapshot that carries the result out has to fit in it as well.
    const maxMs = Math.max(1_000, Math.min(body.maxMs ?? 40_000, 200_000));
    const deadline = Date.now() + maxMs;
    let processed = 0;
    while (processed < maxJobs && Date.now() < deadline) {
      const before = countQueuedJobs();
      if (before === 0) break;
      await tick(deadline);
      const after = countQueuedJobs();
      if (after >= before) break;
      processed += before - after;
    }
    return { processed, queued: countQueuedJobs(), budgetMs: maxMs };
  });

  // Drop the jobs that repeat work another waiting job already does.
  app.post('/api/jobs/dedupe', async () => {
    const result = dedupeQueuedJobs();
    return { ...result, queued: countQueuedJobs() };
  });

  // Drop the cached pages that are not needed any more, so the snapshot that
  // is uploaded on every write stays small.
  app.post('/api/cache/prune', async () => {
    const dropped = pruneHttpCache();
    return { dropped, remaining: countCachedPages() };
  });

  // What the database of this instance holds and how big it is. The whole
  // database is uploaded to the hosted store on every write, so the size of the
  // tables is what decides how long a write takes.
  app.get('/api/diagnostics/db', async () => {
    const pageCount = (sqlite.pragma('page_count', { simple: true }) as number) ?? 0;
    const pageSize = (sqlite.pragma('page_size', { simple: true }) as number) ?? 0;
    const tables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    const counts: Record<string, number> = {};
    for (const table of tables) {
      try {
        const row = sqlite.prepare('SELECT COUNT(*) AS count FROM "' + table.name + '"').get() as { count: number };
        counts[table.name] = row?.count ?? 0;
      } catch {
        counts[table.name] = -1;
      }
    }
    let bySize: { name: string; bytes: number }[] = [];
    try {
      bySize = (
        sqlite.prepare('SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC').all() as {
          name: string;
          bytes: number;
        }[]
      ).slice(0, 16);
    } catch {
      bySize = [];
    }
    return {
      pageCount,
      pageSize,
      bytes: pageCount * pageSize,
      counts,
      bySize,
      persistence: persistenceStatus(),
    };
  });

  // The same drain for a scheduler, which can only ask with a GET.
  app.get('/api/jobs/drain', async (request) => {
    const query = request.query as { maxJobs?: string; maxMs?: string };
    const maxJobs = Math.max(1, Math.min(Number(query.maxJobs ?? 3) || 3, 20));
    const maxMs = Math.max(1_000, Math.min(Number(query.maxMs ?? 40_000) || 40_000, 200_000));
    const deadline = Date.now() + maxMs;
    let processed = 0;
    while (processed < maxJobs && Date.now() < deadline) {
      const before = countQueuedJobs();
      if (before === 0) break;
      await tick(deadline);
      const after = countQueuedJobs();
      if (after >= before) break;
      processed += before - after;
    }
    return { processed, queued: countQueuedJobs(), budgetMs: maxMs };
  });

  app.post('/api/jobs/:id/retry', async (request, reply) => {
    const ok = retryJob((request.params as { id: string }).id);
    if (!ok) return reply.status(404).send({ error: 'Job not found' });
    return { retried: true };
  });

  // -------------------------------------------------------- Dashboard
  app.get('/api/dashboard/overview', async () => getOverview());

  // What the hosted store is doing.
  //
  // The metadata is read without the snapshot, so a slow snapshot is told
  // apart from a store that cannot be reached at all.
  app.get('/api/diagnostics/store', async () => {
    const timings: Record<string, number> = {};
    const report: Record<string, unknown> = {};
    const metadataStart = Date.now();
    try {
      const info = await withStoreTimeout(storedSnapshotInfo(), 20_000);
      report.updatedAt = info.updatedAt;
      report.snapshotBytes = info.bytes;
    } catch (error) {
      report.metadataError = String(error);
    }
    timings.metadataMs = Date.now() - metadataStart;

    const blobStart = Date.now();
    try {
      const bytes = await withStoreTimeout(readSnapshotBytes(), 60_000);
      report.readBytes = bytes;
    } catch (error) {
      report.blobError = String(error);
    }
    timings.blobMs = Date.now() - blobStart;
    report.timings = timings;
    return report;
  });

  // How much of the workspace is filled in.
  //
  // A field that is empty for most companies is a field the profile cannot
  // judge, so this is the data quality behind every score.
  app.get('/api/diagnostics/quality', async () => {
    const companies = db.select().from(schema.companies).all().filter((company) => !company.mergedIntoId);
    const contacts = db.select().from(schema.contacts).all().filter((contact) => !contact.mergedIntoId);
    const filled = (value: unknown): boolean => {
      if (value === null || value === undefined || value === '') return false;
      if (Array.isArray(value)) return value.length > 0;
      return true;
    };
    const companyFields = [
      'industry',
      'subIndustry',
      'description',
      'products',
      'country',
      'state',
      'city',
      'employeeCount',
      'revenueEstimate',
      'fundingStage',
      'technologies',
      'careersUrl',
      'linkedinUrl',
      'website',
    ];
    const contactFields = ['jobTitle', 'department', 'seniority', 'email', 'phone', 'profileUrl', 'location'];
    return {
      companies: companies.length,
      contacts: contacts.length,
      companyFields: companyFields.map((field) => ({
        field,
        filled: companies.filter((company) => filled((company as unknown as Record<string, unknown>)[field])).length,
      })),
      contactFields: contactFields.map((field) => ({
        field,
        filled: contacts.filter((contact) => filled((contact as unknown as Record<string, unknown>)[field])).length,
      })),
      careersChecked: companies.filter((company) => company.careersCheckedAt).length,
      careersGone: companiesWithoutCareersPage().length,
    };
  });

  // The funnel of the workspace.
  //
  // Every company that was scraped, and what is known about it, step by step:
  // the ones with a domain, the ones that say what they do, the ones that
  // sell software, the ones that sell software as a service and the ones
  // that are hiring. Where the funnel narrows is where a company is lost, so
  // the funnel is the place to look before the profile is changed.
  app.get('/api/diagnostics/funnel', async () => {
    const companies = db.select().from(schema.companies).all().filter((company) => !company.mergedIntoId);
    const signals = db.select().from(schema.buyingSignals).all().filter((signal) => signal.status !== 'superseded');
    const hiring = new Set(signals.map((signal) => signal.companyId));
    const evaluations = db
      .select()
      .from(schema.companyIcpEvaluations)
      .all()
      .filter((row) => row.isCurrent);

    const classified = companies.map((company) => ({
      company,
      verdict: classifySaaS(company),
    }));

    const bySource = new Map<string, { companies: number; saas: number; hiring: number }>();
    for (const row of classified) {
      const source = row.company.discoverySource ?? 'unknown';
      const entry = bySource.get(source) ?? { companies: 0, saas: 0, hiring: 0 };
      entry.companies += 1;
      if (row.verdict.isSaas) entry.saas += 1;
      if (hiring.has(row.company.id)) entry.hiring += 1;
      bySource.set(source, entry);
    }

    const counts = {
      confirmed: classified.filter((row) => row.verdict.confidence === 'confirmed').length,
      likely: classified.filter((row) => row.verdict.confidence === 'likely').length,
      needsReview: classified.filter((row) => row.verdict.confidence === 'needs_review').length,
      notSaas: classified.filter((row) => row.verdict.confidence === 'not_saas').length,
    };

    return {
      scraped: companies.length,
      withDomain: companies.filter((company) => company.domain).length,
      withDescription: companies.filter((company) => company.description).length,
      sellsSoftware: classified.filter((row) => row.verdict.sellsSoftware).length,
      saas: counts.confirmed + counts.likely,
      saasConfirmed: counts.confirmed,
      saasLikely: counts.likely,
      needsReview: counts.needsReview,
      notSaas: counts.notSaas,
      hiring: companies.filter((company) => hiring.has(company.id)).length,
      icp: {
        evaluated: evaluations.length,
        match: evaluations.filter((row) => row.verdict === 'match').length,
        noMatch: evaluations.filter((row) => row.verdict === 'no_match').length,
        needsMoreData: evaluations.filter((row) => row.verdict === 'needs_more_data').length,
      },
      bySource: [...bySource.entries()]
        .map(([source, entry]) => ({ source, ...entry }))
        .sort((a, b) => b.companies - a.companies),
    };
  });

  // The roles on the careers pages of the companies.
  //
  // A company that says it is hiring is a lead, and the role it hires for is
  // what says whether the company is building a revenue team. The roles are
  // read from the page the company publishes itself.
  app.post('/api/signals/careers/run', async (request) => {
    const body = (request.body ?? {}) as { limit?: number; icpId?: string };
    return recordCareersPageRoles({ limit: body.limit ?? 40, icpId: body.icpId ?? null });
  });

  // Check the careers pages that were recorded and record what happened.
  app.post('/api/signals/negative/run', async (request) => {
    const body = (request.body ?? {}) as { limit?: number };
    const report = await detectNegativeSignals({ limit: body.limit ?? 40 });
    return report;
  });

  // ----------------------------------------------------------- Export
  app.get('/api/export/companies.csv', async (request, reply) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="opengtm-companies.csv"');
    return exportCompanies();
  });

  app.get('/api/export/contacts.csv', async (request, reply) => {
    const query = request.query as Record<string, string>;
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="opengtm-contacts.csv"');
    return exportContacts({ qualificationCategory: query.category, emailStatus: query.emailStatus });
  });

  app.get('/api/export/qualified-contacts.csv', async (request, reply) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="opengtm-qualified-contacts.csv"');
    return exportContacts({ qualificationCategory: 'qualified' });
  });

  app.get('/api/export/verified-email-contacts.csv', async (request, reply) => {
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="opengtm-verified-email-contacts.csv"');
    return exportContacts({ emailStatus: 'verified' });
  });

  // ------------------------------------------------------ Suppression
  app.post('/api/suppression', async (request, reply) => {
    const body = request.body as { email?: string; reason?: string };
    if (!body || !body.email) return reply.status(400).send({ error: 'email is required' });
    const email = body.email.toLowerCase().trim();
    const existing = db.select().from(schema.suppressionList).where(eq(schema.suppressionList.email, email)).get();
    if (existing) return { suppression: existing };
    const id = newId('sup');
    db.insert(schema.suppressionList)
      .values({ id, email, reason: body.reason ?? 'opt-out', source: 'manual', createdAt: new Date().toISOString() })
      .run();
    return reply.status(201).send({ suppression: db.select().from(schema.suppressionList).where(eq(schema.suppressionList.id, id)).get() });
  });

  app.get('/api/suppression', async () => ({ suppression: db.select().from(schema.suppressionList).all() }));

  app.delete('/api/suppression/:email', async (request, reply) => {
    const email = ((request.params as { email: string }).email || '').toLowerCase();
    const res = db.delete(schema.suppressionList).where(eq(schema.suppressionList.email, email)).run();
    if (!res.changes) return reply.status(404).send({ error: 'Not found' });
    return { deleted: true };
  });

  // ------------------------------------------------- Part 2: products
  app.get('/api/products', async () => ({ products: listProducts() }));

  app.post('/api/products', async (request, reply) => {
    const body = request.body as ProductInput;
    if (!body || !body.name) return reply.status(400).send({ error: 'name is required' });
    const product = createProduct(body);
    return reply.status(201).send({ product });
  });

  app.get('/api/products/:id', async (request, reply) => {
    const product = getProduct((request.params as { id: string }).id);
    if (!product) return reply.status(404).send({ error: 'Product profile not found' });
    return { product };
  });

  app.patch('/api/products/:id', async (request, reply) => {
    const product = updateProduct((request.params as { id: string }).id, (request.body ?? {}) as Partial<ProductInput>);
    if (!product) return reply.status(404).send({ error: 'Product profile not found' });
    return { product };
  });

  app.delete('/api/products/:id', async (request, reply) => {
    const ok = deleteProduct((request.params as { id: string }).id);
    if (!ok) return reply.status(404).send({ error: 'Product profile not found' });
    return { deleted: true };
  });

  // ------------------------------------------------- Part 2: research
  app.get('/api/research/overview', async () => ({
    overview: researchOverview(),
    awaiting: contactsAwaitingResearch(),
    recent: recentlyResearchedContacts(),
    providers: researchProviderStatus(),
  }));

  app.get('/api/research/:contactId', async (request, reply) => {
    const contactId = (request.params as { contactId: string }).contactId;
    const report = latestReportForContact(contactId);
    if (!report) return reply.status(404).send({ error: 'No research report for this contact yet' });
    return {
      report,
      sources: listSourcesForReport(report.id),
      signals: listSignalsForContact(contactId),
    };
  });

  app.post('/api/research/:contactId/run', async (request, reply) => {
    const contactId = (request.params as { contactId: string }).contactId;
    const body = request.body as { icpId?: string; force?: boolean };
    try {
      const result = await researchContact({ contactId, icpId: body?.icpId ?? null, force: body?.force === true });
      return { result };
    } catch (err) {
      return reply.status(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/research/run', async (request, reply) => {
    const body = request.body as { contactId?: string; icpId?: string; force?: boolean };
    if (!body || !body.contactId) return reply.status(400).send({ error: 'contactId is required' });
    const job = enqueueJob(
      'RESEARCH_LEAD',
      { contactId: body.contactId, icpId: body.icpId, force: body.force === true },
      { priority: 3, entityType: 'contact', entityId: body.contactId },
    );
    return reply.status(202).send({ job });
  });

  app.get('/api/signals', async (request) => {
    const query = request.query as { contactId?: string; companyId?: string; type?: string; limit?: string };
    let signals = db.select().from(schema.buyingSignals).all().filter((signal) => signal.status !== 'superseded');
    if (query.contactId) signals = signals.filter((signal) => signal.contactId === query.contactId);
    if (query.companyId) signals = signals.filter((signal) => signal.companyId === query.companyId);
    if (query.type) signals = signals.filter((signal) => signal.signalType === query.type);
    signals.sort((a, b) => b.priorityScore - a.priorityScore);
    const limit = Number(query.limit ?? 200) || 200;
    return { signals: signals.slice(0, limit) };
  });

  app.patch('/api/signals/:id', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const body = request.body as { status?: string };
    const allowed = ['new', 'accepted', 'dismissed'];
    if (!body || !body.status || !allowed.includes(body.status)) {
      return reply.status(400).send({ error: 'status must be one of ' + allowed.join(', ') });
    }
    const existing = db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.id, id)).get();
    if (!existing) return reply.status(404).send({ error: 'Signal not found' });
    db.update(schema.buyingSignals).set({ status: body.status }).where(eq(schema.buyingSignals.id, id)).run();
    return { signal: db.select().from(schema.buyingSignals).where(eq(schema.buyingSignals.id, id)).get() };
  });

  // ------------------------------------------------- Part 2: outreach
  app.get('/api/outreach/overview', async () => outreachOverview());

  app.get('/api/outreach', async (request) => {
    const query = request.query as { status?: string; contactId?: string; companyId?: string; icpProfileId?: string };
    const drafts = listDrafts({
      status: query.status ?? null,
      contactId: query.contactId ?? null,
      companyId: query.companyId ?? null,
      icpProfileId: query.icpProfileId ?? null,
    });
    return { drafts };
  });

  app.get('/api/outreach/:id', async (request, reply) => {
    const draft = getDraft((request.params as { id: string }).id);
    if (!draft) return reply.status(404).send({ error: 'Draft not found' });
    return { draft };
  });

  app.patch('/api/outreach/:id', async (request, reply) => {
    const body = request.body as { subject?: string; body?: string };
    const ok = updateDraft((request.params as { id: string }).id, body ?? {});
    if (!ok) return reply.status(404).send({ error: 'Draft not found' });
    return { draft: getDraft((request.params as { id: string }).id) };
  });

  app.post('/api/outreach/:id/approve', async (request, reply) => {
    const result = approveDraft((request.params as { id: string }).id);
    if (!result.ok) return reply.status(400).send({ error: result.reason });
    return { draft: getDraft((request.params as { id: string }).id) };
  });

  app.post('/api/outreach/:id/reject', async (request, reply) => {
    const body = request.body as { reason?: string };
    const ok = rejectDraft((request.params as { id: string }).id, body?.reason);
    if (!ok) return reply.status(404).send({ error: 'Draft not found' });
    return { draft: getDraft((request.params as { id: string }).id) };
  });

  app.post('/api/outreach/:id/regenerate', async (request, reply) => {
    const draft = getDraft((request.params as { id: string }).id);
    if (!draft) return reply.status(404).send({ error: 'Draft not found' });
    const body = request.body as { signalId?: string; productProfileId?: string };
    try {
      const result = await generateDraft({
        contactId: draft.contactId,
        icpId: draft.icpProfileId,
        productProfileId: body?.productProfileId ?? draft.productProfileId,
        signalId: body?.signalId ?? null,
        regenerate: true,
      });
      return { draft: getDraft(result.id) };
    } catch (err) {
      return reply.status(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/outreach/generate', async (request, reply) => {
    const body = request.body as { contactId?: string; icpId?: string; productProfileId?: string; signalId?: string };
    if (!body || !body.contactId) return reply.status(400).send({ error: 'contactId is required' });
    try {
      const result = await generateDraft({
        contactId: body.contactId,
        icpId: body.icpId ?? null,
        productProfileId: body.productProfileId ?? null,
        signalId: body.signalId ?? null,
      });
      return { draft: getDraft(result.id) };
    } catch (err) {
      return reply.status(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/outreach/export.csv', async (request, reply) => {
    const result = exportApprovedDrafts();
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="' + result.filename + '"');
    return result.body;
  });

  // ------------------------------------------------------- Settings
  app.get('/api/settings', async () => ({
    qualificationWeights: {
      industry: env.QUAL_WEIGHT_INDUSTRY,
      companySize: env.QUAL_WEIGHT_SIZE,
      geography: env.QUAL_WEIGHT_GEOGRAPHY,
      revenue: env.QUAL_WEIGHT_REVENUE,
      technology: env.QUAL_WEIGHT_TECHNOLOGY,
      decisionMakerRole: env.QUAL_WEIGHT_ROLE,
      buyingSignal: env.QUAL_WEIGHT_BUYING_SIGNAL,
    },
    thresholds: { qualified: env.QUAL_QUALIFIED_THRESHOLD, review: env.QUAL_REVIEW_THRESHOLD },
    crawl: { maxPages: env.ENRICHMENT_MAX_PAGES, delayMs: env.CRAWL_DELAY_MS, respectRobotsTxt: env.RESPECT_ROBOTS_TXT },
    providers: providerStatus,
  }));
}

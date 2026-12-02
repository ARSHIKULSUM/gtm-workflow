import type { FastifyInstance } from 'fastify';
import { and, eq, ne } from 'drizzle-orm';
import { db, schema } from '../database/client.js';
import { providerStatus, env } from '../config/env.js';
import { createIcp, deleteIcp, getIcp, listIcps, updateIcp, type IcpInput } from '../modules/icp/icp.service.js';
import { listFieldEvidence, recordFieldEvidence } from '../modules/verification/field-store.js';
import { getOverview } from '../modules/dashboard/dashboard.js';
import { exportCompanies, exportContacts } from '../modules/export/export.js';
import { qualifyContact } from '../modules/qualification/qualification.js';
import { enrichCompany, enrichContact } from '../modules/enrichment/enrichment.js';
import { discoverCompanies } from '../modules/discovery/company-discovery.js';
import { discoverPeople } from '../modules/discovery/people-discovery.js';
import { enqueueJob, listJobs, retryJob } from '../workers/queue.js';
import { verifyEmail } from '../integrations/email-verification/verifier.js';
import { newId } from '../utils/ids.js';
import { isSuppressed } from '../modules/suppression/suppression.js';
import { findStaleEntities } from '../modules/verification/staleness.js';
import { getApifyStatus, listApifyRuns, getBudgetState, buildMapsSearchPlan, buildLinkedinCompanyPlan, buildLinkedinPeoplePlan } from '../integrations/apify/index.js';
import { toSearchCriteria } from '../modules/icp/icp.service.js';

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async () => ({ status: 'ok', service: 'opengtm', time: new Date().toISOString() }));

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
    const rows = db
      .select()
      .from(schema.companies)
      .leftJoin(
        schema.qualificationScores,
        and(eq(schema.qualificationScores.companyId, schema.companies.id), eq(schema.qualificationScores.isCurrent, true)),
      )
      .all();
    let companies = rows.map((row) => ({ ...row.companies, qualification: row.qualification_scores ?? null }));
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
    return { companies };
  });

  app.get('/api/companies/:id', async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const company = db.select().from(schema.companies).where(eq(schema.companies.id, id)).get();
    if (!company) return reply.status(404).send({ error: 'Company not found' });
    const technologies = db.select().from(schema.companyTechnologies).where(eq(schema.companyTechnologies.companyId, id)).all();
    const evidence = listFieldEvidence('company', id);
    const contacts = db.select().from(schema.contacts).where(eq(schema.contacts.companyId, id)).all();
    const qualification = db
      .select()
      .from(schema.qualificationScores)
      .where(and(eq(schema.qualificationScores.companyId, id), eq(schema.qualificationScores.isCurrent, true)))
      .all();
    return { company, technologies, evidence, contacts, qualification };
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
    const rows = db
      .select()
      .from(schema.contacts)
      .leftJoin(schema.companies, eq(schema.contacts.companyId, schema.companies.id))
      .leftJoin(
        schema.qualificationScores,
        and(eq(schema.qualificationScores.contactId, schema.contacts.id), eq(schema.qualificationScores.isCurrent, true)),
      )
      .all();
    let contacts = rows.map((row) => ({
      ...row.contacts,
      companyName: row.companies?.name ?? null,
      companyDomain: row.companies?.domain ?? null,
      qualification: row.qualification_scores ?? null,
      suppressed: isSuppressed(row.contacts.email),
    }));
    if (query.jobTitle) {
      contacts = contacts.filter((c) => (c.jobTitle || '').toLowerCase().includes(query.jobTitle!.toLowerCase()));
    }
    if (query.emailStatus) {
      contacts = contacts.filter((c) => (c.emailVerificationStatus || '') === query.emailStatus);
    }
    if (query.category) {
      contacts = contacts.filter((c) => c.qualification?.category === query.category);
    }
    if (query.icpId) {
      contacts = contacts.filter((c) => c.qualification?.icpProfileId === query.icpId);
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

  app.post('/api/jobs/:id/retry', async (request, reply) => {
    const ok = retryJob((request.params as { id: string }).id);
    if (!ok) return reply.status(404).send({ error: 'Job not found' });
    return { retried: true };
  });

  // -------------------------------------------------------- Dashboard
  app.get('/api/dashboard/overview', async () => getOverview());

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

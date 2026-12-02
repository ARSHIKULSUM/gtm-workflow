import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { normalizeDomain } from '../../utils/domain.js';
import type { DiscoveredCompany, DiscoveredPerson, IcpSearchCriteria } from '../types.js';

const log = logger.child('apollo');

export function isApolloAvailable(): boolean {
  return Boolean(env.APOLLO_API_KEY);
}

async function post(path: string, body: Record<string, unknown>): Promise<any> {
  const res = await httpRequest({
    provider: 'apollo',
    operation: path,
    url: env.APOLLO_API_BASE_URL + path,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache',
      'x-api-key': env.APOLLO_API_KEY || '',
    },
    body,
    timeoutMs: 25_000,
    retries: 2,
    respectRobots: false,
  });
  if (!res.ok) {
    log.warn('apollo request failed', { path: path, status: res.status });
    return null;
  }
  try {
    return JSON.parse(res.body);
  } catch {
    return null;
  }
}

export async function searchCompaniesOnApollo(
  criteria: IcpSearchCriteria,
  limit: number,
): Promise<DiscoveredCompany[]> {
  if (!isApolloAvailable()) return [];
  const body: Record<string, unknown> = { page: 1, per_page: Math.min(limit, 100) };
  if (criteria.country) body.organization_locations = [{ country: criteria.country }];
  if (criteria.employeeMin !== null && criteria.employeeMin !== undefined) {
    body.organization_num_employees_ranges = [{
      min: criteria.employeeMin,
      max: criteria.employeeMax || criteria.employeeMin,
    }];
  }
  const keywords = [criteria.industry, criteria.subIndustry].concat(criteria.keywords || []).filter(Boolean).join(' ');
  if (keywords) body.q_keywords = keywords;

  const data = await post('/mixed_companies/search', body);
  const organizations = (data && data.organizations) || [];
  return organizations.map((org: any) => ({
    name: org.name as string,
    website: (org.websiteUrl as string) || null,
    domain: normalizeDomain((org.primary_domain as string) || org.websiteUrl),
    industry: (org.industry as string) || null,
    subIndustry: (org.subIndustry as string) || null,
    description: (org.shortDescription as string) || null,
    headquarters: [org.city, org.state, org.country].filter(Boolean).join(', ') || null,
    country: (org.country as string) || null,
    employeeCount: (org.employeesCount as number) || null,
    linkedinUrl: (org.linkedinUrl as string) || null,
    source: 'apollo',
    sourceUrl: null,
    raw: { id: org.id, idName: org.idName, primary_domain: org.primary_domain },
  }));
}

export async function searchPeopleOnApollo(
  domain: string,
  titles: string[],
  limit: number,
): Promise<DiscoveredPerson[]> {
  if (!isApolloAvailable()) return [];
  const body: Record<string, unknown> = {
    q_organization_domains: [domain],
    person_titles: titles,
    page: 1,
    per_page: Math.min(limit, 100),
  };
  const data = await post('/mixed_people/search', body);
  const people = (data && data.people) || [];
  return people.map((p: any) => ({
    fullName: p.name as string,
    jobTitle: (p.title as string) || null,
    department: (p.departments && p.departments[0]) || null,
    seniority: (p.seniority as string) || null,
    email: (p.email as string) || null,
    phone: null,
    profileUrl: (p.linkedin_url as string) || null,
    location: [p.city, p.state, p.country].filter(Boolean).join(', ') || null,
    source: 'apollo',
    sourceUrl: p.id ? 'https://app.apollo.io/people/' + p.id : null,
  }));
}

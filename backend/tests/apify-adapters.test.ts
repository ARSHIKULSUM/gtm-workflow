import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  buildMapsSearchPlan,
  mapPlaceToCompany,
} from '../src/integrations/apify/maps.js';
import {
  buildLinkedinCompanyPlan,
  buildLinkedinPeoplePlan,
  companyMatches,
  mapLinkedinCompanyToCompany,
  mapLinkedinProfileToPerson,
} from '../src/integrations/apify/linkedin.js';
import type { GoogleMapsPlace, LinkedInCompanyRow, LinkedInProfileRow } from '../src/integrations/apify/types.js';
import type { IcpSearchCriteria } from '../src/integrations/types.js';

function loadFixture<T>(name: string): T {
  const url = new URL('./fixtures/apify/' + name, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as T;
}

const places = loadFixture<GoogleMapsPlace[]>('maps-places.json');
const profiles = loadFixture<LinkedInProfileRow[]>('linkedin-profiles.json');
const companies = loadFixture<LinkedInCompanyRow[]>('linkedin-companies.json');

const saasIcp: IcpSearchCriteria = {
  industry: 'Software',
  subIndustry: 'SaaS',
  country: 'United States',
  state: 'California',
  city: 'San Francisco',
  keywords: ['saas', 'b2b software'],
};

describe('Google Maps adapter', () => {
  it('maps the ICP profile onto search strings and locations', () => {
    const plan = buildMapsSearchPlan(saasIcp, 20);
    expect(plan.terms).toContain('saas');
    expect(plan.terms).toContain('b2b software');
    expect(plan.terms).not.toContain('SaaS');
    expect(plan.locations).toEqual(['San Francisco, California, United States']);
    expect(plan.input.locationQueries).toEqual(plan.locations);
    expect(plan.input.skipClosedPlaces).toBe(true);
    expect(plan.input.maxReviewsPerPlace).toBe(0);
  });

  it('keeps the run inside the per-run place cap', () => {
    const plan = buildMapsSearchPlan(saasIcp, 20);
    const combos = plan.terms.length * plan.locations.length;
    expect(plan.estimatedPlaces).toBeLessThanOrEqual(50);
    expect(plan.estimatedPlaces).toBe(plan.input.maxCrawledPlacesPerSearch * combos);
  });

  it('strips a location suffix from a search term', () => {
    const plan = buildMapsSearchPlan({ ...saasIcp, keywords: ['dentist in Austin'] }, 5);
    expect(plan.terms).toContain('dentist');
    expect(plan.terms).not.toContain('dentist in Austin');
  });

  it('refuses to build a plan without a location', () => {
    expect(() => buildMapsSearchPlan({ keywords: ['dentist'] }, 5)).toThrow(/city, state or country/);
  });

  it('refuses to build a plan without a search term', () => {
    expect(() => buildMapsSearchPlan({ city: 'Austin', country: 'United States' }, 5)).toThrow(/keyword/);
  });

  it('maps a place row onto a company', () => {
    const company = mapPlaceToCompany(places[0]!);
    expect(company).not.toBeNull();
    expect(company!.name).toBe('Bird & Branch Coffee Roasters');
    expect(company!.domain).toBe('birdandbranch.com');
    expect(company!.website).toBe('https://www.birdandbranch.com/');
    expect(company!.industry).toBe('Coffee shop');
    expect(company!.country).toBe('United States');
    expect(company!.headquarters).toContain('New York');
    expect(company!.source).toBe('google_maps_apify');
    expect(company!.sourceUrl).toContain('google.com/maps');
    // Google Maps does not publish a head count - the field stays empty.
    expect(company!.employeeCount).toBeNull();
  });

  it('keeps a place without a website but without inventing a domain', () => {
    const company = mapPlaceToCompany(places[1]!);
    expect(company!.domain).toBeNull();
    expect(company!.website).toBeNull();
    expect(company!.name).toBe('Harbour Lane Yoga Studio');
  });
});

describe('LinkedIn adapter', () => {
  it('maps a company row onto a company', () => {
    const company = mapLinkedinCompanyToCompany(companies[0]!);
    expect(company!.name).toBe('Example Software Inc.');
    expect(company!.domain).toBe('example.com');
    expect(company!.industry).toBe('Software Development');
    expect(company!.description).toContain('custom web');
    expect(company!.employeeCount).toBe(6);
    expect(company!.country).toBe('France');
    expect(company!.linkedinUrl).toBe('https://www.linkedin.com/company/examplesoftware/');
    expect(company!.source).toBe('linkedin_apify');
  });

  it('drops rows the Actor could not resolve', () => {
    expect(mapLinkedinCompanyToCompany(companies[1]!)).toBeNull();
    expect(mapLinkedinProfileToPerson(profiles[1]!)).toBeNull();
  });

  it('maps a profile row onto a person', () => {
    const person = mapLinkedinProfileToPerson(profiles[0]!);
    expect(person!.fullName).toBe('Jane Doe');
    expect(person!.jobTitle).toBe('Founder & CEO');
    expect(person!.profileUrl).toBe('https://www.linkedin.com/in/janedoe');
    expect(person!.email).toBe('jane.doe@example.com');
    expect(person!.source).toBe('linkedin_apify');
  });

  it('accepts a profile only when it belongs to the company', () => {
    expect(companyMatches('Example Software Inc.', 'Example Software')).toBe(true);
    expect(companyMatches('Example Software', 'Example Software Inc.')).toBe(true);
    expect(companyMatches('Completely Different Ltd', 'Example Software')).toBe(false);
    // A profile without a current company is kept - the Actor already filtered it.
    expect(companyMatches(null, 'Example Software')).toBe(true);
  });

  it('builds a company search from the ICP profile', () => {
    const plan = buildLinkedinCompanyPlan(saasIcp, 10);
    expect(plan.input.action).toBe('get-companies');
    expect(plan.input.keywords).toContain('saas');
    expect(plan.estimate.unit).toBe('profiles');
    expect(plan.units).toBeLessThanOrEqual(20);
  });

  it('builds a people search from the company and the target titles', () => {
    const plan = buildLinkedinPeoplePlan(
      {
        companyName: 'Example Software Inc.',
        companyLinkedinUrl: 'https://www.linkedin.com/company/examplesoftware/',
        targetTitles: ['Founder', 'VP Sales'],
        location: 'Paris',
      },
      10,
    );
    expect(plan.input.action).toBe('get-profiles');
    expect(plan.input.keywords).toEqual(['Founder', 'VP Sales']);
    expect(plan.input.company).toBe('https://www.linkedin.com/company/examplesoftware/');
    expect(plan.input.location).toEqual(['Paris']);
    expect(plan.input.profileFields?.length).toBeGreaterThan(0);
  });

  it('refuses a people search without a target title', () => {
    expect(() =>
      buildLinkedinPeoplePlan({ companyName: 'Example', targetTitles: [] }, 5),
    ).toThrow(/target job title/);
  });
});

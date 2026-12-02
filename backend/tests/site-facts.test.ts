import { describe, expect, it } from 'vitest';
import { extractEmployeeHint, extractPublishedAddress, inferIndustryFromSelfDescription } from '../src/modules/enrichment/site-facts.js';

describe('industry from a company self description', () => {
  it('reads a platform that does software work as software', () => {
    expect(
      inferIndustryFromSelfDescription(
        'Copado: Intelligent DevOps Platform for Salesforce. Copado is the #1 Intelligent DevOps Platform for Salesforce, trusted by 1,700+ enterprises.',
      ),
    ).toBe('software');
  });

  it('reads a customer engagement platform as software', () => {
    expect(
      inferIndustryFromSelfDescription(
        'Customer.io: Customer Engagement Platform For Better Outcomes. Customer.io is a customer engagement platform for creating personalized journeys and better business outcomes across email, push, SMS and WhatsApp.',
      ),
    ).toBe('software');
  });

  it('reads a software company as software', () => {
    expect(inferIndustryFromSelfDescription('Accela is an American private government technology company.')).toBeNull();
    expect(inferIndustryFromSelfDescription('Adobe is a multinational computer software company.')).toBe('software');
  });

  it('does not guess from a company that does not describe itself as software', () => {
    expect(inferIndustryFromSelfDescription('Thinslate Labs builds industrial equipment in Newark.')).toBeNull();
    expect(inferIndustryFromSelfDescription('')).toBeNull();
  });
});

describe('address published on a company page', () => {
  it('reads city, state and country from a postal address', () => {
    expect(extractPublishedAddress('600 New Orleans, LA 70130 United States QUICK LINKS Platform Support')).toEqual({
      city: 'New Orleans',
      state: 'LA',
      country: 'United States',
    });
  });

  it('reads an address without a post code', () => {
    expect(extractPublishedAddress('Portland, OR, United States')).toEqual({
      city: 'Portland',
      state: 'OR',
      country: 'United States',
    });
  });

  it('reads a city and state with the country spelled out', () => {
    expect(extractPublishedAddress('Austin TX 78701 USA')).toEqual({
      city: 'Austin',
      state: 'TX',
      country: 'United States',
    });
  });

  it('reads an address that is introduced by the country', () => {
    expect(
      extractPublishedAddress('CallMiner, Inc., which is headquartered in the United States at 890 Winter Street, Waltham, MA 02451'),
    ).toEqual({ city: 'Waltham', state: 'MA', country: 'United States' });
  });

  it('ignores a sentence that is not an address', () => {
    expect(extractPublishedAddress('you have the right to choose to provide information TO the United States')).toBeNull();
  });

  it('ignores a state code that does not exist', () => {
    expect(extractPublishedAddress('Springfield, ZZ 12345 United States')).toBeNull();
  });

  it('ignores a city without a country', () => {
    expect(extractPublishedAddress('We have customers in Boston, MA and Denver, CO')).toBeNull();
    expect(extractPublishedAddress('Our office is in Paris, France')).toBeNull();
    expect(extractPublishedAddress('')).toBeNull();
  });
});

describe('team size stated on a company page', () => {
  it('reads the employee count a company publishes', () => {
    expect(extractEmployeeHint('Today, Copado is powered by 350+ employees across 6+ countries and four continents.')).toBe(350);
    expect(extractEmployeeHint('1,200+ Global Customers 350+ Employees 6+ Countries')).toBe(350);
    expect(extractEmployeeHint('We are a team of 200 people')).toBe(200);
    expect(extractEmployeeHint('Over 500 employees work here')).toBe(500);
  });

  it('does not read customer or message counts as employees', () => {
    expect(extractEmployeeHint('11K+ Brands 78K Active users 100B+ Messages sent in 2025')).toBeNull();
    expect(extractEmployeeHint('12B+ Daily API calls')).toBeNull();
    expect(extractEmployeeHint('')).toBeNull();
  });
});

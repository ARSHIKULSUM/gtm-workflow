import { describe, expect, it } from 'vitest';
import { extractPeopleFromHtml } from '../src/integrations/website/team.js';

describe('people extraction guards', () => {
  it('does not turn navigation text into a person', () => {
    const html = '<div class="team-member"><h3>Digital Menu BoardsServiceAbout UsCompany</h3><span class="title">Leadership</span></div>';
    expect(extractPeopleFromHtml(html, 'https://example.com/team')).toEqual([]);
  });

  it('does not turn a call to action into a job title', () => {
    const html = '<div class="team-member"><h3>Morning Brew</h3><span class="title">Q&amp;A with CMO Jason Lyman Read the article</span></div>';
    expect(extractPeopleFromHtml(html, 'https://example.com/blog')).toEqual([]);
  });

  it('keeps a real person with a real title', () => {
    const html = '<div class="team-member"><h3>Colin Nederkoorn</h3><span class="title">Founder and Chief Executive Officer</span></div>';
    const people = extractPeopleFromHtml(html, 'https://example.com/leadership');
    expect(people.map((person) => person.fullName + ' / ' + person.jobTitle)).toEqual([
      'Colin Nederkoorn / Founder and Chief Executive Officer',
    ]);
  });

  it('drops the employer that is glued to the role', () => {
    const html = '<div class="team-member"><h3>Albert Autin</h3><span class="title">The Trade DeskLead Database Reliability Engineering</span></div>';
    const people = extractPeopleFromHtml(html, 'https://example.com/customers');
    expect(people.map((person) => person.fullName + ' / ' + person.jobTitle)).toEqual([
      'Albert Autin / Lead Database Reliability Engineering',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { jobTitleMatches, readJobTitle } from '../src/utils/job-title.js';

const TARGETS = [
  'VP of Sales',
  'Head of Sales',
  'VP of Growth',
  'VP of Marketing',
  'Chief Revenue Officer',
  'Chief Marketing Officer',
  'VP of Revenue Operations',
  'Founder',
  'CEO',
];

describe('a job title', () => {
  it('reads the long name of a role as the abbreviation', () => {
    expect(jobTitleMatches(TARGETS, 'Chief Executive Officer')).toBe('CEO');
    expect(jobTitleMatches(TARGETS, 'Chief Marketing Officer')).toBe('Chief Marketing Officer');
    expect(jobTitleMatches(TARGETS, 'Vice President of Sales')).toBe('VP of Sales');
  });

  it('reads a title that names more than the profile asks for', () => {
    expect(jobTitleMatches(TARGETS, 'VP of Sales and Marketing')).toBe('VP of Sales');
    expect(jobTitleMatches(TARGETS, 'VP of Sales Development')).toBe('VP of Sales');
  });

  it('does not read a title of another function as the one asked for', () => {
    expect(jobTitleMatches(['VP of Sales'], 'VP Marketing')).toBeNull();
    expect(jobTitleMatches(['VP of Sales'], 'Director of Revenue Operations')).toBeNull();
    expect(jobTitleMatches(['VP of Sales'], 'VP of Engineering')).toBeNull();
    // The same title answers to the target that names the same function.
    expect(jobTitleMatches(['VP of Marketing'], 'VP Marketing')).toBe('VP of Marketing');
  });

  it('reads a title that names the rank and no function', () => {
    expect(jobTitleMatches(TARGETS, 'VP')).toBe('VP of Sales');
    expect(jobTitleMatches(TARGETS, 'SVP')).toBe('VP of Sales');
    expect(jobTitleMatches(TARGETS, 'Lead')).toBeNull();
  });

  it('does not read a word of a longer title as a role', () => {
    expect(jobTitleMatches(TARGETS, 'Officer')).toBeNull();
    expect(jobTitleMatches(TARGETS, '')).toBeNull();
    expect(jobTitleMatches(TARGETS, null)).toBeNull();
  });

  it('says when a title cannot be read', () => {
    expect(readJobTitle('Co-FounderA former U.S').readable).toBe(false);
    expect(readJobTitle('Chief Executive Officer').readable).toBe(true);
    expect(readJobTitle('Co-Founder & CEO').readable).toBe(true);
  });

  it('reads a founder under any spelling', () => {
    expect(jobTitleMatches(TARGETS, 'Co-Founder')).toBe('Founder');
    expect(jobTitleMatches(TARGETS, 'Co-Founder & CEO')).toBe('Founder');
    expect(jobTitleMatches(TARGETS, 'Founder & CEO')).toBe('Founder');
  });
});

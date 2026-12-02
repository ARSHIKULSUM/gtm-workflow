import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { logger } from '../../utils/logger.js';
import { matchSignatures } from './signatures.js';

const require = createRequire(import.meta.url);
const log = logger.child('wappalyzer');

export interface DetectedTechnology {
  name: string;
  category: string;
  version: string | null;
  evidence: string;
  confidence: number;
  source: string;
}

interface WappalyzerApi {
  setTechnologies: (data: Record<string, unknown>) => void;
  setCategories: (data: unknown) => void;
  analyze: (items: Record<string, unknown>, technologies?: unknown[]) => Array<{
    technology: { name: string; categories: number[] };
    pattern: { value: string; match: string };
    version: string;
  }>;
  technologies: Array<{ name: string; categories: number[] }>;
  categories: Record<string, string>;
}

let api: WappalyzerApi | null = null;
let loadError: string | null = null;

function loadApi(): WappalyzerApi | null {
  if (api) return api;
  if (loadError) return null;
  try {
    const mod = require('wappalyzer/wappalyzer.js') as WappalyzerApi;
    const dir = path.dirname(require.resolve('wappalyzer/wappalyzer.js'));
    let raw: Record<string, unknown> = {};
    for (let i = 0; i < 27; i += 1) {
      const char = i ? String.fromCharCode(i + 96) : '_';
      const file = path.join(dir, 'technologies', `${char}.json`);
      if (!fs.existsSync(file)) continue;
      raw = { ...raw, ...(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>) };
    }
    mod.setTechnologies(raw);
    const categoriesFile = path.join(dir, 'categories.json');
    if (fs.existsSync(categoriesFile)) {
      mod.setCategories(JSON.parse(fs.readFileSync(categoriesFile, 'utf8')));
    }
    api = mod;
    log.info('wappalyzer technology database loaded', { technologies: mod.technologies.length });
    return api;
  } catch (err) {
    loadError = String(err);
    log.warn('wappalyzer unavailable, falling back to signature rules only', { err: String(err) });
    return null;
  }
}

export function isWappalyzerAvailable(): boolean {
  return loadApi() !== null;
}

function extractScriptSrc(html: string): string[] {
  const out: string[] = [];
  const re = /<script[^>]+src=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) out.push(match[1]);
  return out;
}

function extractMeta(html: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const re = /<meta[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const tag = match[0];
    const nameMatch = tag.match(/(?:name|property)=["']([^"']+)["']/i);
    const contentMatch = tag.match(/content=["']([^"']*)["']/i);
    if (nameMatch?.[1] && contentMatch) {
      const key = nameMatch[1].toLowerCase();
      out[key] = [...(out[key] ?? []), contentMatch[1] ?? ''];
    }
  }
  return out;
}

function extractText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectTechnologies(input: {
  url: string;
  html: string;
  headers?: Record<string, string>;
}): DetectedTechnology[] {
  const detected = new Map<string, DetectedTechnology>();

  const mod = loadApi();
  if (mod) {
    try {
      const headerValues: Record<string, string[]> = {};
      for (const [key, value] of Object.entries(input.headers ?? {})) {
        headerValues[key.toLowerCase()] = [value];
      }
      const results = mod.analyze({
        url: input.url,
        html: input.html,
        text: extractText(input.html).slice(0, 200_000),
        scriptSrc: extractScriptSrc(input.html),
        meta: extractMeta(input.html),
        headers: headerValues,
      });
      for (const result of results) {
        const name = result.technology.name;
        const category = result.technology.categories?.map((c) => mod.categories?.[String(c)] ?? `category ${c}`).join(', ') ?? 'Unknown';
        const evidence = String(result.pattern?.value ?? '').slice(0, 200);
        const existing = detected.get(name);
        if (!existing) {
          detected.set(name, {
            name,
            category: category || 'Unknown',
            version: result.version || null,
            evidence,
            confidence: 75,
            source: 'wappalyzer',
          });
        } else if (evidence && !existing.evidence) {
          existing.evidence = evidence;
        }
      }
    } catch (err) {
      log.warn('wappalyzer analysis failed', { err: String(err) });
    }
  }

  for (const match of matchSignatures(input.html)) {
    const existing = detected.get(match.name);
    if (!existing) {
      detected.set(match.name, {
        name: match.name,
        category: match.category,
        version: null,
        evidence: match.evidence,
        confidence: match.confidence,
        source: 'signature',
      });
    } else if (match.confidence > existing.confidence) {
      existing.confidence = match.confidence;
      if (!existing.evidence) existing.evidence = match.evidence;
    }
  }

  return [...detected.values()].sort((a, b) => b.confidence - a.confidence);
}

export interface SignatureRule {
  name: string;
  category: string;
  patterns: RegExp[];
  confidence: number;
}

/**
 * Deterministic signature rules used alongside Wappalyzer.
 * These cover the technologies a GTM engineer most often asks about.
 */
export const SIGNATURE_RULES: SignatureRule[] = [
  { name: 'React', category: 'JavaScript frameworks', patterns: [/data-reactroot/i, /react(?:-dom|production)?\.js/i], confidence: 85 },
  { name: 'Next.js', category: 'JavaScript frameworks', patterns: [/\/_next\/static\//i, /__NEXT_DATA__/i], confidence: 92 },
  { name: 'Vue.js', category: 'JavaScript frameworks', patterns: [/data-v-[0-9a-f]{6,}/i, /vue(?:-runtime)?\.min\.js/i], confidence: 85 },
  { name: 'Angular', category: 'JavaScript frameworks', patterns: [/ng-version/i, /angular(?:-[\w.]+)?\.min\.js/i], confidence: 80 },
  { name: 'Svelte', category: 'JavaScript frameworks', patterns: [/svelte-[\w]{6}\.js/i], confidence: 80 },
  { name: 'WordPress', category: 'CMS', patterns: [/wp-content\//i, /wp-includes\//i], confidence: 92 },
  { name: 'Shopify', category: 'eCommerce', patterns: [/cdn\.shopify\.com/i, /Shopify\.cdn/i, /myshopify\.com/i], confidence: 90 },
  { name: 'Wix', category: 'CMS', patterns: [/static\.wixstatic\.com/i, /wix-code-sdk/i], confidence: 88 },
  { name: 'Squarespace', category: 'CMS', patterns: [/static1\.squarespace\.com/i, /squarespace\.com/i], confidence: 85 },
  { name: 'HubSpot', category: 'Marketing automation', patterns: [/js\.hs-scripts\.com/i, /js\.hsforms\.net/i, /hubspot/i], confidence: 88 },
  { name: 'Salesforce', category: 'CRM', patterns: [/salesforce\.com/i, /force\.com\/lightning/i, /sfdc/i], confidence: 75 },
  { name: 'Pipedrive', category: 'CRM', patterns: [/pipedrive\.com/i], confidence: 80 },
  { name: 'Google Analytics', category: 'Analytics', patterns: [/google-analytics\.com\/analytics\.js/i, /gtag\('config'/i, /ga\('create'/i, /googletagmanager\.com/i], confidence: 90 },
  { name: 'Segment', category: 'Analytics', patterns: [/cdn\.segment\.com/i, /analytics\.load\(['"]segment/i], confidence: 88 },
  { name: 'Mixpanel', category: 'Analytics', patterns: [/cdn\.mxpnl\.com/i, /mixpanel/i], confidence: 85 },
  { name: 'Amplitude', category: 'Analytics', patterns: [/cdn\.amplitude\.com/i, /amplitude/i], confidence: 85 },
  { name: 'Hotjar', category: 'Analytics', patterns: [/static\.hotjar\.com/i, /hjid/i], confidence: 85 },
  { name: 'Intercom', category: 'Customer engagement', patterns: [/widget\.intercom\.io/i, /intercom/i], confidence: 82 },
  { name: 'Drift', category: 'Customer engagement', patterns: [/js\.driftt\.com/i], confidence: 85 },
  { name: 'Stripe', category: 'Payment providers', patterns: [/js\.stripe\.com/i, /stripe\.com\/v3/i], confidence: 90 },
  { name: 'Chargebee', category: 'Payment providers', patterns: [/chargebee\.com/i], confidence: 82 },
  { name: 'Braintree', category: 'Payment providers', patterns: [/braintree\.com/i, /assets\.braintreegateway\.com/i], confidence: 82 },
  { name: 'PayPal', category: 'Payment providers', patterns: [/paypal\.com\/sdk/i, /paypalobjects\.com/i], confidence: 85 },
  { name: 'AWS', category: 'Cloud providers', patterns: [/amazonaws\.com/i, /cloudfront\.net/i, /s3\.amazonaws\.com/i], confidence: 70 },
  { name: 'Google Cloud', category: 'Cloud providers', patterns: [/appspot\.com/i, /cloudfunctions\.net/i, /googleapis\.com/i], confidence: 70 },
  { name: 'Microsoft Azure', category: 'Cloud providers', patterns: [/azureedge\.net/i, /azurewebsites\.net/i, /blob\.core\.windows\.net/i], confidence: 75 },
  { name: 'Cloudflare', category: 'CDN', patterns: [/cloudflare/i, /cf-ray/i], confidence: 70 },
  { name: 'Vercel', category: 'Hosting', patterns: [/vercel\.app/i, /_next\/static/i], confidence: 80 },
  { name: 'Netlify', category: 'Hosting', patterns: [/netlify\.app/i, /netlify\.com\/global/i], confidence: 80 },
  { name: 'Salesforce Marketing Cloud', category: 'Marketing automation', patterns: [/exacttarget\.com/i, /marketingcloudapps/i], confidence: 80 },
  { name: 'Marketo', category: 'Marketing automation', patterns: [/munchkin\.js/i, /marketo\.com/i], confidence: 80 },
  { name: 'Zendesk', category: 'Customer engagement', patterns: [/zendesk\.com/i, /zdassets\.com/i], confidence: 75 },
  { name: 'Twilio', category: 'Communications', patterns: [/twilio\.com/i, /twiliocdn\.com/i], confidence: 80 },
  { name: 'Calendly', category: 'Scheduling', patterns: [/calendly\.com/i], confidence: 78 },
  { name: 'Drift Email', category: 'Email marketing', patterns: [/drift\.email/i], confidence: 70 },
  { name: 'Klaviyo', category: 'Email marketing', patterns: [/klaviyo\.com/i, /static\.klaviyo\.com/i], confidence: 82 },
  { name: 'Mailchimp', category: 'Email marketing', patterns: [/mailchimp\.com/i, /chimpstatic\.com/i], confidence: 78 },
  { name: 'Webflow', category: 'CMS', patterns: [/webflow\.io/i, /assets\.website-files\.com/i], confidence: 82 },
];

export interface SignatureMatch {
  name: string;
  category: string;
  evidence: string;
  confidence: number;
}

export function matchSignatures(html: string): SignatureMatch[] {
  const matches: SignatureMatch[] = [];
  for (const rule of SIGNATURE_RULES) {
    for (const pattern of rule.patterns) {
      const found = html.match(pattern);
      if (found) {
        const evidence = found[0].slice(0, 160);
        const existing = matches.find((m) => m.name === rule.name);
        if (!existing) {
          matches.push({ name: rule.name, category: rule.category, evidence, confidence: rule.confidence });
        }
        break;
      }
    }
  }
  return matches;
}

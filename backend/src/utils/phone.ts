export interface NormalizedPhone {
  e164: string;
  countryCode: string;
  national: string;
}

const DEFAULT_COUNTRY_CODES: Record<string, string> = {
  us: '1', usa: '1', 'united states': '1', 'united states of america': '1', ca: '1', canada: '1',
  gb: '44', 'united kingdom': '44', de: '49', germany: '49', fr: '33', france: '33', au: '61', australia: '61',
  nl: '31', 'netherlands': '31', ie: '353', ireland: '353',
  es: '34', it: '39', br: '55', in: '91', sg: '65', se: '46', no: '47', dk: '45',
  fi: '358', ch: '41', at: '43', nz: '64', za: '27', il: '972', ae: '971',
};

export function normalizePhone(raw: string | null | undefined, defaultCountry?: string): NormalizedPhone | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  let countryCode = '';
  if (hasPlus) {
    countryCode = digits.slice(0, digits.length > 10 ? digits.length - 9 : 1);
  } else if (defaultCountry && DEFAULT_COUNTRY_CODES[defaultCountry.toLowerCase()]) {
    const code = DEFAULT_COUNTRY_CODES[defaultCountry.toLowerCase()] ?? '';
    if (digits.startsWith(code) && digits.length > code.length + 6) {
      countryCode = code;
    } else if (digits.length >= 9) {
      // A national number for the default country: keep the country code.
      countryCode = code;
    }
  }
  const national = countryCode && digits.startsWith(countryCode) ? digits.slice(countryCode.length) : digits;
  return {
    e164: countryCode ? `+${countryCode}${national}` : `+${digits}`,
    countryCode,
    national,
  };
}

export type PhoneType = 'company_main' | 'person_direct' | 'mobile' | 'toll_free' | 'unknown';

export function classifyPhone(raw: string): PhoneType {
  const digits = raw.replace(/[^\d]/g, '');
  if (/^(?:800|833|844|855|866|877|888)/.test(digits)) return 'toll_free';
  if (/^(?:1800|1880)/.test(digits)) return 'toll_free';
  if (/^1[4-9]\d{8}$/.test(digits) || /^44(?:7|7\d)\d{8}$/.test(digits) || /^49(?:15|16|17)\d{8,10}$/.test(digits)) return 'mobile';
  return 'unknown';
}

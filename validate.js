export const LIMITS = { room: 40, description: 160, user: 24 };

export function clean(value, max) {
  if (typeof value !== 'string') return null;
  const s = value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  return s && [...s].length <= max ? s : null;
}

// Folds case, Arabic diacritics, tatweel and common letter variants.
export const normalizeName = s => s.normalize('NFKD').replace(/[\p{M}\u0640\s]/gu, '')
  .replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();

export function rateLimiter(max = 30, windowMs = 1000, now = Date.now) {
  let start = now(), count = 0;
  return () => {
    if (now() - start >= windowMs) { start = now(); count = 0; }
    return ++count <= max;
  };
}

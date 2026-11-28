// Agency clients grant access (GBP, Search Console, Ads...) to the platform's
// account, never the house agency's. The catalog stores the house address in
// grantTo and embeds it in the instruction text; this swaps both for
// PLATFORM_ACCESS_EMAIL (unset → no address at all).

const FALLBACK = "the email your account manager gives you";

export function platformAccessEmail(): string | null {
  return process.env.PLATFORM_ACCESS_EMAIL?.trim() || null;
}

export function swapAccessEmail<F extends { grantTo?: string | null; instructions?: string[] }>(field: F): F {
  if (!("grantTo" in field)) return field;
  const email = platformAccessEmail();
  const original = field.grantTo ?? "";
  const replacement = email ?? FALLBACK;
  const instructions = field.instructions?.map((line) => (original ? line.split(original).join(replacement) : line));
  return { ...field, grantTo: email, ...(instructions ? { instructions } : {}) };
}

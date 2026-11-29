/**
 * NIST SP 800-63B-style policy: length over composition rules, block known-bad values.
 * For production add a breached-password check (HIBP k-anonymity range API) at this seam.
 */
const COMMON = new Set([
  'password1234', 'password12345', 'passw0rd1234', 'qwertyuiop12', 'qwerty123456', '123456789012',
  'letmein12345', 'welcome12345', 'administrator', 'changeme1234', 'iloveyou1234', 'kenya2026kenya',
  'casepilot1234', 'advocates1234', 'commission123',
]);

export function validatePassword(pw: string, ctx: { email: string; fullName?: string }): string[] {
  const problems: string[] = [];
  if (pw.length < 12) problems.push('Use at least 12 characters.');
  if (pw.length > 128) problems.push('Use at most 128 characters.');
  const lower = pw.toLowerCase();
  if (COMMON.has(lower)) problems.push('This password is too common.');
  if (/^(.)\1+$/.test(pw)) problems.push('Do not repeat a single character.');
  if (new Set(pw).size < 6) problems.push('Use more varied characters.');
  const local = ctx.email.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && lower.includes(local)) problems.push('Do not include your email name.');
  for (const part of (ctx.fullName ?? '').toLowerCase().split(/\s+/)) {
    if (part.length >= 4 && lower.includes(part)) {
      problems.push('Do not include your name.');
      break;
    }
  }
  return problems;
}

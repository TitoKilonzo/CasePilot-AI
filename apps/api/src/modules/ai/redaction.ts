/**
 * Reversible pseudonymisation applied BEFORE any text leaves the system (data minimisation).
 *
 *   "Miriam Njoroge emailed k.waweru@firm.co.ke"  ->  "{PERSON_1} emailed {EMAIL_1}"
 *
 * The token<->value map lives only in memory for the duration of one request. After the model
 * answers, tokens are swapped back so the officer reads real names; the provider never sees them.
 *
 * Honest limits: this is pattern + known-entity based. It cannot catch every identifying detail
 * in free text (nicknames, indirect descriptions). It reduces exposure; it does not replace the
 * processor agreement / DPIA that governs what the provider may do with residual data.
 */

export type EntityKind = 'PERSON' | 'ADVOCATE' | 'FIRM' | 'EMAIL' | 'PHONE' | 'KRA_PIN' | 'ID_NUMBER' | 'ACCOUNT';

const NAME_STOP = new Set(['advocates', 'advocate', 'associates', 'company', 'limited', 'partners', 'partnership', 'chambers', 'group', 'firm', 'legal', 'services', 'law', 'and', 'the', 'mrs', 'miss', 'prof', 'esq']);
const TOKEN_RE = /\{(PERSON|ADVOCATE|FIRM|EMAIL|PHONE|KRA_PIN|ID_NUMBER|ACCOUNT)_(\d{1,3})\}/g;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const PATTERNS: Array<{ kind: EntityKind; re: RegExp; group?: number }> = [
  { kind: 'EMAIL', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g },
  { kind: 'PHONE', re: /(?<![\d])(?:\+?254|0)[\s-]?[17]\d{2}[\s-]?\d{3}[\s-]?\d{3}(?![\d])/g },
  { kind: 'KRA_PIN', re: /\b[AP]\d{9}[A-Z]\b/g },
  { kind: 'ID_NUMBER', re: /\b(?:national\s+id|id\s*(?:no\.?|number|card)?|identity\s*(?:card|no\.?|number)?|passport)\b[^\d\n]{0,15}(\d{6,9})\b/gi, group: 1 },
  { kind: 'ACCOUNT', re: /(?<![\d{])\d{9,16}(?![\d}])/g },
];

export class Redactor {
  private readonly valueToToken = new Map<string, string>();
  private readonly tokenToValue = new Map<string, string>();
  private readonly counters = new Map<EntityKind, number>();
  private readonly aliases: Array<{ alias: string; token: string; re: RegExp }> = [];
  /** Number of substitutions performed (for metrics / risk flags). */
  count = 0;

  private tokenFor(kind: EntityKind, original: string): string {
    const key = `${kind}:${original.toLowerCase()}`;
    let token = this.valueToToken.get(key);
    if (!token) {
      const n = (this.counters.get(kind) ?? 0) + 1;
      this.counters.set(kind, n);
      token = `{${kind}_${n}}`;
      this.valueToToken.set(key, token);
      this.tokenToValue.set(token, original);
    }
    return token;
  }

  /** Register an entity the system KNOWS is personal data (party names, firm, contact email). */
  addKnown(kind: EntityKind, value: string | null | undefined): void {
    const v = value?.trim();
    if (!v || v.length < 2) return;
    const token = this.tokenFor(kind, v);
    const parts = new Set<string>([v]);
    for (const p of v.split(/[\s,]+/)) {
      const clean = p.replace(/^[.()]+|[.()]+$/g, '');
      if (clean.length >= 4 && !NAME_STOP.has(clean.toLowerCase())) parts.add(clean);
    }
    for (const alias of parts) {
      if (this.aliases.some((a) => a.alias.toLowerCase() === alias.toLowerCase())) continue;
      this.aliases.push({ alias, token, re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(alias)}(?![\\p{L}\\p{N}])`, 'giu') });
    }
    this.aliases.sort((a, b) => b.alias.length - a.alias.length);
  }

  redact(text: string): string {
    // Structured identifiers FIRST: otherwise a name alias would chew into "miriam@mail.example"
    // and leave the domain behind (and break the round-trip).
    let out = text;
    for (const { kind, re, group } of PATTERNS) {
      out = out.replace(re, (...m: unknown[]) => {
        const whole = m[0] as string;
        const captured = group ? (m[group] as string) : whole;
        this.count += 1;
        const token = this.tokenFor(kind, captured);
        return group ? whole.replace(captured, token) : token;
      });
    }
    for (const { re, token } of this.aliases) {
      out = out.replace(re, () => {
        this.count += 1;
        return token;
      });
    }
    return out;
  }

  /**
   * For attacker-controlled labels (file names): names are often glued together ("MiriamNjoroge.pdf"),
   * so match aliases as substrings. Over-redacts rather than under-redacts.
   */
  redactLoose(text: string): string {
    let out = this.redact(text);
    for (const { alias, token } of this.aliases) {
      if (alias.length < 5) continue;
      out = out.replace(new RegExp(escapeRe(alias), 'gi'), () => {
        this.count += 1;
        return token;
      });
    }
    return out;
  }

  /** Swap tokens back to the real values (only tokens THIS request issued). */
  rehydrate(text: string): string {
    return text.replace(TOKEN_RE, (t) => this.tokenToValue.get(t) ?? t);
  }

  /** Remove tokens this request never issued (model hallucinated a placeholder). */
  scrubUnknownTokens(text: string): { text: string; scrubbed: number } {
    let scrubbed = 0;
    const out = text.replace(TOKEN_RE, (t) => {
      if (this.tokenToValue.has(t)) return t;
      scrubbed += 1;
      return '[unknown reference]';
    });
    return { text: out, scrubbed };
  }

  /** Deep-map every string in a JSON-like value. */
  mapStrings<T>(value: T, fn: (s: string) => string): T {
    if (typeof value === 'string') return fn(value) as unknown as T;
    if (Array.isArray(value)) return value.map((v) => this.mapStrings(v, fn)) as unknown as T;
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, this.mapStrings(v, fn)])) as T;
    }
    return value;
  }
}

# AI agent threat model

Scope: the AI gateway (`apps/api/src/modules/ai/*`) and the platform controls it relies on. Method: STRIDE per trust boundary, cross-referenced to OWASP Top 10 for LLM Applications. Status values: **Mitigated** (control + automated test), **Partial** (control exists, known gap), **Open** (needs work or an organisational decision).

## Assets
1. Confidential complaint data (complainant/advocate identities, allegations, evidence text).
2. Integrity of AI drafts (a fabricated citation or an implied finding can prejudice a case).
3. Audit ledger integrity.
4. Provider credentials and session secrets.
5. Availability and cost budget of the AI service.

## Trust boundaries
| # | Boundary | Untrusted side |
|---|----------|----------------|
| B1 | Browser → API | Everything: body, headers, ids |
| B2 | Case content → prompt | Complaint text, evidence text, filenames (may be attacker-authored by a complainant or advocate) |
| B3 | API → model provider | Provider is a third-party processor and its output is untrusted |
| B4 | Model output → UI/DB | Output may contain injected instructions, links, HTML, fabricated citations |
| B5 | API → PostgreSQL | DB operators (insider risk) |
| B6 | Public portal → public assistant | Anonymous internet |

## Prompt-injection defence (six layers, none relied on alone)
1. **Least agency.** Agents have no tools, no network, no write access, no memory. A fully hijacked model can only emit text.
2. **Structural isolation.** Case data is wrapped in nonce-delimited untrusted-data blocks; the nonce is random per run so content cannot forge a closing delimiter. A canary string detects system-prompt leakage.
3. **Sanitisation.** Control/bidi characters removed, size caps per field and in total.
4. **Detection (heuristic, advisory).** `injection.ts` scores instruction-override, role-play, exfiltration and delimiter-forging patterns. Medium+ sets `injectionSuspected`, surfaces a warning to the reviewer, and refuses the public assistant. It is a tripwire, not the primary control.
5. **Strict output contract.** zod `.strict()` schema per agent; only known reference ids (C#/E#/T#/S#/A#); legal quotes must be verbatim substrings of supplied approved passages; links, images, HTML and secret-shaped strings rejected; verdict language ("is guilty", "misconduct established") rejected or flagged.
6. **Human gate.** Every draft is `NEEDS_REVIEW`; approval requires a different user (four-eyes, configurable) and is audited.

## STRIDE
| ID | Threat | Control | Status |
|----|--------|---------|--------|
| S1 | Credential stuffing / account takeover | scrypt, lockout, rate limit, TOTP MFA (mandatory in prod), timing-equalised failures | Mitigated |
| S2 | Session theft / fixation | Opaque server-side sessions, hashed at rest, HttpOnly + SameSite=Strict (+`__Host-` in prod), rotate on login, revoke on password change | Mitigated |
| S3 | CSRF | Per-session HMAC token, Origin/Sec-Fetch-Site guard, JSON-only bodies | Mitigated |
| T1 | Direct prompt injection by officer | Layers 1–6 | Mitigated (residual: semantic manipulation of a summary — human review) |
| T2 | Indirect injection via complaint/evidence text | Layers 1–6 | Mitigated / Partial (heuristics can be evaded; relies on 1, 5, 6) |
| T3 | Audit tampering | Hash chain, DB triggers reject UPDATE/DELETE/TRUNCATE, `verify()` | Mitigated vs. app compromise; Partial vs. DBA (publish chain head off-site) |
| T4 | Run record tampering | AIRun state-transition + no-delete triggers | Mitigated |
| R1 | Repudiation of approval | Reviewer id, agent version, prompt hash, output hash in ledger | Mitigated |
| I1 | PII to provider | Pseudonymisation of names/emails/phones/IDs, data minimisation per agent, `AI_DATA_PROCESSING_APPROVED` prod gate | Partial (regex NER misses free-text identifiers) |
| I2 | IDOR / cross-case read via AI | Case-scoped SQL + predicate; 404 for unauthorised; ADMIN has no case content | Mitigated |
| I3 | Model leaks system prompt / other data | Canary + overlap check; model never sees other cases | Mitigated |
| I4 | Output exfiltration via markdown image/link | Links/images/HTML stripped; UI renders text inertly, https-only source links | Mitigated |
| I5 | Audit log leaks content | Metadata = ids, hashes, counts only | Mitigated |
| D1 | Cost / DoS | Per-user concurrency, daily runs and tokens, global cap, request/response size caps, provider timeout, circuit breaker | Mitigated (single instance; use Redis to scale out) |
| D2 | Provider outage | Breaker + retry with jitter; job fails closed, no partial draft stored | Mitigated |
| E1 | Privilege escalation | RBAC matrix, mass-assignment rejected, role not accepted from client | Mitigated |
| E2 | SSRF through AI_BASE_URL | https + host allow-list, private ranges refused in prod, `redirect:'error'` | Mitigated |
| E3 | Hallucinated law | Grounded agents abstain without calling the model when no approved passage exists; quote verification | Mitigated (quality bounded by corpus) |
| E4 | Public assistant abuse | Flag-gated, no case data, approved public sources only, per-IP + global limits | Mitigated |

## OWASP LLM Top 10 mapping
LLM01 Prompt injection → layers 1–6 · LLM02 Sensitive info disclosure → I1, I3, I5 · LLM03 Supply chain → `npm audit` gate in CI, provider host pinning · LLM04 Data poisoning → only counsel-approved sources retrievable · LLM05 Improper output handling → B4 controls · LLM06 Excessive agency → no tools · LLM07 System prompt leakage → canary · LLM08 Vector/embedding weaknesses → n/a (lexical FTS over approved passages) · LLM09 Misinformation → grounding, abstention, mandatory review · LLM10 Unbounded consumption → D1.

## Residual risks requiring decisions
- Evidence upload, private storage and malware scanning are not built; AI only sees text already stored on the case.
- Redaction is pattern-based. Quantify its recall on real (approved) samples before enabling a live provider.
- DPIA and processor agreement must be signed before `AI_DATA_PROCESSING_APPROVED=true`.
- Prompt/model changes require re-running the evaluation set (citation correctness, unsupported-claim rate, injection corpus).

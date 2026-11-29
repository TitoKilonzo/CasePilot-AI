# System design

## Components
```
Browser (React) ──HTTPS, same origin──▶ Reverse proxy / Vercel rewrite ──▶ API (Express, Node 22)
                                                                         ├─ middleware: context, helmet, origin, CSRF, rate limit, auth
                                                                         ├─ modules: auth · cases · audit · ai
                                                                         └─ Prisma (pg adapter) ──TLS──▶ PostgreSQL
                                                          AI gateway ──HTTPS allow-list──▶ LLM provider (or offline DemoProvider)
```
Same-origin deployment is required: session cookies are `SameSite=Strict`, so a web app on `vercel.app` and an API on `onrender.com` cannot share them. Proxy `/api/*` to the API and set `TRUST_PROXY`.

## AI request pipeline
authorise (RBAC) → load case via scoped query → idempotency check → budget (concurrency, user daily runs/tokens, global cap) → data minimisation per agent → sanitise → pseudonymise → injection scan → build nonce-delimited prompt + canary → provider adapter → output guard (schema, refs, quotes, verdict/secret/link/leak checks) → rehydrate tokens → persist draft (`NEEDS_REVIEW`) → audit → human review (approve/reject, four-eyes).
Terminal states: `ABSTAINED` (no approved source), `BLOCKED` (guard rejected), `FAILED` (provider), `APPROVED`, `REJECTED`.

## Data model highlights
User, Session (hashed token), CaseRecord, Evidence (hash, storage key never returned), CaseTimeline, AIRun (immutable inputs/outputs, state machine trigger), LegalSource/LegalPassage (approval CHECK, GIN FTS), AuditEvent (seq, prevHash, hash; append-only triggers).

## Roles
REGISTRY_OFFICER (creates cases, sees own), CASE_OFFICER (assigned), ADR_OFFICER / PROSECUTION_OFFICER (by stage), INVESTIGATION_SUPERVISOR (all cases, reviewer), ADMIN (users, audit; **no case content**). Matrix lives in `modules/auth/policy.ts`; SQL filter and in-memory predicate are tested to agree.

## Architecture decisions
| ADR | Decision | Why / trade-off |
|-----|----------|-----------------|
| 1 | Opaque server-side sessions, not JWT | Instant revocation, idle/absolute timeouts; costs a DB lookup per request |
| 2 | scrypt (N=2^16,r=8,p=2), params stored in hash | Built into Node, memory-hard; argon2id is an acceptable future swap |
| 3 | Hash-chained audit with DB triggers | Tamper-evident even against app bugs; single advisory lock limits write throughput |
| 4 | Rust-free Prisma client + pg adapter | No native engine download, smaller attack surface |
| 5 | Agents have no tools | Removes whole classes of injection impact |
| 6 | Abstain instead of guess | Legal output only from approved passages |
| 7 | Four-eyes review | Prevents self-approval; may need relaxing for one-supervisor teams (`AI_REVIEW_FOUR_EYES`) |
| 8 | Fail-closed env validation | Production refuses default secrets, http, non-TLS DB, MFA off, private AI URL |
| 9 | ADMIN separated from case data | Separation of duties |

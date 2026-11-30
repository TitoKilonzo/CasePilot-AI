# CasePilot AI

**From Complaint to Accountability.** A competition-ready LegalTech case-management prototype for the Advocates Complaints Commission (ACC), Kenya.


## Product scope

- Public complaint intake and tracking concept
- ACC operations dashboard and case register
- Investigation workspace and evidence timeline
- Multi-provider AI task orchestration (intake, evidence, investigation, legal research, citizen support and analytics)
- Human approval gates, audit-ready event model and role-based access foundation
- Forged Carbon, Titan Silver and Modena Yellow visual system

## Stack

- Web: React, TypeScript, Vite, Lucide React, Recharts
- API: Node.js, Express, TypeScript, Zod, Helmet, rate limiting
- Data: PostgreSQL + Prisma ORM
- AI: provider-neutral OpenAI-compatible adapter; credentials stay on the server

## Requirements

- Node.js 20.19+ (Node 22 recommended)
- PostgreSQL 15+
- An AI provider API key is optional; the app includes a safe demo mode when no key is configured.

## Local setup

1. `npm install`
2. `docker compose up -d db db-test` (PostgreSQL on 5432 / test DB on 54329) and copy `apps/api/.env.example` to `apps/api/.env`.
3. `npm run db:generate && npm run db:deploy`
4. `npm run db:seed` — creates demo accounts (synthetic data, development only; refuses to run in production):

 

5. `npm run dev` — web http://localhost:5173 (proxies `/api`), API http://localhost:4000/api/health
6. Real users: `npm run user:create -- --email you@example.org --role ADMIN`

## Security model in one paragraph

Cookie sessions (opaque, server-side) + CSRF token, TOTP MFA, RBAC with case-level authorization, hash-chained append-only audit ledger, fail-closed production config. The AI gateway runs tool-less agents behind authorisation, budgets, redaction, injection defences, strict output validation, grounded-or-abstain legal answers and mandatory human review. Details: `docs/ARCHITECTURE.md`, `docs/AI-THREAT-MODEL.md`, `docs/AI-GOVERNANCE.md`, `docs/SECURITY-REVIEW.md`, `docs/DEPLOYMENT.md`.

## Current implementation status

Implemented: public site (Home, About, Services, Resources, Contact with dropdown navigation), sign-in/sign-out, auth, RBAC, cases API, audit, AI gateway and review workflow, public assistant (flag-gated), web login/MFA and AI drafts UI. Not implemented: evidence upload/storage/malware scanning, public complaint intake, live dashboards (static illustrative data), production legal corpus (counsel must approve sources), DPIA sign-off.

## Engineering notes

- Complaint allegations are stored as allegations, never as established findings by default.
- AI-generated content is labelled as a draft and requires human review.
- Uploaded documents must be stored privately in production; never expose storage buckets publicly.
- Add malware scanning, MIME/content validation, encryption-at-rest, retention policies, backups, SSO/MFA and a formal threat model before handling real complaints.
- Production deployment requires HTTPS, managed PostgreSQL, private object storage, secrets management, monitoring, alerting and tested restore procedures.

## ACC workflow alignment

The prototype models complaint intake, review/investigation, possible in-house ADR and possible prosecution referral. The exact workflow, legal rules, statutory timelines and access policies must be validated with ACC stakeholders and qualified Kenyan legal practitioners before any operational use.

## Testing

`npm test` runs 143 tests against a real PostgreSQL (`TEST_DATABASE_URL`, default `postgresql://postgres@127.0.0.1:54329/casepilot_test`). `npm run typecheck` and `npm run build` are also run in CI (`.github/workflows/ci.yml`). The dataset is fictional.

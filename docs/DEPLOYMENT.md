# Deployment

## Topology
One public origin. Static web (Vercel or nginx) and `/api/*` proxied to the API (Render, container, VM). With Vercel, add a rewrite `/api/(.*)` → `https://<api-host>/api/$1`. Set `VITE_API_URL` empty (same-origin).

`apps/web/vercel.json` already sets security headers (CSP, HSTS, frame denial) and an `/api` rewrite: replace `YOUR-API-HOST.example` with your API host.

## API environment (see `apps/api/.env.example`)
Required in production: `NODE_ENV=production`, `DATABASE_URL` (with `sslmode=require|verify-full`), `SESSION_SECRET` (≥32 random chars), `DATA_ENCRYPTION_KEY` (`openssl rand -base64 32`), `WEB_ORIGIN` (https bare origin), `TRUST_PROXY` (number of proxies, ≥1).
MFA is forced on in production. Optional live AI: `AI_BASE_URL=https://api.groq.com/openai/v1`, `AI_API_KEY` (Groq), `AI_MODEL`, `AI_ALLOWED_HOSTS=api.groq.com` and `AI_DATA_PROCESSING_APPROVED=true` only after DPIA/processor sign-off. The process refuses to start on any weak setting.

## Steps
1. `npm ci && npm run build`
2. `npm run db:deploy` (`prisma migrate deploy`) as a release step.
3. Create the first admin: `npm run user:create -- --email … --role ADMIN` (prints a one-time password; forced change at first login).
4. `npm --workspace apps/api run start`.
5. Schedule `npm run audit:verify` and store the printed chain head off-site (WORM bucket/email) to detect DBA-level tampering.

## Database hardening
Application role: SELECT/INSERT/UPDATE/DELETE on tables, no superuser, no ownership, no `ALTER`/`TRIGGER` rights; migrations run with a separate owner role. Enable encrypted backups and test point-in-time restore.

## Not yet in place
Private evidence storage, malware scanning, Redis-backed rate limits for multi-instance, central log shipping/alerting, penetration test.

## Demo deployments
The demo seed (`@casepilotai.org` accounts with a shared password) is blocked when `NODE_ENV=production` because production forces MFA and forbids shared credentials. For a public demo use a non-production environment with synthetic data only, behind an access gate; never reuse that database for real cases.

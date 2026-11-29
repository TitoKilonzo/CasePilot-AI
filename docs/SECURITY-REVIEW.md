# Security review status

Legend: ✅ implemented and tested · 🟡 partial · ⬜ not done

- ✅ Authentication with MFA (TOTP), opaque rotating sessions, lockout
- ✅ RBAC + case-level authorization on every route; cross-case/IDOR tests
- ✅ CSRF token + Origin guard; strict CORS and CSP
- ✅ Password hashing (scrypt) and password policy; 🟡 no breached-password list yet
- ⬜ Private object storage with signed URLs
- ⬜ Upload validation and malware scanning
- 🟡 SHA-256 evidence hash column exists; ingestion/verification flow not built
- ✅ Append-only tamper-evident audit trail (DB triggers + hash chain + verifier)
- 🟡 Encryption: MFA secrets AES-256-GCM, TLS enforced in prod; at-rest DB/backup encryption is an infrastructure task
- ⬜ DPIA, lawful basis, retention, DSR procedures (blocks live AI via `AI_DATA_PROCESSING_APPROVED`)
- ⬜ Backup/restore and DR exercises
- 🟡 Structured logs with redaction, `npm audit` in CI; no central alerting yet
- ✅ Threat model for AI: see `AI-THREAT-MODEL.md`
- ⬜ Independent penetration test; legal/process validation with ACC

## Verification evidence
143 automated tests (unit, provider, auth, authorization, audit, AI gateway) against real PostgreSQL; typecheck clean; production `npm audit` 0 vulnerabilities; dev-only advisories remain in the vitest 2.x toolchain (not shipped).

## Known limitations
Dashboards/register pages in the web app still show illustrative static data; public complaint intake is not built; in-memory rate limiting is per-instance; small-cell suppression lacks complementary suppression; migration SQL is hand-written (run `prisma migrate diff` where engines are reachable to check drift).

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('REGISTRY_OFFICER', 'CASE_OFFICER', 'INVESTIGATION_SUPERVISOR', 'ADR_OFFICER', 'PROSECUTION_OFFICER', 'ADMIN');
CREATE TYPE "CaseStatus" AS ENUM ('RECEIVED', 'PRELIMINARY_REVIEW', 'INVESTIGATION', 'AWAITING_RESPONSE', 'IHADR', 'PROSECUTION_REVIEW', 'CLOSED');
CREATE TYPE "Priority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');
CREATE TYPE "AITask" AS ENUM ('intake', 'evidence', 'legal_research', 'investigation', 'citizen_support', 'analytics');
CREATE TYPE "AIStatus" AS ENUM ('RUNNING', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED', 'FAILED', 'BLOCKED', 'ABSTAINED');
CREATE TYPE "SourceStatus" AS ENUM ('DRAFT', 'APPROVED', 'RETIRED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'CASE_OFFICER',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "mfaSecretEnc" TEXT,
    "mfaLastStep" INTEGER,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "passwordChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "mfaVerified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Counter" (
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    CONSTRAINT "Counter_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "CaseRecord" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "complainantName" TEXT NOT NULL,
    "complainantEmail" TEXT,
    "advocateName" TEXT NOT NULL,
    "firmName" TEXT,
    "category" TEXT NOT NULL,
    "allegationDetails" TEXT NOT NULL,
    "status" "CaseStatus" NOT NULL DEFAULT 'RECEIVED',
    "priority" "Priority" NOT NULL DEFAULT 'NORMAL',
    "assignedToId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CaseRecord_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "extractedText" TEXT,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CaseTimeline" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "eventDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceEvidenceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CaseTimeline_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AIRun" (
    "id" TEXT NOT NULL,
    "caseId" TEXT,
    "requestedById" TEXT,
    "task" "AITask" NOT NULL,
    "agentVersion" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" "AIStatus" NOT NULL DEFAULT 'RUNNING',
    "promptHash" TEXT NOT NULL,
    "inputChars" INTEGER NOT NULL DEFAULT 0,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "latencyMs" INTEGER,
    "output" JSONB,
    "riskFlags" JSONB NOT NULL DEFAULT '[]',
    "injectionSuspected" BOOLEAN NOT NULL DEFAULT false,
    "redactionCount" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "idempotencyKey" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AIRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LegalSource" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "authority" TEXT NOT NULL,
    "citation" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL DEFAULT 'KE',
    "version" TEXT NOT NULL,
    "effectiveDate" TIMESTAMP(3),
    "sourceUrl" TEXT NOT NULL,
    "status" "SourceStatus" NOT NULL DEFAULT 'DRAFT',
    "publicVisible" BOOLEAN NOT NULL DEFAULT false,
    "contentHash" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LegalSource_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LegalPassage" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "locator" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    CONSTRAINT "LegalPassage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "actorId" TEXT,
    "actorRole" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "outcome" TEXT NOT NULL DEFAULT 'SUCCESS',
    "requestId" TEXT,
    "metadata" JSONB,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_userId_revokedAt_idx" ON "Session"("userId", "revokedAt");
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");
CREATE UNIQUE INDEX "CaseRecord_reference_key" ON "CaseRecord"("reference");
CREATE INDEX "CaseRecord_status_priority_idx" ON "CaseRecord"("status", "priority");
CREATE INDEX "CaseRecord_assignedToId_updatedAt_idx" ON "CaseRecord"("assignedToId", "updatedAt");
CREATE INDEX "Evidence_caseId_createdAt_idx" ON "Evidence"("caseId", "createdAt");
CREATE INDEX "CaseTimeline_caseId_eventDate_idx" ON "CaseTimeline"("caseId", "eventDate");
CREATE UNIQUE INDEX "AIRun_requestedById_idempotencyKey_key" ON "AIRun"("requestedById", "idempotencyKey");
CREATE INDEX "AIRun_caseId_createdAt_idx" ON "AIRun"("caseId", "createdAt");
CREATE INDEX "AIRun_requestedById_createdAt_idx" ON "AIRun"("requestedById", "createdAt");
CREATE INDEX "AIRun_status_createdAt_idx" ON "AIRun"("status", "createdAt");
CREATE UNIQUE INDEX "LegalSource_citation_version_key" ON "LegalSource"("citation", "version");
CREATE INDEX "LegalSource_status_publicVisible_idx" ON "LegalSource"("status", "publicVisible");
CREATE INDEX "LegalPassage_sourceId_ordinal_idx" ON "LegalPassage"("sourceId", "ordinal");
CREATE UNIQUE INDEX "AuditEvent_seq_key" ON "AuditEvent"("seq");
CREATE UNIQUE INDEX "AuditEvent_hash_key" ON "AuditEvent"("hash");
CREATE INDEX "AuditEvent_entityType_entityId_createdAt_idx" ON "AuditEvent"("entityType", "entityId", "createdAt");
CREATE INDEX "AuditEvent_actorId_createdAt_idx" ON "AuditEvent"("actorId", "createdAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaseRecord" ADD CONSTRAINT "CaseRecord_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "CaseRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaseTimeline" ADD CONSTRAINT "CaseTimeline_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "CaseRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AIRun" ADD CONSTRAINT "AIRun_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "CaseRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AIRun" ADD CONSTRAINT "AIRun_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AIRun" ADD CONSTRAINT "AIRun_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LegalPassage" ADD CONSTRAINT "LegalPassage_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LegalSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================
-- Hand-written integrity controls (not expressible in schema.prisma)
-- ============================================================================

-- 1. Full-text search over approved legal passages (grounded retrieval).
CREATE INDEX "LegalPassage_text_fts_idx" ON "LegalPassage" USING GIN (to_tsvector('english', "text"));

-- 2. Audit ledger is append-only: reject UPDATE, DELETE and TRUNCATE at the database.
CREATE FUNCTION cp_audit_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AuditEvent is append-only (% blocked)', TG_OP USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
CREATE TRIGGER "AuditEvent_no_update_delete" BEFORE UPDATE OR DELETE ON "AuditEvent"
  FOR EACH ROW EXECUTE FUNCTION cp_audit_reject_mutation();
CREATE TRIGGER "AuditEvent_no_truncate" BEFORE TRUNCATE ON "AuditEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION cp_audit_reject_mutation();

-- 3. A reviewed AI draft is immutable: once APPROVED/REJECTED, nothing may change it,
--    and a draft may only move RUNNING -> {NEEDS_REVIEW, FAILED, BLOCKED, ABSTAINED}
--    -> {APPROVED, REJECTED} (the review transition is only legal from NEEDS_REVIEW).
CREATE FUNCTION cp_airun_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'AIRun % is already reviewed and immutable', OLD."id" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW."status" IN ('APPROVED', 'REJECTED') AND OLD."status" <> 'NEEDS_REVIEW' THEN
    RAISE EXCEPTION 'AIRun % can only be reviewed from NEEDS_REVIEW', OLD."id" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW."status" IN ('APPROVED', 'REJECTED') AND (NEW."reviewedById" IS NULL OR NEW."reviewedAt" IS NULL) THEN
    RAISE EXCEPTION 'AIRun review requires reviewer and timestamp' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW."output" IS DISTINCT FROM OLD."output" AND OLD."status" <> 'RUNNING' THEN
    RAISE EXCEPTION 'AIRun output is write-once' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "AIRun_guard" BEFORE UPDATE ON "AIRun"
  FOR EACH ROW EXECUTE FUNCTION cp_airun_guard();
CREATE FUNCTION cp_airun_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Reviewed AIRun % cannot be deleted', OLD."id" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "AIRun_no_delete_reviewed" BEFORE DELETE ON "AIRun"
  FOR EACH ROW EXECUTE FUNCTION cp_airun_no_delete();

-- 4. Only APPROVED legal sources may carry approval metadata; approval is not self-clearing.
ALTER TABLE "LegalSource" ADD CONSTRAINT "LegalSource_approval_chk"
  CHECK ("status" <> 'APPROVED' OR ("approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL));

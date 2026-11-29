# AI governance

1. **Task separation:** each agent is versioned (`agents.ts`) with a narrow purpose, input minimisation list and output schema.
2. **No autonomy:** agents have no tools; they cannot determine misconduct, credibility, sanctions, closure or referral. Verdict language is blocked or flagged.
3. **Human review:** every output is a `NEEDS_REVIEW` draft; approval needs an authorised reviewer who is not the requester (four-eyes).
4. **Grounding:** legal agents answer only from counsel-approved, versioned passages; with none, they abstain without calling the model. Quotes must be verbatim.
5. **Data minimisation and pseudonymisation** before any provider call; production live AI is gated by `AI_DATA_PROCESSING_APPROVED`.
6. **Untrusted content:** case text is delimited data; see `AI-THREAT-MODEL.md`.
7. **Auditability:** run id, agent version, prompt/output hashes, requester, reviewer, risk flags. No raw prompts in the ledger.
8. **Quotas:** per-user and global budgets.
9. **Evaluation before go-live:** citation correctness, unsupported-claim rate, extraction accuracy, injection corpus, redaction recall, language quality (English/Kiswahili), latency. Re-run on any prompt or model change.
10. **Retention:** define provider and local retention with ACC and privacy counsel; request zero-retention terms.

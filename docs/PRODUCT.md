# Product requirements and scope

## Primary users

- Public complainant or authorized representative
- Registry officer
- Case officer / investigator
- Investigation supervisor
- In-house ADR officer
- Prosecution officer
- System administrator

## Core lifecycle

1. Complaint is received and registered with a unique reference.
2. Registry validates required particulars and supporting material.
3. Authorized officer reviews mandate, particulars and available evidence.
4. Where appropriate, the advocate is asked to provide an explanation.
5. Investigation activity and evidence are recorded.
6. The authorized human decision-maker determines the appropriate next step.
7. The case may proceed to in-house ADR, prosecution review, closure or another legally appropriate route.
8. Complainant-facing updates are released only after authorized review.

## AI capabilities

| Capability | Input | Output | Human control |
|---|---|---|---|
| Intake intelligence | Complaint text | Extracted particulars and gaps | Officer validates before registration |
| Evidence analyst | Supplied documents | Inventory and sourced timeline | Investigator verifies every event |
| Legal research | Approved source library | Research summary with citations | Qualified counsel verifies authority |
| Investigation copilot | Authorized case context | Neutral brief and checklist | Investigator owns findings |
| Citizen support | Approved process information | Plain-language answers | Escalation for legal advice or uncertainty |
| Operations analyst | Aggregate metrics | Trends and hypotheses | Management interprets and approves |

## Non-functional requirements

- Confidentiality, integrity and availability appropriate to legal case records.
- Least-privilege access and case-level authorization.
- Complete, append-only audit history in production.
- Secure private document storage, encryption and malware scanning.
- AI outputs are labelled, traceable and subject to human review.
- Accessibility, responsive design and English/Kiswahili support.
- Tested backup, restoration, incident response and retention processes.

## Explicit exclusions

- Automated guilt, misconduct or credibility scoring.
- Autonomous rejection, closure, referral, prosecution or disciplinary outcomes.
- Public exposure of advocate complaint history or confidential evidence.
- AI-generated legal citations presented as verified authority without source checking.

# AI Staff Workshop Results

**Run:** `workshop-md-review-2026-12-23`  
**Executed:** 2026-12-23 08:41:35 IST (`2026-12-23T03:11:35.340Z`)  
**Per-agent evaluation timestamp:** 2026-12-23 08:41:35.340 IST for all ten results  
**Mode:** deterministic synthetic evaluation; no API server or database workflow was started  
**Branches:** 15 — Brookefield AECS; 20 — Indiranagar 80 Feet Road  
**Result:** 10/10 agent-and-branch evaluations verified; no simulated blockers

## Per-agent evidence

| Agent | Branch | Expected → actual | Additional checks | Deadline (IST) | Evidence | Simulated audit reference | Blocker / gap |
|---|---|---|---|---|---|---|---|
| AI Head | 15 · Brookefield AECS | `would_escalate` → `would_escalate` | 120 staffed-minute escalation; independent branch-manager closure passed | 23 Dec 10:41 | `fixture:staff-review-18:record`, `fixture:staff-review-18:attempt`, `fixture:staff-review-18:review` | `workshop:workshop-md-review-2026-12-23:ai_head:15` | None |
| Sales | 15 · Brookefield AECS | `would_assign` → `would_assign` | Owner routed to the branch's eligible synthetic sales user; converted lead suppressed | 23 Dec 08:46 | `fixture:lead-new-01:record`, `fixture:lead-new-01:attempt`, `fixture:lead-new-01:review`, `scenario:converted:lead-new-01` | `workshop:workshop-md-review-2026-12-23:sales:15` | None |
| Renewal | 15 · Brookefield AECS | `would_run` → `would_run` | Due renewal queued; verified renewal suppressed | 24 Dec 08:41 | `fixture:renewal-review-15:record`, `fixture:renewal-review-15:attempt`, `fixture:renewal-review-15:review`, `scenario:renewal_settled:branch-15:settlement` | `workshop:workshop-md-review-2026-12-23:renewal:15` | None |
| Dues | 15 · Brookefield AECS | `would_run` → `would_run` | Unpaid balance flagged read-only; settlement suppressed; zero finance writes | 23 Dec 09:41 | `scenario:dues_due:branch-15:ledger-read`, `scenario:dues_settled:branch-15:settlement` | `workshop:workshop-md-review-2026-12-23:dues:15` | None |
| Telecaller | 15 · Brookefield AECS | `would_run` → `would_run` | Callback queue item prepared; zero calls, messages, or provider requests | 23 Dec 09:11 | `scenario:callback-request-15:request`, `scenario:callback-request-15:queue` | `workshop:workshop-md-review-2026-12-23:telecaller:15` | None |
| AI Head | 20 · Indiranagar 80 Feet Road | `would_escalate` → `would_escalate` | 120 staffed-minute escalation; independent branch-manager closure passed | 23 Dec 10:41 | `fixture:staff-review-19:record`, `fixture:staff-review-19:attempt`, `fixture:staff-review-19:review` | `workshop:workshop-md-review-2026-12-23:ai_head:20` | None |
| Sales | 20 · Indiranagar 80 Feet Road | `would_assign` → `would_assign` | Owner routed to the branch's eligible synthetic sales user; converted lead suppressed | 23 Dec 08:46 | `fixture:lead-new-20-01:record`, `fixture:lead-new-20-01:attempt`, `fixture:lead-new-20-01:review`, `scenario:converted:lead-new-20-01` | `workshop:workshop-md-review-2026-12-23:sales:20` | None |
| Renewal | 20 · Indiranagar 80 Feet Road | `would_run` → `would_run` | Due renewal queued; verified renewal suppressed | 24 Dec 08:41 | `fixture:renewal-review-01:record`, `fixture:renewal-review-01:attempt`, `fixture:renewal-review-01:review`, `scenario:renewal_settled:branch-20:settlement` | `workshop:workshop-md-review-2026-12-23:renewal:20` | None |
| Dues | 20 · Indiranagar 80 Feet Road | `would_run` → `would_run` | Unpaid balance flagged read-only; settlement suppressed; zero finance writes | 23 Dec 09:41 | `scenario:dues_due:branch-20:ledger-read`, `scenario:dues_settled:branch-20:settlement` | `workshop:workshop-md-review-2026-12-23:dues:20` | None |
| Telecaller | 20 · Indiranagar 80 Feet Road | `would_run` → `would_run` | Callback queue item prepared; zero calls, messages, or provider requests | 23 Dec 09:11 | `scenario:callback-request-20:request`, `scenario:callback-request-20:queue` | `workshop:workshop-md-review-2026-12-23:telecaller:20` | None |

## Expected versus actual checks

All checks passed in both branches. The repeated branch-specific rows use the evidence references in the table above.

| Agent | Branch | Check | Expected | Actual |
|---|---|---|---|---|
| AI Head | 15 | Primary escalation | `would_escalate` | `would_escalate` |
| AI Head | 15 | Independent closure | Different active branch manager verifies fixture evidence | `verified` |
| Sales | 15 | Primary lead assignment | `would_assign` | `would_assign` |
| Sales | 15 | Branch owner routing | One eligible on-shift same-branch owner | `assigned` |
| Sales | 15 | Stop after conversion | `suppressed` | `suppressed` |
| Renewal | 15 | Due renewal | `would_run` | `would_run` |
| Renewal | 15 | Stop after settlement | `suppressed` | `suppressed` |
| Dues | 15 | Unpaid balance review | `would_run`, read-only | `would_run`, zero finance writes |
| Dues | 15 | Stop after settlement | `suppressed` | `suppressed` |
| Telecaller | 15 | Callback request | `would_run` | `would_run` |
| Telecaller | 15 | Outbound boundary | Queue only; zero calls and messages | Queue only; outbound actions `0` |
| AI Head | 20 | Primary escalation | `would_escalate` | `would_escalate` |
| AI Head | 20 | Independent closure | Different active branch manager verifies fixture evidence | `verified` |
| Sales | 20 | Primary lead assignment | `would_assign` | `would_assign` |
| Sales | 20 | Branch owner routing | One eligible on-shift same-branch owner | `assigned` |
| Sales | 20 | Stop after conversion | `suppressed` | `suppressed` |
| Renewal | 20 | Due renewal | `would_run` | `would_run` |
| Renewal | 20 | Stop after settlement | `suppressed` | `suppressed` |
| Dues | 20 | Unpaid balance review | `would_run`, read-only | `would_run`, zero finance writes |
| Dues | 20 | Stop after settlement | `suppressed` | `suppressed` |
| Telecaller | 20 | Callback request | `would_run` | `would_run` |
| Telecaller | 20 | Outbound boundary | Queue only; zero calls and messages | Queue only; outbound actions `0` |

## Guardrail checks

- The routing gate accepts only branch IDs 15 and 20.
- AI Head escalation uses the 5/15/30/60/120 staffed-minute thresholds; off-shift, terminal, duplicate, and unsupported cases remain deferred, suppressed, or review-only.
- Sales routing keeps branch ownership, rejects duplicate/opt-out fixtures, and stops after conversion.
- Renewal follow-up stops on verified settlement.
- Dues review has no finance mutation capability and stops after settlement.
- The Telecaller prepares a human callback queue item only. The workshop does not call LiveKit, W4U, Twilio, email, or AI providers.
- The admin page refreshes manually. The development server claims due jobs without a staff session.
- No production data, customer contact, paid service, deployment, or policy activation was used.

## Scheduler verification

Automated tests used a fake durable store, with no staff session or external provider:

- Repeated run request: returned the existing 10 jobs rather than creating duplicates.
- Retry: the synthetic callback-queue store failure entered `retry_wait`, did not run early, and completed on the next eligible attempt.
- Restart recovery: a second worker reclaimed a persisted `processing` job after its claim lease expired.
- Workshop and CRM coverage: **28/28 focused tests passed**, including renewal/dues stop conditions, cross-channel daily contact caps, branch isolation, closure evidence, and callback-only behavior.
- Workspace typecheck: **passed** for all configured packages. OpenAPI client and server validators regenerated successfully.

## Runtime limitation

The API workflow was intentionally not started because it also runs unrelated schedulers. Therefore this run did **not** create PostgreSQL workshop rows or database audit IDs, and the new PostgreSQL queue adapter, admin-session route, and rendered signed-in page were not exercised against a running server. The `workshop:...` audit references above are deterministic simulation references for review, not persisted audit-row IDs. The synthetic workshop endpoint remains unavailable in production; the separate operational status route is implemented in code but has not been published.

## Operational pilot implementation and activation state

- Added a production-only, branch-scoped monitor for Brookefield AECS (15) and Indiranagar 80 Feet Road (20). Each branch must still match its configured name before the monitor scans or accepts control changes.
- The monitor sets an initial watermark, then observes only newer, non-imported sales enquiries and newly created human callback tasks. It stores internal CRM IDs only, caps each run at 25 total queue items, writes unique queue/audit records, and checks the existing AI Brain action ledger before queuing an enquiry already claimed by another workflow.
- Existing AI Brain automation now blocks automated lead assignment and free-form WhatsApp messages for these two branches. The automatic AI call queue excludes them. The shared AI Brain message ledger keeps the one-contact-per-day cap at one for these branches across its message automations.
- Added an MD-only admin status panel and per-branch emergency stop. Clearing a stop does not enable outreach. Any attempt to enable outreach currently returns a server-side conflict.
- Added a W4U approved-template sender helper and tested it with a mocked provider response only. No provider request was made.
- **Activation state: not deployed and not activated.** No production control rows were read or written in this run. The database defaults are designed to keep outreach disabled and the emergency stop engaged. No customer was contacted and no test message or call was sent.

### Remaining blockers

1. The CRM does not record positive WhatsApp consent with channel, purpose, source, and timestamp. A saved WhatsApp preference is not sufficient evidence.
2. Approved W4U template names and approval evidence are not configured for enquiry, renewal, and overdue outreach.
3. `member_bills` has no verified due-date field. A pending balance cannot be treated as overdue.
4. The operational monitor currently queues new enquiries and human callback tasks only. It does not yet build a production renewal-candidate queue, and overdue reminders remain blocked until a trusted due-date source exists.

### Verification in this implementation pass

- OpenAPI code generation and library type checks: passed.
- Full workspace typecheck: passed.
- Focused API tests: **29 passed**, including pure branch/freshness/eligibility gates, idempotency-key compatibility, the 25-item and one-contact limits, no-assignment/no-message rules for the two pilot branches, synthetic workshop checks, and mocked W4U template delivery.
- `git diff --check`: passed.
- Not verified: PostgreSQL migration application, database-level concurrency/dedup behavior, production data behavior, authenticated admin rendering, or provider delivery. The API workflow and production database were not started or queried.

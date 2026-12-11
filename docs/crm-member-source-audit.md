# CRM member-data cutover audit

**Decision: do not cut over. Task remains incomplete.**

Audit completed on 7 December 2026 at 08:47 UTC / 14:17 IST.
The destination inspected was the **development database**, not production.
Live YoActiv reads were used for comparison only. No source or destination
business records, login flows, application reads, refresh controls, or payment
providers were changed by this audit.

## Findings for review

- The development directory holds **104,235 source-scoped member rows**, including
  **2,712 rows under an unmapped source**. These are not distinct people.
- Across 16 mapped studios / 32 mapped sources, **101,523 local member rows**
  were compared with **105,318 observed upstream member rows**. One source could
  not be read, so the upstream total is not a complete network total.
- Exact branch-plus-member-ID comparisons identified **3,796 upstream-only
  member records** in mapped sources. There is also **one local-only record**.
  Keep it: absence upstream is not authorization to delete history.
- **Ten of 16 main membership branches have zero saved plan rows.** An empty
  saved history is not proof that the member never had a plan.
- **12,775 plan rows** are saved overall: **3,724** in main membership sources
  and **9,051** in PT sources. All currently saved plan rows have start/expiry
  dates, bill IDs and the expected source branch ID. This validates those fields,
  not completeness or current status.
- Same-branch mobile checks found **58 duplicate-number groups**, including
  **five groups with differing name or email fields**. There are **67 rows**
  without a ten-digit normalized mobile.
- **9,461 normalized mobiles span multiple sources**; **2,467** have differing
  saved name/email fields. These are review candidates, not proven duplicate
  people or permission to merge accounts.
- Mapped trainer ID comparisons found **77 upstream IDs absent locally** and
  **three saved-current IDs absent from the current upstream response**.
  Historical preservation and actual trainer-to-member assignments still need
  separate checks.
- **Production was not verified.** Read-only production access returned
  “Production database access requires an authenticated user.” No production
  counts, records or source changes are claimed.

## Branch-by-branch directory comparison

Counts below compare exact source member IDs, not just equal totals. Source IDs
are included so similarly named branches are never silently combined. Main and
PT sources remain separate. “With terms” means at least one saved plan row,
whether active, paused or expired; it does not mean an active member.

| Studio | Main source: local / upstream | Main members with terms | PT source: local / upstream | PT members with terms |
| --- | ---: | ---: | ---: | ---: |
| Koramangala 1st Block | 5431: 5,100 / 5,123 | 360 | 6793: 691 / 693 | 646 |
| Koramangala 4th Block | 5695: 5,444 / 8,656 | 567 | 6796: 753 / 762 | 716 |
| Brookefield AECS Layout | 7727: 5,152 / 5,212 | 461 | 7728: 0 / unverified | 0 |
| Marathahalli SGR Road | 7415: 5,158 / 5,214 | 0 | 7416: 330 / 332 | 294 |
| White Field Seegehalli | 5812: 4,438 / 4,451 | 0 | 7443: 57 / 59 | 45 |
| JP Nagar Puttenahalli | 6729: 4,223 / 4,239 | 0 | 6805: 74 / 74 | 60 |
| JP Nagar 7th Phase | 6351: 5,985 / 6,017 | 0 | 6801: 321 / 322 | 281 |
| Indiranagar 80 Feet Road | 6556: 5,985 / 6,033 | 385 | 6803: 422 / 428 | 331 |
| Bellandur Green Glen Layout | 6487: 7,879 / 7,920 | 0 | 6802: 573 / 575 | 555 |
| Bellandur Centro ORR | 6664: 8,163 / 8,235 | 0 | 6804: 815 / 821 | 695 |
| BTM Tavarekere | 5915: 7,467 / 7,506 | 0 | 6798: 448 / 449 | 427 |
| BTM Maruti Nagar | 5489: 6,432 / 6,459 | 0 | 6795: 491 / 495 | 470 |
| HSR Sector 2 | 5472: 6,288 / 6,324 | 0 | 6794: 758 / 765 | 690 |
| HSR Sector 7 | 6319: 5,390 / 5,416 | 395 | 6800: 202 / 205 | 182 |
| Koramangala 5th Block | 5838: 4,941 / 4,956 | 353 | 6797: 245 / 247 | 223 |
| Koramangala 7th Block | 6175: 6,947 / 6,975 | 0 | 6799: 351 / 355 | 323 |

Koramangala 4th Block alone has **3,212 upstream-only records**. Its local
membership rows are workbook-sourced and have no upstream refresh timestamp.
Indiranagar's 5,985 main member rows are also workbook-sourced without such a
timestamp. Neither fact authorizes replacing those records.

Bellandur Green Glen has 42 upstream-only records plus one local-only record;
the net count difference of 41 hides that distinction.

### Additional sources and local-only studio

| Source | Local directory rows | Upstream directory rows | Result |
| --- | ---: | ---: | --- |
| 5912, no gym mapping | 2,712 | 2,733 | 21 upstream-only; local history empty; sample returned three upstream terms |
| 7916, no gym mapping | 0 | 20 | 20 upstream-only; ownership must be confirmed before import |
| 7697, configured production source | Not measured as an active development source | Not measured | Outside the development provider scope used in this run; do not omit from final production audit |
| Electronic City, local gym 45 | No mapped upstream directory | Not applicable | Local CRM records exist; no upstream mapping should be invented |

Brookefield PT 7728 returned no verifiable directory or trainer response. Its
zero local rows must not be reported as a confirmed empty upstream branch.

## History sampling, not history parity

One deterministic matched member was sampled in each of 32 readable sources
that had an eligible local member. Names and mobiles were not exported.
Five samples differed; all had no saved terms but real upstream plan history:

| Source | Saved terms for sampled member | Upstream terms for sampled member |
| --- | ---: | ---: |
| 5812, White Field membership | 0 | 1 |
| 6351, JP Nagar 7th Phase membership | 0 | 6 |
| 6556, Indiranagar membership | 0 | 1 |
| 5915, BTM Tavarekere membership | 0 | 1 |
| 5912, unmapped source | 0 | 3 |

The other 27 matching samples do **not** prove full branch history parity.
Some matched because both histories were empty. No branch has passed the
all-domain cutover gate.

## Local records by data type

| Data type | Development findings | Remaining parity requirement |
| --- | --- | --- |
| Member identity | Directory counts and same-ID mobile comparisons measured above; five app user rows have normalized mobiles and one mobile is shared by multiple local users | Resolve ambiguous ownership; never create or merge accounts based solely on a shared number |
| Membership history | 12,775 saved terms; one account-linked local membership row | Reconcile full stable bill/member/source histories, not only the 32 sampled members |
| Payment history | Four CRM bills with positive paid amounts: three at Electronic City and one at Koramangala 1st Block; package bookings at Electronic City (9) and Koramangala 5th Block (34); trainer bookings at Koramangala 5th Block (16) | Obtain an authoritative payment/dues ledger with stable transaction IDs and paid/outstanding fields; booking counts do not prove settlement |
| Attendance | One local general check-in, at Koramangala 5th Block; no local PT membership or PT attendance rows | Obtain dated historical attendance with stable identities and compare by branch and date; no upstream attendance-history count was measured in this run |
| Packages | 27 local admin plans, 23 assigned to one or more gyms; local catalog IDs are not verified equivalent to YoActiv service-variation IDs | Establish explicit source mappings and compare every required variation, duration, price and session allowance; no upstream catalog parity was measured |
| Trainers | Local saved-current IDs compared with live branch trainer IDs; local editable trainer catalog has one row at Brookefield | Reconcile identities, historical status and member assignments; source ID counts alone are insufficient |

All other mapped studios had zero rows in the inspected development bill,
package-booking, trainer-booking, general-check-in, PT-membership and
PT-attendance ledgers. The separate Sales profile table has two Electronic City
profiles and one Koramangala 1st Block profile. It was not merged into the
member directory.

Plan `amountInr` is mapped from YoActiv `upgradeDetails.total_due`. It is not
verified money collected or an outstanding balance. Never use these plan amounts
to fabricate payments, dues or collection totals.

## Existing read-path risks

These describe the code already present when the audit ran, not new cutover work:

- App membership/mobile-sync lookup already prefers any matching saved directory
  row, even when its saved plan list is empty. Its `requireComplete` option does
  not establish local branch completeness. YoActiv fallback happens when there
  is no saved identity, not when a saved identity's history is incomplete.
- The local profile reader rejects differing normalized names/emails across
  matched rows but can still combine different source identities with identical
  contact fields. Contact equality alone is not verified ownership.
- Payment history still reads live YoActiv. Attendance authorization, renewal
  checkout, some journey reads, packages and trainer reads retain live dependencies.
- A successful local sync receipt proves that identity linking succeeded; it
  neither copies all source records nor proves network-wide parity.
- A refresh timestamp is not a sufficient completeness marker. Main branches
  with empty histories have timestamps, while samples demonstrate missing terms.

Keep existing login and hosted payment behavior outside this migration's edits.
Any later remediation must use the established API contracts and permissions.

## Required reconciliation and final gate

1. Review this audit before importing records or changing source selection.
2. Restore authorized read-only production visibility and compare the actual
   production destination, including configured/unmapped sources.
3. Confirm ownership of unmapped sources using stable branch evidence, never
   name similarity. Obtain Brookefield PT access or its authorized original export.
4. Stage source-scoped member and full history differences. Preserve workbook
   fields, local-only history and conflicting identities for manual resolution.
   Imports must be idempotent and must not create duplicate app accounts,
   bookings, invoices or transactions.
5. Obtain authoritative payment and attendance exports/API evidence. Match each
   record by stable source IDs; keep membership and PT financial sources separate.
6. Establish completeness evidence per branch and domain, including coverage
   dates and unresolved conflicts. Empty, stale, failed or sampled reads are not
   passes.
7. Add focused tests for repeated reconciliation, source/member/bill IDs, mobile
   conflicts, branch isolation, incomplete sources and current-term dates.
8. Only after verified parity and explicit final approval may production reads
   switch and the member-facing refresh be retired. Payment-provider changes
   require separate approval.

## Reproduction and verification

The reusable audit is `artifacts/api-server/scripts/audit-member-source.ts`.

Local counts only:

```sh
pnpm --filter @workspace/api-server exec tsx scripts/audit-member-source.ts
```

Local counts plus bounded live read comparisons:

```sh
pnpm --filter @workspace/api-server exec tsx scripts/audit-member-source.ts --live
```

The script uses a read-only PostgreSQL connection, does not call source write
operations, and emits only aggregate branch results. Live list pagination is
bounded to five pages per source and must terminate on an empty/repeated page
before roster comparison is marked measured. Unknown/error responses fail
closed. There is a direct-request cap and rate-limit stop. A measured roster
never grants a cutover pass.

The live run exited successfully after 34 sources and 133 direct provider reads,
excluding credential validation, with no detected provider rate limit.
Its targeted TypeScript check passed. No app/browser verification was needed
because the audit did not change application routes, screens or runtime behavior.
The all-domain production cutover remains **unverified and blocked**.

## Development-only sync behavior prepared after the audit

The user clarified that every successful verified member sync must save the
member's service records in the CRM database so the live app can read them. The
following code changes were made after the read-only audit; they have **not**
been published or used to modify production records:

- A signed-in explicit mobile sync refreshes the verified member profile and
  stores it in the existing branch directory. Stable source member IDs, branch
  IDs and bill IDs are retained. Existing profile fields and history are
  preserved; a repeated bill ID updates that exact term instead of duplicating
  it.
- Member ID and normalized mobile are checked under branch-scoped transaction
  locks. Unmapped branches, unkeyed service terms, duplicate bill IDs and
  conflicting identities roll the snapshot back and do not produce a successful
  sync receipt. The sync never creates a second app account, booking, invoice or
  payment transaction.
- Existing local member/service records are used for membership and payment
  history screens when available; live fallback remains for incomplete local
  coverage. `amountInr` is still only the source plan's invoice amount, not
  verified payment or outstanding balance.
- The member-facing sync control remains. This implementation only stores the
  verified member's snapshot; it is **not** a bulk reconciliation of the
  3,796 missing member records or the 10 main-branch histories with no terms.

Six focused snapshot tests and four installed-route sync tests passed.
API-server and workspace typechecks passed. The full API-server suite was also
run but failed in unrelated existing test files (`attendance.test.ts`,
`iconicRewardsRules.test.ts`, `memberProfileActions.test.ts`,
`leadAssignmentRoutes.test.ts` and `notificationsStaff.test.ts`). The failures
include stale route assertions, an outdated reward expectation, and test-stub
argument mismatches; none of those files were changed for this work. Therefore,
this is an initial per-member persistence step, **not a declaration of full
parity or task completion**. Production access and final approval are still
required for any cutover.

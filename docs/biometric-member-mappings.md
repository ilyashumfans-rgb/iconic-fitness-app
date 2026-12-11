# Biometric member mappings

In Admin → Biometric devices, choose **Members** for the physical device.
Enter its enrolment code exactly (including leading zeroes), search the branch's
local members, verify their reference and local ID, and confirm the assignment.
The local member must already have an explicit branch association through a member
journey/branch link, PT program, or paid trainer/package booking. No external
membership lookup or coincidentally equal ID grants this access.

Mappings start at the server's save time. The history shows the start/end times
and the admin IDs responsible. Reassigning or ending a mapping retains its previous
version. Concurrent edits return a conflict rather than overwriting each other.

Received punches show the raw device code alongside the matched member name,
reference, local ID and assignment version. Matching uses the assignment valid at
the punch's occurrence time, then stores an immutable identity snapshot.
Previously received unresolved punches remain unresolved. Older delayed punches
can use a previous assignment interval; punches before any explicit assignment
remain unresolved. Retries cannot rewrite identity. This is not a historical
reconciliation/import tool.

No fingerprint/face templates are accepted or stored. Connector batches continue
to use the existing strict metadata-only format. YoActiv is unchanged.

## Schema

The additive SQL in `scripts/src/biometric-mappings-migration.sql` preserves all
existing punches and adds nullable identity fields. Development post-merge setup
runs `node artifacts/api-server/scripts/migrate-biometric-mappings.mjs`; it requires
the existing biometric device/event tables. Do not use a broad destructive schema
push to apply this change. The usual managed database publish schema process must
include these declarations before the API's schema preflight accepts traffic.

## Checks

`pnpm --filter @workspace/api-server exec tsx --test src/lib/biometric.test.ts src/lib/biometricMappings.test.ts`

Covers exact codes, leading zeroes, branch and device isolation, authenticated
administration, conflicting changes, database uniqueness, delayed punches,
reassignment/removal, immutable retries, unresolved history, and rejection of
template fields. Integration fixtures are removed in cleanup.

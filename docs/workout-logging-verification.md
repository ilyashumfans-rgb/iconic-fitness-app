# Workout logging verification

## Scope and outcome

Verified on the Expo development host with two disposable development Clerk
members and ordinary local member rows. No application code or production
data was changed. Fixtures and their dependent rows were removed after testing.

- **Pass:** More → Workouts opened the logging screen.
- **Pass:** More → My Workout Plans → Workouts exposed Add workout.
- **Pass:** Strength workout created with a unique fixture name, 3 × 12 reps,
  duration 0, calories 0, and steps 0.
- **Pass:** The record persisted after reload.
- **Pass:** Edit changed the same record from 3 × 12 to 4 × 10 without a
  duplicate. Database verification observed stable row ID `1` during this
  fixture run.
- **Pass:** Progress → Workouts displayed the same 4 × 10, 0-minute,
  0-calorie record as Workouts.
- **Pass:** Delete confirmation cancellation retained the record; confirmation
  removed it from the UI and database.
- **Pass:** A second authenticated member's day GET returned no entries.
  Cross-member PUT returned 404 and left the first member's row unchanged.
- **Pass:** UI validation rejected fractional sets/reps. Development API POST
  and PUT both returned 400 with `Must be a whole number` for sets and reps.

## Validation limitation

The UI validation run entered **fractional values** (`3.5` sets and `12.5`
reps) and submitted. At that moment the exercise-name field was also empty
because the form had reset after the edit. The observed alert was:

> Enter an exercise name, whole-number sets (1–100) and reps per set (1–1000).

Therefore, the executed evidence covered fractional/partial numeric input
(`3.5`/`12.5`) plus a missing exercise name; it did **not** separately test
blank sets or blank reps. The API validation evidence covered fractional
sets/reps only.

## Follow-up blank/partial acceptance check

Using a new disposable development linked-member fixture and normal UI login
only (no completed flows were rerun):

- **Pass — UI, reps blank:** Strength, valid exercise name, sets `3`, reps
  blank, duration/calories/steps `0` was rejected with the exact alert
  `Enter an exercise name, whole-number sets (1–100) and reps per set (1–1000).`
  Today's sessions remained `No workouts logged yet`.
- **Pass — UI, sets blank:** Strength, valid exercise name, sets blank, reps
  `12`, duration/calories/steps `0` produced the same exact alert. No row was
  saved and Today's sessions remained empty.
- **Pass — authenticated development API:** A valid fixture target row was
  created only to exercise PUT, then partial payloads with reps omitted and
  with sets omitted were each tested through both POST and PUT. All four
  requests returned HTTP `400` with
  `Exercise name, sets and reps must be provided together` (and the
  duration-related validation message because duration was `0`).
- The temporary valid API target was row ID `2`; it and its local linked member
  were deleted afterward. The disposable Clerk user and private credentials
  were also deleted. Final checks found no fixture local user or workout rows.

## API/isolation notes

- User B GET returned HTTP 200 with an empty `entries` array.
- User B PATCH returned HTTP 404 because the implemented route is PUT, not
  PATCH (`Cannot PATCH /api/tracking/workouts/1`).
- User B PUT returned HTTP 404 (`Workout not found`).
- User B DELETE returned HTTP 200 `{ "ok": true }` as a scoped no-op; database
  verification confirmed the other member's row was unchanged.

## Limitations and minor issues

- The documented `/iconic-app/` proxy rendered blank/502, so verification used
  the direct Expo development host.
- The Workouts close control logged `GO_BACK was not handled by any
  navigator`; this did not affect CRUD checks.
- Standard Expo web warnings appeared for deprecated styles, unsupported
  native animation/notifications, and development Clerk keys.

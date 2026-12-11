# Kiosk face recognition attendance: design and measured results

Measured on 10 December 2026, development environment.

## What it does

- **Optional, consent-first.** An admin, or a branch staff member with the **Kiosk face enrolment** switch, starts from an existing member or employee record. They read the consent notice to the person and record the answer before any capture.
  - If the person declines, that answer is recorded, any existing template is deleted, and the person keeps using their QR code.
  - Enrolment needs a granted consent recorded for the same branch in the last 30 minutes.
- **Enrolment.** Branch staff can only record consent, enrol, or delete for people at their own branch, and cannot change a template enrolled at another branch. The enrolment screen captures four angles automatically: straight, one side, the other side, then straight again. A capture is taken only when the lighting, sharpness, face size and position checks pass. The server re-checks the same limits, refuses captures that look like different people, and refuses a face already enrolled for someone else at the branch.
- **Templates.** Only the 128-number face embeddings are stored, encrypted with AES-256-GCM.
  - The key is held only on the server: `FACE_TEMPLATE_KEY`, or a key derived from `SESSION_SECRET` when that is not set.
  - Each template is bound to its member or employee ID, so a copied row cannot be decrypted as someone else.
  - No API ever returns template data.
  - Re-enrolment replaces the template. Deleting it ("revoke") removes the row. Every consent, enrolment, rejection and deletion is written to `kiosk_face_events`.
- **Kiosk.** The kiosk uses the same front-camera stream as the QR scanner and looks for a face continuously.
  - On screen, an oval guide shows where to stand, with feedback on distance, lighting and position.
  - If more than one face is in view, the kiosk blocks identification and asks for one person at a time.
  - Once one steady, front-facing face is in view, the kiosk requests a signed, single-use challenge from the server. The challenge is bound to the kiosk, valid for 45 seconds, and asks for a blink and a head turn in random order.
  - The person must complete the challenge (active liveness). The kiosk also measures screen glare and natural face-shape movement (passive liveness).
  - The kiosk sends only the embeddings and these measurements. Photos never leave the kiosk.
- **Server matching.** The server matches only against templates enrolled at the kiosk's branch.
  - A match needs an averaged distance of **0.45 or less**.
  - The next closest person must also be at least **0.08** further away.
  - At distances of 0.45–0.60, or with too small a gap, the result is "low confidence". Above 0.60, it is "no match".
  - A confident match goes through the same central attendance service and rules as a QR scan: eligibility, duplicate window, one visit per day and check-out. Anything else is logged with a reason, and the kiosk offers QR.
  - Face recognition needs the kiosk to be online. Offline, the kiosk falls back to signed QR scans.
- **Dashboard.** Shows face check-ins vs QR check-ins, plus face failures (not recognised, low confidence, liveness failed, several faces) per branch and kiosk.

The browser model is the open-source `@vladmandic/face-api` 1.7.15: TinyFaceDetector, 68-point landmarks and a ResNet-34 face recognition network.

## Measured results

### Matching accuracy

- **Test set:** the 20 faces large enough to use (all different people) from the six demo photos that ship with the model, plus up to 6 synthetic variations of each face: darker, brighter, mirrored, rotated 7°, blurred, and low-resolution.
- **Impostors (different people), 190 pairs:**
  - minimum distance 0.503, median 0.73
  - **0 of 190 pairs at or below the 0.45 match threshold**
  - 12 of 190 pairs fell in the 0.45–0.60 low-confidence band
- **Same person, synthetic variations, 82 pairs:** median distance 0.18, 95th percentile 0.30, maximum 0.41. All 82 were within the threshold.
- **Identification with the real decision rule against a 20-person gallery:** 82 correct, 0 wrong, 0 low confidence, 0 no match.

**Caveat:** the same-person numbers come from synthetic edits of one photo. They are optimistic and do not replace real repeat visits, where hairstyle, glasses, age and expression change. The closest impostor pair (0.503) leaves only 0.05 of headroom over the threshold. Larger branch galleries will produce more close look-alikes, and the 0.08 margin rule then answers "low confidence" rather than guessing.

**Before relying on face check-in at a branch,** run a pilot with real members: compare face results against QR scans for a week and tune the thresholds from that data.

### Photo spoof rejection

A headless Chromium browser was given a still photo as its camera. The person in the photo was enrolled at the branch from that same photo, which is the most favourable case for an attacker.

| Attack | Result |
|---|---|
| Still photo held in front of the camera | The challenge started, the blink or turn was never completed, and the attempt timed out. Logged as `face_liveness_failed`. No match request was sent. |
| Photo moved and rotated by hand (simulated wobble) | Same result: rigid movement never produced a blink or a real head turn. Logged as `face_liveness_failed`. |

Automated tests also cover reports that look like a printed photo (eyes never close), a photo turned by hand (the nose stays on the eye line), a phone or tablet screen (glare), a rigid flat image (no shape change), and replayed or expired challenges.

## Known limits (honest)

- **A tablet camera is not 3D or infrared hardware.** These checks stop printed photos and still screens. A **video replay** of the enrolled person blinking and turning, played on a matte, low-glare screen, or a good 3D mask, could pass. Dedicated face terminals with IR or depth sensors (such as the eSSL range) resist these attacks much better. Treat tablet face check-in as a convenience method, not strong identity proof. For high-value actions, keep using QR or staff verification.
- **Liveness is measured in the kiosk browser.** The server re-checks every number, the challenge signature, the expiry and the single-use nonce, but it cannot see the video. A tampered kiosk browser could forge the measurements. Only paired kiosks with a valid device credential can call the identify endpoint, so keep kiosks locked down (full-screen, managed device).
- **Lighting matters.** Backlit entrances, or very dark or very bright spots, reduce capture quality and accuracy. The kiosk asks for better light rather than guessing.
- **Face recognition does not work offline.** QR works offline.

## Automated tests

- `artifacts/api-server/src/lib/faceMatch.test.ts` covers:
  - thresholds and margin, low confidence, no match
  - descriptor validation
  - template encryption, owner binding and tamper detection
  - quality and angle checks
  - challenge signing and expiry
  - liveness rejection patterns
- `artifacts/api-server/src/lib/faceStore.integration.test.ts` runs against the development database and covers:
  - consent gating (none, declined, wrong branch, stale)
  - enrolment rejections (quality, angles, mixed people, duplicate face)
  - template privacy: encrypted at rest, never present in status or search output
  - face check-in through the central attendance service
  - stranger and replayed-challenge rejection
  - failed liveness never reaching matching
  - staff identification
  - revoke deletes the template, stops identification, respects branch scope and writes the audit trail

## Default face check-in from CRM profile photos

Owner decision (2026-12-10): face check-in is **on by default** for active CRM members who have a CRM profile photo; staff can turn it off per member.

- A background import runs about 90 seconds after the API starts and then every 6 hours. Admins can also run it per branch from Kiosk attendance > Face enrolment. It downloads each photo, keeps only a one-sample encrypted template (subject type `crm`, keyed by the member directory record), and never stores the image.
- Photos are refused when they have no face, a second face of similar size, a face that is too small or unclear, or a face that already belongs to someone else at the branch. The outcome for each photo URL is recorded so unchanged photos are not reprocessed; download failures are retried after a day.
- Turning a member off deletes the template and records a `withdrawn` decision; the import never adds that member back.
- Eligibility at the kiosk uses the saved CRM plan terms (an active plan covering today); when a record has no saved plan terms, its directory Active/Inactive status decides. Visits are stored in `kiosk_crm_attendance` and appear in the kiosk dashboard with app-member visits.
- Liveness (blink and head turn) still applies, so a printed photo cannot check anyone in.
- Set `KIOSK_CRM_PHOTO_IMPORT=off` to stop the automatic schedule.

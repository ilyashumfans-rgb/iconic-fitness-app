# eSSL pilot readiness

## Preparation accepted

The owner approved closing the preparation work only: the screenshot-based
device list, registration UI and authenticated JSON receiver. Native hardware
integration and the live pilot are explicitly deferred and must not block
independent CRM development. This approval does not authorize a YoActive
cutover or claim that a physical device is connected.

Verification completed: frontend TypeScript check and the biometric receiver
tests (registration, authentication, duplicate retries, filters, disable and
key rotation). The signed-in UI was not browser-verified; the preview check
reached admin sign-in.

Status: blocked on authorized hardware access, firmware-specific protocol
documentation and actual attendance samples. No physical device connection has
been established. Do not interpret registration or a JSON heartbeat as a
successful hardware test.

## Manufacturer evidence

The following official product pages were inspected for this pilot:

| Model | Manufacturer source | Advertised capability |
| --- | --- | --- |
| F18 | https://esslsecurity.com/fingerprint/f18 | TCP/IP, standard push data, desktop SDK and ePush server integration |
| X990 | https://esslsecurity.com/fingerprint/x990 | TCP/IP, push to static IP/domain, desktop SDK and web push integration |
| AiFace-Mars | https://www.esslsecurity.com/face/aiface-mars | ADMS, TCP/IP and optional WiFi |

These are model-level capabilities, not protocol specifications or evidence
that an installed firmware supports simultaneous collection alongside YoActive.
The AiFace-Mars manual link on the manufacturer page returned `NoSuchKey`.
No firmware-specific request/response specification or actual device samples
were obtained. Do not implement a guessed ZKTeco-compatible protocol on the
strength of model names or third-party compatibility claims.

## Installer handoff

For **one** owner-authorized device, obtain:

1. Model, firmware version, physical serial and selected branch. Confirm the
   serial read from hardware matches the registered serial.
2. Manufacturer/installer SDK or push protocol documentation for that firmware,
   including acknowledgement, replay/cursor, timestamp and punch-code semantics.
3. Sanitized real attendance samples covering entry, exit and any other enabled
   punch states. Replace member identifiers consistently while preserving their
   string format and leading zeroes. Exclude credentials, biometric templates,
   face images and unrelated personal data.
4. Confirmation that the proposed read-only collection method can coexist with
   YoActive without changing its destination, clearing logs, advancing shared
   cursors or interrupting door operation. If it cannot, stop until a separate
   cutover is explicitly authorized.
5. An authorized installer and local host for a controlled pilot, with secure
   credential provisioning outside chat or committed files.

Prefer a local read-only SDK connector only if the vendor confirms concurrent
access is safe. A native push adapter is an alternative only when the actual
firmware protocol and non-disruptive routing are established. Neither approach
is selected yet.

## Required acceptance evidence

All items below remain **unverified on hardware**:

- HTTPS relay with certificate validation and per-device authentication;
  invalid, rotated and disabled credentials rejected.
- Physical serial mapped to exactly the authorized branch; unknown/mismatched
  serials rejected.
- Observed entry/exit codes checked against firmware documentation; unsupported
  codes retained without guessing direction.
- Device timezone and clock compared with a trusted clock; normalized event
  times agree with observed punches.
- WAN outage and connector restart retain queued events durably. Acknowledge
  native records only after durable local capture; remove queued relay batches
  only after a valid API receipt accounts for every event.
- Lost acknowledgements and repeated unchanged batches produce one stored
  attendance event, including concurrent retries.
- YoActive still receives the same test punches and normal door operation is
  unchanged throughout the pilot.
- Legacy device ports are reachable only within an isolated local network;
  no public port forwarding or unauthenticated internet listener.

Record observed results rather than marking checks passed from synthetic API
tests. Deployment of reviewed code to the published API must be performed by an
authorized operator after merge, outside this task workspace. Production
publishing and installer/hardware access are prerequisites for live validation.

See [the JSON connector contract](biometric-connector.md) for the existing relay
boundary. That receiver is not an ADMS endpoint.

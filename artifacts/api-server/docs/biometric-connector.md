# Biometric attendance: first-phase integration

The admin page registers eSSL F18, X990 and AiFace-Mars devices and displays
attendance received by the API. Registration does not remotely configure a
physical device. No YoActive settings or historical records are changed.

## Connection boundary

`POST /api/biometric/ingest` is a **JSON connector API**, not native eSSL
ADMS/ePush. Do not paste this path into a device's ADMS server setting and
expect it to work. A site connector or a validated vendor push adapter must
read the device's SDK/push records and forward the following contract over
HTTPS. That physical integration has not yet been deployed or verified.

Obtain the actual published API hostname from the deployment settings. Do not
use the preview hostname as a permanent device destination. Preserve the
existing YoActive connection until an authorized one-device pilot verifies
compatibility and a safe cutover.

## Provisioning

1. Register the physical serial number, local branch, name, model and direction
   in Admin → Biometric devices.
2. Copy the one-time connector key into the connector's secure configuration.
   The API stores only its SHA-256 hash. Do not put it in URLs or logs.
3. Use `Authorization: Bearer <connector-key>` and `Content-Type: application/json`.
4. Retry unacknowledged batches unchanged. Only discard a buffered batch after
   a successful 200 response. A database failure must not be treated as delivery.
5. Send an empty events array at least once per minute as a heartbeat.

```json
{
  "serialNumber": "PHYSICAL_SERIAL_NUMBER",
  "events": [
    {
      "memberCode": "00042",
      "occurredAt": "2026-01-01T09:30:00+05:30",
      "punchCode": "0",
      "verificationMethod": "fingerprint"
    }
  ]
}
```

Maximum 500 events per request. Timestamps require an explicit timezone. The
connector must convert the device-local timestamp using the device's actual
configured timezone; do not assume a naive timestamp is UTC. Member codes
are strings, preserving leading zeroes.

Response: `{"accepted":1,"duplicates":0}`. Deduplication uses device, member
code, normalized occurrence time and raw punch code. Concurrent retries are
safe. Unknown member codes remain visible; this phase does not automatically
link them to CRM members or grant entry rights.

In `device` direction mode only code `0` is treated as entry and `1` as exit.
Other codes remain `unknown` with the raw code visible. Confirm that mapping
on the actual firmware. For dedicated entry/exit readers select `in`/`out`.
Direction changes affect new events only, not history.

Status `receiving` means an authenticated connector contacted the API within
five minutes, not independently verified device reachability. Empty batches
can establish contact without attendance events. Disabled devices reject all
ingestion; history is retained. Rotating a key invalidates the old key.

## Data and safety

Device branch/serial associations cannot be reassigned through the edit API:
this prevents existing history from silently moving to another branch.
Branch IDs are snapshotted on every event. All admin reads and writes require
the existing admin session, never a member or partner session.

No raw fingerprints, face images/templates, device passwords or raw payloads
are accepted. All payload shapes are strict; unrelated fields are rejected.
Attendance is not used to automatically unlock doors or settle payments.

Database tables are declared in the shared schema and applied to development.
Managed production schema changes go through Publish, never startup DDL.

## Pilot still required

- Obtain a real protocol sample through authorized installer/vendor access.
- Select native push adapter or local SDK connector for each installed firmware.
- Verify encrypted/authenticated transport or an isolated local network plus
  an HTTPS relay; never expose legacy unauthenticated device ports publicly.
- Verify real entry/exit codes, device timezone, member IDs, offline buffering,
  clock skew, retries and simultaneous YoActive operation before cutover.
- Historical YoActive data export and CRM member linking are separate work.

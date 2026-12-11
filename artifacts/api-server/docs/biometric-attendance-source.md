# Biometric attendance sources

## Local attendance

Iconic stores attendance punches received from an authenticated, registered
terminal connector. The JSON receiver and the native ADMS/iClock `ATTLOG`
receiver accept punch rows with a device member code, event timestamp, raw
punch code, and optional verification method. Rows are stored with the
registered branch and device, direction, receipt time, and any explicit
member assignment active at the time of receipt. A unique event key makes
retries safe.

Connector contact and attendance are separate facts. Empty authenticated
connector requests update the device's last-contact time but do not create
attendance rows. The admin list reports the last delivered punch separately.

Device templates, biometric photos, and other terminal tables are not stored.
The ADMS receiver acknowledges non-attendance tables without persisting them.

## YoActiv history limitation

Verified 2026-11-20: the project’s YoActiv client calls member, staff, service,
and payment methods, including `Users/Branches`, `Users/Fetch`,
`Users/GetUserList`, `Billing/GetStaff`, `Billing/GetServices`,
`Billing/GetServiceVariations`, `Billing/AddMember`, and
`Billing/APIPayment`. None provides historical biometric punches in the
integration currently available here.

YoActiv’s [public website](https://www.yoactiv.com/) describes its APIs and
attendance integrations in general terms, but the public [support
page](https://www.yoactiv.com/support) and other publicly reachable product
information reviewed for this check do not publish an attendance-history
endpoint or attendance-export schema. No vendor-provided attendance contract
or sample export is available in this project. This does not establish that
YoActiv has no private or customer-specific option; it means there is no
documented source that can safely be implemented now.

Do not guess an endpoint, infer an export format, or treat the supplied
device-inventory screenshot as punch history. No YoActiv punch importer is
implemented. Historical punches can only arrive from a verified terminal's
queued attendance history through its authenticated connector. Revisit this
decision only after YoActiv supplies an official endpoint specification or
export contract. Existing YoActiv records, connection settings, and device
settings remain untouched.

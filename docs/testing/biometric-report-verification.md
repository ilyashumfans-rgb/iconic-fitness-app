# Biometric device report verification — task 149

**Result:** authorized signed-in browser pass completed at `/admin/biometric` using the `/admin/login` cookie-session UI. No auth or application code was changed.

## Reference report
- Compared all 24 displayed YoActiv rows against `BIOMETRIC_REFERENCE_ROWS`: branch, name, serial, ping string, and source status all matched. Every status icon had an accessible `online in source snapshot` / `offline in source snapshot` label.
- The UI notice cites **11 Nov 2026**, says ping/status are historical rather than live connectivity, says rows do not auto-register, and warns to keep YoActiv running without changing server settings.
- Captured and parsed the actual reference download (`/tmp/yoactiv-reference.xlsx`, 22,091 bytes) with `xlsx`: one `Device List` sheet; source notice and all five expected historical headers matched; all 24 data rows matched the reference array; all 24 Device ID cells were string cells (`t: "s"`).

## Registered report and registration validation
- Initially the API/UI had zero registered devices, so the registered export was disabled. To test it, created exactly one disposable device: serial `TEST-UI-24F83A9EE874`, name `Disposable UI export test 9EE874`, branch ID 24, model F18, default direction `device`.
- The provisioning dialog showed the key masked; Reveal and Copy were never used. Closed without saving access to the one-time key. No hardware/connector was contacted and no punch was sent.
- Reference Register shortcut prefilled only its name and serial; branch/model were blank. Submitting with both blank displayed `Choose a branch.`; page-local fetch observation showed only GETs and **no POST**. With a branch selected and model blank, submit displayed `Choose a model.`. Canceled; no reference device was registered.
- The registered tab notice says data is live from Iconic Fitness, status reflects connector contact—not physical device power—and registration does not connect hardware. The UI showed `Awaiting connection`, `Never contacted`, `F18 · From punch code`.
- Read-only `GET /api/admin/biometric/devices` returned status 200 and the sanitized disposable row. Captured/parsed its actual export (`/tmp/registered-biometric.xlsx`, 16,627 bytes) with `xlsx`: the live-API source notice and all seven headers matched; the single exported row matched API values exactly; notice explicitly says last contact is connector contact, not physical device status; Device ID cell was a string (`t: "s"`).

## Mobile layout and cleanup
- At 390×844, the registered table scrolled internally from 0 to its maximum 519/519; Members, Edit, Rotate key became visible. At that state document client/scroll widths were both 375 (no page-level overflow).
- The reference table scrolled internally to its maximum 379/379, exposing Register actions. Its container was 341px wide with a 720px table. At that observation `documentElement.scrollWidth` was 729 vs clientWidth 375, while `body.scrollWidth` was 375; the only measured element beyond the viewport was a 1px `.sr-only` span at x=728. This is a root scroll-width discrepancy, although visible table actions remained reachable through the table scroller.
- No device-delete UI/API route exists. Cleanup used a transaction constrained to the exact disposable ID, serial, name, and branch; it verified zero associated events/mappings and deleted exactly one row. Read-only API verification then returned zero devices / zero TEST-UI rows, and after UI refresh the registered tab showed `Registered devices (0)` and its empty state. No other device was edited or deleted.

**Artifacts:** workbook byte copies remain in `/tmp/yoactiv-reference.xlsx` and `/tmp/registered-biometric.xlsx`. No app/auth code changes; only this requested report file was added.

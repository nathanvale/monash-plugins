# Banner Glossary

Domain terms used in harness recipes and spike logs. When you see these in Banner form fields, API payloads, or error messages, this is what they mean.

---

## Application Codes

| Code | Meaning |
|------|---------|
| `STUDENT_AR` | Student Accounts Receivable — the application code used for fee statement population selections |

---

## Banner Form Codes

| Code | Form | Purpose |
|------|------|---------|
| `GLRSLCT` | Population Selection Rules | Create and manage population selection headers (name, description, lock status) |
| `GLAEXTR` | Population Selection Extract | Add/remove student Banner IDs from a population selection |
| `GLBSLCT` | Population Selection Query | Read-only view of existing population selections |
| `GLBEXTR` | Population Extract Query | Read-only view of population members |
| `TSADETL` | Administrative Detail Charge | SL04 admin charges form (not used in SL02 harness) |
| `SHATERM` | Term Eligibility | SL13 refund eligibility form (not used in SL02 harness) |
| `SFAREGS` | Course Registration | SL18 course fee form (not used in SL02 harness) |
| `SOAAROL` | Role Assignment | Security role assignment (not in SL02 harness) |

---

## API / xszjbrun Fields

| Field | Type | Meaning |
|-------|------|---------|
| `xszjbrun` | table | The SL02 job run history table. "xszjbrun" = extended student job run. |
| `xszjbrunStatus` | string | Job status: `Pending`, `Completed`, `Failed` |
| `xszjbrunSelId` | string | Selection ID — the population selection name (e.g. `NV_SPIKE_DELETEME_1`) |
| `xszjbrunApplCd` | string | Application code (e.g. `STUDENT_AR`) |
| `xszjbrunTerm` | string | Term code (e.g. `202630`) — required, do not leave blank (L9) |
| `xszjbrunAcadYr` | number | Academic year (e.g. `2026`) |
| `xszjbrunCreatorId` | string | Creator Banner UDC (e.g. `UID01193405` for Nathan Vale) |
| `xszjbrunUserid` | string | User Banner UDC — auto-fills same as CreatorId |
| `xszjbrunJobExecUserid` | string | Execution user UDC — same as Creator |
| `xszjbrunDocType` | string | Document type: `F` = Fee Statement, `R` = Reminder |
| `xszjbrunJobType` | string | Job type: `A` = Add |
| `xszjbrunRunFeeJobs` | string | `"Y"` — always Y for fee statement jobs |
| `xszjbrunIgnoreCensusDt` | string | `"N"` normally; `"Y"` overrides census date check (L6) |
| `xszjbrunErrorMsg` | string | Error message populated when status = Failed |
| `numberOfSubscribers` | number | Count of student recipients the pipeline expects to process |
| `jobRunData.id` | UUID string | The job UUID — used to poll the history endpoint for terminal status |

---

## Term Codes

| Code | Meaning |
|------|---------|
| `202630` | 2026 Semester 1 (AUD primary QA default) |
| `202660` | 2026 Semester 2 |

---

## Identity / UDC

| Value | Meaning |
|-------|---------|
| `UID01193405` | Nathan Vale's Banner UDC (Universal Data Connector ID). Auto-fills as Creator and User on Banner forms when authenticated as Nathan. |
| `A00014161` – `A00014169` | Banner person IDs for the LIAB automation staff/admin personas (`qa-liab-automation01` through `qa-liab-automation07`, `qa-liab-automation01` as admin, `John.Ni` as SUPER_ADMIN) |
| `40001119` – `40001134` | Banner person IDs for student personas |

---

## Okta Tenants

| URL fragment | Tenant | Used for |
|-------------|--------|---------|
| `monashuniqa.oktapreview.com` | Monash QA Okta | All IDMQAT persona logins (students + staff) |
| `monashuni.okta.com` | Monash Production Okta | Nathan's personal Monash login (not for harness personas) |

---

## Evidence / Artifact Terms

| Term | Meaning |
|------|---------|
| `lockInd` | Lock indicator — `"Y"` means the population selection is locked (standard for manually-created QA pops) |
| `spike-log` | Narrative markdown + screenshots produced during an exploratory spike |
| `.network-response` | Raw JSON of a captured network request/response pair |
| `STUDENT017` | 1Password key collision affecting `etsi0003` and `A00010016` — both map to the same 1Password STUDENT017 item; `STUDENT017_MFA_SECRET` is missing from the bundle |

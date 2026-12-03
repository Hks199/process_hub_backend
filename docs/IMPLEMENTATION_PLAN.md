# Process Hub implementation plan

The workbook contains one customer per row and separate Google Drive links for customer and co-applicant documents. Imported customers belong to Process Hub and are not written to the management database. The user selected replacement rather than keeping document versions. Management customers and their documents remain read-only.

## Progress

- [x] Inspect the existing projects and workbook columns.
- [x] Confirm imported customer ownership and document replacement policy.
- [x] Restore the missing management read models and verify the existing application.
- [x] Add a bounded Excel preview and explicit import confirmation, with duplicate handling.
- [x] Add Process Hub customer records and current document links or S3 file references.
- [x] Integrate import and document actions in the web and mobile apps.
- [x] Verify workbook parsing and role-scoped import, link replacement, and duplicate retry against disposable local MongoDB.
- [x] Confirm partial-disbursement release, installation photo minimum, rejection routing, and UTR uniqueness rules with the user.
- [x] Use integer paise for new payments, prevent self-verification, reject and resubmit payments, and enforce globally unique pending/verified UTRs with an index.
- [x] Limit financial data in case responses and implement authenticated password changes with session revocation.
- [x] Verify banking, UTR races, role-scoped responses and password changes against disposable local MongoDB.
- [x] Require customer verification before AE assignment and verification of all six required current documents before bank routing.
- [x] Add per-device sessions, account lockout, MD unlock, password/session revocation, and root-MD protections.
- [x] Add `/api/v1` compatibility and use it in the web and mobile clients.
- [x] Add role- and assignment-scoped in-app handoff notifications with per-user read status.
- [ ] Stop older backend instances and initialize the UTR uniqueness index in the configured Process Hub database before enabling payment submission.
- [ ] Initialize the root MD account and session indexes after stopping older API instances.
- [ ] Verify document file replacement against an isolated S3 test bucket and real mobile devices.
- [ ] Incrementally implement and verify the remaining architecture and workflow requirements.

## Explicit decisions and outstanding requirements

- Imported workbook rows create separate Process Hub customer records; they are not automatically matched to management customers.
- Replacement retains only the latest document in Process Hub; links to externally hosted Google Drive files are not owned or deleted by this application.
- Separate departmental workflow states, dynamic permission administration, refresh-token rotation, dedicated financial collections, push notifications, reporting, and deployment architecture remain substantial work beyond the existing prototype. They must not be represented as complete until implemented and verified.
- Cash/no-loan handling, rejected loan retry/alternate bank, and exceptions for financial settlement require business confirmation.
- A first positive verified payment allows operations to proceed; installation requires at least 20 photos. MD can raise the minimum to 100 using `min_installation_photos`. BH rejection requires a reason and returns the item for BE correction. Pending or verified UTRs must be unique across cases; a rejected pending UTR is released for correction.
- Bank routing requires reviewed Aadhaar front, Aadhaar back, PAN, bank passbook, electricity bill and roof photo. A Process Hub replacement takes precedence and must be reviewed again. An older management document labelled only `AADHAAR` does not establish which side it contains and cannot satisfy both requirements automatically.
- New payments record integer paise alongside the existing rupee fields for compatibility. Legacy records are read without modification. A manual migration is needed if existing UTR records lack their indexed keys; `npm run index:utr` refuses to modify such records.
- Existing `src/modules` was removed at the user's previous request; use the existing `src/process`, `src/models`, and `src/services` locations for new code.
- Duplicate detection uses normalized customer name plus phone; genuine people who share both values require an operator review and cannot both be imported unchanged.
- Import recovery is idempotent, but customer and case creation are not transactional. A retry can finish a customer that was created before an interruption.
- A replaced S3 object is deleted after the database update. If storage deletion fails, the API returns `cleanupPending` and the object needs administrator cleanup; automated retries and orphan lifecycle management remain to be implemented.
- File signatures, size and MIME are checked, but malware scanning and quarantine are not implemented. Do not treat this prototype as production-ready.
- In-app notifications are stored atomically with case updates, are capped at 300 per case, and show up to 100 notifications from the 200 most recently updated visible cases. A notification disappears from a user's view when the case is no longer accessible to that user. Push delivery, background workers, and a durable outbox are not yet implemented.
- Sessions use eight-hour access tokens and do not yet implement refresh-token rotation or device credential storage. A release with session IDs invalidates older tokens at restart.

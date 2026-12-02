# Rydon Optical Clinic — owner prototype

This private working prototype follows the revised Rydon topic abstract. It uses synthetic records only. It is not yet a patient-facing or clinical production system.

## Implemented

- Appointment requests, confirmations and cancellations with one active booking per slot.
- Linked visit and internal prescription reference. Clinical findings and prescription values are intentionally absent.
- Optical product catalog and inventory balances: `available = on_hand − reserved`.
- Optical orders tied to confirmed visits; partial payments and outstanding balance.
- Database triggers reserve stock on order insertion, finalize without a duplicate deduction on release, reverse on pre-release cancellation, and restock only saleable post-release returns.
- Stock event ledger and explainable seven-day replenishment quantities.
- Gemini 2.5 Flash-Lite summary of aggregate inventory data only. The backend computes all quantities; Gemini cannot alter records. No personal or clinical data is sent to Gemini.

## Free-tier Gemini setup

Set `GEMINI_API_KEY` as a hosted **server-side secret**. Do not put it in source or the browser. The UI still shows deterministic recommendations when no key is configured or the API limit is reached. Check that the Google project stays on the free tier before enabling it. Google unpaid-service terms prohibit sending sensitive, confidential or personal information; this integration deliberately excludes patient and prescription records.

## Before clinic use

- Confirm owner/staff/customer access rules and build separate, server-authorized roles. This Site currently has owner-only access.
- Validate the meaning of `received`, the actual opening stock, original receipts, clinic operating days and appointment capacity. The sample data is fictional.
- Add authorized clinical record storage, access logs, retention and backup policies only after the clinic confirms procedures and data protection review.
- Confirm return reasons, payment reversals, refunds and inventory disposition before real transactions. Current return buttons demonstrate stock behavior only.
- Replace manually entered seven-day demand with reconciled historical transaction data after the source workbook is validated.

## Local checks

`npm run db:generate` generated the initial D1 schema migration; stock triggers and the active-slot index are in that initial migration. `npm run build` generates the Worker. The stock lifecycle was verified against a fresh SQLite database for reserve, oversell rejection, release, cancellation and saleable return.

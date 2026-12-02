# Rydon Optical Clinic — working prototype

This prototype follows the revised Rydon topic abstract. It is not a clinical production system. Start with synthetic records only.

## Current priority implemented

- The home page offers two clearly separate entry points: `/customer/login` for customers and `/operations/login` for staff and admin. Their sign-in return paths lead to `/customer` and `/operations`, respectively. A signed-in user who opens the wrong portal gets an access message and a route to the correct portal. Both use the Site's managed Sign in with ChatGPT identity; roles and access checks remain server-side.
- Server-authorized owner, staff and customer roles using Sites' Sign in with ChatGPT identity. Owner access is granted only when the verified account email matches the hosted `RYDON_OWNER_EMAIL` secret. The owner invites or revokes staff by email in **Team & Settings**. Other signed-in users see the customer portal. A public Site also permits guests to browse the catalog, with sign-in required for booking.
- Customer catalog shows names, categories, indicative prices and stock availability without exposing inventory counts or patient records.
- Customers can request eye examinations, frame consultations or follow-ups, view their own requests, and reschedule or cancel future pending ones. Confirmed appointments are changed by staff. The customer portal refreshes status every minute and shows booking history. No email or SMS notification is sent.
- Staff can confirm, reschedule and cancel future bookings; start a visit near its scheduled time; complete the visit; or mark a no-show after the grace period. A database transition rule prevents skipping visit steps. A started visit retains its slot until completed. Active linked optical orders block cancellation or rescheduling until resolved.
- The owner sets clinic hours, operating days, slot length and capacity. A database trigger enforces capacity during simultaneous booking requests. A customer sees only their own booking history.
- The schedule initially uses **9:00 AM–6:00 PM, Monday–Saturday, 30-minute slots and three people per slot**. These are provisional and need confirmation from the clinic before customer launch.

## Other implemented workflow

- Linked visits and internal prescription references, entered after a visit starts. Clinical findings and prescription values are intentionally absent.
- Inventory balance: `available = on_hand − reserved`. Orders require a started or completed visit with an internal RX reference. Payments, release, cancellations and returns are tracked.
- Database triggers reserve stock on order insertion, finalize without a duplicate deduction on release, reverse on pre-release cancellation and restock only saleable post-release returns.
- Stock event ledger and explainable seven-day replenishment quantities. Gemini 2.5 Flash-Lite can explain aggregate inventory data only; the backend computes quantities. No personal or clinical records are sent to Gemini.

## Hosted configuration

Set `RYDON_OWNER_EMAIL` to the owner's verified ChatGPT sign-in email before deployment; otherwise no account has owner access. Use a hosted server-side secret, never commit the value. For Gemini, set `GEMINI_API_KEY` separately as a hosted server-side secret. No key is needed for core booking and inventory. Check Google's current free-tier eligibility and usage limits before enabling Gemini.

The registered Site project is currently private and unpublished. Publishing privately lets only its permitted visitors use it; a customer-facing launch requires an intentional access-policy decision, clinic schedule confirmation and privacy review. Staff invites do not send email: ask invited staff to sign in using the same email.

## Remaining before real clinic use

- Confirm staff duties, real opening hours and appointment capacity with Rydon. Replace fictional sample items and prices with approved catalog data.
- Plan clinical record permissions, audit logs, backup and data retention before adding sensitive prescription information.
- Confirm refunds, returns, payment reversals and reconciled historical demand before using sales data for decisions.
- Test real customer and staff accounts in an appropriate staging environment before customer launch.

## Local validation

`npx tsc --noEmit` and `npm run build` validate the Worker. D1 migrations are in `drizzle/`; a fresh SQLite migration check verifies slot capacity, in-progress occupancy, status transitions, history, and booking ownership. Local development uses a synthetic owner identity for interface preview only. The hosted role uses verified dispatch headers.

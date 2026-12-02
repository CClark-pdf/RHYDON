# RHYDON implementation status

The priority pass adds owner/staff/customer authorization, a customer catalog, appointment booking, owner-managed staff access and clinic schedule settings. The Site remains private and unpublished. See `README.md` for setup and remaining launch decisions.

The home page now separates **Customer sign in** (`/customer/login`) from **Staff & Admin sign in** (`/operations/login`). Each returns to its own portal after authentication; the server checks the role on every protected API request.

Appointment lifecycle now runs from request → confirmation → visit started → completed, with cancellation, rescheduling and no-show paths. Customers can change only future pending requests; staff handles confirmed visits. Status and schedule changes are recorded in `appointment_events` and visible in both portals. There are no outgoing notifications in this prototype.

## Access rules

- `RYDON_OWNER_EMAIL` must match the verified ChatGPT account email of the owner. Staff must be invited by that owner email; an invite grants access when the staff account signs in. Other signed-in accounts get customer access.
- Owner: all operations, staff invitation, clinic schedule, Gemini insights. Staff: operations, appointments, orders and inventory. Customer: catalog, own bookings and pending-request cancellation. Guest on a public deployment: catalog and schedule only.
- Every API checks the role server-side. Customer booking history is selected by the verified Site user ID. Availability reveals occupancy counts, not other patients' names.

## Validation

- TypeScript and Vinext build pass.
- Fresh SQLite migration test checks capacity, in-progress occupancy, valid transitions, rescheduling history, and customer-scoped history query.

## Clinic decisions before launch

Confirm owner email, published access policy, operating hours/days, slots/capacity, approved catalog and prices. No real clinical findings or prescriptions should be entered into this prototype. Configure the optional Gemini key as a server-side secret after checking free-tier terms and limits.

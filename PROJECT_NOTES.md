# RHYDON implementation status

The four manuscript objectives have working prototype paths. See `README.md` for the objective mapping, architecture mismatch with the paper and remaining clinic decisions.

- Customer login and staff/admin login are separate. Owner invites staff and optometrists; clinical measurements are entered only in the optometrist workspace. Customer self profile and orders are scoped to the authenticated identity.
- Appointments have status and schedule histories, capacity checks, and owner-managed operating hours.
- Optical stock uses reserved/on-hand balances, receipts and adjustments. The rule engine computes from released sales history and saves its inputs, rule version, suggestion and owner decision. Gemini can explain saved aggregates when configured.
- A sales order can contain several frame/lens products and multiple payments. Database triggers prevent overselling, double release and unpaid release; cancellation reverses reservations and saleable return restores stock. Reports have date filters and a CSV export.

Local validation: TypeScript and production build passed. A fresh SQLite migration check passed for two-item reservation, oversell prevention, partial/full payment, single release, cancellation and saleable return. These checks are synthetic; hosted role and workflow acceptance testing remain for clinic review. The registered Site remains private and unpublished.

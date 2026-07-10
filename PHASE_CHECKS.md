# PHASE_CHECKS.md

> Downstream-state assertion records for phase-close commits.
> Written here BEFORE the closing commit; the pre-commit gate blocks the
> commit if no matching PASS line exists for the phase being closed.
>
> Format (one line per phase):
>   Phase <N>: <downstream condition verified>. PASS — <YYYY-MM-DD>.
>
> Example:
>   Phase 6: All WOs from completed stock-fulfillment carry PurchaseWaiting state on real data. PASS — 2026-07-09.
>
> When closing a phase:
>   1. Run the downstream-state assertion (Playwright/DB query on real data).
>   2. Add the PASS line here, commit it as a standalone `chore:` commit.
>   3. Then make the phase-close commit with the `Phase-Close: <N>` trailer.
>      The pre-commit gate checks this file; it will block if the PASS line is absent.

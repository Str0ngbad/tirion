# ADR-016: Role Enforcement Deferred to Rev 2

**Status:** Accepted
**Date:** 2026-12-02
**Phase:** 9

## Context

ADR-008 established that Rev 1 uses manual user selection (`X-User-Id` header,
trusted without verification) and stated that role checks (Manager/Admin gates)
would be enforced server-side. In practice, two route handlers enforced these
checks using a client-supplied `X-User-Role` header (hardcoded to `"Manager"` in
`lib/api/client.ts`): `app/api/v1/assembly/wos/[id]/flag/resolve/route.ts`
(Manager/Admin gate) and `app/api/v1/purchasing/wos/[id]/vendor/route.ts`
(Manager/Admin/Lead gate). Two components — `panel-definition-flags.tsx` and
`panel-process-section.tsx` — also gated UI elements on the same hardcoded role
constant.

The role enforcement was always dependent on a trusted identity. The server had no
way to verify the role claim; any client could send `X-User-Role: Admin` and bypass
the check. The hardcoded `"Manager"` constant meant every user silently had Manager
access in practice. These checks added maintenance overhead with no real security
benefit. All four locations were removed in `22b36cf`.

The access-control policies those checks encoded — Manager/Admin for assembler
review flag resolution; Manager/Admin/Lead for vendor override — are preserved in
the specs and DEVIATIONS (2026-06-30) as the target Rev 2 enforcement policy.

## Decision

Role enforcement is removed from Rev 1. Specifically:

- `CURRENT_USER_ROLE` and the `X-User-Role` header are removed from `lib/api/client.ts`.
- Server-side role checks in route handlers are removed. All Rev 1 endpoints are
  open to any authenticated identity (i.e., any valid `X-User-Id`).
- Client-side UI gating based on role is removed. Features gated on Manager/Admin
  role are made unconditionally visible in Rev 1.

`X-User-Id` is kept: it is used for AuditLog attribution on every state change and
carries real operational value regardless of authentication strength.

Role enforcement is deferred to Rev 2, where it will be built on top of real
authentication (session tokens, identity verification). At that point, the server
can trust the identity and enforce roles meaningfully.

## Consequences

**Positive:**

- Eliminates the false security of unenforced role checks. The Rev 1 codebase no
  longer pretends to enforce access control it cannot actually enforce.
- Removes coordination overhead between client role claims and server role checks.
- Simplifies the route handler pattern: handlers validate input and call business
  logic without an authorization guard layer.

**Negative:**

- Features that were Manager/Admin-only are now accessible to any user in Rev 1.
  For the target use case (small known team, internal tooling), this is accepted.
- Rev 2 must add the authorization layer. The retrofit will touch route handlers,
  middleware, and potentially component visibility logic.

**Policy preservation:**

The access-control policies removed here are preserved for Rev 2 in the spec
corpus and DEVIATIONS (2026-06-30): Manager/Admin required for assembler review
flag resolution; Manager/Admin/Lead required for vendor override. These policies
remain the design intent; only the enforcement mechanism is deferred.

## Supersedes

ADR-008's statement that "Role checks (Manager/Admin gates) are enforced
server-side" is superseded by this decision. ADR-008 otherwise remains in effect
(manual user selection, `X-User-Id` header, AuditLog attribution).

## Alternatives considered

- **Keep role checks, but derive role from the database using `X-User-Id`:**
  Rather than trusting a client-supplied role header, look up the user's role
  from the database on each request. This would make the enforcement real for
  the access-control goal. Rejected because: (1) it adds a DB round trip to
  every gated endpoint; (2) the Rev 1 use case doesn't require the access
  control guarantee; (3) this is the correct Rev 2 approach and should be built
  alongside real authentication, not as a Rev 1 partial measure.
- **Keep existing checks unchanged:** Minimal code delta. Rejected because the
  checks create false security and must be maintained across every new gated
  endpoint, adding overhead for no real benefit.

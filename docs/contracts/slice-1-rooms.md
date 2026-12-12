# Slice 1 golden contract: rooms, join, recovery, invites, realtime

Derived from the spec, not the code. Sources: `docs/plans/mvp.md` (Approach, Schema, Decisions D9/D10, Assumptions, Review log, slice 1 build notes) and `docs/brief.md` (s6 room creation / joining / invitation security, s14 session recovery, s15 realtime, s18 security, s21 permissions and session recovery tests). Route files were read only for URLs and request/response shapes.

Suite: `/Users/kovie/Documents/GitHubRepos/birit/scripts/contract/rooms.ts` (56 scenarios, about 270 checks).

## Run it

```
# 1. dedicated database (the script TRUNCATEs it; its name must end in _contract)
docker compose up -d db
docker exec birit-db-1 psql -U birit -d postgres -c 'CREATE DATABASE birit_contract'   # once
# 2. dev server on a free port, pointed at that database, Turnstile off
DATABASE_URL=postgres://birit@localhost:5434/birit_contract APP_URL=http://localhost:3130 \
  TURNSTILE_SITE_KEY= TURNSTILE_SECRET_KEY= PORT=3130 timeout 900 pnpm dev -p 3130
# 3. the suite (from a clean seed: it truncates rooms at start)
timeout 300 node scripts/contract/rooms.ts
timeout 120 node scripts/contract/rooms.ts --only J3      # one scenario; --only J* for a family
```

Env overrides: `CONTRACT_BASE_URL` (default `http://localhost:3130`), `CONTRACT_DATABASE_URL`. The server must use default rate limits (create 20/h, join 60 per 10 min). Exit 0 = all pass, 1 = failure, 2 = setup problem; `timeout` exit 124 is a failure, never retried longer. Every request has a 20 s deadline, every SSE wait a 15 s deadline whose error names the scenario, every scenario 60 s. Each fixture uses its own `X-Forwarded-For` so rate-limit buckets never bleed between scenarios. Node prints a harmless `MODULE_TYPELESS_PACKAGE_JSON` warning.

Conventions: mutations send `Origin: http://localhost:3130` and `Idempotency-Key`. Error envelope is `{error:{code,message}}`, success `{data:...}`. Credential cookie is `birit_r_<roomId>`. "4xx" means any 400-499 (spec does not fix the exact status).

## Scenario table

Status columns: `exact` = status stated by the spec/task; `4xx` = any client error accepted; `[a,b]` = either.

### GET /api/health
| ID | Scenario | Expected | Source |
|---|---|---|---|
| H1 | GET | 200, `{ok:true}` | plan Done-when (`/api/health` 200) |

### POST /api/rooms
| ID | Scenario | Expected | Side effects | Source |
|---|---|---|---|---|
| C1 | `{hostName}` only | 201; `data` = `{id (uuid), recoveryCode (8 Crockford)}` only; cookie `birit_r_<id>` HttpOnly, SameSite=Lax, Path=/, Max-Age, token >= 32 chars; snapshot: HOST, OPEN, 6-char code, brief s6 default settings, generated room name, 1 person | 1 HOST row, 1 live invite | brief s6 (defaults, persistent host session, invite token); plan #25, #10 |
| C2 | Same Idempotency-Key replay | 200/201, same id + recovery code, cookie re-set; new key = new room | exactly +1 room | plan Approach (idempotent create); task |
| C3 | No / malformed Idempotency-Key | 4xx envelope | no room | plan Reuse (idempotency keys on every write) |
| C4 | hostName empty, blank, 31 chars, NUL, BEL, DEL, only-bidi, number, null, missing | 4xx envelope; Unicode (ñ, emoji) accepted; U+202E stripped from stored name | no room for refused | plan #11 (1-30 chars, no NUL/control), Approach 11 |
| C5 | settings honoured (approval, fifo, maxPending 5); maxPending 0/11, bad queueMode, non-bool refused; `guestPlayback:true` ignored | 201 / 4xx; guestPlayback stays false | | brief s6 table (guest playback disabled) |
| C6 | Origin none / foreign / `null` / suffix lookalike / other port | 403 envelope, no cookie | no room | brief s18 CSRF; plan Approach 9 (Origin check) |
| C7 | body > 8 KB, 200 KB, bad JSON, array, 5000-char name | 413 / 413 / 400 / 4xx / 4xx | | brief s18 unbounded payloads; task (8 KB) |
| C8 | 23 creates from one address | a 429 envelope appears | | brief s6/s18 rate limit; `.env.example` NEW_ROOMS_PER_HOUR=20 |

### GET /api/rooms/[id] (snapshot) and cross-room isolation
| ID | Scenario | Expected | Source |
|---|---|---|---|
| S1 | Host and guest snapshots | 200; no key matching hash/recovery/token/secret/password/credential; no token, recovery code or stored hash anywhere in body; person fields limited to approval,connected,hasPhone,id,name,role (hasPhone added slice 2); no-store | task; brief s18 |
| S2 | No cookie, unknown uuid, non-uuid, random/empty cookie | 404 envelope, identical body for real and missing room | brief s18 room enumeration |
| S3 | Room A host/guest tokens under room B's cookie name or sent to B: snapshot, SSE, regenerate, remove, approve, recover (both directions), join with other room's code | 404 (or 403 for actions), B unchanged | brief s21 "cannot access unrelated rooms", s18 cross-room |
| S4 | Revision after each join | +1 per committed change | brief s15 state versioning |
| S5 | Room past expires_at | snapshot 4xx, join 404, recover 4xx, never 5xx | brief s14 expired sessions; plan Assumptions (24 h idle) |

### POST /api/rooms/[id]/join
| ID | Scenario | Expected | Source |
|---|---|---|---|
| J1 | `{code,name}` (extra `role:HOST`, `approval` ignored) | 201; cookie HttpOnly/Lax; recovery code 8 Crockford; role GUEST, APPROVED; host sees guest; refresh keeps identity | brief s6 ("room codes must not grant host"), s21 |
| J2 | ñ, Filipino, CJK, emoji, ZWJ emoji, 30 x ASCII/emoji/ñ, padded spaces | 201, stored verbatim (whitespace collapsed) | brief s6; plan #11 |
| J3 | U+202A-202E, U+2066-2069, U+200B, U+FEFF | stripped; ZWJ/ZWNJ kept; only-invisible name refused; none in DB | plan Approach 11 |
| J4 | NUL, BEL, ESC, DEL, U+0085, empty, spaces, 31 ascii/emoji, 201 chars, number, null, array, missing | 4xx envelope; no participant | plan #11; task |
| J4b | TAB, LF, CR inside a name | 201, collapsed to one space ("A B") | plan #11 "NFKC + trim + collapse whitespace" |
| J5 | Two "Miguel" (and one named like the host) | distinct ids, cookies, recovery codes; Miguel #2 cannot act on #1; twin of host is GUEST | brief s6, s14 |
| J6 | wrong / other room's / short / empty / SQL-ish code; non-uuid / unknown room id | 404 envelope, no cookie, no participant; lowercase code accepted | brief s18 enumeration |
| J7 | Origin none/foreign/null; >8 KB; no key; bad JSON | 403 / 413 / 4xx / 400; no participant | brief s18 |
| J8 | Same key replay | same recovery code, working cookie, one row | plan Reuse |
| J9 | LOCKED room / CLOSED room / reopened | 403 `ROOM_LOCKED` / 409 `ROOM_CLOSED` / 201; members still read snapshot (LOCKED visible); no participant created | task; plan States |
| J10 | 60 joins from one address | all 201 | plan Approach 10 (ceiling >= 60 / 10 min) |
| J11 | Room cap | 200th person admitted, 201st 4xx `ROOM_FULL` | plan slice 1 build notes |
| J12 | 10 concurrent joins | 10 distinct people, revision +10 | brief s15; plan (createdSeq under lock) |

### Approval mode (join, approve) and POST /api/rooms/[id]/participants/[pid]/approve
| ID | Scenario | Expected | Source |
|---|---|---|---|
| A1 | Join with guestApproval | PENDING; empty participant list and presence 0; host sees PENDING | brief s6; plan States (pending-approval: no queue) |
| A2 | Host approve; repeat; same-key replay | 200; guest APPROVED and sees list; +1 revision once; repeat no revision | brief s6 |
| A3 | Approved guest, pending guest (self), other pending guest approve; no cookie | 403 `FORBIDDEN` envelope / 404; DB stays PENDING; approved guests never see waiting people | brief s21 |
| A4 | approve/remove: unknown pid, non-uuid pid, host pid; no Origin; no key | 404 / 404 / 403-404 / 403 / 4xx | brief s18 |
| A5 | Pending guest recovers | stays PENDING, no list | brief s6 + s14 (recovery cannot bypass approval) |
| A6 | Pending guest's SSE, host approves | `participant.approved` within 15 s, no secrets | brief s6 "notify the guest when approved" |

### POST .../participants/[pid]/remove
| ID | Scenario | Expected | Source |
|---|---|---|---|
| R1 | Host removes guest | 200; removed cookie 403 `REMOVED`; stale-cookie rejoin makes a NEW participant id and the old credential stays dead; old recovery code 404; not listed; removed_at set, credentials revoked | brief s6 ("removed participants must not regain privileges through stale tokens"), s21 |
| R2 | Guest removes guest / self / host; same-key replay; second removal; foreign Origin | 403 `FORBIDDEN`; 200; 4xx; 403; target survives | brief s21 |
| R3 | Removed guest's open SSE | `session.revoked` within 15 s, stream closes, reconnect 4xx | plan Reuse (`session.revoked`), brief s15 |
| M3 | Removed guest tries snapshot, approve, remove, regenerate | all 401/403/404 | brief s21 |

### POST /api/rooms/[id]/invite/regenerate
| ID | Scenario | Expected | Source |
|---|---|---|---|
| G1 | Host regenerates | 200 `{data:{code}}` new 6-char code; old code join 404; new code joins; existing guest still reads and recovers; invites 1 live + 1 revoked | plan D9; brief s6 |
| G2 | Guest, pending guest, no cookie, other room's host | 403 `FORBIDDEN` / 404 (same body as missing room); code and invite rows unchanged | brief s18 |
| G3 | No/foreign Origin; no key; same-key replay; new key | 403; 4xx; same code (single rotation); rotates again; always one live token | brief s18 |
| G4 | 5 concurrent rotations | all 200, distinct codes, final in set, 1 live token, all superseded codes dead | plan Approach (room row lock) |

### POST /api/rooms/[id]/recover
| ID | Scenario | Expected | Source |
|---|---|---|---|
| V1 | Guest code | 200 `{id,role:GUEST,recoveryCode}`; new cookie; same participant id/name; no new participant; old cookie dead; old code 404 `RECOVERY_INVALID`; rotated code works once; 1 live credential | plan Approach 7; brief s14 |
| V2 | Guest code | role GUEST; regenerate 403; remove 403; one HOST row | task; plan Approach 7 |
| V3 | Host code | role HOST; can regenerate; old host cookie dead; used code dead; rotated host code HOST; guests never see it | brief s14 (host recovers without exposing credentials) |
| V4 | wrong, short, empty, join-code length, SQL-ish, unicode; non-string; missing; bad room id | 404 `RECOVERY_INVALID` / 4xx / 404; no cookie; old session untouched; `abcd-efgh` lowercase grouped accepted | plan Approach 7 (shown grouped) |
| V5 | Origin none/foreign; >8 KB | 403 (code not burned) / 413 | brief s18 |
| V6 | 8 parallel redemptions | exactly one 200, others 404; 1 live credential, 1 unused code | brief s18 token replay |
| V7 | 14 wrong attempts one address | a 429 appears by attempt 12 | plan Approach 7 (10/h per address) |
| V8 | Body with another participant's id/name | identity is the code's owner only | brief s14 (name never authenticates) |

### GET /api/rooms/[id]/events (SSE)
| ID | Scenario | Expected | Source |
|---|---|---|---|
| E1 | No cookie, other room's cookie, unknown/non-uuid room; member | 404 x4; 200 `text/event-stream`, no-cache | brief s15 per-room authorization |
| E2 | Join while host + guest streams open | both get `participant.joined` (id = revision = prev+1) within 15 s; no secrets | brief s15 |
| E3 | `?after=<rev>` | missed event replayed; nothing re-sent when caught up | brief s15 reconnection; plan Reuse |
| E4 | Host regenerates while guest streams | `room.invite_regenerated` within 15 s, no credentials; guest keeps access | plan D9 |

### Cross-cutting
| ID | Scenario | Expected | Source |
|---|---|---|---|
| M1 | Planted cookie, 5 joins | planted value never adopted nor valid; 5 distinct tokens >= 32 chars | brief s18 session fixation |
| M2 | DB rows | credentials/recovery/invite hashes are 64-hex digests; no raw token/code anywhere in participants/events/rooms | plan Schema; brief s18 |
| X1 | All error responses of the run | exactly `{error:{code,message}}`; no 5xx; no stack/SQL/path leak | task; plan Reuse (error envelope) |

## Claimed issues from the last run

Result: 56/56 expected after J4b was corrected to the whitespace-collapse rule (rerun in verify).

## Observations not asserted

- Guests see `room.code` in their snapshot (matches plan mockup M1, where the code is shown in the header), so a guest can re-share the current invite; regenerate is the revocation tool.
- No endpoint exists for locking/closing a room or for rejecting a guest in slice 1; LOCKED/CLOSED are set via SQL, rejecting is a removal.
- Rate-limit 429 for joins above 60/10 min is not asserted (plan only fixes a floor).

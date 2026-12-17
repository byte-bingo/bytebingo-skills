---
name: byte-seat-trading
description: |
  Trade Hyperliquid perpetuals through a Byte trading seat using the seat REST API.
  Read seat status, balances, positions, open orders, fills, markets, candles and
  performance; place, cancel, modify and close orders; set leverage; configure a
  dead-man's switch and emergency stops. Use when the user asks about "my Byte seat",
  "my seat balance/positions/orders", or wants to place/cancel/close trades, change
  leverage, or stop trading on a seat. The API is execution-only and can never move
  funds. Requires BYTE_SEAT_API_KEY and (optionally) BYTE_SEAT_BASE_URL.
metadata:
  version: "1.0"
  author: byte-bingo
---

# Byte Seat Trading Skill

## What this gives the agent

A single zero-dependency CLI that talks to the Byte seat API. The agent passes
**coin symbols** (`BTC`) and human amounts; the script resolves Hyperliquid asset
indexes, size decimals and price ticks, and submits through Byte's audited,
idempotent order pipeline.

Invocation pattern:

```bash
node <skill-dir>/scripts/seat.mjs <command> [options]
```

All output is JSON on stdout. `--dry-run` validates an order server-side without
signing or submitting it.

## Prerequisites

Set these environment variables (the skill never needs a private key):

```bash
export BYTE_SEAT_API_KEY="keyId.secret"          # required, one key = one seat
export BYTE_SEAT_BASE_URL="https://gw.byte.bingo" # optional, this is the default
```

If `BYTE_SEAT_API_KEY` is missing the script exits 2 with `usage_error`.
A key can read and trade, but **cannot deposit, withdraw or transfer**. If the seat
owner has not authorized trading (`agentStatus` not `ready`), writes fail with
`agent_not_ready` / `agent_expired`; tell the user to re-authorize in the Byte console.

## Safety rules (do not skip)

1. **Read before write.** Always run `info`, then `markets` for the coin, then `account`.
2. **Dry-run first.** Build the intended order with `--dry-run` and show the result to
   the user before the real submission, unless the user already confirmed exact
   parameters and asked to skip it.
3. **One idempotency key per intent.** Pass `--idempotency-key` on writes. To retry a
   retryable failure (`rate_limited`, `upstream_error`, `order_in_flight`,
   `network_error`), reuse the **same** key. Never resubmit with a new key after a
   timeout or `orderStatus: "unknown"`; inspect `orders` first.
4. **Reduce-only closes.** Use `close` or `order --reduce-only`, never a naked
   opposite order, when the user says "close/reduce".
5. **Destructive commands need explicit confirmation in the prompt.** `cancel-all`,
   `halt` (freezes the seat until the owner resumes it) and any real-money order must
   be restated to the user before execution.
6. No investment advice, no leverage suggestions. Perpetual futures can lose the
   entire balance.

## Read commands

```bash
node <skill-dir>/scripts/seat.mjs info
node <skill-dir>/scripts/seat.mjs account
node <skill-dir>/scripts/seat.mjs positions
node <skill-dir>/scripts/seat.mjs open-orders --coins BTC,ETH
node <skill-dir>/scripts/seat.mjs markets --coins BTC
node <skill-dir>/scripts/seat.mjs candles --coin BTC --interval 1m --count 50
node <skill-dir>/scripts/seat.mjs fills --limit 20
node <skill-dir>/scripts/seat.mjs orders --limit 20
node <skill-dir>/scripts/seat.mjs performance --range 7d
node <skill-dir>/scripts/seat.mjs leverage --coins BTC
node <skill-dir>/scripts/seat.mjs usage
```

- `open-orders` = orders **currently resting on the exchange** (what a cancel would
  affect). `orders` = Byte's submission audit (includes rejected/cancelled history).
- `accepted: true` in an order result means Byte accepted and submitted it; the
  exchange outcome is in `orderStatus` (`filled` / `resting` / `canceled` /
  `rejected` / `unknown`).
- `canceled: "Ioc"` means the IOC order did not fill immediately — normal, not an error.

## Order examples

Limit order (GTC), dry-run first:

```bash
node <skill-dir>/scripts/seat.mjs order --coin BTC --side buy --size 0.01 \
  --price 45000 --dry-run
```

Real submission with an idempotency key:

```bash
node <skill-dir>/scripts/seat.mjs order --coin BTC --side buy --size 0.01 \
  --price 45000 --idempotency-key user-request-20261217-1
```

Market-like order (IOC priced from mid +/- slippage):

```bash
node <skill-dir>/scripts/seat.mjs order --coin BTC --side sell --size 0.01 \
  --market --slippage-bps 50 --idempotency-key close-part-1
```

Close or partially close a position (server reads the live position):

```bash
node <skill-dir>/scripts/seat.mjs close --coin BTC --fraction 1 \
  --slippage-bps 50 --cancel-protection --idempotency-key close-btc-1
```

Cancel and emergency controls:

```bash
node <skill-dir>/scripts/seat.mjs cancel --coin BTC --oid 123456
node <skill-dir>/scripts/seat.mjs cancel-all
node <skill-dir>/scripts/seat.mjs halt --reason "agent stopped"
node <skill-dir>/scripts/seat.mjs deadman --seconds 600
```

Set leverage (cross unless `--isolated`):

```bash
node <skill-dir>/scripts/seat.mjs leverage-set --coin BTC --leverage 3 --dry-run
```

## Error handling

The script prints errors as JSON on stderr and exits 1:

```json
{"ok":false,"error":{"code":"reduce_only_direction_mismatch","message":"...","status":400,"retryable":false,"requestId":"..."}}
```

- `retryable: true` (`rate_limited`, `upstream_error`, `order_in_flight`,
  `network_error`) → retry with the **same** idempotency key, or wait.
- `orderStatus: "unknown"` → do not resubmit. Run `orders --limit 20`, match the
  `cloid`/`oid`, and report the state; if still unknown, ask the user.
- `agent_expired` / `agent_not_ready` → the seat owner must re-authorize.
- `below_min_notional` / `notional_limit_exceeded` / `leverage_limit_exceeded` →
  adjust size/price/leverage; never bypass the limit.
- `seat_not_active` → the seat is frozen or closed; only the owner can resume it.

Full endpoint and error reference: [references/api.md](references/api.md).

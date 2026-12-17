# Byte Seat API — reference

Canonical, always-current documents (public, same content as the repository):

- Markdown contract: `https://gw.byte.bingo/v1/seat/docs/api.md`
- OpenAPI 3.1: `https://gw.byte.bingo/openapi.json`
- Docs portal: `https://byte.bingo/docs` (module) / `https://gw.byte.bingo/docs`
- Interactive Swagger: `https://gw.byte.bingo/docs/api`
- Agent index: `https://gw.byte.bingo/llms.txt`

Base URL (default): `https://gw.byte.bingo`
Auth: `Authorization: Bearer <keyId>.<secret>`

Envelope:

```json
{"ok":true,"requestId":"...","data":{...}}
{"ok":false,"requestId":"...","code":"...","message":"...","retryable":true}
```

## Read endpoints (scope `read`)

| Method | Path | Notes |
|---|---|---|
| GET | `/v1/seat/info` | Seat status, agent expiry, risk limits, key limits |
| GET | `/v1/seat/account` | Balances; `spendableUsd` is already resolved for the account mode |
| GET | `/v1/seat/positions` | Open positions (signed size, entry, PnL, leverage) |
| GET | `/v1/seat/open-orders?coins=BTC,ETH` | Orders currently resting on the exchange |
| GET | `/v1/seat/fills?limit=&from=&to=` | Fills; `from`/`to` are epoch milliseconds |
| GET | `/v1/seat/markets?coins=BTC` | `index`, `szDecimals`, `maxLeverage`, `minNotionalUsd`, mids (cached ~5s) |
| GET | `/v1/seat/leverage?coins=BTC` | Actual leverage/margin mode, including flat coins |
| GET | `/v1/seat/usage` | Today's counters and effective limits |
| GET | `/v1/seat/candles?coin=BTC&interval=1m&count=100` | OHLCV proxy: 1m/5m/15m/1h/4h/1d |
| GET | `/v1/seat/performance?range=7d` | Realized PnL, fees, win rate, equity curve, max drawdown |
| GET | `/v1/seat/orders?limit=20` | Byte's order audit, including `exchangeStatus` and `cloid` |

## Write endpoints

| Method | Path | Scope | Notes |
|---|---|---|---|
| POST | `/v1/seat/orders` | depends on `action.type` | Order / cancel / modify / leverage / TWAP / scheduleCancel |
| POST | `/v1/seat/positions/close` | `trade:order` (+`trade:cancel` for `cancelProtection`) | Server builds the opposite reduce-only IOC |
| POST | `/v1/seat/halt` | `trade:cancel` | L1: cancel open orders, then freeze the seat (owner resumes) |
| POST | `/v1/seat/cancel-all` | `trade:cancel` | L2: cancel every open order; positions untouched |
| POST | `/v1/seat/deadman` | `trade:cancel` | `{triggerTime: epochMs}`; cancels all orders at that time |

`POST /v1/seat/orders` body:

```json
{
  "action": { "type": "order", "grouping": "na", "orders": [ ... ] },
  "idempotencyKey": "stable-key",
  "dryRun": false
}
```

Action types allowed: `order`, `cancel`, `cancelByCloid`, `modify`, `batchModify`,
`updateLeverage`, `updateIsolatedMargin`, `twapOrder`, `twapCancel`,
`scheduleCancel`, `topUpIsolatedOnlyMargin`. Fund-moving actions are permanently
denied.

## Order result semantics

| Field | Meaning |
|---|---|
| `accepted` | Byte accepted and submitted. Not the same as filled |
| `orderStatus` | Exchange view: `filled` / `resting` / `canceled` / `rejected` / `unknown` |
| `orderStatusSource` | How the status was determined: submit ack / orderStatus / cloid lookup |
| `oid` / `cloid` | Exchange order id / client order id (server-derived, retry-safe) |
| `idempotencyKey` / `autoIdempotency` | Key used; `autoIdempotency` = derived from the request |

`canceled: "Ioc"` is a normal result for an IOC order that did not fill.

## Error codes

| code | HTTP | Action |
|---|---|---|
| `invalid_api_key` | 401 | Check the key; it may be revoked or expired |
| `scope_not_allowed` / `action_not_allowed` | 403 | The key cannot perform this action |
| `ip_not_allowed` | 403 | Source IP is outside the key allowlist |
| `seat_not_active` | 409 | Seat frozen/closed; only the owner resumes it |
| `agent_not_ready` / `agent_expired` | 409 | Trading authorization missing/expired |
| `order_in_flight` | 409 | Same key still processing; retry with the same idempotency key |
| `idempotency_conflict` | 409 | Same key, different body; use a new key for a new intent |
| `rate_limited` | 429 | Honor `Retry-After`, then retry with the same key |
| `reduce_only_direction_mismatch` | 400 | Wrong side for the current position |
| `notional_limit_exceeded` / `leverage_limit_exceeded` | 400 | Above key/seats limits |
| `below_min_notional` | 400 | Below the $10 exchange minimum (unless closing fully) |
| `upstream_error` | 502 | Retryable; reconcile by cloid before resubmitting |

`retryable: true` codes: `rate_limited`, `upstream_error`, `order_in_flight`,
`network_error`.

## Exchange formatting rules

- Size: floor to the market's `szDecimals`.
- Price: at most 5 significant figures, at most 6 decimals, minimum step `1e-6`.
- Minimum notional: `minNotionalUsd` (currently $10).
- `reduceOnly` is sent on the wire as `r`; buy closes shorts, sell closes longs.
- The bundled script performs all of the above; do not hand-build actions.

#!/usr/bin/env node
/**
 * Zero-dependency CLI for the Byte seat API.
 *
 * The agent never needs Hyperliquid asset indexes, size decimals or price ticks:
 * coins are passed as symbols (BTC) and this script resolves them through
 * GET /v1/seat/markets, then applies the exchange's formatting rules.
 *
 * Credentials:
 *   BYTE_SEAT_API_KEY   required, "keyId.secret"
 *   BYTE_SEAT_BASE_URL  optional, default https://gw.byte.bingo
 *
 * Output: JSON on stdout. Errors: JSON on stderr with exit code 1 (API/network)
 * or 2 (usage/local validation). The script never logs the API key.
 */

const API_KEY = process.env.BYTE_SEAT_API_KEY || '';
const BASE_URL = (process.env.BYTE_SEAT_BASE_URL || 'https://gw.byte.bingo').replace(/\/+$/, '');

class UsageError extends Error {}
class ApiError extends Error {
  constructor(status, code, message, retryable, requestId) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.requestId = requestId;
  }
}

const BOOLEAN_FLAGS = new Set([
  'help',
  'market',
  'reduce-only',
  'cancel-protection',
  'isolated',
  'dry-run',
]);
const SHORT_FLAGS = { h: 'help', c: 'coin', s: 'size', p: 'price', n: 'limit' };

function parseArgs(argv) {
  const flags = {};
  const rest = [];
  let command = null;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const body = token.slice(2);
      const eq = body.indexOf('=');
      if (eq >= 0) flags[body.slice(0, eq)] = body.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(body)) flags[body] = true;
      else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) throw new UsageError(`--${body} requires a value`);
        flags[body] = next;
        i += 1;
      }
      continue;
    }
    if (token.startsWith('-') && token.length >= 2) {
      const key = SHORT_FLAGS[token.slice(1)];
      if (!key) throw new UsageError(`unknown option ${token}`);
      if (key === 'help') flags.help = true;
      else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) throw new UsageError(`${token} requires a value`);
        flags[key] = next;
        i += 1;
      }
      continue;
    }
    if (command === null) command = token;
    else rest.push(token);
  }
  return { command, flags };
}

function str(flags, key) {
  return typeof flags[key] === 'string' && flags[key] !== '' ? flags[key] : undefined;
}
function num(flags, key, fallback) {
  const raw = str(flags, key);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new UsageError(`--${key} must be a number`);
  return value;
}
function bool(flags, key) {
  return flags[key] === true;
}

function queryString(query = {}) {
  const parts = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

async function api(method, path, { body, query } = {}) {
  if (!API_KEY) throw new UsageError('BYTE_SEAT_API_KEY is not set');
  let res;
  try {
    res = await fetch(`${BASE_URL}${path}${queryString(query)}`, {
      method,
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (err) {
    throw new ApiError(0, 'network_error', String(err && err.message ? err.message : err), true);
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok || (payload && payload.ok === false)) {
    const code = payload?.code || `http_${res.status}`;
    throw new ApiError(res.status, code, payload?.message || 'request failed', payload?.retryable, payload?.requestId);
  }
  return payload?.data ?? payload;
}

/** Floor a size to the market's szDecimals (never round up beyond intent). */
function roundSize(size, szDecimals) {
  if (!(size > 0)) throw new UsageError('size must be positive');
  const decimals = Math.max(0, Math.min(8, Number.isFinite(szDecimals) ? szDecimals : 0));
  const factor = 10 ** decimals;
  const floored = Math.floor(size * factor + 1e-9) / factor;
  if (floored <= 0) throw new UsageError(`size below the minimum step (10^-${decimals})`);
  return trimZeros(floored.toFixed(decimals));
}

/** Hyperliquid prices: <= 5 significant figures, <= 6 decimals, >= 1e-6. */
function roundPrice(price) {
  if (!(price > 0)) throw new UsageError('price must be positive');
  const exponent = Math.floor(Math.log10(price));
  const decimals = 5 - exponent - 1;
  let fixed;
  if (decimals >= 0) fixed = trimZeros(price.toFixed(Math.min(decimals, 6)));
  else fixed = String(Math.round(price / 10 ** -decimals) * 10 ** -decimals);
  if (Number(fixed) < 1e-6) fixed = '0.000001';
  return fixed;
}

function trimZeros(value) {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}

async function resolveMarket(coin) {
  const wanted = (coin || '').trim().toUpperCase();
  if (!wanted) throw new UsageError('--coin is required (e.g. --coin BTC)');
  const data = await api('GET', '/v1/seat/markets', { query: { coins: wanted } });
  const asset = (data.assets || []).find((entry) => String(entry.name || '').toUpperCase() === wanted);
  if (!asset) throw new UsageError(`coin ${wanted} is not available to this key`);
  const midRaw = data.mids?.[asset.name] ?? data.mids?.[wanted];
  const mid = midRaw === undefined ? null : Number(midRaw);
  return { asset, coin: asset.name, mid: Number.isFinite(mid) ? mid : null };
}

async function buildOrderAction(flags) {
  const coin = str(flags, 'coin');
  const side = str(flags, 'side');
  if (side !== 'buy' && side !== 'sell') throw new UsageError('--side must be buy or sell');
  const size = num(flags, 'size');
  if (size === undefined) throw new UsageError('--size is required');
  const resolved = await resolveMarket(coin);
  const formattedSize = roundSize(size, resolved.asset.szDecimals);

  let rawPrice;
  let tif;
  if (bool(flags, 'market')) {
    if (resolved.mid === null) throw new UsageError(`no mid price for ${resolved.coin}`);
    const bps = num(flags, 'slippage-bps', 50);
    if (bps < 0 || bps > 500) throw new UsageError('--slippage-bps must be between 0 and 500');
    rawPrice = side === 'buy' ? resolved.mid * (1 + bps / 10000) : resolved.mid * (1 - bps / 10000);
    tif = 'Ioc';
  } else {
    const price = num(flags, 'price');
    if (price === undefined) throw new UsageError('--price is required unless --market is set');
    rawPrice = price;
    tif = str(flags, 'tif') || 'Gtc';
    if (!['Gtc', 'Ioc', 'Alo'].includes(tif)) throw new UsageError('--tif must be Gtc, Ioc or Alo');
  }

  const price = roundPrice(rawPrice);
  const notional = Number(formattedSize) * Number(price);
  if (notional < resolved.asset.minNotionalUsd && !bool(flags, 'reduce-only')) {
    throw new UsageError(
      `notional $${notional.toFixed(2)} is below the exchange minimum $${resolved.asset.minNotionalUsd}`,
    );
  }

  const order = {
    a: resolved.asset.index,
    b: side === 'buy',
    p: price,
    s: formattedSize,
    r: bool(flags, 'reduce-only'),
    t: { limit: { tif } },
  };
  const cloid = str(flags, 'cloid');
  if (cloid !== undefined) {
    if (!/^0x[0-9a-f]{32}$/i.test(cloid)) throw new UsageError('--cloid must be 0x + 32 hex characters');
    order.c = cloid.toLowerCase();
  }
  return { action: { type: 'order', grouping: str(flags, 'grouping') || 'na', orders: [order] }, notional };
}

async function run(command, flags) {
  switch (command) {
    case 'info':
      return api('GET', '/v1/seat/info');
    case 'account':
      return api('GET', '/v1/seat/account');
    case 'positions':
      return api('GET', '/v1/seat/positions');
    case 'open-orders':
      return api('GET', '/v1/seat/open-orders', { query: { coins: str(flags, 'coins') } });
    case 'fills':
      return api('GET', '/v1/seat/fills', {
        query: { limit: num(flags, 'limit'), from: num(flags, 'from'), to: num(flags, 'to') },
      });
    case 'markets':
      return api('GET', '/v1/seat/markets', { query: { coins: str(flags, 'coins') } });
    case 'candles': {
      const coin = str(flags, 'coin');
      if (!coin) throw new UsageError('--coin is required');
      return api('GET', '/v1/seat/candles', {
        query: { coin, interval: str(flags, 'interval'), count: num(flags, 'count') },
      });
    }
    case 'performance':
      return api('GET', '/v1/seat/performance', { query: { range: str(flags, 'range') || '7d' } });
    case 'leverage':
      return api('GET', '/v1/seat/leverage', { query: { coins: str(flags, 'coins') } });
    case 'usage':
      return api('GET', '/v1/seat/usage');
    case 'orders':
      return api('GET', '/v1/seat/orders', { query: { limit: num(flags, 'limit') } });

    case 'order': {
      const built = await buildOrderAction(flags);
      return api('POST', '/v1/seat/orders', {
        body: {
          action: built.action,
          ...(str(flags, 'idempotency-key') ? { idempotencyKey: str(flags, 'idempotency-key') } : {}),
          ...(bool(flags, 'dry-run') ? { dryRun: true } : {}),
        },
      });
    }
    case 'close': {
      const coin = str(flags, 'coin');
      if (!coin) throw new UsageError('--coin is required');
      return api('POST', '/v1/seat/positions/close', {
        body: {
          coin,
          ...(num(flags, 'fraction') !== undefined ? { fraction: num(flags, 'fraction') } : {}),
          ...(str(flags, 'type') ? { type: str(flags, 'type') } : {}),
          ...(num(flags, 'price') !== undefined ? { limitPrice: num(flags, 'price') } : {}),
          ...(num(flags, 'slippage-bps') !== undefined ? { slippageBps: num(flags, 'slippage-bps') } : {}),
          ...(bool(flags, 'cancel-protection') ? { cancelProtection: true } : {}),
          ...(str(flags, 'idempotency-key') ? { idempotencyKey: str(flags, 'idempotency-key') } : {}),
        },
      });
    }
    case 'cancel': {
      const coin = str(flags, 'coin');
      const oidRaw = str(flags, 'oid');
      if (!coin) throw new UsageError('--coin is required');
      if (!oidRaw) throw new UsageError('--oid is required (comma separated)');
      const oids = oidRaw.split(',').map((part) => Number(part.trim()));
      if (oids.some((oid) => !Number.isInteger(oid) || oid <= 0)) {
        throw new UsageError('--oid must contain positive integers');
      }
      const resolved = await resolveMarket(coin);
      return api('POST', '/v1/seat/orders', {
        body: {
          action: { type: 'cancel', cancels: oids.map((o) => ({ a: resolved.asset.index, o })) },
          ...(str(flags, 'idempotency-key') ? { idempotencyKey: str(flags, 'idempotency-key') } : {}),
          ...(bool(flags, 'dry-run') ? { dryRun: true } : {}),
        },
      });
    }
    case 'cancel-all':
      return api('POST', '/v1/seat/cancel-all', { body: {} });
    case 'halt':
      return api('POST', '/v1/seat/halt', {
        body: str(flags, 'reason') ? { reason: str(flags, 'reason') } : {},
      });
    case 'deadman': {
      const seconds = num(flags, 'seconds');
      const at = str(flags, 'at');
      let triggerTime;
      if (at) {
        const parsed = Date.parse(at);
        if (!Number.isFinite(parsed)) throw new UsageError('--at must be an ISO timestamp');
        triggerTime = parsed;
      } else if (seconds !== undefined) {
        triggerTime = Date.now() + Math.round(seconds * 1000);
      } else throw new UsageError('pass --seconds N or --at <ISO timestamp>');
      return api('POST', '/v1/seat/deadman', { body: { triggerTime } });
    }
    case 'leverage-set': {
      const coin = str(flags, 'coin');
      if (!coin) throw new UsageError('--coin is required');
      const leverage = num(flags, 'leverage');
      if (leverage === undefined) throw new UsageError('--leverage is required');
      const resolved = await resolveMarket(coin);
      return api('POST', '/v1/seat/orders', {
        body: {
          action: {
            type: 'updateLeverage',
            asset: resolved.asset.index,
            isCross: bool(flags, 'isolated') ? false : true,
            leverage: Math.round(leverage),
          },
          ...(str(flags, 'idempotency-key') ? { idempotencyKey: str(flags, 'idempotency-key') } : {}),
          ...(bool(flags, 'dry-run') ? { dryRun: true } : {}),
        },
      });
    }
    default:
      throw new UsageError(`unknown command "${command}" (run with --help)`);
  }
}

const HELP = `Byte Seat CLI — skills edition

Usage: node scripts/seat.mjs <command> [options]

Environment:
  BYTE_SEAT_API_KEY    required  "keyId.secret"
  BYTE_SEAT_BASE_URL   optional  default https://gw.byte.bingo

Read:
  info | account | positions | open-orders | fills | markets | candles
  performance | leverage | usage | orders

Trade:
  order --coin BTC --side buy|sell --size 0.01 (--price 45000 | --market)
        [--slippage-bps 50] [--tif Gtc|Ioc|Alo] [--reduce-only]
        [--grouping na|normalTpsl|positionTpsl] [--cloid 0x..32hex]
        [--dry-run] [--idempotency-key K]
  close --coin BTC [--fraction 1] [--type market|limit] [--price P]
        [--slippage-bps 50] [--cancel-protection] [--idempotency-key K]
  cancel --coin BTC --oid 123[,456] [--dry-run]
  cancel-all | halt [--reason text] | deadman (--seconds N | --at ISO)
  leverage-set --coin BTC --leverage 5 [--isolated] [--dry-run]

All output is JSON on stdout. Exit codes: 0 ok, 1 API/network error, 2 usage error.
`;

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (flags.help === true || command === null) {
    process.stdout.write(HELP);
    return command === null && flags.help !== true ? 2 : 0;
  }
  const data = await run(command, flags);
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    if (err instanceof UsageError) {
      process.stderr.write(`${JSON.stringify({ ok: false, error: { code: 'usage_error', message: err.message } })}\n`);
      process.exit(2);
    }
    if (err instanceof ApiError) {
      process.stderr.write(
        `${JSON.stringify({
          ok: false,
          error: {
            code: err.code,
            message: err.message,
            status: err.status,
            retryable: Boolean(err.retryable),
            requestId: err.requestId ?? null,
          },
        })}\n`,
      );
      process.exit(1);
    }
    process.stderr.write(`${JSON.stringify({ ok: false, error: { code: 'unexpected', message: String(err) } })}\n`);
    process.exit(1);
  },
);

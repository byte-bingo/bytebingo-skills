# ByteBingo Skills

ByteBingo Skills is an open skills marketplace that gives AI agents native access to
**Byte trading seats** — Hyperliquid perpetuals executed through Byte's risk-controlled
REST API. Install a skill with one command, export an API key, and your agent can read
market state, place and cancel orders, close positions and trigger emergency stops.

Built for any agent or framework, not just Byte. Skills are plain folders with a
`SKILL.md`, so they work with Claude Code, OpenClaw, Codex, Cursor and any other agent
that supports the [Agent Skills](https://vercel.com/kb/guide/agent-skills-creating-installing-and-sharing-reusable-agent-context)
format.

---

## Installation

### Prerequisites

- Node.js 22 or higher (for the `skills` CLI and the bundled zero-dependency script)
- A Byte seat API key (`keyId.secret`) issued by a seat owner

### Add the skill to your project

```bash
npx skills add https://github.com/byte-bingo/bytebingo-skills --skill byte-seat-trading --agent claude-code -y
```

Install globally instead of into the current project:

```bash
npx skills add https://github.com/byte-bingo/bytebingo-skills --skill byte-seat-trading --agent claude-code -g -y
```

Install for every detected agent:

```bash
npx skills add https://github.com/byte-bingo/bytebingo-skills --skill byte-seat-trading --agent '*' -y
```

Preview what the repository contains without installing:

```bash
npx skills add https://github.com/byte-bingo/bytebingo-skills --list
```

### Configure credentials

The skill reads two environment variables. Nothing else is needed — there is no
Markdown file to copy and no private key for the agent to hold.

```bash
export BYTE_SEAT_API_KEY="keyId.secret"        # required
export BYTE_SEAT_BASE_URL="https://gw.byte.bingo"  # optional, this is the default
```

Agents that keep their own environment (for example OpenClaw's `~/.openclaw/.env`)
can put the same two variables there instead. The key is bound to a single seat; the
seat's signing key stays on Byte's server and is never exposed to the agent.

### OpenClaw

The `skills` CLI supports OpenClaw out of the box (agent id `openclaw`), and its skill
directory differs from Claude Code:

```bash
# User level (recommended): ~/.openclaw/skills/byte-seat-trading
npx skills add https://github.com/byte-bingo/bytebingo-skills --skill byte-seat-trading --agent openclaw -g -y

# Project level: <workspace>/skills/byte-seat-trading (wins over the global copy on name clash)
npx skills add https://github.com/byte-bingo/bytebingo-skills --skill byte-seat-trading --agent openclaw -y
```

OpenClaw does not read credentials from an arbitrary workspace `.env`. Use either a
global dotenv at `~/.openclaw/.env`:

```bash
BYTE_SEAT_API_KEY=keyId.secret
BYTE_SEAT_BASE_URL=https://gw.byte.bingo
```

or the per-skill `env` block in `~/.openclaw/openclaw.json`:

```json
{
  "skills": {
    "entries": {
      "byte-seat-trading": {
        "enabled": true,
        "env": {
          "BYTE_SEAT_API_KEY": "keyId.secret",
          "BYTE_SEAT_BASE_URL": "https://gw.byte.bingo"
        }
      }
    }
  }
}
```

Verify with `ls ~/.openclaw/skills/byte-seat-trading`, then start a new OpenClaw session
and ask it for `seat info`. If OpenClaw runs in a Docker sandbox, host environment is not
inherited — add the same two variables to `agents.defaults.sandbox.docker.env`.

Create the key in the Byte console (**API & Agent** tab) or through the owner API
`POST /v1/hl/seats/:id/keys`. Always scope it to the permissions the agent needs
(`read`, `trade:order`, `trade:cancel`, `trade:leverage`), set `maxNotionalUsd` and
`expiresAt`, and keep it on a host you control.

---

## Available skills

| Skill | What it does |
|---|---|
| [`byte-seat-trading`](skills/byte/byte-seat-trading/SKILL.md) | Read seat, market, position and order state; place, cancel, modify and close orders; set leverage; dead-man's switch and emergency stops |

Each skill folder contains:

```
skills/<vendor>/<skill>/
├── SKILL.md          # frontmatter + instructions the agent reads
├── references/       # API details the agent loads on demand
└── scripts/          # optional zero-dependency helpers
```

---

## SDKs and CLI

Skills are the fastest path for agents. The same seat API is also available as a library
or a terminal client:

```bash
npm install @bytebingo/seat        # TypeScript SDK
pip install bytebingo-seat         # Python SDK
npm install -g bytebingo-trade     # CLI: bytebingo-trade, alias bbt
```

- API contract: <https://gw.byte.bingo/v1/seat/docs/api.md>
- CLI guide: <https://gw.byte.bingo/v1/seat/docs/cli.md>

---

## Example prompts

Once the skill is installed and the environment variables are set:

- "Show my seat balance and open positions."
- "Place a limit order to buy 0.01 BTC at 45000 on my seat, dry-run first."
- "Cancel all resting orders; do not touch positions."
- "Close half of my ETH position with 50 bps slippage."
- "Set a dead-man's switch for 10 minutes from now."

The agent calls the bundled script, which resolves coin symbols to Hyperliquid asset
indexes, applies the exchange's size and price rules, and uses the seat API's
audit/idempotency semantics.

> **Execution only.** The Byte seat API cannot deposit, withdraw or transfer funds.
> Perpetual futures can lose the entire balance. This repository and its outputs are
> not investment advice.

---

## Contributing

We welcome contributions. See [CONTRIBUTING.md](CONTRIBUTING.md) for the skill format
and review checklist.

## License

MIT — see [LICENSE](LICENSE).

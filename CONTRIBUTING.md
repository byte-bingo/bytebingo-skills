# Contributing to ByteBingo Skills

Thanks for helping agents use Byte safely. This repository is public and
international: **all files, comments and skill text must be in English.**

## Adding a skill

1. Fork the repository and create a branch:

   ```bash
   git checkout -b feature/<skill-name>
   ```

2. Create a folder under `skills/<vendor>/<skill-name>/` with a `SKILL.md`.
   Use the vendor namespace (`byte` for first-party Byte skills).

3. Required `SKILL.md` frontmatter:

   ```markdown
   ---
   name: <skill-name>
   description: |
     One paragraph describing what the skill does and when an agent should use it.
     Include concrete triggers (user intents) and the tools/commands it exposes.
   metadata:
     version: "1.0"
     author: <your-github-handle>
   ---
   ```

4. Keep the body operational:
   - What the agent can and cannot do.
   - Prerequisites (environment variables, CLI, API key scopes).
   - A read-before-write loop and safe defaults (dry-run, idempotency, reduce-only).
   - Exact commands with placeholders, and a link to `references/` for the full API.
   - Explicit failure handling (retryable codes, never blindly resubmit).

5. Optional folders:
   - `references/` — long-form API tables the agent loads only when needed.
   - `scripts/` — zero-dependency helpers. Pin Node/Python versions in the skill.

6. Open a pull request to `main`. CI/lint is not mandatory yet, but reviewers will
   run the skill locally with `npx skills add <this-repo> --list` and a read-only key.

## Safety review checklist

- No private keys, mnemonics or API secrets committed, ever.
- The skill must state that keys are execution-only and cannot move funds.
- Writes must recommend `dryRun` first and an `idempotencyKey` for retries.
- Error handling must distinguish "not submitted" from "unknown result" and must not
  auto-resubmit when the result is unknown.
- Destructive actions (cancel-all, halt, flatten) must be clearly labelled and must
  require explicit user confirmation in the agent prompt.
- User-visible text stays in English; no internal endpoints, staging hosts or
  credentials.

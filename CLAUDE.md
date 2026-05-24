# CLAUDE.md - zaocowork

## What This Is

VPS-side research dispatch pipeline for the ZAO ecosystem. Spawns parallel Claude Code subagents on a topic, normalizes their output into Bonfire-graph entities/edges, pushes to the live Bonfire knowledge graph at `zabal.bonfires.ai`, and commits the result back to the source-of-truth repo (`ZAODEVZ/zabalgames`).

Triggers:
- Telegram command `/research <slug>` or `/research next` to ZAO Devz Bot
- Weekly cron Sundays 9pm ET picks next pending queue item

## Constraints (HARD - apply to every file in this repo and every subagent prompt)

- NO emojis anywhere
- NO em dashes (use hyphens)
- Brand spellings exact: WaveWarZ, COC Concertz, BetterCallZaal, ZABAL, SANG, ZOE, ZOLs, FISHBOWLZ, SongJam, Joseph Goats, The ZAO, ArDrive, Thy Revolution, BCZ Strategies, Huottoja
- No fabrication. Subagents that cannot find a fact must write UNKNOWN

## How It Works

1. `scripts/run-dispatch.mjs <slug>` reads `data/research-queue.json`, finds the matching topic, generates 5-8 subagent prompts from the topic's `dimensions` array
2. Spawns parallel `claude` CLI subprocesses, one per dimension. Each subagent writes to `/tmp/zabal-dispatch-<slug>-<YYYYMMDD>.md` in the standard report schema
3. Waits for all subagents (with a timeout). Aggregates with `scripts/aggregate-dispatches.mjs` into the local zabalgames repo clone's `data/bonfire-graph.json`
4. Pushes to live Bonfire via `scripts/push-to-bonfire.mjs` (POST to `tnt-v2.api.bonfires.ai`)
5. Commits + pushes the updated `data/bonfire-graph.json` and `llms.txt` (with new kEngram pointer row) back to `ZAODEVZ/zabalgames` via `gh` CLI
6. Marks the queue item `done` in `data/research-queue.json`. Commits + pushes back to `ZAODEVZ/zaocowork`

## Repo Layout

- `scripts/run-dispatch.mjs` - the orchestrator
- `scripts/aggregate-dispatches.mjs` - normalizer (entity name -> slug id, type -> labels, dedup)
- `scripts/push-to-bonfire.mjs` - HTTP pusher to Bonfire
- `prompts/subagent-template.md` - the standard subagent prompt template (read by run-dispatch and interpolated per topic + dimension)
- `data/research-queue.json` - the queue of pending topics
- `bot/telegram-research-command.mjs` - drop-in handler for ZAO Devz Bot
- `cron/sunday-research.sh` - cron wrapper
- `docs/setup.md` - VPS install guide

## Required Env Vars (on VPS)

| Var | Purpose |
|---|---|
| `BONFIRE_API_KEY` | Bearer token for tnt-v2.api.bonfires.ai |
| `BONFIRE_ID` | Defaults to `69ef871f0d22ed7e6f2b243a` (the ZABAL bonfire) |
| `ZABALGAMES_REPO_PATH` | Absolute path to the zabalgames clone on the VPS (e.g. `/home/zao/repos/zabalgames`) |
| `ZAOCOWORK_REPO_PATH` | Absolute path to this repo's clone (e.g. `/home/zao/repos/zaocowork`) |
| `GH_TOKEN` | GitHub PAT with `repo` scope (so the dispatch can commit + push to both repos) |
| `CLAUDE_CODE_BIN` | Path to claude CLI binary (defaults to `claude`) |
| `TELEGRAM_BOT_TOKEN` | Only for the bot integration (not the dispatch itself) |
| `TELEGRAM_NOTIFY_CHAT_ID` | Channel/chat to post dispatch progress + results |

## Why Two Repos

- `zaocowork` is the PIPELINE (orchestration code, queue, cron)
- `zabalgames` is the SOURCE OF TRUTH (graph data, llms.txt, the human-facing site)

The pipeline writes to zabalgames, never the other way. Keeps concerns clean: agents reading llms.txt see the queryable graph pointer; they do not need to know how the pipeline runs.

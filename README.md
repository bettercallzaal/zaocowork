# zaocowork

VPS-side autonomous research pipeline for the ZAO ecosystem. Fans out parallel Claude Code subagents on research topics, normalizes their findings into Bonfire knowledge-graph entities + edges, pushes to the live Bonfire at `zabal.bonfires.ai`, and commits the result back to `ZAODEVZ/zabalgames`.

Triggered by:
- Telegram `/research <slug>` or `/research next` (via ZAO Devz Bot)
- Cron Sundays 9pm ET (picks next pending topic from the queue)

## Why

`ZAODEVZ/zabalgames/llms.txt` is the lean prompt agents load (~63 KB ceiling). The DEPTH lives in the Bonfire knowledge graph that agents query in natural language. This repo is the pipeline that grows the graph autonomously.

## Architecture

```
data/research-queue.json
        |
        v
scripts/run-dispatch.mjs --slug X
        |
        +--> spawns N parallel `claude` CLI subprocesses (one per dimension)
        |        |
        |        v
        |    each writes /tmp/zabal-dispatch-<slug>-<dim>-<date>.md
        |
        +--> scripts/aggregate-dispatches.mjs  (normalize + dedup into bonfire-graph.json)
        |
        +--> scripts/push-to-bonfire.mjs  (POST to tnt-v2.api.bonfires.ai)
        |
        +--> git commit + push (to ZABALGAMES_REPO_PATH on disk)
        |
        +--> mark queue item done, commit + push (to ZAOCOWORK_REPO_PATH)
        |
        +--> Telegram notify (start + done)
```

## Install (on VPS)

```bash
# As the user that the cron + bot will run under (typically `zao`)
curl -fsSL https://raw.githubusercontent.com/bettercallzaal/zaocowork/main/setup.sh | bash

# Or clone first then run:
git clone https://github.com/bettercallzaal/zaocowork.git ~/repos/zaocowork
cd ~/repos/zaocowork
./setup.sh

# NOTE: This repo lives under bettercallzaal/zaocowork pending org transfer
# to ZAODEVZ/zaocowork. After transfer, GitHub auto-redirects so this URL
# keeps working.
```

Then edit `~/.zaocowork.env` to fill in:
- `BONFIRE_API_KEY` (from `app.bonfires.ai` dashboard)
- `GH_TOKEN` (GitHub PAT with `repo` scope - the pipeline pushes to two repos)
- `TELEGRAM_BOT_TOKEN` + `TELEGRAM_NOTIFY_CHAT_ID` (optional but recommended)

## Use

### Manual one-off

```bash
cd ~/repos/zaocowork
node scripts/run-dispatch.mjs --slug hats-protocol      # specific topic
node scripts/run-dispatch.mjs --next                    # first pending in queue
node scripts/run-dispatch.mjs --slug X --dry            # show prompts, do not spawn
```

### Telegram trigger

Wire `bot/telegram-research-command.mjs` into the ZAO Devz Bot's command handler (see file header for telegraf + grammy examples). Then:

```
/research queue                # list all topics with status
/research next                 # run first pending
/research <slug>               # run specific topic
/research <slug> --force       # rerun a done topic
/research status               # currently-running dispatches
```

### Cron (weekly)

```bash
crontab -e
# Add:
0 21 * * 0 /home/zao/repos/zaocowork/cron/sunday-research.sh >> /var/log/zaocowork-cron.log 2>&1
```

This runs every Sunday 9pm UTC. Adjust for your timezone with `TZ=America/New_York` prefix if needed.

## Add a topic to the queue

Edit `data/research-queue.json`:

```json
{
  "slug": "your-topic-slug",
  "name": "Human-readable name",
  "status": "pending",
  "added": "2026-05-23",
  "dimensions": [
    { "slug": "dim-one", "name": "Dimension One", "focus": "Specific question this subagent owns" },
    { "slug": "dim-two", "name": "Dimension Two", "focus": "..." }
  ]
}
```

Commit + push to `ZAODEVZ/zaocowork`. The next cron run (or `--next` invocation) will pick it up.

## What gets committed where

| Repo | What | When |
|---|---|---|
| `ZAODEVZ/zabalgames` | `data/bonfire-graph.json` (graph file) | After every successful dispatch |
| `ZAODEVZ/zaocowork` | `data/research-queue.json` (queue with `done` status) | After every successful dispatch |

The pipeline never modifies `zabalgames/llms.txt` automatically - that file's kEngram pointer table needs a human's eye to write the one-line takeaway per topic. Add the row by hand after the graph push.

## Files

- `scripts/run-dispatch.mjs` - the orchestrator (spawns subagents, calls aggregate + push, commits)
- `scripts/aggregate-dispatches.mjs` - normalizes `/tmp/zabal-dispatch-*.md` into `bonfire-graph.json` schema
- `scripts/push-to-bonfire.mjs` - HTTP pusher to `tnt-v2.api.bonfires.ai`
- `prompts/subagent-template.md` - the standard subagent prompt (interpolated per topic + dimension)
- `data/research-queue.json` - the queue of pending topics
- `bot/telegram-research-command.mjs` - drop-in handler for ZAO Devz Bot
- `cron/sunday-research.sh` - cron wrapper
- `setup.sh` - one-shot VPS install
- `.env.example` - required env vars (copy to `~/.zaocowork.env`)
- `CLAUDE.md` - constraints + brand rules (read by AI agents working on this repo)

## Constraints (apply to every file + every subagent output)

- No emojis
- No em dashes (use hyphens)
- Brand spellings exact: WaveWarZ, COC Concertz, BetterCallZaal, ZABAL, SANG, ZOE, ZOLs, FISHBOWLZ, SongJam, Joseph Goats, The ZAO, ArDrive, Thy Revolution, BCZ Strategies, NERDDAO
- No fabrication. Subagents that cannot find a fact write UNKNOWN.

## Known limitations

1. **Push-script 409 handler uses local slug.** If a Bonfire entity already exists from a prior manual load, edges to it will fail until we add a `/kg/entities?name=X` lookup that returns the real UUID.
2. **No per-subagent retry.** A timed-out subagent loses its slot. The aggregator just works with whatever landed. Re-run the topic with `--force` to retry.
3. **llms.txt pointer table is manual.** The pipeline grows the graph autonomously but the one-line summary row in `zabalgames/llms.txt` is human-added.
4. **No concurrency guard.** Two dispatches on the same topic at the same time will collide. The bot's in-process running-set prevents accidental dupes within one process; nothing prevents cron + manual run racing.

## License

MIT

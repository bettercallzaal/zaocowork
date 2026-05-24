#!/usr/bin/env bash

# sunday-research.sh
#
# Weekly autonomous research dispatch. Picks the first pending topic from
# data/research-queue.json, runs all its subagents, aggregates + pushes +
# commits. Logs to dispatch-runs/<timestamp>/cron.log.
#
# Install on VPS:
#   crontab -e
#   # Sunday 9pm ET = Sunday 1am UTC next day, or 21:00 in America/New_York
#   0 21 * * 0 /home/zao/repos/zaocowork/cron/sunday-research.sh >> /var/log/zaocowork-cron.log 2>&1
#
# Required env (load from ~/.zaocowork.env, sourced below):
#   BONFIRE_API_KEY
#   GH_TOKEN
#   ZABALGAMES_REPO_PATH
#   ZAOCOWORK_REPO_PATH
#   CLAUDE_CODE_BIN (optional, defaults to "claude")
#   TELEGRAM_BOT_TOKEN (optional, for notifications)
#   TELEGRAM_NOTIFY_CHAT_ID (optional)

set -euo pipefail

# Source the env file if present (so cron has the needed vars).
ENV_FILE="${HOME}/.zaocowork.env"
if [ -f "$ENV_FILE" ]; then
  # shellcheck disable=SC1090
  set -a; . "$ENV_FILE"; set +a
fi

# Sanity check env.
if [ -z "${ZAOCOWORK_REPO_PATH:-}" ]; then
  echo "[sunday-cron] FATAL: ZAOCOWORK_REPO_PATH not set" >&2
  exit 1
fi

cd "$ZAOCOWORK_REPO_PATH"

# Pull latest queue + scripts before running.
git fetch origin main --quiet
git reset --hard origin/main

TS=$(date -u +%Y-%m-%dT%H-%M)
LOG_DIR="${ZAOCOWORK_REPO_PATH}/dispatch-runs/${TS}"
mkdir -p "$LOG_DIR"
LOG_FILE="${LOG_DIR}/cron.log"

echo "[sunday-cron] Started at $(date -u --iso-8601=seconds)" | tee -a "$LOG_FILE"
echo "[sunday-cron] DISPATCH_TRIGGER=cron-sunday" | tee -a "$LOG_FILE"

export DISPATCH_TRIGGER="cron-sunday"

# Run dispatcher with --next. Exit code 2 means queue is empty (not an error).
set +e
node "${ZAOCOWORK_REPO_PATH}/scripts/run-dispatch.mjs" --next 2>&1 | tee -a "$LOG_FILE"
EXIT_CODE=${PIPESTATUS[0]}
set -e

case "$EXIT_CODE" in
  0)
    echo "[sunday-cron] Dispatch succeeded." | tee -a "$LOG_FILE"
    ;;
  2)
    echo "[sunday-cron] Queue empty. Nothing to do." | tee -a "$LOG_FILE"
    # Send Telegram heads-up so Zaal knows to refill.
    if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_NOTIFY_CHAT_ID:-}" ]; then
      curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
        -H "Content-Type: application/json" \
        -d "{\"chat_id\":\"${TELEGRAM_NOTIFY_CHAT_ID}\",\"text\":\"*zaocowork cron*\\nQueue empty - no pending research dispatches. Add topics to data/research-queue.json.\",\"parse_mode\":\"Markdown\"}" >/dev/null || true
    fi
    ;;
  *)
    echo "[sunday-cron] Dispatch FAILED with exit $EXIT_CODE" | tee -a "$LOG_FILE" >&2
    if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_NOTIFY_CHAT_ID:-}" ]; then
      curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
        -H "Content-Type: application/json" \
        -d "{\"chat_id\":\"${TELEGRAM_NOTIFY_CHAT_ID}\",\"text\":\"*zaocowork cron FAILED*\\nExit ${EXIT_CODE}. See logs at \`${LOG_FILE}\`.\",\"parse_mode\":\"Markdown\"}" >/dev/null || true
    fi
    exit "$EXIT_CODE"
    ;;
esac

echo "[sunday-cron] Done at $(date -u --iso-8601=seconds)" | tee -a "$LOG_FILE"

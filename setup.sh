#!/usr/bin/env bash

# setup.sh - one-shot VPS install for zaocowork
#
# Assumes: Ubuntu 22.04+, node 20+, git, gh CLI, claude CLI already on $PATH.
# Run as the user that the cron + bot will execute under (typically `zao`).

set -euo pipefail

REPO_DIR="${REPO_DIR:-${HOME}/repos/zaocowork}"
ZABALGAMES_DIR="${ZABALGAMES_DIR:-${HOME}/repos/zabalgames}"
ENV_FILE="${HOME}/.zaocowork.env"

echo "[setup] zaocowork install"
echo "[setup] REPO_DIR=${REPO_DIR}"
echo "[setup] ZABALGAMES_DIR=${ZABALGAMES_DIR}"
echo "[setup] ENV_FILE=${ENV_FILE}"

# 1. Clone repos if missing.
mkdir -p "$(dirname "$REPO_DIR")"
if [ ! -d "$REPO_DIR/.git" ]; then
  echo "[setup] cloning zaocowork"
  git clone https://github.com/bettercallzaal/zaocowork.git "$REPO_DIR"
else
  echo "[setup] zaocowork already cloned, pulling latest"
  git -C "$REPO_DIR" pull --rebase
fi

if [ ! -d "$ZABALGAMES_DIR/.git" ]; then
  echo "[setup] cloning zabalgames"
  git clone https://github.com/ZAODEVZ/zabalgames.git
# (zabalgames is already transferred to ZAODEVZ; zaocowork still on bettercallzaal pending transfer) "$ZABALGAMES_DIR"
else
  echo "[setup] zabalgames already cloned, pulling latest"
  git -C "$ZABALGAMES_DIR" pull --rebase
fi

# 2. Set up env file scaffold.
if [ ! -f "$ENV_FILE" ]; then
  echo "[setup] creating ${ENV_FILE} from template"
  cp "$REPO_DIR/.env.example" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  sed -i "s|ZAOCOWORK_REPO_PATH=.*|ZAOCOWORK_REPO_PATH=${REPO_DIR}|" "$ENV_FILE"
  sed -i "s|ZABALGAMES_REPO_PATH=.*|ZABALGAMES_REPO_PATH=${ZABALGAMES_DIR}|" "$ENV_FILE"
  echo "[setup] EDIT ${ENV_FILE} and fill in: BONFIRE_API_KEY, GH_TOKEN, TELEGRAM_*"
else
  echo "[setup] ${ENV_FILE} already exists, leaving alone"
fi

# 3. Verify deps.
echo "[setup] checking deps..."
for cmd in node git gh; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "[setup] FATAL: missing required binary: $cmd" >&2
    exit 1
  fi
  echo "[setup]   ok: $(command -v $cmd)"
done

if ! command -v claude >/dev/null 2>&1; then
  echo "[setup] WARN: claude CLI not on PATH. Install with:"
  echo "       curl -fsSL https://claude.ai/install.sh | bash"
  echo "       Then: claude auth login   (use your Max plan)"
fi

# 4. Cron install hint (not auto-installed).
echo ""
echo "[setup] To install the Sunday cron, run:"
echo "        (crontab -l 2>/dev/null; echo '0 21 * * 0 ${REPO_DIR}/cron/sunday-research.sh >> /var/log/zaocowork-cron.log 2>&1') | crontab -"
echo ""

# 5. Test the wiring with a dry run.
echo "[setup] dry-running dispatch script (no API calls, no spawns)..."
cd "$REPO_DIR"
# Dry run picks the first pending topic and writes prompts to dispatch-runs/<ts>/
node scripts/run-dispatch.mjs --next --dry 2>&1 | sed 's/^/[dry] /'

echo ""
echo "[setup] Done. Next steps:"
echo "  1. Edit ${ENV_FILE} - fill in BONFIRE_API_KEY + GH_TOKEN"
echo "  2. claude auth login (if not yet authed)"
echo "  3. gh auth login (if not yet authed - GH_TOKEN alone is enough but gh CLI helps)"
echo "  4. Test manually: node ${REPO_DIR}/scripts/run-dispatch.mjs --slug hats-protocol"
echo "  5. Install the Sunday cron (line above)"
echo "  6. Wire bot/telegram-research-command.mjs into ZAO Devz Bot"

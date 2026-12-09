#!/bin/sh
# Copies Two Cents to a server over SSH, then installs dependencies and
# restarts the app there if setup.sh has run. Run it from your computer:
#
#   sh deploy/push.sh root@203.0.113.5
#   sh deploy/push.sh root@203.0.113.5 --move-nodes
#
# --move-nodes also copies the Fiber nodes (.fiber/: keys and channel state)
# and the database (data/), moving your funded nodes to the server. Stop the
# nodes and the app on this computer first. Afterwards this computer's copies
# are renamed (.fiber-moved-<time>, data-moved-<time>), so they can't be
# started by accident: two copies of one node would sign different versions
# of the same channels.
#
# Set APP_DIR to use a folder other than /opt/two-cents, and SSH for other
# ssh options, e.g. SSH="ssh -p 2222".
set -eu

HOST="${1:?usage: sh deploy/push.sh user@server [--move-nodes]}"
MOVE="${2:-}"
DIR="${APP_DIR:-/opt/two-cents}"
SSH="${SSH:-ssh}"
cd "$(dirname "$0")/.."

if [ "$MOVE" = "--move-nodes" ]; then
  [ -d .fiber/nodes ] || { echo "There are no nodes here (.fiber/nodes) to move."; exit 1; }
  command -v curl >/dev/null 2>&1 || { echo "--move-nodes needs curl, to check the nodes here are stopped."; exit 1; }
  for port in 8237 8247 4317; do
    if curl -s -m 2 -o /dev/null "http://127.0.0.1:$port"; then
      echo "Something is still running on port $port here (a Fiber node or the app). Stop the nodes and the app first."
      exit 1
    fi
  done
fi

$SSH "$HOST" "mkdir -p '$DIR'"
# The code only: never this computer's node keys, database or installed packages.
rsync -rlptz --delete -e "$SSH" \
  --exclude node_modules/ --exclude .git/ --exclude .fiber/ --exclude data/ --exclude .env \
  ./ "$HOST:$DIR/"

if [ "$MOVE" = "--move-nodes" ]; then
  $SSH "$HOST" "systemctl stop two-cents two-cents-nodes 2>/dev/null || true"
  # --delete: whatever the server had there is replaced, never mixed in. Two
  # nodes' stores, or an old database journal with a new database, must not
  # end up side by side. The fnn build is per system (setup.sh downloads the
  # server's), and each node's own fnn.log stays here. Only that name: the
  # node's database keeps its journal in files ending in .log too, and
  # leaving those behind would lose the latest channel state.
  rsync -rlptz --delete -e "$SSH" --exclude /bin/ --exclude fnn.log .fiber/ "$HOST:$DIR/.fiber/"
  [ -d data ] && rsync -rlptz --delete -e "$SSH" data/ "$HOST:$DIR/data/"
  # Keep this computer's copies only as a backup, under names nothing starts.
  STAMP="$(date +%Y%m%d-%H%M)"
  mv .fiber ".fiber-moved-$STAMP"
  [ -d data ] && mv data "data-moved-$STAMP"
  echo "Moved the nodes and the database. The copies here are now .fiber-moved-$STAMP and data-moved-$STAMP: never run nodes from them."
fi

$SSH "$HOST" "set -e
if id twocents >/dev/null 2>&1; then
  chown -R twocents:twocents '$DIR'
  cd '$DIR'
  runuser -u twocents -- npm ci --omit=dev --no-audit --no-fund
  [ '$MOVE' = '--move-nodes' ] && [ ! -x .fiber/bin/fnn ] && runuser -u twocents -- sh scripts/get-fnn.sh
  [ '$MOVE' = '--move-nodes' ] && systemctl restart two-cents-nodes
  systemctl restart two-cents
  echo 'Pushed and restarted.'
else
  echo 'Copied. Now run the one-time setup on the server: sh $DIR/deploy/setup.sh <address>'
fi"

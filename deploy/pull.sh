#!/bin/sh
# Brings the Fiber nodes (.fiber/: keys and channel state) and the database
# (data/) back from a server to this computer, to move them to another
# server next. Run it from your computer:
#
#   sh deploy/pull.sh root@203.0.113.5
#   sh deploy/push.sh root@198.51.100.7 --move-nodes
#
# It stops both services on the old server and turns them off for good
# first, so the nodes there never run again: two copies of one node would
# sign different versions of the same channels. The old server keeps its
# copy until you delete it (deploy/gcp.sh down on Google Cloud).
#
# Set APP_DIR if the app isn't in /opt/two-cents, and SSH for other ssh
# options, e.g. SSH="ssh -i ~/.ssh/google_compute_engine".
set -eu

HOST="${1:?usage: sh deploy/pull.sh user@server}"
DIR="${APP_DIR:-/opt/two-cents}"
SSH="${SSH:-ssh}"
cd "$(dirname "$0")/.."

# Never mix two nodes' stores, or two databases.
if [ -d .fiber/nodes ] || [ -d data ]; then
  echo "This computer already has .fiber/nodes or data/. Move them out of the way first."
  exit 1
fi

$SSH "$HOST" "systemctl disable --now two-cents two-cents-nodes"
mkdir -p .fiber
# Not the server's fnn build or the nodes' fnn.log (see push.sh).
rsync -rlptz -e "$SSH" --exclude /bin/ --exclude fnn.log "$HOST:$DIR/.fiber/" .fiber/
rsync -rlptz -e "$SSH" "$HOST:$DIR/data/" data/
echo "The nodes and the database are here now, and stopped for good on $HOST."
echo "Next: sh deploy/push.sh <new server> --move-nodes"

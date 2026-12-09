#!/bin/sh
# Makes a Google Cloud VM for Two Cents with gcloud, or deletes it. Run it
# from your computer, with gcloud signed in to the account it goes in:
#
#   sh deploy/gcp.sh up <project-id>
#   sh deploy/gcp.sh down <project-id>
#
# "up" turns on Compute Engine in the project (billing must be on), then
# makes a fixed IP address, a firewall rule for SSH, HTTP and HTTPS, and an
# e2-micro VM with Ubuntu 24.04 and a 20 GB standard disk. Google's free
# tier covers that VM and disk in us-west1, us-central1 and us-east1; the IP
# address costs $0.005 an hour, about $3.65 a month. The VM lets the key in
# KEY log in as root, which push.sh and setup.sh need. Running it again is
# safe: it only makes what's missing.
#
# "down" deletes the VM with its disk, the IP address and the firewall rule,
# which stops the charges. Take the nodes off first with deploy/pull.sh, or
# their keys and channels are deleted with the disk.
#
# Settings: NAME (two-cents), ZONE (us-west1-b), MACHINE (e2-micro), and KEY,
# the public key for root (~/.ssh/google_compute_engine.pub, which
# `gcloud compute ssh` makes).
set -eu

ACTION="${1:-}"
PROJECT="${2:-}"
case "$ACTION" in up | down) ;; *) ACTION="" ;; esac
if [ -z "$ACTION" ] || [ -z "$PROJECT" ]; then
  echo "usage: sh deploy/gcp.sh up|down <project-id>"
  exit 1
fi
NAME="${NAME:-two-cents}"
ZONE="${ZONE:-us-west1-b}"
REGION="${ZONE%-*}"
KEY="${KEY:-$HOME/.ssh/google_compute_engine.pub}"
g() { gcloud --project="$PROJECT" "$@"; }

if [ "$ACTION" = down ]; then
  echo "This deletes $NAME with its disk, $NAME-ip and $NAME-web in $PROJECT. gcloud asks before each one."
  if g compute instances describe "$NAME" --zone="$ZONE" >/dev/null 2>&1; then
    g compute instances delete "$NAME" --zone="$ZONE"
  fi
  if g compute addresses describe "$NAME-ip" --region="$REGION" >/dev/null 2>&1; then
    # Forget its SSH host key here, so a VM that gets this address later isn't refused.
    ssh-keygen -R "$(g compute addresses describe "$NAME-ip" --region="$REGION" --format='value(address)')" >/dev/null 2>&1 || true
    g compute addresses delete "$NAME-ip" --region="$REGION"
  fi
  if g compute firewall-rules describe "$NAME-web" >/dev/null 2>&1; then
    g compute firewall-rules delete "$NAME-web"
  fi
  exit 0
fi

if [ ! -f "$KEY" ]; then
  echo "No public key at $KEY. Run \`gcloud compute ssh\` once to make one, or set KEY to another .pub file."
  exit 1
fi

g services enable compute.googleapis.com

# A fixed address, so the site keeps it when the VM restarts.
g compute addresses describe "$NAME-ip" --region="$REGION" >/dev/null 2>&1 ||
  g compute addresses create "$NAME-ip" --region="$REGION"
IP="$(g compute addresses describe "$NAME-ip" --region="$REGION" --format='value(address)')"

# SSH, HTTP and HTTPS in, to this VM only (it carries the tag).
g compute firewall-rules describe "$NAME-web" >/dev/null 2>&1 ||
  g compute firewall-rules create "$NAME-web" --network=default --allow=tcp:22,tcp:80,tcp:443 \
    --source-ranges=0.0.0.0/0 --target-tags="$NAME"

if ! g compute instances describe "$NAME" --zone="$ZONE" >/dev/null 2>&1; then
  # Google runs this as root at every boot. It lets the key stored in the
  # VM's root-key metadata (and only that key) log in as root.
  STARTUP="$(mktemp)"
  cat > "$STARTUP" <<'EOF'
#!/bin/sh
mkdir -p -m 700 /root/.ssh
curl -fsS -H "Metadata-Flavor: Google" \
  http://metadata.google.internal/computeMetadata/v1/instance/attributes/root-key > /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
EOF
  g compute instances create "$NAME" --zone="$ZONE" --machine-type="${MACHINE:-e2-micro}" \
    --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
    --boot-disk-size=20GB --boot-disk-type=pd-standard \
    --address="$IP" --tags="$NAME" \
    --metadata-from-file=startup-script="$STARTUP",root-key="$KEY"
  rm -f "$STARTUP"
fi

SSH_CMD="ssh -i ${KEY%.pub} -o StrictHostKeyChecking=accept-new"
echo "Waiting for $IP to let root in..."
tries=0
until $SSH_CMD -o ConnectTimeout=5 -o BatchMode=yes "root@$IP" true 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -ge 40 ]; then
    echo "root still can't log in to $IP. Look at the VM's serial port output in the Cloud console."
    exit 1
  fi
  sleep 5
done

cat <<EOF

$NAME is up at $IP. Next, from this folder:

  export SSH="$SSH_CMD"
  sh deploy/push.sh root@$IP
  \$SSH root@$IP sh /opt/two-cents/deploy/setup.sh $(echo "$IP" | tr . -).sslip.io
  sh deploy/push.sh root@$IP --move-nodes

Use your own domain instead of the sslip.io address if you have one: point it at $IP first.
EOF

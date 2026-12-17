# Two Cents

Pay strangers a few cents to try your app cold, settled over [Fiber Network](https://www.fiber.world/).

Live on CKB testnet: <https://two-cents.duckdns.org>

Demo video, one uncut take of the live site (3:47): <https://youtu.be/_uHGvHOJaQg>

## What it does

1. A founder posts an app: a link, a one-line pitch, three small tasks, what each tester earns, and how many testers.
2. A tester opens the link with no walkthrough, does the tasks, and writes the one thing that confused or broke. Two Cents times them from the moment they open the app and records their screen size.
3. The founder opens [Reports](https://two-cents.duckdns.org/reports) in the browser profile they used to post the test, chooses the app and reviews the answers. Approval pays the tester over a Fiber payment channel. Both sides get a receipt with the payment hash, the fee and how long it took to settle.

The home page has a labelled sample report. Approving it makes a real Fiber payment, so anyone can see a payout without posting a test. `/t/sample` shows the founder's side of a made-up app with four sample reports, and `/tests` has three sample tests on real public apps that pay as soon as a report is sent. All of these are counted as demo payouts, apart from real ones.

## What's real, and what isn't yet

Real, on CKB testnet:

- Two Fiber nodes (`fnn` v0.11.0-rc1, the official release build): a payer node and a wallet node, joined by a private channel that was opened on chain once.
- Every payout is a Fiber payment. The wallet node makes an invoice, the payer node pays it, and the server waits for Fiber to report success. On a laptop running both nodes (Dec 7 and 8), payouts settled in 15 to 31 ms with a fee of 0. Since Dec 9 the live site has run on a small Google Cloud VM, where its 24 payouts up to Dec 16 took 35 ms to 2,122 ms, 18 of them under 200 ms. The home page's median, fastest and slowest count only the server's payouts, through the `TIMES_SINCE` setting.
- Payouts in a token work too. On the same laptop, started with `PAYOUT_ASSET=cWBTC`, the app paid testers in cWBTC (a test token from Fiber's own guide) over a channel funded with it, in 16 to 18 ms.
- Withdrawals to your own Fiber node. Testers' earnings sit in the wallet node until they paste an invoice from their own testnet node on `/wallet`. The payment crosses the public network through CkbaNode-1, a public node from [Fiber's guide](https://github.com/nervosnetwork/fiber/blob/develop/docs/public-nodes.md). On Dec 7 a test visitor withdrew 1.5 CKB to an invoice made on CkbaNode-2, a node we don't run: it arrived in 1,065 ms with 0.0015 CKB in fees.
- Payouts straight to your own Fiber node. A tester saves their node's ID (its public key) on `/wallet` once. Two Cents checks it can find a route there, then sends each payout on by itself as a keysend payment, so there's no invoice to make. On Dec 17 a test visitor saved the ID of CkbaNode-2 and took a sample test: the 2 CKB payout settled in 71 ms, then 1.99004975 CKB went on to CkbaNode-2 in 1,368 ms for 0.00199005 CKB in fees ([its receipt](https://two-cents.duckdns.org/p/c745bae3-4c51-4a8a-850f-f938c11afc5b)).

Not yet:

- Real money. Payouts are testnet CKB, which has no cash value.
- Founders paying in. On testnet every payout comes from Two Cents' own channel.
- Getting paid out without running a node. Until you save your node or withdraw, Two Cents holds your earnings.
- Dollar payouts. Paying in RUSD, a dollar stablecoin, uses the same code as cWBTC, but testnet RUSD can't be had right now: the Stable++ faucet's claims fail, and minting RUSD on testnet needs about 110,000 CKB of collateral. See [Paying in a token](#paying-in-a-token).
- Fiber's Hosted LSP, which would let testers keep their own keys on their phone.
- Accounts. A visitor is a random name in a cookie, so abuse limits are light. Reports that took under a minute, repeat themselves or copy another report are flagged for the founder, and declining one frees its spot. A tester gets at most 50 CKB (or 5 RUSD) per test, and a test takes at most 10 testers. One address can post 10 tests an hour and get 30 demo payouts an hour, and sample tests pay for at most 100 reports a day across everyone.

## Run it locally

You need Node 22.13 or newer (the app uses the built-in `node:sqlite`) on macOS or Linux.

```bash
npm install
```

```bash
npm run fiber:get
```

This downloads `fnn` v0.11.0-rc1 for your computer into `.fiber/bin` and checks it against the SHA-256 on the release page.

```bash
npm run fiber:setup
```

This makes a key for each node, prints two testnet addresses, and adds cWBTC to each node's list of accepted tokens. Fund both at <https://faucet.nervos.org/>. The payer needs a bit over 4,000 CKB for its two channels (3,000 to the wallet node, 1,000 to the hub below), and the wallet node puts in about 100 CKB of its own.

```bash
npm run fiber:start
```

This starts both nodes. Leave it running and use a second terminal for the rest. Logs go to `.fiber/nodes/<payer|wallet>/fnn.log`.

```bash
npm run fiber:channel
```

This opens a 3,000 CKB channel from the payer to the wallet node and waits until it's ready, usually a minute or two. Pass another amount with `npm run fiber:channel -- 1000`.

```bash
npm run fiber:hub
```

Needed only for withdrawals. This opens a 1,000 CKB public channel from the payer to CkbaNode-1 and sets the payer's forwarding fee on it to 0. CkbaNode-1 accepts a channel of 500 CKB or more and adds about 250 CKB of its own. Fiber's guide says 499, but on our channels 100 CKB of each side was held back, not the guide's 99, so 499 would leave 399, under the 400 the node asks for.

```bash
npm run fiber:test-payment
```

Optional: sends one 2 CKB payment and prints how long it took.

```bash
npm start
```

Open <http://127.0.0.1:4317>. `npm run fiber:status` shows each node's balance, peers and channels.

```bash
npm test
```

Runs the server against a fake pair of Fiber nodes and checks the rules that move money: a report is paid once, a slow payment stays pending, withdrawals refuse bad invoices and take only the fees charged, a saved node gets each payout by itself while a payment that can't reach it stays in the balance, and recycling leaves what real people earned. It also checks the limits above and the protections in [Visitors and other sites](#visitors-and-other-sites). It needs no nodes or funding, and takes about 18 seconds.

`.fiber/` holds the nodes' private keys. It is in `.gitignore`; never commit it.

## Put it on a server

The live site needs a machine that stays on: the nodes must be online to pay, and their keys and channels live on its disk. `deploy/` sets up a fresh Ubuntu 24.04 server, with systemd restarting anything that stops and Caddy serving HTTPS. 1 GB of memory is enough; both nodes together peaked at 285 MB.

On Google Cloud, make the server first, with gcloud signed in to your account:

```bash
sh deploy/gcp.sh up <project-id>
```

This makes an e2-micro VM in us-west1 (Ubuntu 24.04, 20 GB standard disk, both covered by Google's free tier), a fixed IP address (Google lists it at $3.65 a month before tax) and a firewall rule for SSH, HTTP and HTTPS. It then prints the three commands below with the address filled in.

1. From your computer, copy the code to the server:

```bash
sh deploy/push.sh root@203.0.113.5
```

2. On the server, run the one-time setup with the address people will open. Without a domain, use the server's IP with dashes plus `.sslip.io`, which points at that IP:

```bash
sh /opt/two-cents/deploy/setup.sh 203-0-113-5.sslip.io
```

It installs Node 24 and Caddy, adds a `twocents` user, downloads fnn, installs two services (`two-cents-nodes` and `two-cents`), and lets only SSH, HTTP and HTTPS through. On a machine with under 2 GB of memory it also adds 1 GB of swap. The app listens on 127.0.0.1 behind Caddy, with `TRUST_PROXY=1`.

3. Move your funded nodes and database there. Stop the nodes and the app on your computer first (`push.sh` refuses while they run). Afterwards `push.sh` renames your computer's copies to `.fiber-moved-<time>` and `data-moved-<time>`, so nothing starts them by accident: two copies of one node would sign different versions of the same channels.

```bash
sh deploy/push.sh root@203.0.113.5 --move-nodes
```

Or make new nodes on the server instead (`runuser -u twocents -- npm run fiber:setup` in `/opt/two-cents`), then fund them and open the channels as above.

To update the site, run step 1 again. Logs are in `journalctl -u two-cents` and `.fiber/nodes/*/fnn.log` on the server. Copy `.fiber/` and `data/` off the server now and then as a backup.

### Moving to another server

For example, to another Google Cloud account:

1. Make the new server (`sh deploy/gcp.sh up <new-project>` with gcloud signed in to the new account) and run step 1 on it. Point the site's domain name at the new IP (for a DuckDNS name, its "current ip" field), then run step 2 with that name, so Caddy can get its certificate.
2. Bring the nodes and the database back to your computer from the old server. This first stops both services there and turns them off for good.

```bash
sh deploy/pull.sh root@OLD-IP
```

3. Move them to the new server with `sh deploy/push.sh root@NEW-IP --move-nodes`.
4. Delete the old server, which stops its charges: `sh deploy/gcp.sh down <old-project>`, with gcloud signed in to the old account.
5. Optional: payouts on the new machine can be faster or slower than on the old one. To have the home page's median, fastest and slowest count only the new server's, set `TIMES_SINCE` to when it took over (in UTC). The live site does this, because its first payouts ran on a laptop:

```bash
ssh root@NEW-IP "mkdir -p /etc/systemd/system/two-cents.service.d && printf '[Service]\nEnvironment=TIMES_SINCE=2026-12-09T13:34:00Z\n' > /etc/systemd/system/two-cents.service.d/times-since.conf && systemctl daemon-reload && systemctl restart two-cents"
```

The nodes keep their keys and channels, so nothing changes on the Fiber side. An sslip.io address changes with the IP and a domain name doesn't, which is why the live site uses one. Between step 1 and step 3 the new server answers without its nodes, so its payouts fail for those few minutes.

## Paying in a token

A Fiber channel can hold a token instead of CKB. Two Cents can pay testers in RUSD, a dollar stablecoin on CKB, or in cWBTC, a test token from Fiber's own guide that's easy to get on testnet.

1. Get the token into the payer node's address. For cWBTC, paste that address into <https://faucet-cwbtc.ckb.dev/> (100 cWBTC, no wallet needed). `npm run fiber:status` shows what each node holds.
2. Open a channel in that token next to the CKB one. It needs at least 10 of the token, the smallest token channel the wallet node accepts (`auto_accept_amount` in its config). Each node also puts some CKB into the channel cell; for cWBTC the wallet node put in 185 CKB.

```bash
npm run fiber:channel -- --asset cWBTC 20
```

3. Start the app paying in that token.

```bash
PAYOUT_ASSET=cWBTC npm start
```

Amounts on the site then show in that token, and the payer pays over its channel. Tests posted before the switch still pay in the currency they were posted in. For RUSD, use `RUSD` in both commands.

## How a payout works

```
browser --HTTP--> server (node:http, SQLite)
                     |  JSON-RPC
                     v
   payer node ==== Fiber channel ====> wallet node
   (pays testers)                      (holds testers' earnings)
         \______ CKB testnet: the channel was opened once, on chain ______/
```

1. The wallet node creates an invoice for the reward (`new_invoice`). A token invoice carries the token's type script, so it can only be paid over a channel in that token.
2. The payer node pays it (`send_payment`).
3. The server polls `get_payment` until the status is `Success`, then stores the payment hash, fee and settle time.

Payouts run one at a time, and a report is paid once: a second approval (another tab, a double click) is refused, and the database allows one pending or paid payout per report. A payment still in flight after 30 seconds stays pending until Fiber reports how it ended, instead of being marked failed. On a real test, a report whose payment failed waits for the founder to approve it again. A sample test has no founder, so a report there whose payment fails isn't kept, and the tester can send it again; the page keeps their answers.

## How a withdrawal works

```
wallet node ==> payer node ==> CkbaNode-1 ==> ... ==> the tester's node
  (private channel)      (public channel)     (the public Fiber testnet)
```

1. The tester makes an invoice on their own Fiber testnet node and pastes it on `/wallet`.
2. The wallet node reads it (`parse_invoice`): testnet, has an amount, in a currency the tester holds, not expired, not made by Two Cents' own nodes.
3. Fiber plans the route without sending anything (`send_payment` with `dry_run`). The page shows the amount, today's routing fees and the balance left.
4. The tester confirms, and the wallet node pays the invoice, capping fees at 0.5% of the amount, Fiber's default. Only the fees actually charged come off the balance.

The tester's node needs a channel with room to receive the amount. A channel opened to CkbaNode-1 or CkbaNode-2 gets about 150 CKB of room from the public node. Each withdrawal crosses servers on the public network, so expect a second or more, where payouts between our two nodes settle in milliseconds.

### Or straight to a saved node

1. The tester pastes their node's ID (the `pubkey` that `node_info` shows) on `/wallet`.
2. Fiber plans a keysend payment there without sending anything (`send_payment` with `keysend` and `dry_run`). With no route, nothing is saved and the page says why.
3. From then on, each time a payout to them settles, the wallet node sends everything they hold on to that node as a keysend payment, with fees capped at 0.5% as above. A keysend payment carries its own amount and is addressed to the node itself, so the tester makes no invoice.
4. If it can't get there, the money stays in their balance, `/wallet` says why, and it goes with the next payout. Each payout's receipt shows the onward payment.

### Demo money goes back

Demo payouts go to made-up sample testers, so that money is owed to nobody. Every 5 minutes, if the wallet node holds 200 CKB more than it owes real people, it pays the extra back to the payer node over the same channel, so demos can't drain it. The first time this ran it sent 41 CKB back in 20 ms.

## Visitors and other sites

There are no accounts. On a visitor's first visit the server makes a random id and keeps it in a cookie, and it accepts only ids it made. Without a domain the site lives on an `sslip.io` address, and browsers treat every `*.sslip.io` address as one site, so another page there could post with a visitor's cookie or plant a cookie of its own. (The live site's DuckDNS name is safe from that: duckdns.org is on the Public Suffix List, so browsers treat each DuckDNS name as a site of its own.) So:

- Over HTTPS the cookie is `__Host-tc`, which browsers accept only from this exact host. Plain http on your own machine uses `tc`.
- A POST whose `Origin` header names another site is refused before anything happens.
- No other site can show the pages in a frame (`X-Frame-Options: DENY`), and over HTTPS browsers are told to keep to HTTPS (HSTS).

## Code

| Path | What it is |
|---|---|
| `server/index.js` | Serves the pages and the JSON API |
| `server/fiber.js` | A small Fiber JSON-RPC client |
| `server/payouts.js` | The payout flow above |
| `server/withdrawals.js` | Withdrawing to your own Fiber node, with an invoice or to a saved node |
| `server/db.js` | SQLite tables |
| `server/seed.js` | The labelled samples: the home page report, the sample founder page and the sample tests |
| `public/` | Pages, CSS and browser JS. No framework, no build step. |
| `scripts/` | Download, set up, start and fund the Fiber nodes |
| `deploy/` | Put it on an Ubuntu server: a Google Cloud VM, setup, push, pull, systemd services, Caddy |
| `test/app.test.js` | `npm test`: the real server against a fake pair of Fiber nodes |

Settings, all optional: `PORT` (4317), `HOST` (`127.0.0.1` on a server, so only the proxy can reach the app; every interface by default), `PAYOUT_ASSET` (`CKB`, or `cWBTC` or `RUSD` once a channel in that token is open), `TRUST_PROXY` (`1` only behind your own reverse proxy, so the limits per address see visitors' real addresses and the app knows which requests came over HTTPS), `RECYCLE_AT` (when to pay demo money back to the payer, in whole tokens of the payout currency; 200 CKB by default), `SAMPLE_PAYOUTS_PER_DAY` (how many reports the sample tests pay for in any 24 hours, across everyone; 100), `SETTLE_WAIT_MS` (how long a request waits for a payment before saying it's still settling; 30000), `TIMES_SINCE` (a date and time such as `2026-12-09T13:34:00Z`: the home page's median, fastest and slowest payout times count only payouts from then on; every payout when unset), `FIBER_PAYER_RPC`, `FIBER_WALLET_RPC`, `FIBER_HUB_PUBKEY` (the public node withdrawals leave through; CkbaNode-1 by default), `CKB_RPC_URL`, `FIBER_DIR`, `DATA_DIR`, `DB_PATH`.

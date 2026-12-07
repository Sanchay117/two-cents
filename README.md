# Two Cents

Pay strangers a few cents to try your app cold, settled over [Fiber Network](https://www.fiber.world/).

> Draft. The wording here and on the site is a first pass for Sanchay to edit.

## What it does

1. A founder posts an app: a link, a one-line pitch, three small tasks, what each tester earns, and how many testers.
2. A tester opens the link with no walkthrough, does the tasks, and writes the one thing that confused or broke. Two Cents times them from the moment they open the app and records their screen size.
3. The founder reads the report and approves it. The tester is paid over a Fiber payment channel, and both sides get a receipt with the payment hash, the fee and how long it took to settle.

The home page has a labelled sample report. Approving it makes a real Fiber payment, so anyone can see a payout without posting a test. `/t/sample` shows the founder's side of a made-up app with four sample reports, and `/tests` has three sample tests on real public apps that pay as soon as a report is sent. All of these are counted as demo payouts, apart from real ones.

## What's real, and what isn't yet

Real, on CKB testnet:

- Two Fiber nodes (`fnn` v0.11.0-rc1, the official release build): a payer node and a wallet node, joined by a private channel that was opened on chain once.
- Every payout is a Fiber payment. The wallet node makes an invoice, the payer node pays it, and the server waits for Fiber to report success. On one machine, payouts have settled in 15 to 19 ms with a fee of 0.

Not yet:

- Real money. Payouts are testnet CKB, which has no cash value.
- Founders paying in. On testnet every payout comes from Two Cents' own channel.
- Withdrawals. Testers' earnings sit in the wallet node, with each person's share kept in the database, so for now Two Cents holds them.
- Stablecoin payouts. Paying in RUSD is built and checked against our nodes, but our RUSD channel isn't funded yet: the Stable++ faucet's claims fail, and minting RUSD on testnet needs about 110,000 CKB of collateral. See [Paying in RUSD](#paying-in-rusd).
- Fiber's Hosted LSP, which would let testers keep their own keys on their phone.
- Accounts. A visitor is a random name in a cookie. Abuse limits are light: reports that took under a minute, repeat themselves or copy another report are flagged for the founder, a tester gets at most 50 CKB (or 5 RUSD) per test, a test takes at most 10 testers, and demo payouts are rate limited per IP.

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

This makes a key for each node and prints two testnet addresses. Fund both at <https://faucet.nervos.org/>. The payer needs a bit over 3,000 CKB to open the channel, and the wallet node puts in about 100 CKB of its own.

```bash
npm run fiber:start
```

This starts both nodes. Leave it running and use a second terminal for the rest. Logs go to `.fiber/nodes/<payer|wallet>/fnn.log`.

```bash
npm run fiber:channel
```

This opens a 3,000 CKB channel from the payer to the wallet node and waits until it's ready, usually a minute or two. Pass another amount with `npm run fiber:channel -- 1000`.

```bash
npm run fiber:test-payment
```

Optional: sends one 2 CKB payment and prints how long it took.

```bash
npm start
```

Open <http://127.0.0.1:4317>. `npm run fiber:status` shows each node's balance, peers and channels.

`.fiber/` holds the nodes' private keys. It is in `.gitignore`; never commit it.

## Paying in RUSD

RUSD is a dollar stablecoin on CKB, and a Fiber channel can hold it, so testers can be paid in dollars instead of CKB.

1. Get RUSD into the payer node's address. `npm run fiber:status` shows how much each node holds.
2. Open a RUSD channel next to the CKB one. It needs at least 10 RUSD, the smallest RUSD channel the wallet node accepts (`auto_accept_amount` in its config).

```bash
npm run fiber:channel -- --rusd 20
```

3. Start the app with payouts in RUSD.

```bash
PAYOUT_ASSET=RUSD npm start
```

Amounts on the site then show in RUSD, new tests are priced in RUSD (0.10 to 5.00 per tester), and the payer pays over the RUSD channel. Tests posted before the switch still pay in CKB.

## How a payout works

```
browser --HTTP--> server (node:http, SQLite)
                     |  JSON-RPC
                     v
   payer node ==== Fiber channel ====> wallet node
   (pays testers)                      (holds testers' earnings)
         \______ CKB testnet: the channel was opened once, on chain ______/
```

1. The wallet node creates an invoice for the reward (`new_invoice`). A RUSD invoice carries RUSD's type script, so it can only be paid over the RUSD channel.
2. The payer node pays it (`send_payment`).
3. The server polls `get_payment` until the status is `Success`, then stores the payment hash, fee and settle time.

Payouts run one at a time, so two clicks can never race each other.

## Code

| Path | What it is |
|---|---|
| `server/index.js` | Serves the pages and the JSON API |
| `server/fiber.js` | A small Fiber JSON-RPC client |
| `server/payouts.js` | The payout flow above |
| `server/db.js` | SQLite tables |
| `server/seed.js` | The labelled samples: the home page report, the sample founder page and the sample tests |
| `public/` | Pages, CSS and browser JS. No framework, no build step. |
| `scripts/` | Download, set up, start and fund the Fiber nodes |

Settings, all optional: `PORT` (4317), `PAYOUT_ASSET` (`CKB`, or `RUSD` once the RUSD channel is open), `FIBER_PAYER_RPC`, `FIBER_WALLET_RPC`, `CKB_RPC_URL`, `FIBER_DIR`, `DATA_DIR`, `DB_PATH`.

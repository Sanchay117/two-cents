// A payout's receipt, and what happened on the Fiber side to make it.
import { $, api, esc, explorerTx, initChrome, millis, money, noteHTML, short } from "/js/lib.js";

initChrome();

const id = location.pathname.split("/").pop();

// A few words on the tokens a payout can be in, besides CKB.
const ABOUT = {
  RUSD: ", a dollar stablecoin on CKB",
  cWBTC: ", test bitcoin on CKB made for trying Fiber's token channels",
};

try {
  const { payout: p, channel } = await api(`payouts/${id}`);
  $("#title").textContent = `${p.isDemo ? "Demo payout: " : ""}${money(p.amount, p.asset)} to ${p.tester}`;
  document.title = `${money(p.amount, p.asset)} to ${p.tester} · Two Cents`;

  if (p.status !== "paid") {
    $("#note").innerHTML = `<p class="notice">${p.status === "failed" ? `This payout failed: ${esc(p.error)}` : "This payout hasn't settled yet."}</p>`;
  } else {
    $("#note").innerHTML = noteHTML(p, channel, { link: false });
  }

  const opened = channel?.fundingTx
    ? `The channel itself was opened on chain once, in transaction <a class="mono" href="${explorerTx(channel.fundingTx)}" target="_blank" rel="noopener">${short(channel.fundingTx)}</a>.`
    : "";
  $("#how").innerHTML = `
    <div class="card stack">
      <p class="eyebrow">What happened</p>
      <ol class="tasks-list">
        <li>Two Cents' wallet node, which holds testers' balances, made an invoice for ${money(p.amount, p.asset)}${ABOUT[p.asset] ?? ""}.</li>
        <li>The payout node paid it over the ${p.asset === "CKB" ? "" : `${esc(p.asset)} `}Fiber channel between the two nodes. Fiber reported success after ${millis(p.settleMs)}, for a fee of ${money(p.fee, p.asset, 8)}.</li>
        <li>Nothing was written on chain for this payment. ${opened}</li>
      </ol>
    </div>
    <details class="card">
      <summary>The raw invoice and hashes</summary>
      <p class="small muted">Payment hash</p><pre>${esc(p.paymentHash)}</pre>
      <p class="small muted">Invoice (Fiber testnet)</p><pre>${esc(p.invoice)}</pre>
      ${channel ? `<p class="small muted">Channel ID</p><pre>${esc(channel.id)}</pre>` : ""}
    </details>
    <p class="small"><a href="/">Back to Two Cents</a></p>`;
} catch (err) {
  $("#title").textContent = "Can't find this payout";
  $("#note").innerHTML = `<p class="error">${esc(err.message)}</p>`;
}

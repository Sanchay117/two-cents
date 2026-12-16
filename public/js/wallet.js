// Your page: what you've earned, what's waiting, the tests you posted, and
// withdrawing to your own Fiber node.
import { $, ago, api, esc, fillMe, initChrome, money, num, refreshMe, short } from "/js/lib.js";

initChrome();

function block(title, rows, empty) {
  return `
    <div class="stack">
      <h3>${title}</h3>
      <div class="list-rows">${rows.length ? rows.join("") : `<p class="list-empty">${empty}</p>`}</div>
    </div>`;
}

async function load() {
  const w = await api("wallet");
  // One line per currency: amounts in different currencies never add up together.
  const balances = Object.entries(w.balances);
  $("#balance").innerHTML = balances.length
    ? balances.map(([asset, units]) => `<div>${num(units, asset, 8)} <span class="small">${esc(asset)}</span></div>`).join("")
    : `0 <span class="small" data-asset>CKB</span>`;
  fillMe($("#balance"));
  const most = Object.entries(w.withdrawable).filter(([, units]) => units > 0);
  $("#withdraw-hint").textContent = most.length
    ? `Make it on Fiber testnet, for up to ${most.map(([asset, units]) => money(units, asset, 8)).join(" or ")}. Up to 0.5% more can go on routing fees.`
    : "Nothing to withdraw yet. Each sample test pays a little, and you can withdraw it here.";

  const paid = w.payouts.map(
    (p) => `
      <a href="/p/${esc(p.id)}">
        <span>${esc(p.test?.appName || "A test")} <span class="muted small">· ${p.test?.isSample ? "sample · " : ""}${esc(ago(p.settledAt))}</span></span>
        <span class="right">+${money(p.amount, p.asset)} · ${esc(p.settleMs)} ms</span>
      </a>`,
  );
  const out = w.withdrawals.map(
    (x) => `
      <div class="row">
        <span>To node ${esc(short(x.payee, 6, 4) || "unknown")} <span class="muted small">· ${esc(ago(x.settledAt || x.createdAt))}</span></span>
        <span class="right">${
          x.status === "paid"
            ? `−${money(x.amount, x.asset)} · fee ${money(x.fee, x.asset, 8)} · ${esc(x.settleMs)} ms`
            : `−${money(x.amount, x.asset)} · on its way`
        }</span>
      </div>`,
  );
  const waiting = w.waiting.map(
    (r) => `
      <div class="row">
        <span>${esc(r.app_name)} <span class="muted small">· sent ${esc(ago(r.submitted_at))}</span></span>
        <span class="right">${money(r.reward, r.asset)} when approved</span>
      </div>`,
  );
  const mine = w.myTests.map(
    (t) => `
      <a href="/t/${esc(t.id)}#reports">
        <span>${esc(t.appName)} <span class="muted small">· posted ${esc(ago(t.createdAt))}</span></span>
        <span class="right">View reports (${t.reports}) →</span>
      </a>`,
  );
  $("#lists").innerHTML = [
    block("Payouts", paid, `Nothing yet. <a href="/tests">Take a test</a> to earn your first.`),
    ...(out.length ? [block("Withdrawals", out, "")] : []),
    block("Reports you sent for approval", waiting, "None of your reports are waiting for approval."),
    block(`<a href="/reports">Reports on tests you posted</a>`, mine, `None yet. <a href="/new">Post a test</a>.`),
  ].join("");
}

try {
  await load();
} catch (err) {
  $("#lists").innerHTML = `<p class="error">${esc(err.message)}</p>`;
}

// ---------- withdrawing ----------
// Two steps: Check invoice asks Fiber to plan the route and price it, without
// sending anything. Withdraw sends it.

const form = $("#withdraw");
const field = form.elements.invoice;
const plan = $("#plan");
const error = $("#withdraw-error");
const checkBtn = $("#withdraw-check");
const sendBtn = $("#withdraw-send");
const changeBtn = $("#withdraw-change");

function step(name) {
  checkBtn.hidden = name !== "paste";
  sendBtn.hidden = name !== "confirm";
  changeBtn.hidden = name === "paste";
  field.readOnly = name !== "paste";
  if (name === "paste") plan.hidden = true;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  error.textContent = "";
  checkBtn.disabled = true;
  checkBtn.textContent = "Checking…";
  try {
    const p = await api("withdraw/check", { invoice: field.value });
    plan.innerHTML = `
      <div class="cost">
        <div class="cost-row"><span>Your node gets</span><b>${esc(money(p.amount, p.asset, 8))}</b></div>
        <div class="cost-row"><span>Routing fees today</span><b>${esc(money(p.fee, p.asset, 8))}</b></div>
        <div class="cost-row"><span>Your balance after</span><b>${esc(money(p.balanceAfter, p.asset, 8))}</b></div>
      </div>
      <p class="small muted">To node <span class="mono">${esc(short(p.payee, 6, 4) || "unknown")}</span>. If the route changes, fees can reach ${esc(money(p.feeCap, p.asset, 8))}; you pay only what they come to.</p>`;
    plan.hidden = false;
    sendBtn.textContent = `Withdraw ${money(p.amount, p.asset, 8)}`;
    step("confirm");
  } catch (err) {
    error.textContent = err.message;
  } finally {
    checkBtn.disabled = false;
    checkBtn.textContent = "Check invoice";
  }
});

sendBtn.addEventListener("click", async () => {
  error.textContent = "";
  sendBtn.disabled = true;
  changeBtn.disabled = true;
  const label = sendBtn.textContent;
  sendBtn.textContent = "Sending over Fiber…";
  try {
    const { withdrawal: x } = await api("withdraw", { invoice: field.value });
    plan.innerHTML = `
      <p class="notice good small">Sent. Your node got ${esc(money(x.amount, x.asset, 8))} in ${esc(x.settleMs.toLocaleString("en-US"))} ms, and the routing fees came to ${esc(money(x.fee, x.asset, 8))}.<br>
      <span class="mono">Payment hash ${esc(short(x.paymentHash, 12, 8))}</span></p>`;
    field.value = "";
    sendBtn.hidden = true;
    changeBtn.textContent = "Withdraw again";
  } catch (err) {
    // 504: slow, not failed. It shows in the list as on its way.
    error.textContent = err.message;
    if (/longer than usual/.test(err.message)) {
      sendBtn.hidden = true;
      changeBtn.textContent = "Withdraw again";
    }
  } finally {
    sendBtn.disabled = false;
    changeBtn.disabled = false;
    sendBtn.textContent = label;
    refreshMe();
    load().catch(() => {});
  }
});

// Starting over empties the box, so a new invoice doesn't get pasted next to
// the old one.
changeBtn.addEventListener("click", () => {
  error.textContent = "";
  changeBtn.textContent = "Use another invoice";
  field.value = "";
  step("paste");
  field.focus();
});

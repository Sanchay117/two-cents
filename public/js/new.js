// Post a test: the form, and a running total of what it would cost.
import { $, api, initChrome } from "/js/lib.js";

initChrome();

const form = $("#form");
const PLATFORM_FEE = 0.428; // Prolific's listed fee for companies, linked on the page
const fmt = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

function values() {
  const f = new FormData(form);
  return {
    appName: f.get("appName"),
    appUrl: f.get("appUrl"),
    pitch: f.get("pitch"),
    tasks: f.getAll("task"),
    reward: Number(f.get("reward")),
    slots: Number(f.get("slots")),
  };
}

function renderCost() {
  const { reward, slots } = values();
  const r = reward > 0 ? reward : 0;
  const s = slots > 0 ? slots : 0;
  const total = r * s;
  $("#cost").innerHTML = `
    <div class="cost-row"><span>Paid to testers<br><span class="small muted">${s} × ${fmt(r)} CKB</span></span><b>${fmt(total)} CKB</b></div>
    <div class="cost-row"><span>Fiber network fee<br><span class="small muted">direct channel, measured</span></span><b>0 CKB</b></div>
    <div class="cost-row"><span>Two Cents fee<br><span class="small muted">10% planned on mainnet</span></span><b>none yet</b></div>
    <div class="cost-row"><span>The same payouts with a 42.8% platform fee</span><b>${fmt(total * (1 + PLATFORM_FEE))} CKB</b></div>`;
}

form.addEventListener("input", renderCost);
renderCost();

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button[type=submit]");
  $("#error").textContent = "";
  button.disabled = true;
  button.textContent = "Posting…";
  try {
    const { id } = await api("tests", values());
    location.href = `/t/${id}?posted=1`;
  } catch (err) {
    $("#error").textContent = err.message;
    button.disabled = false;
    button.textContent = "Post the test";
  }
});

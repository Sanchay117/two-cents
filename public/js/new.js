// Post a test: the form, and a running total of what it would cost.
import { $, api, initChrome, me, num } from "/js/lib.js";

initChrome();

const form = $("#form");
const PLATFORM_FEE = 0.428; // Prolific's listed fee for companies, linked on the page
let asset = "CKB"; // what Two Cents pays testers in; the server says which
const fmt = (n) => num(Math.round(n * 1e8), asset);
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

function values() {
  const f = new FormData(form);
  return {
    appName: f.get("appName"),
    appUrl: f.get("appUrl"),
    // The pitch and each task are one line, even if what was pasted had line breaks.
    pitch: oneLine(f.get("pitch")),
    tasks: f.getAll("task").map(oneLine),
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
    <div class="cost-row"><span>Paid to testers<br><span class="small muted">${s} × ${fmt(r)} ${asset}</span></span><b>${fmt(total)} ${asset}</b></div>
    <div class="cost-row"><span>Fiber network fee<br><span class="small muted">direct channel, measured</span></span><b>${fmt(0)} ${asset}</b></div>
    <div class="cost-row"><span>Two Cents fee<br><span class="small muted">10% planned on mainnet</span></span><b>none yet</b></div>
    <div class="cost-row"><span>The same payouts with a 42.8% platform fee</span><b>${fmt(total * (1 + PLATFORM_FEE))} ${asset}</b></div>`;
}

// The reward field follows the payout currency: 1 to 50 CKB, 0.10 to 5 RUSD,
// or 0.0001 to 0.05 cWBTC.
me()
  .then((person) => {
    asset = person.asset;
    const input = form.elements.reward;
    Object.assign(input, { min: person.reward.min, max: person.reward.max, step: person.reward.step });
    input.value = String(person.reward.suggested);
    $("#reward-unit").textContent = asset;
    $("#reward-range").textContent = `${fmt(person.reward.min)} to ${fmt(person.reward.max)}`;
    renderCost();
  })
  .catch(() => {});

form.addEventListener("input", renderCost);
renderCost();

// The pitch and task fields start one line tall and grow as the text wraps,
// so a long task can still be read on a phone. Enter moves on to the next
// field, as it would from a one-line field, instead of starting a new line.
const growing = [...form.querySelectorAll("textarea[data-grow]")];
const fit = (box) => {
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
};
for (const box of growing) {
  box.addEventListener("input", () => fit(box));
  box.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    const fields = [...form.elements];
    fields[fields.indexOf(box) + 1]?.focus();
  });
  fit(box);
}
addEventListener("resize", () => growing.forEach(fit));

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

const $ = (id) => document.getElementById(id);
const db = supabase.createClient(TRACKER.url, TRACKER.key);

let brands = [], accounts = [], brand = null, isAdmin = false, loadId = 0;
const open = new Set();

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => Math.round(n).toLocaleString("en-US");
const usd = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ratio = (a, b, f) => (b ? f(a / b) : "–");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s, n) => { const d = new Date(s + "T00:00"); d.setDate(d.getDate() + n); return iso(d); };

function say(text, bad = false) {
  $("status").textContent = text;
  $("status").className = bad ? "error" : "";
}

// ---------- Sign in ----------
$("login").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("login-error").textContent = "";
  const { error } = await db.auth.signInWithPassword({ email: $("email").value, password: $("password").value });
  if (error) return ($("login-error").textContent = error.message);
  $("password").value = "";
  start();
});
$("signout").addEventListener("click", async () => { await db.auth.signOut(); location.reload(); });

async function start() {
  const { data: { session } } = await db.auth.getSession();
  $("login").hidden = !!session;
  $("app").hidden = !session;
  if (!session) return;

  const [p, b, a] = await Promise.all([
    db.from("profiles").select("role").eq("user_id", session.user.id).maybeSingle(),
    db.from("brands").select("*").order("name"),
    db.from("ad_accounts").select("*"),
  ]);
  const error = p.error || b.error || a.error;
  if (error) return say(error.message, true);
  isAdmin = p.data?.role === "admin";
  brands = b.data; accounts = a.data;
  $("sync").hidden = !isAdmin;
  if (!$("until").value) { $("until").value = addDays(iso(new Date()), -1); $("since").value = addDays($("until").value, -29); }
  if (!brands.length) return say("No brands are assigned to this login yet. Ask an admin for access.");
  brand = brands[0];
  await load();
  if (isAdmin) checkToken();
}

// ---------- Load ----------
async function load() {
  const id = ++loadId;
  $("brands").innerHTML = brands.map((b) =>
    `<button data-brand="${esc(b.id)}" aria-pressed="${b.id === brand.id}">${esc(b.name)}</button>`).join("");
  const ids = accounts.filter((a) => a.brand_id === brand.id).map((a) => a.account_id);
  const since = $("since").value, until = $("until").value;
  if (!since || !until || since > until) return say("Choose a valid date range.", true);
  say("Loading…");

  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("meta_daily").select("*").in("account_id", ids)
      .gte("date", since).lte("date", until)
      .order("date").order("account_id").order("adset_id").range(from, from + 999);
    if (id !== loadId) return;
    if (error) return say(error.message, true);
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const synced = accounts.filter((a) => ids.includes(a.account_id) && a.last_synced_at).map((a) => a.last_synced_at).sort().pop();
  say(synced ? `Last synced ${new Date(synced).toLocaleString()}` : "Not synced yet.");
  draw(rows, since, until);
}

const FIELDS = ["spend", "impressions", "clicks", "link_clicks", "purchases", "purchase_value", "leads"];
const total = (rows) => rows.reduce((t, r) => { FIELDS.forEach((f) => (t[f] += Number(r[f]))); return t; },
  Object.fromEntries(FIELDS.map((f) => [f, 0])));
const group = (rows, key) => { const m = new Map(); rows.forEach((r) => m.set(r[key], [...(m.get(r[key]) || []), r])); return m; };

function columns() {
  const base = [
    ["Spend", (t) => usd(t.spend)], ["Impressions", (t) => num(t.impressions)],
    ["CPM", (t) => ratio(t.spend * 1000, t.impressions, usd)], ["Link clicks", (t) => num(t.link_clicks)],
    ["CTR (all)", (t) => ratio(t.clicks * 100, t.impressions, (n) => n.toFixed(2) + "%")],
  ];
  return base.concat(brand.goal === "leads"
    ? [["Leads", (t) => num(t.leads)], ["Cost per lead", (t) => ratio(t.spend, t.leads, usd)]]
    : [["Website purchases", (t) => num(t.purchases)], ["Purchase value", (t) => usd(t.purchase_value)],
       ["ROAS", (t) => ratio(t.purchase_value, t.spend, (n) => n.toFixed(2))]]);
}

// ---------- Draw ----------
function draw(rows, since, until) {
  const cols = columns(), sum = total(rows);
  $("cards").innerHTML = cols.map(([n, f]) => `<div class="card"><span>${n}</span><b>${f(sum)}</b></div>`).join("");

  if (!rows.length) {
    $("chart").innerHTML = '<p class="empty">No data for these dates.</p>';
    $("table").innerHTML = "";
    return;
  }

  const byDay = group(rows, "date"), days = [];
  for (let d = since; d <= until; d = addDays(d, 1)) days.push([d, total(byDay.get(d) || []).spend]);
  const max = Math.max(...days.map((d) => d[1])) || 1, w = 1000 / days.length;
  $("chart").innerHTML = `<svg viewBox="0 0 1000 180" preserveAspectRatio="none" role="img" aria-label="Daily spend, highest day ${usd(max)}">${
    days.map(([d, v], i) => { const h = (v / max) * 176;
      return `<g><title>${d}: ${usd(v)}</title><rect x="${i * w}" y="0" width="${w}" height="180" fill="transparent"/><rect class="v" x="${i * w + w * 0.12}" y="${180 - h}" width="${w * 0.76}" height="${h}"/></g>`; }).join("")
  }</svg><div class="axis"><span>${since}</span><span>Highest day ${usd(max)}</span><span>${until}</span></div>`;

  const bySpend = (map) => [...map].map(([id, r]) => [id, r, total(r)]).sort((a, b) => b[2].spend - a[2].spend);
  const cells = (t) => cols.map(([, f]) => `<td>${f(t)}</td>`).join("");
  $("table").innerHTML = `<thead><tr><th>Campaign</th>${cols.map(([n]) => `<th>${n}</th>`).join("")}</tr></thead><tbody>${
    bySpend(group(rows, "campaign_id")).map(([id, r, t]) =>
      `<tr><td><button data-campaign="${esc(id)}" aria-expanded="${open.has(id)}">${esc(r.at(-1).campaign_name)}</button></td>${cells(t)}</tr>` +
      bySpend(group(r, "adset_id")).map(([, s, st]) =>
        `<tr class="sub" data-parent="${esc(id)}" ${open.has(id) ? "" : "hidden"}><td>${esc(s.at(-1).adset_name)}</td>${cells(st)}</tr>`).join("")
    ).join("")}</tbody>`;
}

$("brands").addEventListener("click", (e) => {
  const id = e.target.dataset.brand;
  if (id) { brand = brands.find((b) => b.id === id); load(); }
});
$("table").addEventListener("click", (e) => {
  const id = e.target.dataset.campaign;
  if (!id) return;
  open.has(id) ? open.delete(id) : open.add(id);
  e.target.setAttribute("aria-expanded", open.has(id));
  document.querySelectorAll("tr.sub").forEach((tr) => { if (tr.dataset.parent === id) tr.hidden = !open.has(id); });
});
["since", "until"].forEach((id) => $(id).addEventListener("change", () => brand && load()));

// ---------- Sync (admins only) ----------
async function call(body) {
  const { data, error } = await db.functions.invoke("meta-sync", { body });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.error || detail?.message || error.message);
  }
  return data;
}

$("sync").addEventListener("click", async () => {
  const since = $("since").value, until = $("until").value;
  if (!since || !until || since > until) return say("Choose a valid date range.", true);
  const name = brand.name, list = accounts.filter((a) => a.brand_id === brand.id && a.active);
  $("sync").disabled = true;
  try {
    for (const a of list)
      for (let from = since; from <= until; from = addDays(from, 7)) {
        const to = addDays(from, 6) < until ? addDays(from, 6) : until;
        say(`Syncing ${name}: ${from} to ${to}…`);
        await call({ account_id: a.account_id, since: from, until: to });
      }
    const { data } = await db.from("ad_accounts").select("*");
    if (data) accounts = data;
    await load();
  } catch (e) { say(e.message, true); }
  $("sync").disabled = false;
});

async function checkToken() {
  try {
    const t = await call({ action: "token" });
    if (!t.valid) return say("The Meta token has expired. Save a new one in Supabase.", true);
    const left = Math.floor((t.expires_at * 1000 - Date.now()) / 864e5);
    if (t.expires_at && left <= 10) say(`The Meta token expires in ${left} day(s). Renew it soon.`, true);
  } catch (e) { say(e.message, true); }
}

start();

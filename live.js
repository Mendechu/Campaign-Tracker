// Connects the tracker's screens to Supabase and to the Meta sync function.
(() => {
  const client = supabase.createClient(TRACKER.url, TRACKER.key, { auth: { flowType: "pkce" } });
  const table = (t) => (t === "brand_access" ? "member_brands" : t);
  window.trackerClient = { auth: client.auth, from: (t) => client.from(table(t)) };

  function toast(text) {
    let box = document.getElementById("live-toast");
    if (!box) {
      box = document.createElement("div");
      box.id = "live-toast";
      box.setAttribute("role", "status");
      box.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:9999;max-width:min(420px,calc(100vw - 40px));padding:12px 16px;border-radius:12px;background:#121b30;color:#fff;font:500 14px/1.45 'IBM Plex Sans',system-ui,sans-serif;box-shadow:0 8px 28px rgba(18,27,48,.28);white-space:pre-line";
      document.body.append(box);
    }
    box.textContent = text;
    box.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (box.hidden = true), 9000);
  }

  async function edge(body) {
    const { data, error } = await client.functions.invoke("meta-sync", { body });
    if (error) {
      const detail = await error.context?.json?.().catch(() => null);
      throw new Error(detail?.error || detail?.message || error.message);
    }
    return data;
  }

  const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  async function all(name, narrow = (q) => q, order = ["id"]) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      let q = narrow(client.from(table(name)).select("*"));
      for (const c of order) q = q.order(c);
      const page = ok(await q.range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  }

  // Loads fresh rows for the blueprint's own alert, report and reminder logic
  async function hydrate(vt, planIds) {
    const plansOnly = planIds ? (q) => q.in("plan_id", planIds) : undefined;
    const [clients, plans, lines, alerts, reports, team, access, settings] = await Promise.all([
      all("clients"), all("plans"), all("plan_lines", plansOnly), all("alerts", plansOnly), all("reports"),
      all("team_members"), all("brand_access", undefined, ["member_id", "client_id"]), all("app_settings", undefined, ["key"]),
    ]);
    const daily = [], totals = [], ids = lines.map((l) => l.id);
    for (let i = 0; i < ids.length; i += 60) {
      const some = (q) => q.in("line_id", ids.slice(i, i + 60));
      daily.push(...await all("daily_metrics", some, ["line_id", "date"]));
      totals.push(...await all("line_totals", some, ["line_id"]));
    }
    Object.assign(vt, { clients, plans, plan_lines: lines, daily_metrics: daily, line_totals: totals, alerts, reports,
      team_members: team, brand_access: access, app_settings: settings, reminder_log: [] });
  }

  async function sync(body, vt, evaluate) {
    let planIds = body.plan_ids ?? [body.plan_id];
    const started = new Date().toISOString(), log = [], failed = [];
    const fail = (where, e) => { log.push(`  ✗ ${where}: ${e.message}`); failed.push(e.message); };
    if (!body.evaluate_only) {
      // 1. Find the campaigns running now in each brand's ad accounts
      if (body.discover) {
        const scope = ok(await client.from("brand_accounts").select("client_id, clients(name, archived_at)"));
        const brands = new Map(scope.filter((r) => !r.clients.archived_at).map((r) => [r.client_id, r.clients.name]));
        if (!brands.size) toast("Choose each brand's ad accounts under Connections first.");
        for (const [id, name] of brands) {
          toast(`Looking for active ${name} campaigns…`);
          try {
            const r = await edge({ action: "discover", client_id: id });
            log.push(`${name}: ${r.found} active on Meta, ${r.added} new`);
            if (r.added && !planIds.includes(r.plan_id)) planIds = [...planIds, r.plan_id];
          } catch (e) { fail(name, e); }
        }
      }
      // 2. Pull daily numbers for every linked line, three at a time
      const plans = ok(await client.from("plans").select("id,name").in("id", planIds));
      const lines = await all("plan_lines", (q) => q.in("plan_id", planIds));
      const queue = [], done = new Map(plans.map((p) => [p.id, []]));
      for (const line of lines.sort((x, y) => x.line_no - y.line_no))
        if (line.source !== "manual" && line.account_id && line.entity_ids?.length) queue.push(line);
      const count = queue.length;
      let finished = 0;
      await Promise.all([1, 2, 3].map(async () => {
        for (let line; (line = queue.shift()); ) {
          const out = done.get(line.plan_id);
          try {
            if (line.source !== "meta") throw new Error("Google Ads isn't connected yet, so add these numbers from a file");
            const r = await edge({ action: "sync_line", line_id: line.id, since: body.since, until: body.until, full: !!body.full });
            out.push([line.line_no, `  ✓ line ${line.line_no}: ${r.days} day(s)`]);
          } catch (e) {
            out.push([line.line_no, `  ✗ line ${line.line_no}: ${e.message}`]);
            failed.push(e.message);
          }
          toast(`Pulling from Meta: ${++finished} of ${count}`);
        }
      }));
      for (const plan of plans) {
        const out = done.get(plan.id).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
        log.push(`▶ ${plan.name}`, ...(out.length ? out : ["  No lines are linked to Meta yet"]));
        if (out.some((t) => t.includes("✓"))) await client.from("plans").update({ last_synced_at: new Date().toISOString() }).eq("id", plan.id);
      }
    }
    await hydrate(vt, planIds);
    const before = new Map(vt.alerts.map((a) => [a.id, JSON.stringify(a)]));
    for (const id of planIds) evaluate(id, log);
    const fresh = vt.alerts.filter((a) => !before.has(a.id)).map(({ id, ...a }) => a);
    if (fresh.length) ok(await client.from("alerts").insert(fresh));
    for (const { id, ...a } of vt.alerts) if (before.has(id) && before.get(id) !== JSON.stringify({ id, ...a }))
      ok(await client.from("alerts").update(a).eq("id", id));
    const status = failed.length ? "error" : "ok";
    if (!body.evaluate_only) {
      await client.from("sync_runs").insert({ started_at: started, finished_at: new Date().toISOString(), trigger: "Master sync", status, log: log.join("\n") });
      if (failed.length) toast(`${failed.length} part(s) didn't sync:\n${[...new Set(failed)].slice(0, 3).join("\n")}`);
      else toast("Sync finished.");
    }
    return { status, log };
  }

  const noEmail = {
    invite: "Added. Emails aren't connected yet, so create their login in Supabase: Authentication > Users > Add user.",
    report: "The report is now visible to the client in the tracker. Emails aren't connected yet, so nobody was emailed.",
    sync_request: "Request saved. Admins will see it under Master sync, but no email was sent.",
    remind: "Emails aren't connected yet, so no reminder was sent. Please message them directly.",
  };

  // Every request the screens make to "the server" arrives here
  window.trackerCall = async (name, { query = {}, body = {} }, vt, local, evaluate) => {
    if (name === "platform") {
      if (query.source === "google_ads") return [];
      return edge({ ...query, account_id: query.account_id ?? query.account });
    }
    if (name === "sync") return sync(body, vt, evaluate).catch((e) => {
      toast(`The sync stopped: ${e.message}`);
      return { status: "error", log: [`✗ ${e.message}`] };
    });
    if (name === "notify") { toast(noEmail[body.type] ?? "Emails aren't connected yet, so nothing was sent."); return { status: "ok", emailed: [] }; }
    if (name === "ai") { await hydrate(vt, body.plan_ids ?? []); return local(name, { body }); }
    if (name === "report") {
      await hydrate(vt, body.plan_ids ?? [body.plan_id]);
      const { id, ...report } = await local(name, { body });
      return ok(await client.from("reports").insert(report).select("*").single());
    }
    if (name === "reminders") {
      await hydrate(vt);
      const result = await local(name, { body });
      if (body.preview) return result;
      toast(noEmail.remind);
      return { ...result, emailed: 0 };
    }
    throw new Error(`${name} isn't available yet`);
  };
})();

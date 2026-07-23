/* app.js — JARVIS Life OS frontend */

(function () {
  "use strict";

  let S = null;              // server state
  let currentView = "overview";
  let chatHistory = [];      // [{role, content}]
  let stopReactor = null;
  let voiceReplies = true;

  const $ = (sel) => document.querySelector(sel);
  const viewEl = $("#view");

  /* ------------------------------ utilities ------------------------------ */

  async function api(path, method = "GET", body) {
    const res = await fetch("/api" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 401) { showLock(); throw new Error("unauthorized"); }
    return res.json();
  }

  const CUR = () => (S && S.settings.currency) || "$";

  function money(n) {
    const v = Number(n) || 0;
    const abs = Math.abs(v);
    const str = abs >= 1000
      ? abs.toLocaleString("en-US", { maximumFractionDigits: 0 })
      : abs.toLocaleString("en-US", { maximumFractionDigits: 2 });
    return (v < 0 ? "-" : "") + CUR() + str;
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function today() { return new Date().toISOString().slice(0, 10); }

  function monthKey(d) { return (d || new Date().toISOString()).slice(0, 7); }

  function daysAgo(dateStr) {
    if (!dateStr) return Infinity;
    return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000);
  }

  function pct(cur, target) {
    if (!target) return 0;
    return Math.max(0, Math.min(100, (cur / target) * 100));
  }

  /* ------------------------------ derived data --------------------------- */

  function calc() {
    const tm = monthKey();
    const tx = S.transactions.filter((t) => monthKey(t.date || t.createdAt) === tm);
    const income = tx.filter((t) => t.kind === "income").reduce((a, t) => a + (+t.amount || 0), 0);
    const expenses = tx.filter((t) => t.kind === "expense").reduce((a, t) => a + (+t.amount || 0), 0);
    const netWorth = S.accounts.reduce((a, ac) => a + (ac.type === "debt" ? -1 : 1) * (+ac.balance || 0), 0);
    const weights = [...S.weights].sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const latestWeight = weights.length ? +weights[weights.length - 1].value : null;
    const tasksToday = S.tasks.filter((t) => !t.done && (!t.date || t.date <= today()));
    const doneToday = S.tasks.filter((t) => t.done && (t.completedAt || "").slice(0, 10) === today());
    const weekStart = new Date(); weekStart.setDate(weekStart.getDate() - 6);
    const workoutsThisWeek = S.workouts.filter((w) => new Date(w.date || w.createdAt) >= weekStart).length;
    const ventureRev = S.ventures.reduce((a, v) => a + (+v.monthlyRevenue || 0), 0);
    return { income, expenses, netWorth, latestWeight, weights, tasksToday, doneToday, workoutsThisWeek, ventureRev };
  }

  /* ------------------------------ modal helper --------------------------- */

  function openModal(title, fields, onSubmit, submitLabel = "SAVE") {
    $("#modalTitle").textContent = title;
    const body = $("#modalBody");
    body.innerHTML = "";
    const form = document.createElement("form");
    for (const f of fields) {
      const lab = document.createElement("label");
      lab.className = "f-label";
      lab.textContent = f.label;
      form.appendChild(lab);
      let input;
      if (f.type === "select") {
        input = document.createElement("select");
        for (const opt of f.options) {
          const o = document.createElement("option");
          o.value = opt.value ?? opt;
          o.textContent = (opt.label ?? opt).toString().toUpperCase();
          input.appendChild(o);
        }
      } else if (f.type === "textarea") {
        input = document.createElement("textarea");
        input.rows = 3;
      } else {
        input = document.createElement("input");
        input.type = f.type || "text";
        if (f.step) input.step = f.step;
      }
      input.name = f.name;
      if (f.value !== undefined && f.value !== null) input.value = f.value;
      if (f.placeholder) input.placeholder = f.placeholder;
      form.appendChild(input);
    }
    const btn = document.createElement("button");
    btn.className = "btn btn-primary";
    btn.type = "submit";
    btn.textContent = submitLabel;
    form.appendChild(btn);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = {};
      for (const f of fields) {
        let v = form.elements[f.name].value;
        if (f.type === "number") v = v === "" ? null : Number(v);
        data[f.name] = v;
      }
      await onSubmit(data);
      closeModal();
      await refresh();
    };
    body.appendChild(form);
    $("#modal").classList.remove("hidden");
    setTimeout(() => form.querySelector("input, select, textarea")?.focus(), 60);
  }

  function closeModal() { $("#modal").classList.add("hidden"); }
  $("#modalClose").onclick = closeModal;
  $("#modal").addEventListener("click", (e) => { if (e.target === $("#modal")) closeModal(); });

  /* ------------------------------ view: overview ------------------------- */

  function ringSVG(percent, color = "#38e1ff", size = 74) {
    const r = (size - 10) / 2;
    const circ = 2 * Math.PI * r;
    const off = circ * (1 - Math.min(percent, 100) / 100);
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(56,225,255,0.1)" stroke-width="6"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="6"
        stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${off}"
        transform="rotate(-90 ${size / 2} ${size / 2})" style="filter: drop-shadow(0 0 5px ${color});"/>
      <text x="50%" y="54%" text-anchor="middle" fill="#d7f3ff" font-family="Orbitron" font-size="${size / 5.2}" font-weight="700">${Math.round(percent)}%</text>
    </svg>`;
  }

  function greeting() {
    const h = new Date().getHours();
    const name = (S.profile.name || "").toUpperCase();
    const g = h < 5 ? "BURNING THE MIDNIGHT OIL" : h < 12 ? "GOOD MORNING" : h < 18 ? "GOOD AFTERNOON" : "GOOD EVENING";
    return name ? `${g}, ${name}` : g;
  }

  function renderOverview() {
    const d = calc();
    const incomePct = pct(d.income, S.targets.monthlyIncome);
    const nwPct = pct(d.netWorth, S.targets.netWorth);
    const workoutPct = pct(d.workoutsThisWeek, S.targets.workoutsPerWeek);
    const weightDelta = d.latestWeight && S.targets.weight ? (d.latestWeight - S.targets.weight) : null;
    const topTasks = d.tasksToday
      .sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority] ?? 1) - ({ high: 0, medium: 1, low: 2 }[b.priority] ?? 1))
      .slice(0, 6);
    const overduePeople = S.people.filter((p) => p.cadenceDays && daysAgo(p.lastContact) > p.cadenceDays);

    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="ov-layout">
        <div class="ov-col">
          <div class="panel">
            <div class="panel-title">INCOME ENGINE — ${new Date().toLocaleString("en-US", { month: "long" }).toUpperCase()}</div>
            <div class="ring-stat">
              ${ringSVG(incomePct)}
              <div class="stat">
                <span class="stat-label">Earned vs target</span>
                <span class="stat-value">${money(d.income)}</span>
                <span class="stat-sub">of ${money(S.targets.monthlyIncome)} goal · net ${money(d.income - d.expenses)}</span>
              </div>
            </div>
            <div class="bar"><i style="width:${incomePct}%"></i></div>
          </div>

          <div class="panel">
            <div class="panel-title">NET WORTH</div>
            <div class="ring-stat">
              ${ringSVG(nwPct, "#3dffb0")}
              <div class="stat">
                <span class="stat-label">Total assets − debt</span>
                <span class="stat-value ${d.netWorth >= 0 ? "good" : "bad"}">${money(d.netWorth)}</span>
                <span class="stat-sub">target ${money(S.targets.netWorth)}</span>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-title">PHYSICAL SYSTEMS</div>
            <div class="ring-stat">
              ${ringSVG(workoutPct, "#ffb547")}
              <div class="stat">
                <span class="stat-label">Workouts · 7 days</span>
                <span class="stat-value">${d.workoutsThisWeek}<span style="font-size:15px;color:var(--text-dim)">/${S.targets.workoutsPerWeek}</span></span>
                <span class="stat-sub">${d.latestWeight ? `weight ${d.latestWeight} lbs` : "no weight logged"}${weightDelta !== null ? ` · ${weightDelta > 0 ? "+" : ""}${weightDelta.toFixed(1)} vs target` : ""}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="reactor-wrap panel" style="border:none;background:transparent;backdrop-filter:none;">
          <div class="reactor-greeting">${greeting()}</div>
          <canvas id="reactor" width="480" height="480"></canvas>
          <div class="reactor-caption">ALL SYSTEMS NOMINAL — ${d.tasksToday.length} DIRECTIVE${d.tasksToday.length === 1 ? "" : "S"} PENDING</div>
          <div class="quickbar" style="width:100%;max-width:430px;">
            <input id="quickChat" placeholder="Speak to JARVIS…" autocomplete="off" />
            <button class="mic-btn" id="quickMic" title="Voice">🎙</button>
          </div>
        </div>

        <div class="ov-col">
          <div class="panel">
            <div class="panel-title">TODAY'S DIRECTIVES <button class="btn btn-sm" id="ovAddTask">+ ADD</button></div>
            ${topTasks.length ? topTasks.map((t) => `
              <div class="row">
                <span class="check ${t.done ? "on" : ""}" data-task="${t.id}">✓</span>
                <div class="row-main"><div class="row-title">${esc(t.title)}</div></div>
                <span class="tag ${t.priority || "medium"}">${t.priority || "med"}</span>
              </div>`).join("") : `<div class="empty">NO PENDING DIRECTIVES</div>`}
            <div class="stat-sub" style="margin-top:10px;">${d.doneToday.length} completed today</div>
          </div>

          <div class="panel">
            <div class="panel-title">ACTIVE GOALS</div>
            ${S.goals.filter((g) => !g.done).slice(0, 4).map((g) => `
              <div style="margin-bottom:12px;">
                <div style="display:flex;justify-content:space-between;gap:8px;">
                  <span class="row-title" style="font-size:14.5px;">${esc(g.title)}</span>
                  <span class="row-sub">${g.target ? `${(+g.current || 0).toLocaleString()} / ${(+g.target).toLocaleString()} ${esc(g.unit || "")}` : ""}</span>
                </div>
                <div class="bar"><i class="${pct(g.current, g.target) >= 100 ? "green" : ""}" style="width:${g.target ? pct(g.current, g.target) : 0}%"></i></div>
              </div>`).join("") || `<div class="empty">NO ACTIVE GOALS</div>`}
          </div>

          <div class="panel">
            <div class="panel-title">ALERTS</div>
            ${renderAlerts(d, overduePeople)}
          </div>
        </div>
      </div>
    </div>`;

    if (stopReactor) stopReactor();
    stopReactor = window.drawReactor($("#reactor"));

    $("#ovAddTask").onclick = () => taskModal();
    viewEl.querySelectorAll("[data-task]").forEach((el) => {
      el.onclick = async () => {
        await api(`/tasks/${el.dataset.task}`, "PUT", { done: true, completedAt: new Date().toISOString() });
        refresh();
      };
    });
    const qc = $("#quickChat");
    qc.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && qc.value.trim()) {
        const msg = qc.value.trim();
        qc.value = "";
        switchView("chat").then(() => sendChat(msg));
      }
    });
    $("#quickMic").onclick = () => {
      JVoice.listen(
        (text) => switchView("chat").then(() => sendChat(text)),
        (on) => $("#quickMic").classList.toggle("rec", on)
      );
    };
  }

  function renderAlerts(d, overduePeople) {
    const alerts = [];
    if (S.targets.monthlyIncome && d.income < S.targets.monthlyIncome) {
      const dayOfMonth = new Date().getDate();
      const daysInMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
      const expected = (S.targets.monthlyIncome / daysInMonth) * dayOfMonth;
      if (d.income < expected * 0.85)
        alerts.push({ level: "warn", text: `Income pacing behind — ${money(d.income)} vs ~${money(expected)} expected by day ${dayOfMonth}` });
    }
    if (d.expenses > d.income && (d.income || d.expenses)) alerts.push({ level: "bad", text: `Burn exceeds income this month (${money(d.expenses)} out)` });
    if (d.workoutsThisWeek === 0) alerts.push({ level: "warn", text: "No training logged in 7 days" });
    for (const p of overduePeople.slice(0, 3)) alerts.push({ level: "info", text: `Reach out to ${p.name} — ${daysAgo(p.lastContact) === Infinity ? "never contacted" : daysAgo(p.lastContact) + "d since contact"}` });
    const overdueTasks = S.tasks.filter((t) => !t.done && t.date && t.date < today());
    if (overdueTasks.length) alerts.push({ level: "bad", text: `${overdueTasks.length} overdue task${overdueTasks.length > 1 ? "s" : ""}` });
    if (!alerts.length) return `<div class="empty" style="padding:14px;">ALL CLEAR</div>`;
    const color = { bad: "var(--red)", warn: "var(--amber)", info: "var(--cyan)" };
    return alerts.map((a) => `
      <div class="row">
        <span style="color:${color[a.level] || "var(--cyan)"};font-size:15px;">▸</span>
        <div class="row-main"><div class="row-sub" style="color:var(--text);font-family:var(--font-body);font-size:14px;">${esc(a.text)}</div></div>
      </div>`).join("");
  }

  /* ------------------------------ view: goals ---------------------------- */

  function goalModal(g) {
    openModal(g ? "EDIT GOAL" : "NEW GOAL", [
      { name: "title", label: "Goal", value: g?.title, placeholder: "e.g. Hit $10k/month" },
      { name: "category", label: "Category", type: "select", value: g?.category, options: ["financial", "business", "fitness", "personal", "relationships"] },
      { name: "target", label: "Target (number)", type: "number", step: "any", value: g?.target },
      { name: "current", label: "Current progress", type: "number", step: "any", value: g?.current ?? 0 },
      { name: "unit", label: "Unit", value: g?.unit, placeholder: "$, lbs, clients…" },
      { name: "deadline", label: "Deadline", type: "date", value: g?.deadline }
    ], async (data) => {
      if (g) await api(`/goals/${g.id}`, "PUT", data);
      else await api("/goals", "POST", { ...data, done: false });
    });
  }

  function renderGoals() {
    const cats = ["financial", "business", "fitness", "personal", "relationships"];
    const active = S.goals.filter((g) => !g.done);
    const done = S.goals.filter((g) => g.done);
    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="view-head">
        <div><div class="view-title">GOALS</div><div class="view-sub">${active.length} ACTIVE · ${done.length} ACHIEVED</div></div>
        <button class="btn btn-primary" id="addGoal">+ NEW GOAL</button>
      </div>
      <div class="grid grid-2">
        ${cats.map((cat) => {
          const items = active.filter((g) => g.category === cat);
          if (!items.length) return "";
          return `<div class="panel">
            <div class="panel-title">${cat.toUpperCase()}</div>
            ${items.map((g) => goalRow(g)).join("")}
          </div>`;
        }).join("") || `<div class="panel"><div class="empty">NO GOALS SET — DEFINE YOUR MISSION</div></div>`}
      </div>
      ${done.length ? `<div class="panel" style="margin-top:16px;">
        <div class="panel-title">ACHIEVED ✦</div>
        ${done.map((g) => `<div class="row"><span style="color:var(--green)">✓</span><div class="row-main"><div class="row-title done">${esc(g.title)}</div></div></div>`).join("")}
      </div>` : ""}
    </div>`;
    $("#addGoal").onclick = () => goalModal();
    bindGoalRows();
  }

  function goalRow(g) {
    const p = g.target ? pct(g.current, g.target) : 0;
    return `<div style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span class="row-title">${esc(g.title)}</span>
        <span class="row-actions">
          <button class="btn btn-sm" data-gprog="${g.id}">LOG</button>
          <button class="btn btn-sm btn-ghost" data-gedit="${g.id}">EDIT</button>
          <button class="btn btn-sm ${p >= 100 ? "" : "btn-ghost"}" data-gdone="${g.id}">✓</button>
        </span>
      </div>
      <div style="display:flex;justify-content:space-between;">
        <span class="row-sub">${g.target ? `${(+g.current || 0).toLocaleString()} / ${(+g.target).toLocaleString()} ${esc(g.unit || "")}` : "no metric"}</span>
        <span class="row-sub">${g.deadline ? "due " + g.deadline : ""}</span>
      </div>
      <div class="bar"><i class="${p >= 100 ? "green" : p >= 60 ? "" : "amber"}" style="width:${p}%"></i></div>
    </div>`;
  }

  function bindGoalRows() {
    viewEl.querySelectorAll("[data-gedit]").forEach((b) => b.onclick = () => goalModal(S.goals.find((g) => g.id === b.dataset.gedit)));
    viewEl.querySelectorAll("[data-gdone]").forEach((b) => b.onclick = async () => { await api(`/goals/${b.dataset.gdone}`, "PUT", { done: true }); refresh(); });
    viewEl.querySelectorAll("[data-gprog]").forEach((b) => b.onclick = () => {
      const g = S.goals.find((x) => x.id === b.dataset.gprog);
      openModal("LOG PROGRESS — " + g.title.toUpperCase(), [
        { name: "current", label: `Current value (${g.unit || "units"})`, type: "number", step: "any", value: g.current }
      ], async (data) => api(`/goals/${g.id}`, "PUT", { current: data.current }));
    });
  }

  /* ------------------------------ view: daily ops ------------------------ */

  function taskModal(t) {
    openModal(t ? "EDIT DIRECTIVE" : "NEW DIRECTIVE", [
      { name: "title", label: "Task", value: t?.title, placeholder: "What needs to get done?" },
      { name: "date", label: "Due date", type: "date", value: t?.date || today() },
      { name: "priority", label: "Priority", type: "select", value: t?.priority || "medium", options: ["high", "medium", "low"] },
      { name: "category", label: "Category", type: "select", value: t?.category || "personal", options: ["business", "finance", "fitness", "personal", "relationships"] }
    ], async (data) => {
      if (t) await api(`/tasks/${t.id}`, "PUT", data);
      else await api("/tasks", "POST", { ...data, done: false });
    });
  }

  function renderOps() {
    const open = S.tasks.filter((t) => !t.done).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
    const overdue = open.filter((t) => t.date && t.date < today());
    const todayT = open.filter((t) => !t.date || t.date === today());
    const upcoming = open.filter((t) => t.date && t.date > today());
    const recent = S.tasks.filter((t) => t.done).slice(-10).reverse();

    const section = (title, items, cls) => `
      <div class="panel">
        <div class="panel-title" style="${cls ? "color:" + cls : ""}">${title} (${items.length})</div>
        ${items.length ? items.map((t) => `
          <div class="row">
            <span class="check" data-tdone="${t.id}">✓</span>
            <div class="row-main">
              <div class="row-title">${esc(t.title)}</div>
              <div class="row-sub">${t.date || "no date"} · ${esc(t.category || "")}</div>
            </div>
            <span class="tag ${t.priority || "medium"}">${t.priority || "med"}</span>
            <span class="row-actions">
              <button class="btn btn-sm btn-ghost" data-tedit="${t.id}">✎</button>
              <button class="btn btn-sm btn-danger" data-tdel="${t.id}">✕</button>
            </span>
          </div>`).join("") : `<div class="empty">CLEAR</div>`}
      </div>`;

    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="view-head">
        <div><div class="view-title">DAILY OPS</div><div class="view-sub">${open.length} OPEN DIRECTIVES</div></div>
        <button class="btn btn-primary" id="addTask">+ NEW DIRECTIVE</button>
      </div>
      <div class="grid grid-2">
        ${overdue.length ? section("⚠ OVERDUE", overdue, "var(--red)") : ""}
        ${section("TODAY", todayT)}
        ${section("UPCOMING", upcoming)}
        <div class="panel">
          <div class="panel-title">RECENTLY COMPLETED</div>
          ${recent.length ? recent.map((t) => `
            <div class="row"><span style="color:var(--green)">✓</span>
            <div class="row-main"><div class="row-title done">${esc(t.title)}</div></div></div>`).join("") : `<div class="empty">NOTHING YET</div>`}
        </div>
      </div>
    </div>`;

    $("#addTask").onclick = () => taskModal();
    viewEl.querySelectorAll("[data-tdone]").forEach((b) => b.onclick = async () => { await api(`/tasks/${b.dataset.tdone}`, "PUT", { done: true, completedAt: new Date().toISOString() }); refresh(); });
    viewEl.querySelectorAll("[data-tedit]").forEach((b) => b.onclick = () => taskModal(S.tasks.find((t) => t.id === b.dataset.tedit)));
    viewEl.querySelectorAll("[data-tdel]").forEach((b) => b.onclick = async () => { await api(`/tasks/${b.dataset.tdel}`, "DELETE"); refresh(); });
  }

  /* ------------------------------ view: finance -------------------------- */

  function renderFinance() {
    const d = calc();
    const tm = monthKey();
    const txMonth = S.transactions
      .filter((t) => monthKey(t.date || t.createdAt) === tm)
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const incomePct = pct(d.income, S.targets.monthlyIncome);

    // last 6 months income for sparkline
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(); dt.setMonth(dt.getMonth() - i);
      const mk = dt.toISOString().slice(0, 7);
      const inc = S.transactions.filter((t) => t.kind === "income" && monthKey(t.date || t.createdAt) === mk)
        .reduce((a, t) => a + (+t.amount || 0), 0);
      months.push({ mk, inc });
    }
    const maxInc = Math.max(...months.map((m) => m.inc), 1);

    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="view-head">
        <div><div class="view-title">FINANCE</div><div class="view-sub">NET WORTH ${money(d.netWorth)}</div></div>
        <div style="display:flex;gap:8px;">
          <button class="btn" id="addIncome">+ INCOME</button>
          <button class="btn" id="addExpense">+ EXPENSE</button>
          <button class="btn btn-ghost" id="addAccount">+ ACCOUNT</button>
        </div>
      </div>

      <div class="grid grid-3" style="margin-bottom:16px;">
        <div class="panel"><div class="stat">
          <span class="stat-label">Income · this month</span>
          <span class="stat-value good">${money(d.income)}</span>
          <span class="stat-sub">${Math.round(incomePct)}% of ${money(S.targets.monthlyIncome)} target</span>
          <div class="bar"><i class="green" style="width:${incomePct}%"></i></div>
        </div></div>
        <div class="panel"><div class="stat">
          <span class="stat-label">Expenses · this month</span>
          <span class="stat-value ${d.expenses > d.income ? "bad" : ""}">${money(d.expenses)}</span>
          <span class="stat-sub">net ${money(d.income - d.expenses)}</span>
        </div></div>
        <div class="panel"><div class="stat">
          <span class="stat-label">Income trend · 6 months</span>
          <div class="spark">${months.map((m) => `<i style="height:${Math.max(6, (m.inc / maxInc) * 100)}%" title="${m.mk}: ${money(m.inc)}"></i>`).join("")}</div>
        </div></div>
      </div>

      <div class="two-col">
        <div class="panel">
          <div class="panel-title">TRANSACTIONS — ${new Date().toLocaleString("en-US", { month: "long" }).toUpperCase()}</div>
          <div class="list-scroll">
          ${txMonth.length ? txMonth.map((t) => `
            <div class="row">
              <span style="color:${t.kind === "income" ? "var(--green)" : "var(--red)"};font-size:16px;">${t.kind === "income" ? "▲" : "▼"}</span>
              <div class="row-main">
                <div class="row-title">${esc(t.description)}</div>
                <div class="row-sub">${t.date || ""} · ${esc(t.category || "uncategorized")}</div>
              </div>
              <span class="row-title ${t.kind === "income" ? "money-pos" : "money-neg"}">${t.kind === "income" ? "+" : "−"}${money(t.amount)}</span>
              <button class="btn btn-sm btn-danger" data-txdel="${t.id}">✕</button>
            </div>`).join("") : `<div class="empty">NO TRANSACTIONS THIS MONTH</div>`}
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">ACCOUNTS</div>
          ${S.accounts.length ? S.accounts.map((a) => `
            <div class="row">
              <div class="row-main">
                <div class="row-title">${esc(a.name)}</div>
                <div class="row-sub">${esc(a.type)}</div>
              </div>
              <span class="row-title ${a.type === "debt" ? "money-neg" : ""}">${a.type === "debt" ? "−" : ""}${money(a.balance)}</span>
              <button class="btn btn-sm btn-ghost" data-acedit="${a.id}">✎</button>
            </div>`).join("") : `<div class="empty">ADD YOUR ACCOUNTS</div>`}
          <div class="divider"></div>
          <div style="display:flex;justify-content:space-between;">
            <span class="stat-label" style="align-self:center;">NET WORTH</span>
            <span class="stat-value ${d.netWorth >= 0 ? "good" : "bad"}" style="font-size:21px;">${money(d.netWorth)}</span>
          </div>
        </div>
      </div>
    </div>`;

    const txModal = (kind) => openModal(kind === "income" ? "LOG INCOME" : "LOG EXPENSE", [
      { name: "amount", label: "Amount", type: "number", step: "any", placeholder: "0.00" },
      { name: "description", label: "Description", placeholder: kind === "income" ? "Client payment, sale…" : "What was it for?" },
      { name: "category", label: "Category", placeholder: kind === "income" ? "sales / salary / other" : "food / rent / gear…" },
      { name: "date", label: "Date", type: "date", value: today() }
    ], async (data) => api("/transactions", "POST", { ...data, kind }));

    $("#addIncome").onclick = () => txModal("income");
    $("#addExpense").onclick = () => txModal("expense");
    $("#addAccount").onclick = () => openModal("NEW ACCOUNT", [
      { name: "name", label: "Account name", placeholder: "Chase Checking" },
      { name: "type", label: "Type", type: "select", options: ["checking", "savings", "cash", "investment", "asset", "debt"] },
      { name: "balance", label: "Current balance", type: "number", step: "any", value: 0 }
    ], async (data) => api("/accounts", "POST", data));
    viewEl.querySelectorAll("[data-txdel]").forEach((b) => b.onclick = async () => { await api(`/transactions/${b.dataset.txdel}`, "DELETE"); refresh(); });
    viewEl.querySelectorAll("[data-acedit]").forEach((b) => b.onclick = () => {
      const a = S.accounts.find((x) => x.id === b.dataset.acedit);
      openModal("UPDATE — " + a.name.toUpperCase(), [
        { name: "balance", label: "Current balance", type: "number", step: "any", value: a.balance }
      ], async (data) => api(`/accounts/${a.id}`, "PUT", { balance: data.balance }));
    });
  }

  /* ------------------------------ view: business ------------------------- */

  function renderBusiness() {
    const d = calc();
    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="view-head">
        <div><div class="view-title">BUSINESS</div><div class="view-sub">${money(d.ventureRev)}/MO ACROSS ${S.ventures.length} VENTURE${S.ventures.length === 1 ? "" : "S"}</div></div>
        <button class="btn btn-primary" id="addVenture">+ VENTURE</button>
      </div>
      <div class="grid grid-2">
        ${S.ventures.length ? S.ventures.map((v) => `
          <div class="panel">
            <div class="panel-title">${esc(v.name).toUpperCase()}
              <span class="row-actions">
                <span class="tag ${v.status === "active" ? "green" : v.status === "building" ? "cyan" : ""}">${esc(v.status || "idea")}</span>
                <button class="btn btn-sm btn-ghost" data-vedit="${v.id}">✎</button>
              </span>
            </div>
            <div class="stat" style="margin-bottom:10px;">
              <span class="stat-label">Monthly revenue</span>
              <span class="stat-value">${money(v.monthlyRevenue)}</span>
            </div>
            ${v.description ? `<div class="stat-sub">${esc(v.description)}</div>` : ""}
            ${v.notes ? `<div class="divider"></div><div class="row-sub" style="white-space:pre-wrap;">${esc(v.notes)}</div>` : ""}
          </div>`).join("") : `<div class="panel"><div class="empty">NO VENTURES TRACKED — ADD YOUR BUSINESS OPERATIONS</div></div>`}
      </div>
    </div>`;

    const ventureModal = (v) => openModal(v ? "EDIT VENTURE" : "NEW VENTURE", [
      { name: "name", label: "Name", value: v?.name, placeholder: "Business / hustle name" },
      { name: "status", label: "Status", type: "select", value: v?.status || "active", options: ["idea", "building", "active", "paused"] },
      { name: "monthlyRevenue", label: "Monthly revenue", type: "number", step: "any", value: v?.monthlyRevenue ?? 0 },
      { name: "description", label: "What is it?", value: v?.description },
      { name: "notes", label: "Notes / next moves", type: "textarea", value: v?.notes }
    ], async (data) => {
      if (v) await api(`/ventures/${v.id}`, "PUT", data);
      else await api("/ventures", "POST", data);
    });

    $("#addVenture").onclick = () => ventureModal();
    viewEl.querySelectorAll("[data-vedit]").forEach((b) => b.onclick = () => ventureModal(S.ventures.find((v) => v.id === b.dataset.vedit)));
  }

  /* ------------------------------ view: fitness -------------------------- */

  function renderFitness() {
    const d = calc();
    const weights = d.weights.slice(-14);
    const maxW = Math.max(...weights.map((w) => +w.value), 1);
    const minW = Math.min(...weights.map((w) => +w.value), maxW - 1);
    const recentWorkouts = [...S.workouts].sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 12);

    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="view-head">
        <div><div class="view-title">FITNESS</div><div class="view-sub">${d.workoutsThisWeek}/${S.targets.workoutsPerWeek} SESSIONS THIS WEEK</div></div>
        <div style="display:flex;gap:8px;">
          <button class="btn" id="logWorkout">+ WORKOUT</button>
          <button class="btn btn-ghost" id="logWeight">+ WEIGHT</button>
        </div>
      </div>

      <div class="grid grid-3" style="margin-bottom:16px;">
        <div class="panel"><div class="stat">
          <span class="stat-label">Current weight</span>
          <span class="stat-value">${d.latestWeight ? d.latestWeight + " lbs" : "—"}</span>
          <span class="stat-sub">target ${S.targets.weight || "—"} lbs</span>
        </div></div>
        <div class="panel"><div class="stat">
          <span class="stat-label">Weekly training</span>
          <span class="stat-value ${d.workoutsThisWeek >= S.targets.workoutsPerWeek ? "good" : "warn"}">${d.workoutsThisWeek}<span style="font-size:15px;color:var(--text-dim)">/${S.targets.workoutsPerWeek}</span></span>
          <div class="bar"><i class="${d.workoutsThisWeek >= S.targets.workoutsPerWeek ? "green" : "amber"}" style="width:${pct(d.workoutsThisWeek, S.targets.workoutsPerWeek)}%"></i></div>
        </div></div>
        <div class="panel"><div class="stat">
          <span class="stat-label">Weight trend · last ${weights.length || 0}</span>
          <div class="spark">${weights.map((w) => {
            const h = maxW === minW ? 50 : ((+w.value - minW) / (maxW - minW)) * 80 + 15;
            return `<i style="height:${h}%" title="${w.date}: ${w.value} lbs"></i>`;
          }).join("") || ""}</div>
        </div></div>
      </div>

      <div class="panel">
        <div class="panel-title">TRAINING LOG</div>
        ${recentWorkouts.length ? recentWorkouts.map((w) => `
          <div class="row">
            <span style="color:var(--amber)">⬡</span>
            <div class="row-main">
              <div class="row-title">${esc(w.type)}</div>
              <div class="row-sub">${w.date || ""}${w.duration ? " · " + w.duration + " min" : ""}${w.note ? " · " + esc(w.note) : ""}</div>
            </div>
            <button class="btn btn-sm btn-danger" data-wdel="${w.id}">✕</button>
          </div>`).join("") : `<div class="empty">NO SESSIONS LOGGED</div>`}
      </div>
    </div>`;

    $("#logWorkout").onclick = () => openModal("LOG WORKOUT", [
      { name: "type", label: "Type", placeholder: "push / pull / legs / run / boxing…" },
      { name: "duration", label: "Duration (min)", type: "number" },
      { name: "note", label: "Note", placeholder: "PRs, how it felt…" },
      { name: "date", label: "Date", type: "date", value: today() }
    ], async (data) => api("/workouts", "POST", data));
    $("#logWeight").onclick = () => openModal("LOG WEIGHT", [
      { name: "value", label: "Weight (lbs)", type: "number", step: "any" },
      { name: "date", label: "Date", type: "date", value: today() }
    ], async (data) => api("/weights", "POST", data));
    viewEl.querySelectorAll("[data-wdel]").forEach((b) => b.onclick = async () => { await api(`/workouts/${b.dataset.wdel}`, "DELETE"); refresh(); });
  }

  /* ------------------------------ view: people --------------------------- */

  function renderPeople() {
    const sorted = [...S.people].sort((a, b) => daysAgo(b.lastContact) - daysAgo(a.lastContact));
    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="view-head">
        <div><div class="view-title">RELATIONSHIPS</div><div class="view-sub">${S.people.length} PEOPLE TRACKED</div></div>
        <button class="btn btn-primary" id="addPerson">+ PERSON</button>
      </div>
      <div class="grid grid-3">
        ${sorted.length ? sorted.map((p) => {
          const days = daysAgo(p.lastContact);
          const overdue = p.cadenceDays && days > p.cadenceDays;
          return `<div class="panel">
            <div class="panel-title">${esc(p.name).toUpperCase()}
              <span class="row-actions">
                ${overdue ? `<span class="tag high">OVERDUE</span>` : ""}
                <button class="btn btn-sm btn-ghost" data-pedit="${p.id}">✎</button>
              </span>
            </div>
            <div class="row-sub" style="margin-bottom:8px;">${esc(p.relation || "")}</div>
            <div class="stat-sub">${days === Infinity ? "No contact logged" : `Last contact ${days === 0 ? "today" : days + "d ago"}`}${p.cadenceDays ? ` · target every ${p.cadenceDays}d` : ""}</div>
            ${p.notes ? `<div class="divider"></div><div class="row-sub">${esc(p.notes)}</div>` : ""}
            <button class="btn btn-sm" style="margin-top:12px;" data-ptouch="${p.id}">✓ CONNECTED TODAY</button>
          </div>`;
        }).join("") : `<div class="panel"><div class="empty">TRACK THE PEOPLE WHO MATTER</div></div>`}
      </div>
    </div>`;

    const personModal = (p) => openModal(p ? "EDIT PERSON" : "ADD PERSON", [
      { name: "name", label: "Name", value: p?.name },
      { name: "relation", label: "Relationship", value: p?.relation, placeholder: "family / friend / mentor / client" },
      { name: "cadenceDays", label: "Contact every N days", type: "number", value: p?.cadenceDays ?? 14 },
      { name: "notes", label: "Notes", type: "textarea", value: p?.notes }
    ], async (data) => {
      if (p) await api(`/people/${p.id}`, "PUT", data);
      else await api("/people", "POST", data);
    });

    $("#addPerson").onclick = () => personModal();
    viewEl.querySelectorAll("[data-pedit]").forEach((b) => b.onclick = () => personModal(S.people.find((p) => p.id === b.dataset.pedit)));
    viewEl.querySelectorAll("[data-ptouch]").forEach((b) => b.onclick = async () => { await api(`/people/${b.dataset.ptouch}`, "PUT", { lastContact: today() }); refresh(); });
  }

  /* ------------------------------ view: chat ----------------------------- */

  function renderChat() {
    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="view-head">
        <div><div class="view-title">JARVIS</div><div class="view-sub">DIRECT INTERFACE${S.settings.hasKey ? "" : " — CORE OFFLINE (ADD API KEY IN CONFIG)"}</div></div>
      </div>
      <div class="chat-wrap panel">
        <div class="chat-log" id="chatLog"></div>
        <div class="chat-inputbar">
          <input id="chatInput" placeholder="Give me a briefing… / I just closed a $2k deal… / Add task: call the bank" autocomplete="off" />
          <button class="mic-btn" id="chatMic" title="Voice input">🎙</button>
          <button class="btn btn-primary" id="chatSend">SEND</button>
        </div>
      </div>
    </div>`;

    const log = $("#chatLog");
    if (!chatHistory.length) {
      appendMsg("jarvis", `Systems online. I have full access to your goals, finances, fitness, and operations${S.profile.name ? ", " + S.profile.name : ""}. Ask for a briefing, report progress, or tell me what happened today — I'll log it.`);
    } else {
      for (const m of chatHistory) appendMsg(m.role === "user" ? "user" : "jarvis", m.content, false);
      log.scrollTop = log.scrollHeight;
    }

    const input = $("#chatInput");
    $("#chatSend").onclick = () => { if (input.value.trim()) { sendChat(input.value.trim()); input.value = ""; } };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && input.value.trim()) { sendChat(input.value.trim()); input.value = ""; }
    });
    $("#chatMic").onclick = () => {
      JVoice.listen((text) => sendChat(text), (on) => $("#chatMic")?.classList.toggle("rec", on));
    };
    setTimeout(() => input.focus(), 80);
  }

  function appendMsg(who, text, scroll = true) {
    const log = $("#chatLog");
    if (!log) return null;
    const div = document.createElement("div");
    div.className = "msg " + who;
    div.textContent = text;
    log.appendChild(div);
    if (scroll) log.scrollTop = log.scrollHeight;
    return div;
  }

  async function sendChat(message) {
    if (currentView !== "chat") await switchView("chat");
    appendMsg("user", message);
    chatHistory.push({ role: "user", content: message });
    const thinking = appendMsg("jarvis", "");
    thinking.classList.add("thinking");
    thinking.innerHTML = `PROCESSING<span class="tdots"></span>`;
    try {
      const res = await api("/chat", "POST", { messages: chatHistory });
      thinking.remove();
      const reply = res.reply || "…";
      appendMsg("jarvis", reply);
      chatHistory.push({ role: "assistant", content: reply });
      if (voiceReplies && !res.offline) JVoice.speak(reply);
      // Jarvis may have written to the DB via tools — refresh state silently
      S = await api("/state");
      updateBrainChip();
    } catch (e) {
      thinking.remove();
      appendMsg("jarvis", "Connection issue — " + e.message);
    }
  }

  /* ------------------------------ view: settings ------------------------- */

  function renderSettings() {
    viewEl.innerHTML = `
    <div class="fade-in">
      <div class="view-head">
        <div><div class="view-title">CONFIG</div><div class="view-sub">SYSTEM PARAMETERS</div></div>
      </div>
      <div class="grid grid-2">
        <div class="panel">
          <div class="panel-title">IDENTITY & TARGETS</div>
          <form id="targetsForm">
            <label class="f-label">Your name</label>
            <input name="name" value="${esc(S.profile.name)}" />
            <div class="ob-grid">
              <div><label class="f-label">Monthly income target (${CUR()})</label>
              <input name="monthlyIncome" type="number" step="any" value="${S.targets.monthlyIncome || ""}" /></div>
              <div><label class="f-label">Net worth target (${CUR()})</label>
              <input name="netWorth" type="number" step="any" value="${S.targets.netWorth || ""}" /></div>
              <div><label class="f-label">Target weight (lbs)</label>
              <input name="weight" type="number" step="any" value="${S.targets.weight || ""}" /></div>
              <div><label class="f-label">Workouts / week</label>
              <input name="workoutsPerWeek" type="number" value="${S.targets.workoutsPerWeek || 4}" /></div>
            </div>
            <button class="btn btn-primary" style="margin-top:16px;width:100%;">SAVE TARGETS</button>
          </form>
        </div>

        <div class="panel">
          <div class="panel-title">AI CORE</div>
          <p class="stat-sub" style="line-height:1.5;">JARVIS thinks with Claude (Anthropic). Paste an API key from <b>console.anthropic.com</b>. On Railway, prefer setting the <b>ANTHROPIC_API_KEY</b> environment variable instead.</p>
          <form id="keyForm">
            <label class="f-label">Anthropic API key ${S.settings.anthropicKey ? `(saved: ${esc(S.settings.anthropicKey)})` : "(not set)"}</label>
            <input name="anthropicKey" type="password" placeholder="sk-ant-…" autocomplete="off" />
            <button class="btn btn-primary" style="margin-top:14px;width:100%;">SAVE KEY</button>
          </form>
          <div class="divider"></div>
          <div class="row" style="border:none;">
            <div class="row-main"><div class="row-title">Spoken replies</div>
            <div class="row-sub">JARVIS reads responses aloud (free, browser voice)</div></div>
            <button class="btn btn-sm ${voiceReplies ? "" : "btn-ghost"}" id="voiceToggle">${voiceReplies ? "ON" : "OFF"}</button>
          </div>
          <div class="divider"></div>
          <p class="stat-sub">Status: <b style="color:${S.settings.hasKey ? "var(--green)" : "var(--red)"}">${S.settings.hasKey ? "CORE ONLINE" : "CORE OFFLINE — no key"}</b></p>
        </div>

        <div class="panel">
          <div class="panel-title">DATA</div>
          <p class="stat-sub" style="line-height:1.5;">Everything lives in a single JSON file on the server (<span style="font-family:var(--font-mono)">data/jarvis-data.json</span>). Back it up any time.</p>
          <button class="btn" id="exportBtn" style="margin-top:12px;">⬇ EXPORT DATA (JSON)</button>
        </div>
      </div>
    </div>`;

    $("#targetsForm").onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      await api("/profile", "PUT", { name: f.name.value.trim() });
      await api("/targets", "PUT", {
        monthlyIncome: f.monthlyIncome.value, netWorth: f.netWorth.value,
        weight: f.weight.value, workoutsPerWeek: f.workoutsPerWeek.value
      });
      await refresh();
    };
    $("#keyForm").onsubmit = async (e) => {
      e.preventDefault();
      const key = e.target.elements.anthropicKey.value.trim();
      if (key) await api("/settings", "PUT", { anthropicKey: key });
      await refresh();
    };
    $("#voiceToggle").onclick = async () => {
      voiceReplies = !voiceReplies;
      await api("/settings", "PUT", { voiceReplies });
      renderSettings();
      updateVoiceChip();
    };
    $("#exportBtn").onclick = async () => {
      const data = await api("/state");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "jarvis-backup-" + today() + ".json";
      a.click();
    };
  }

  /* ------------------------------ onboarding ----------------------------- */

  const OB_STEPS = [
    {
      title: "SYSTEM BOOT",
      render: () => `
        <p class="lead">Welcome. I'm JARVIS — your personal life operating system. I'll track your money, your body, your business, and your people, then help you optimize all of it.<br><br>First — who am I working for?</p>
        <label class="f-label">Your name</label>
        <input name="name" placeholder="David" />`,
      save: (f, out) => { out.profile = { name: f.name.value.trim() || "Boss" }; }
    },
    {
      title: "MISSION TARGETS",
      render: () => `
        <p class="lead">Define the numbers we're gunning for. You can change these anytime.</p>
        <div class="ob-grid">
          <div><label class="f-label">Monthly income target ($)</label><input name="monthlyIncome" type="number" step="any" placeholder="10000" /></div>
          <div><label class="f-label">Net worth target ($)</label><input name="netWorth" type="number" step="any" placeholder="1000000" /></div>
          <div><label class="f-label">Target body weight (lbs)</label><input name="weight" type="number" step="any" placeholder="180" /></div>
          <div><label class="f-label">Workouts per week</label><input name="workoutsPerWeek" type="number" value="4" /></div>
        </div>`,
      save: (f, out) => {
        out.targets = {
          monthlyIncome: +f.monthlyIncome.value || 0, netWorth: +f.netWorth.value || 0,
          weight: +f.weight.value || 0, workoutsPerWeek: +f.workoutsPerWeek.value || 4
        };
      }
    },
    {
      title: "FINANCIAL SNAPSHOT",
      render: () => `
        <p class="lead">Where does your money live right now? Rough numbers are fine — precision comes later.</p>
        <div class="ob-grid">
          <div><label class="f-label">Checking / cash ($)</label><input name="checking" type="number" step="any" placeholder="0" /></div>
          <div><label class="f-label">Savings ($)</label><input name="savings" type="number" step="any" placeholder="0" /></div>
          <div><label class="f-label">Investments ($)</label><input name="investments" type="number" step="any" placeholder="0" /></div>
          <div><label class="f-label">Total debt ($)</label><input name="debt" type="number" step="any" placeholder="0" /></div>
        </div>`,
      save: (f, out) => {
        out.accounts = [];
        if (f.checking.value) out.accounts.push({ name: "Checking", type: "checking", balance: +f.checking.value });
        if (f.savings.value) out.accounts.push({ name: "Savings", type: "savings", balance: +f.savings.value });
        if (f.investments.value) out.accounts.push({ name: "Investments", type: "investment", balance: +f.investments.value });
        if (f.debt.value) out.accounts.push({ name: "Debt", type: "debt", balance: +f.debt.value });
      }
    },
    {
      title: "PHYSICAL BASELINE",
      render: () => `
        <p class="lead">Current body stats so we can track the trend from day one.</p>
        <div class="ob-grid">
          <div><label class="f-label">Current weight (lbs)</label><input name="curWeight" type="number" step="any" placeholder="185" /></div>
          <div><label class="f-label">Main hustle / business (optional)</label><input name="venture" placeholder="e.g. Detailing business" /></div>
          <div><label class="f-label">Its monthly revenue ($)</label><input name="ventureRev" type="number" step="any" placeholder="0" /></div>
        </div>`,
      save: (f, out) => {
        if (f.curWeight.value) out.weight = +f.curWeight.value;
        if (f.venture.value) out.venture = { name: f.venture.value, monthlyRevenue: +f.ventureRev.value || 0, status: "active" };
      }
    },
    {
      title: "FIRST DIRECTIVES",
      render: () => `
        <p class="lead">Last step — give me up to three things you need to get done. I'll queue them.</p>
        <label class="f-label">Task 1</label><input name="t1" placeholder="e.g. Follow up with 3 leads" />
        <label class="f-label">Task 2</label><input name="t2" />
        <label class="f-label">Task 3</label><input name="t3" />`,
      save: (f, out) => {
        out.tasks = [f.t1.value, f.t2.value, f.t3.value].filter(Boolean);
      }
    }
  ];

  function runOnboarding() {
    const ob = $("#onboarding");
    ob.classList.remove("hidden");
    let step = 0;
    const out = {};

    function show() {
      $("#obStepLabel").textContent = `INITIALIZATION ${step + 1} / ${OB_STEPS.length}`;
      $("#obTitle").textContent = OB_STEPS[step].title;
      $("#obBody").innerHTML = `<form id="obForm">${OB_STEPS[step].render()}</form>`;
      $("#obDots").innerHTML = OB_STEPS.map((_, i) => `<i class="${i <= step ? "on" : ""}"></i>`).join("");
      $("#obBack").style.visibility = step === 0 ? "hidden" : "visible";
      $("#obNext").textContent = step === OB_STEPS.length - 1 ? "ENGAGE ⚡" : "CONTINUE";
      setTimeout(() => $("#obBody input")?.focus(), 60);
      $("#obForm").onsubmit = (e) => { e.preventDefault(); next(); };
    }

    async function next() {
      OB_STEPS[step].save($("#obForm").elements, out);
      if (step < OB_STEPS.length - 1) { step++; show(); return; }
      // commit everything
      await api("/profile", "PUT", { ...out.profile, onboarded: true });
      if (out.targets) await api("/targets", "PUT", out.targets);
      for (const a of out.accounts || []) await api("/accounts", "POST", a);
      if (out.weight) await api("/weights", "POST", { value: out.weight, date: today() });
      if (out.venture) await api("/ventures", "POST", out.venture);
      for (const t of out.tasks || []) await api("/tasks", "POST", { title: t, priority: "high", date: today(), done: false });
      ob.classList.add("hidden");
      await refresh();
    }

    $("#obNext").onclick = next;
    $("#obBack").onclick = () => { if (step > 0) { step--; show(); } };
    show();
  }

  /* ------------------------------ lock screen ---------------------------- */

  function showLock() {
    $("#lockscreen").classList.remove("hidden");
    $("#app").classList.add("hidden");
    window.drawReactor($("#lockReactor"));
    setTimeout(() => $("#lockPassword").focus(), 100);
  }

  $("#lockForm").onsubmit = async (e) => {
    e.preventDefault();
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: $("#lockPassword").value })
    });
    if (res.ok) {
      $("#lockscreen").classList.add("hidden");
      boot();
    } else {
      $("#lockError").textContent = "ACCESS DENIED";
      $("#lockPassword").value = "";
    }
  };

  /* ------------------------------ shell ---------------------------------- */

  const VIEWS = {
    overview: renderOverview, goals: renderGoals, ops: renderOps,
    finance: renderFinance, business: renderBusiness, fitness: renderFitness,
    people: renderPeople, chat: renderChat, settings: renderSettings
  };

  async function switchView(name) {
    currentView = name;
    document.querySelectorAll(".rail-btn").forEach((b) =>
      b.classList.toggle("active", b.dataset.view === name));
    if (stopReactor && name !== "overview") { stopReactor(); stopReactor = null; }
    VIEWS[name]();
  }

  document.querySelectorAll(".rail-btn").forEach((b) => {
    b.addEventListener("click", () => switchView(b.dataset.view));
  });

  async function refresh() {
    S = await api("/state");
    voiceReplies = S.settings.voiceReplies !== false;
    updateBrainChip();
    updateVoiceChip();
    VIEWS[currentView]();
  }

  function updateBrainChip() {
    const chip = $("#chipBrain");
    chip.classList.toggle("on", !!S.settings.hasKey);
    chip.classList.toggle("err", !S.settings.hasKey);
    chip.innerHTML = `<i class="dot"></i> ${S.settings.hasKey ? "CORE ONLINE" : "CORE OFFLINE"}`;
  }

  function updateVoiceChip() {
    const chip = $("#chipVoice");
    chip.classList.toggle("on", voiceReplies);
    chip.innerHTML = `<i class="dot"></i> VOICE ${voiceReplies ? "ON" : "OFF"}`;
  }

  $("#chipVoice").onclick = async () => {
    voiceReplies = !voiceReplies;
    if (!voiceReplies) JVoice.stopSpeaking();
    await api("/settings", "PUT", { voiceReplies });
    updateVoiceChip();
  };

  function startClock() {
    const tick = () => {
      const n = new Date();
      $("#clockTime").textContent = n.toTimeString().slice(0, 8);
      $("#clockDate").textContent = n.toDateString();
    };
    tick();
    setInterval(tick, 1000);
  }

  async function boot() {
    const sess = await (await fetch("/api/session")).json();
    if (sess.locked && !sess.authed) { showLock(); return; }
    $("#app").classList.remove("hidden");
    startClock();
    S = await api("/state");
    voiceReplies = S.settings.voiceReplies !== false;
    updateBrainChip();
    updateVoiceChip();
    if (!S.profile.onboarded) runOnboarding();
    switchView("overview");
  }

  boot();
})();

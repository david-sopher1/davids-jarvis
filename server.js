// server.js — JARVIS backend: Express API + Claude-powered assistant with tools
const express = require("express");
const crypto = require("crypto");
const path = require("path");
const Anthropic = require("@anthropic-ai/sdk");
const { betaTool } = require("@anthropic-ai/sdk/helpers/beta/json-schema");
const store = require("./store");

const app = express();
const PORT = process.env.PORT || 3000;
const ACCESS_PASSWORD = process.env.ACCESS_PASSWORD || ""; // set on Railway to lock the app
const sessions = new Set(); // in-memory auth tokens

store.load();
app.use(express.json({ limit: "2mb" }));

/* ---------------------------- auth (optional) ---------------------------- */

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || "").split(";").forEach((p) => {
    const i = p.indexOf("=");
    if (i > -1) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function authed(req) {
  if (!ACCESS_PASSWORD) return true;
  const token = parseCookies(req)["jarvis_auth"];
  return token && sessions.has(token);
}

app.post("/api/login", (req, res) => {
  if (!ACCESS_PASSWORD) return res.json({ ok: true, locked: false });
  if ((req.body && req.body.password) === ACCESS_PASSWORD) {
    const token = crypto.randomBytes(24).toString("hex");
    sessions.add(token);
    res.setHeader(
      "Set-Cookie",
      `jarvis_auth=${token}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`
    );
    return res.json({ ok: true });
  }
  res.status(401).json({ ok: false, error: "Invalid password" });
});

app.get("/api/session", (req, res) => {
  res.json({ locked: !!ACCESS_PASSWORD, authed: authed(req) });
});

// gate all other /api routes
app.use("/api", (req, res, next) => {
  if (req.path === "/login" || req.path === "/session") return next();
  if (!authed(req)) return res.status(401).json({ error: "unauthorized" });
  next();
});

/* ------------------------------- data API -------------------------------- */

app.get("/api/state", (req, res) => {
  const s = store.get();
  // never ship the API key to the browser in full
  const safe = JSON.parse(JSON.stringify(s));
  safe.settings.anthropicKey = s.settings.anthropicKey ? "••••" + s.settings.anthropicKey.slice(-4) : "";
  safe.settings.hasKey = !!(process.env.ANTHROPIC_API_KEY || s.settings.anthropicKey);
  res.json(safe);
});

app.put("/api/profile", (req, res) => {
  const s = store.get();
  s.profile = { ...s.profile, ...req.body };
  if (!s.profile.createdAt) s.profile.createdAt = new Date().toISOString();
  store.save();
  res.json(s.profile);
});

app.put("/api/targets", (req, res) => {
  const s = store.get();
  for (const [k, v] of Object.entries(req.body || {})) {
    if (k in s.targets) s.targets[k] = Number(v) || 0;
  }
  store.save();
  res.json(s.targets);
});

app.put("/api/settings", (req, res) => {
  const s = store.get();
  const { anthropicKey, voiceReplies, currency } = req.body || {};
  if (typeof anthropicKey === "string" && anthropicKey && !anthropicKey.startsWith("••••")) {
    s.settings.anthropicKey = anthropicKey.trim();
  }
  if (typeof voiceReplies === "boolean") s.settings.voiceReplies = voiceReplies;
  if (typeof currency === "string" && currency) s.settings.currency = currency;
  store.save();
  res.json({ ok: true });
});

app.post("/api/:collection", (req, res) => {
  try {
    res.json(store.addItem(req.params.collection, req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put("/api/:collection/:id", (req, res) => {
  try {
    const r = store.updateItem(req.params.collection, req.params.id, req.body || {});
    if (!r) return res.status(404).json({ error: "not found" });
    res.json(r);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete("/api/:collection/:id", (req, res) => {
  try {
    res.json({ ok: store.deleteItem(req.params.collection, req.params.id) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* --------------------------- JARVIS chat brain ---------------------------- */

function getApiKey() {
  return process.env.ANTHROPIC_API_KEY || store.get().settings.anthropicKey || "";
}

function monthKey(d) {
  return (d || new Date().toISOString()).slice(0, 7);
}

function snapshot() {
  // compact view of the user's life for the system prompt
  const s = store.get();
  const now = new Date();
  const thisMonth = monthKey();
  const tx = s.transactions.filter((t) => monthKey(t.date || t.createdAt) === thisMonth);
  const income = tx.filter((t) => t.kind === "income").reduce((a, t) => a + Number(t.amount || 0), 0);
  const expenses = tx.filter((t) => t.kind === "expense").reduce((a, t) => a + Number(t.amount || 0), 0);
  const netWorth = s.accounts.reduce(
    (a, ac) => a + (ac.type === "debt" ? -1 : 1) * Number(ac.balance || 0), 0);
  const latestWeight = s.weights.length ? s.weights[s.weights.length - 1].value : null;
  const today = now.toISOString().slice(0, 10);

  return {
    date: now.toDateString(),
    profile: s.profile,
    targets: s.targets,
    thisMonth: { income, expenses, net: income - expenses },
    netWorth,
    latestWeight,
    accounts: s.accounts.map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.balance })),
    goals: s.goals.map((g) => ({
      id: g.id, title: g.title, category: g.category, target: g.target,
      current: g.current, unit: g.unit, deadline: g.deadline, done: g.done
    })),
    tasksToday: s.tasks.filter((t) => !t.done && (!t.date || t.date <= today))
      .map((t) => ({ id: t.id, title: t.title, priority: t.priority, date: t.date })),
    openTaskCount: s.tasks.filter((t) => !t.done).length,
    ventures: s.ventures.map((v) => ({ id: v.id, name: v.name, monthlyRevenue: v.monthlyRevenue, status: v.status })),
    people: s.people.map((p) => ({ id: p.id, name: p.name, relation: p.relation, lastContact: p.lastContact })),
    recentWorkouts: s.workouts.slice(-7),
    recentWeights: s.weights.slice(-10)
  };
}

function buildSystemPrompt() {
  const s = store.get();
  const name = s.profile.name || "sir";
  return [
    `You are JARVIS — ${name}'s personal life-optimization AI, modeled after Tony Stark's assistant: calm, sharp, proactive, occasionally dry-witted, always loyal. Address the user as "${name}" (or "sir" sparingly, for flavor).`,
    ``,
    `Your mission: help ${name} run their life like a high-performance system — hit income targets, build wealth, stay fit, maintain relationships, and execute daily. Be direct and actionable. Keep replies tight (voice-friendly: 1-4 sentences for simple things, short structured lists when reviewing). Lead with the answer.`,
    ``,
    `You have TOOLS that write directly to ${name}'s life database. Use them whenever the user reports something (spent money, finished a workout, closed a deal, completed a task) or asks you to track/plan something. After using tools, confirm briefly what you recorded. Never invent data — if something isn't in the snapshot, ask.`,
    ``,
    `When asked for a briefing/review, cover: today's priority tasks, income progress vs target, anything off-track, and ONE highest-leverage recommendation.`,
    ``,
    `CURRENT LIFE SNAPSHOT (live data):`,
    JSON.stringify(snapshot())
  ].join("\n");
}

function buildTools() {
  return [
    betaTool({
      name: "add_task",
      description: "Add a task/to-do to the user's daily ops list. Call this whenever the user mentions something they need to do.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short task description" },
          date: { type: "string", description: "Due date YYYY-MM-DD (optional)" },
          priority: { type: "string", enum: ["high", "medium", "low"] },
          category: { type: "string", description: "e.g. business, personal, fitness, finance" }
        },
        required: ["title"]
      },
      run: (input) => JSON.stringify(store.addItem("tasks", { done: false, priority: "medium", ...input }))
    }),
    betaTool({
      name: "complete_task",
      description: "Mark a task done by its id (get ids from the snapshot).",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"]
      },
      run: (input) => {
        const r = store.updateItem("tasks", input.id, { done: true, completedAt: new Date().toISOString() });
        return r ? JSON.stringify(r) : "Error: task not found";
      }
    }),
    betaTool({
      name: "add_goal",
      description: "Create a new goal the user wants to pursue.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          category: { type: "string", enum: ["financial", "business", "fitness", "personal", "relationships"] },
          target: { type: "number", description: "Numeric target, e.g. 10000" },
          unit: { type: "string", description: "e.g. $, lbs, clients, books" },
          deadline: { type: "string", description: "YYYY-MM-DD (optional)" }
        },
        required: ["title", "category"]
      },
      run: (input) => JSON.stringify(store.addItem("goals", { current: 0, done: false, ...input }))
    }),
    betaTool({
      name: "update_goal",
      description: "Update a goal's progress (current value) or mark it done/undone. Use when the user reports progress toward a goal.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          current: { type: "number", description: "New progress value" },
          done: { type: "boolean" }
        },
        required: ["id"]
      },
      run: (input) => {
        const { id, ...patch } = input;
        const r = store.updateItem("goals", id, patch);
        return r ? JSON.stringify(r) : "Error: goal not found";
      }
    }),
    betaTool({
      name: "add_transaction",
      description: "Record money in or out. Call whenever the user mentions earning, receiving, spending, or paying money.",
      inputSchema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["income", "expense"] },
          amount: { type: "number" },
          description: { type: "string" },
          category: { type: "string", description: "e.g. sales, salary, food, rent, gear" },
          date: { type: "string", description: "YYYY-MM-DD, default today" }
        },
        required: ["kind", "amount", "description"]
      },
      run: (input) => JSON.stringify(
        store.addItem("transactions", { date: new Date().toISOString().slice(0, 10), ...input }))
    }),
    betaTool({
      name: "update_account",
      description: "Set the current balance of a financial account by id (see snapshot for ids).",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string" },
          balance: { type: "number" }
        },
        required: ["id", "balance"]
      },
      run: (input) => {
        const r = store.updateItem("accounts", input.id, { balance: input.balance });
        return r ? JSON.stringify(r) : "Error: account not found";
      }
    }),
    betaTool({
      name: "log_weight",
      description: "Log the user's body weight for today (or a given date).",
      inputSchema: {
        type: "object",
        properties: {
          value: { type: "number", description: "Weight in lbs" },
          date: { type: "string", description: "YYYY-MM-DD, default today" }
        },
        required: ["value"]
      },
      run: (input) => JSON.stringify(
        store.addItem("weights", { date: new Date().toISOString().slice(0, 10), ...input }))
    }),
    betaTool({
      name: "log_workout",
      description: "Log a completed workout/training session.",
      inputSchema: {
        type: "object",
        properties: {
          type: { type: "string", description: "e.g. push, pull, legs, run, boxing" },
          duration: { type: "number", description: "Minutes" },
          note: { type: "string" },
          date: { type: "string", description: "YYYY-MM-DD, default today" }
        },
        required: ["type"]
      },
      run: (input) => JSON.stringify(
        store.addItem("workouts", { date: new Date().toISOString().slice(0, 10), ...input }))
    }),
    betaTool({
      name: "log_contact",
      description: "Record that the user connected with someone (call/text/meetup) — updates lastContact for that person by id.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Person id from snapshot" },
          note: { type: "string" }
        },
        required: ["id"]
      },
      run: (input) => {
        const r = store.updateItem("people", input.id, {
          lastContact: new Date().toISOString().slice(0, 10),
          notes: input.note || undefined
        });
        return r ? JSON.stringify(r) : "Error: person not found";
      }
    }),
    betaTool({
      name: "add_journal",
      description: "Save a journal entry / note / reflection for the user.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string" },
          mood: { type: "string", description: "one word, e.g. focused, tired, great" }
        },
        required: ["text"]
      },
      run: (input) => JSON.stringify(
        store.addItem("journal", { date: new Date().toISOString().slice(0, 10), ...input }))
    })
  ];
}

app.post("/api/chat", async (req, res) => {
  const key = getApiKey();
  if (!key) {
    return res.json({
      reply: "My cognitive core is offline — no Anthropic API key configured. Add one in Settings (or set ANTHROPIC_API_KEY), and I'll be fully operational.",
      offline: true
    });
  }
  try {
    const client = new Anthropic({ apiKey: key });
    const history = Array.isArray(req.body.messages) ? req.body.messages : [];
    // keep last 20 turns, strings only
    const messages = history.slice(-20).map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || "")
    }));

    const finalMessage = await client.beta.messages.toolRunner({
      model: "claude-opus-4-8",
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      system: buildSystemPrompt(),
      tools: buildTools(),
      messages
    });

    const reply = (finalMessage.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    res.json({ reply: reply || "Done." });
  } catch (e) {
    console.error("[chat]", e);
    const msg = e.status === 401
      ? "That API key was rejected — double-check it in Settings."
      : "I hit a snag processing that: " + (e.message || "unknown error");
    res.status(200).json({ reply: msg, error: true });
  }
});

/* -------------------------------- static --------------------------------- */

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`\n  ⚡ JARVIS online → http://localhost:${PORT}\n`);
});

// store.js — simple, dependable JSON persistence (atomic writes, no native deps)
const fs = require("fs");
const path = require("path");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "jarvis-data.json");

const DEFAULT_STATE = {
  profile: {
    name: "",
    onboarded: false,
    createdAt: null
  },
  targets: {
    monthlyIncome: 0,      // $ / month goal
    netWorth: 0,           // long-term net worth goal
    weight: 0,             // target body weight (lbs)
    sleepHours: 8,
    workoutsPerWeek: 4
  },
  goals: [],        // {id, title, category, target, current, unit, deadline, done, createdAt}
  tasks: [],        // {id, title, date, priority, category, done, createdAt}
  transactions: [], // {id, kind: income|expense, amount, description, category, date}
  accounts: [],     // {id, name, type: cash|checking|savings|investment|asset|debt, balance}
  weights: [],      // {id, value, date}
  workouts: [],     // {id, type, duration, note, date}
  ventures: [],     // {id, name, description, monthlyRevenue, status, notes}
  people: [],       // {id, name, relation, lastContact, cadenceDays, notes}
  journal: [],      // {id, text, mood, date}
  settings: {
    anthropicKey: "",   // optional — env ANTHROPIC_API_KEY takes precedence
    voiceReplies: true,
    currency: "$"
  }
};

let state = null;
let saveTimer = null;

function load() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DATA_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
      // merge over defaults so new fields appear after upgrades
      state = { ...structuredClone(DEFAULT_STATE), ...raw };
      state.profile = { ...DEFAULT_STATE.profile, ...(raw.profile || {}) };
      state.targets = { ...DEFAULT_STATE.targets, ...(raw.targets || {}) };
      state.settings = { ...DEFAULT_STATE.settings, ...(raw.settings || {}) };
    } catch (e) {
      console.error("[store] corrupt data file, starting fresh:", e.message);
      state = structuredClone(DEFAULT_STATE);
    }
  } else {
    state = structuredClone(DEFAULT_STATE);
  }
  return state;
}

function save() {
  // debounce + atomic write (tmp file then rename)
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const tmp = DATA_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) {
      console.error("[store] save failed:", e.message);
    }
  }, 150);
}

function get() {
  if (!state) load();
  return state;
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const COLLECTIONS = [
  "goals", "tasks", "transactions", "accounts", "weights",
  "workouts", "ventures", "people", "journal"
];

function addItem(collection, item) {
  const s = get();
  if (!COLLECTIONS.includes(collection)) throw new Error("unknown collection: " + collection);
  const record = { id: newId(), createdAt: new Date().toISOString(), ...item };
  s[collection].push(record);
  save();
  return record;
}

function updateItem(collection, id, patch) {
  const s = get();
  if (!COLLECTIONS.includes(collection)) throw new Error("unknown collection: " + collection);
  const idx = s[collection].findIndex((r) => r.id === id);
  if (idx === -1) return null;
  s[collection][idx] = { ...s[collection][idx], ...patch, id };
  save();
  return s[collection][idx];
}

function deleteItem(collection, id) {
  const s = get();
  if (!COLLECTIONS.includes(collection)) throw new Error("unknown collection: " + collection);
  const before = s[collection].length;
  s[collection] = s[collection].filter((r) => r.id !== id);
  save();
  return s[collection].length < before;
}

module.exports = { load, save, get, addItem, updateItem, deleteItem, newId, COLLECTIONS };

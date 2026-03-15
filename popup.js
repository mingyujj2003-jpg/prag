// ─── State ───────────────────────────────────────────────────────────────────

let currentRules = [];
let editingIndex = -1;

// ─── Messaging ──────────────────────────────────────────────────────────────

function send(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, resolve);
  });
}

// ─── Init ───────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  await refreshStatus();
  await refreshRules();

  // Tab switching
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`${tab.dataset.tab}-panel`).classList.add("active");

      if (tab.dataset.tab === "log") refreshLog();
    });
  });

  // Attach/Detach toggle
  document.getElementById("toggleBtn").addEventListener("click", async () => {
    const { attached } = await send({ action: "getStatus" });
    if (attached) {
      await send({ action: "detach" });
    } else {
      await send({ action: "attach" });
    }
    await refreshStatus();
  });

  // Rule type switching
  document.getElementById("ruleType").addEventListener("change", (e) => {
    document.getElementById("staticGroup").style.display =
      e.target.value === "static" ? "block" : "none";
    document.getElementById("transformGroup").style.display =
      e.target.value === "transform" ? "block" : "none";
    document.getElementById("mergeGroup").style.display =
      e.target.value === "merge" ? "block" : "none";
  });

  // Save rule
  document.getElementById("saveRuleBtn").addEventListener("click", saveRule);

  // Clear log
  document.getElementById("clearLogBtn").addEventListener("click", async () => {
    await send({ action: "clearLog" });
    refreshLog();
  });
});

// ─── Status ─────────────────────────────────────────────────────────────────

async function refreshStatus() {
  const { attached } = await send({ action: "getStatus" });
  const dot = document.getElementById("statusDot");
  const text = document.getElementById("statusText");
  const btn = document.getElementById("toggleBtn");

  if (attached) {
    dot.classList.add("connected");
    text.textContent = "Intercepting";
    btn.textContent = "Detach";
    btn.classList.add("danger");
    btn.classList.remove("primary");
  } else {
    dot.classList.remove("connected");
    text.textContent = "Disconnected";
    btn.textContent = "Attach";
    btn.classList.add("primary");
    btn.classList.remove("danger");
  }
}

// ─── Rules ──────────────────────────────────────────────────────────────────

async function refreshRules() {
  const { rules } = await send({ action: "getRules" });
  currentRules = rules || [];
  renderRules();
}

function renderRules() {
  const container = document.getElementById("rulesList");

  if (currentRules.length === 0) {
    container.innerHTML = '<div class="empty">No rules yet. Add one to get started.</div>';
    return;
  }

  container.innerHTML = currentRules
    .map(
      (rule, i) => `
    <div class="rule">
      <div class="rule-header">
        <div>
          <span class="rule-name">${esc(rule.name)}</span>
          <span class="rule-type">${rule.type}</span>
        </div>
        <div class="rule-actions">
          <label class="toggle">
            <input type="checkbox" ${rule.enabled ? "checked" : ""} data-toggle="${i}">
            <span class="slider"></span>
          </label>
          <button data-edit="${i}">✏️</button>
          <button data-delete="${i}" class="danger">🗑️</button>
        </div>
      </div>
      <div class="rule-pattern">${esc(rule.urlPattern)}</div>
    </div>
  `
    )
    .join("");

  // Bind events
  container.querySelectorAll("[data-toggle]").forEach((el) => {
    el.addEventListener("change", async (e) => {
      const idx = parseInt(e.target.dataset.toggle);
      currentRules[idx].enabled = e.target.checked;
      await send({ action: "saveRules", rules: currentRules });
    });
  });

  container.querySelectorAll("[data-edit]").forEach((el) => {
    el.addEventListener("click", (e) => {
      const idx = parseInt(e.target.dataset.edit);
      editRule(idx);
    });
  });

  container.querySelectorAll("[data-delete]").forEach((el) => {
    el.addEventListener("click", async (e) => {
      const idx = parseInt(e.target.dataset.delete);
      currentRules.splice(idx, 1);
      await send({ action: "saveRules", rules: currentRules });
      renderRules();
    });
  });
}

function editRule(idx) {
  const rule = currentRules[idx];
  editingIndex = idx;

  document.getElementById("ruleName").value = rule.name;
  document.getElementById("ruleUrl").value = rule.urlPattern;
  document.getElementById("ruleType").value = rule.type;
  document.getElementById("ruleType").dispatchEvent(new Event("change"));

  document.getElementById("staticBody").value = rule.staticBody || "";
  document.getElementById("transformCode").value = rule.transformCode || "";
  document.getElementById("mergeBody").value = rule.mergeBody || "";

  document.getElementById("saveRuleBtn").textContent = "Update Rule";

  // Switch to add tab
  document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
  document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
  document.querySelector('[data-tab="add"]').classList.add("active");
  document.getElementById("add-panel").classList.add("active");
}

async function saveRule() {
  const name = document.getElementById("ruleName").value.trim();
  const urlPattern = document.getElementById("ruleUrl").value.trim();
  const type = document.getElementById("ruleType").value;

  if (!name || !urlPattern) {
    alert("Name and URL pattern are required");
    return;
  }

  const rule = {
    name,
    urlPattern,
    type,
    enabled: true,
    staticBody: document.getElementById("staticBody").value,
    transformCode: document.getElementById("transformCode").value,
    mergeBody: document.getElementById("mergeBody").value,
  };

  if (editingIndex >= 0) {
    currentRules[editingIndex] = rule;
    editingIndex = -1;
    document.getElementById("saveRuleBtn").textContent = "Save Rule";
  } else {
    currentRules.push(rule);
  }

  await send({ action: "saveRules", rules: currentRules });

  // Clear form
  document.getElementById("ruleName").value = "";
  document.getElementById("ruleUrl").value = "";
  document.getElementById("staticBody").value = "";
  document.getElementById("transformCode").value = "";
  document.getElementById("mergeBody").value = "";

  // Switch to rules tab
  document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
  document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
  document.querySelector('[data-tab="rules"]').classList.add("active");
  document.getElementById("rules-panel").classList.add("active");

  renderRules();
}

// ─── Log ────────────────────────────────────────────────────────────────────

async function refreshLog() {
  const { log } = await send({ action: "getLog" });
  const container = document.getElementById("logList");

  if (!log || log.length === 0) {
    container.innerHTML = '<div class="empty">No interceptions yet.</div>';
    return;
  }

  container.innerHTML = log
    .map(
      (entry) => `
    <div class="log-entry">
      <div class="log-time">${new Date(entry.timestamp).toLocaleTimeString()}</div>
      <div class="log-url">${esc(entry.url)}</div>
      <div class="log-rule">→ ${esc(entry.ruleName)}</div>
    </div>
  `
    )
    .join("");
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function esc(str) {
  const d = document.createElement("div");
  d.textContent = str;
  return d.innerHTML;
}

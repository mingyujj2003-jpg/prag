// HTTP Interceptor - Background Service Worker
// Uses Chrome DevTools Protocol (CDP) via chrome.debugger to intercept
// and modify HTTP response bodies.

const DEBUGGER_VERSION = "1.3";

// Track attached tabs and their state
const attachedTabs = new Map(); // tabId -> { rules: [], enabled: boolean }

// ─── Rule Storage ───────────────────────────────────────────────────────────

async function loadRules() {
  const { rules = [] } = await chrome.storage.local.get("rules");
  return rules;
}

async function saveRules(rules) {
  await chrome.storage.local.set({ rules });
}

// ─── URL Pattern Matching ───────────────────────────────────────────────────

function matchesPattern(url, pattern) {
  // Support glob-style patterns: * matches anything
  // Convert to regex
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  const regex = new RegExp(`^${escaped}$`, "i");
  return regex.test(url);
}

function findMatchingRule(url, rules) {
  return rules.find((rule) => rule.enabled && matchesPattern(url, rule.urlPattern));
}

// ─── Response Transformation ────────────────────────────────────────────────

function applyTransform(body, rule) {
  try {
    if (rule.type === "static") {
      // Replace entire response with static JSON
      return rule.staticBody;
    }

    if (rule.type === "transform") {
      // Apply JS transform function
      // The transform receives parsed body and returns modified body
      const fn = new Function("body", "url", rule.transformCode);
      const parsed = JSON.parse(body);
      const result = fn(parsed);
      return JSON.stringify(result);
    }

    if (rule.type === "merge") {
      // Deep merge override fields into response
      const parsed = JSON.parse(body);
      const overrides = JSON.parse(rule.mergeBody);
      const merged = deepMerge(parsed, overrides);
      return JSON.stringify(merged);
    }
  } catch (err) {
    console.error(`[HTTP Interceptor] Transform error for rule "${rule.name}":`, err);
  }
  return body; // Return original on error
}

function deepMerge(target, source) {
  const result = { ...target };
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === "object" &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === "object" &&
      !Array.isArray(target[key])
    ) {
      result[key] = deepMerge(target[key], source[key]);
    } else {
      result[key] = source[key];
    }
  }
  return result;
}

// ─── CDP Debugger Integration ───────────────────────────────────────────────

function sendCommand(tabId, method, params = {}) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand({ tabId }, method, params, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(result);
      }
    });
  });
}

async function attachToTab(tabId) {
  if (attachedTabs.has(tabId)) return;

  try {
    await new Promise((resolve, reject) => {
      chrome.debugger.attach({ tabId }, DEBUGGER_VERSION, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve();
        }
      });
    });

    const rules = await loadRules();
    const patterns = rules
      .filter((r) => r.enabled)
      .map((r) => ({
        urlPattern: r.urlPattern,
        requestStage: "Response",
      }));

    if (patterns.length === 0) {
      // Default: intercept everything, filter in handler
      patterns.push({ urlPattern: "*", requestStage: "Response" });
    }

    await sendCommand(tabId, "Fetch.enable", { patterns });

    attachedTabs.set(tabId, { enabled: true });
    console.log(`[HTTP Interceptor] Attached to tab ${tabId}`);
    updateBadge(tabId, true);
  } catch (err) {
    console.error(`[HTTP Interceptor] Failed to attach to tab ${tabId}:`, err);
  }
}

async function detachFromTab(tabId) {
  if (!attachedTabs.has(tabId)) return;

  try {
    await new Promise((resolve) => {
      chrome.debugger.detach({ tabId }, () => {
        if (chrome.runtime.lastError) {
          console.warn(chrome.runtime.lastError.message);
        }
        resolve();
      });
    });
  } catch (err) {
    // Tab might already be closed
  }

  attachedTabs.delete(tabId);
  updateBadge(tabId, false);
  console.log(`[HTTP Interceptor] Detached from tab ${tabId}`);
}

// ─── Event Handlers ─────────────────────────────────────────────────────────

chrome.debugger.onEvent.addListener(async (source, method, params) => {
  if (method !== "Fetch.requestPaused") return;

  const tabId = source.tabId;
  const { requestId, request, responseStatusCode, responseHeaders } = params;

  try {
    const rules = await loadRules();
    const rule = findMatchingRule(request.url, rules);

    if (!rule) {
      // No matching rule — continue without modification
      await sendCommand(tabId, "Fetch.continueResponse", { requestId });
      return;
    }

    console.log(
      `[HTTP Interceptor] Intercepted: ${request.url} → rule "${rule.name}"`
    );

    // Get original response body
    const { body, base64Encoded } = await sendCommand(
      tabId,
      "Fetch.getResponseBody",
      { requestId }
    );

    let originalBody = base64Encoded ? atob(body) : body;

    // Apply transformation
    let modifiedBody = applyTransform(originalBody, rule);

    // Log the modification
    logInterception(tabId, request.url, rule.name, originalBody, modifiedBody);

    // Fulfill with modified response
    await sendCommand(tabId, "Fetch.fulfillRequest", {
      requestId,
      responseCode: responseStatusCode || 200,
      responseHeaders: responseHeaders || [],
      body: btoa(unescape(encodeURIComponent(modifiedBody))),
    });
  } catch (err) {
    console.error(`[HTTP Interceptor] Error handling request:`, err);
    // Try to continue the request unmodified
    try {
      await sendCommand(tabId, "Fetch.continueResponse", { requestId });
    } catch (e) {
      // Request may have timed out
    }
  }
});

// Clean up when tabs close
chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabs.delete(tabId);
});

// Clean up when debugger detaches (user clicked the banner, etc.)
chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId) {
    attachedTabs.delete(source.tabId);
    updateBadge(source.tabId, false);
    console.log(
      `[HTTP Interceptor] Debugger detached from tab ${source.tabId}: ${reason}`
    );
  }
});

// ─── Interception Log ───────────────────────────────────────────────────────

const interceptLog = [];
const MAX_LOG_ENTRIES = 100;

function logInterception(tabId, url, ruleName, original, modified) {
  interceptLog.unshift({
    timestamp: Date.now(),
    tabId,
    url,
    ruleName,
    originalLength: original.length,
    modifiedLength: modified.length,
    originalPreview: original.substring(0, 200),
    modifiedPreview: modified.substring(0, 200),
  });
  if (interceptLog.length > MAX_LOG_ENTRIES) {
    interceptLog.length = MAX_LOG_ENTRIES;
  }
}

// ─── Badge ──────────────────────────────────────────────────────────────────

function updateBadge(tabId, active) {
  chrome.action.setBadgeText({
    text: active ? "ON" : "",
    tabId,
  });
  chrome.action.setBadgeBackgroundColor({
    color: active ? "#4CAF50" : "#999",
    tabId,
  });
}

// ─── Message Handler (popup <-> background) ─────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      switch (msg.action) {
        case "getRules": {
          const rules = await loadRules();
          sendResponse({ rules });
          break;
        }
        case "saveRules": {
          await saveRules(msg.rules);
          // Re-attach with updated patterns on all attached tabs
          for (const tabId of attachedTabs.keys()) {
            await sendCommand(tabId, "Fetch.disable");
            const patterns = msg.rules
              .filter((r) => r.enabled)
              .map((r) => ({
                urlPattern: r.urlPattern,
                requestStage: "Response",
              }));
            if (patterns.length === 0) {
              patterns.push({ urlPattern: "*", requestStage: "Response" });
            }
            await sendCommand(tabId, "Fetch.enable", { patterns });
          }
          sendResponse({ ok: true });
          break;
        }
        case "attach": {
          const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          if (tab) {
            await attachToTab(tab.id);
            sendResponse({ ok: true, tabId: tab.id });
          } else {
            sendResponse({ error: "No active tab" });
          }
          break;
        }
        case "detach": {
          const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          if (tab) {
            await detachFromTab(tab.id);
            sendResponse({ ok: true });
          }
          break;
        }
        case "getStatus": {
          const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });
          const attached = tab ? attachedTabs.has(tab.id) : false;
          sendResponse({ attached, tabId: tab?.id });
          break;
        }
        case "getLog": {
          sendResponse({ log: interceptLog });
          break;
        }
        case "clearLog": {
          interceptLog.length = 0;
          sendResponse({ ok: true });
          break;
        }
        default:
          sendResponse({ error: "Unknown action" });
      }
    } catch (err) {
      sendResponse({ error: err.message });
    }
  })();
  return true; // Keep message channel open for async response
});

console.log("[HTTP Interceptor] Service worker loaded");

// Direct CDP test — connects to Chrome's debugging port,
// intercepts responses from our test API, and modifies them.
// No extension needed — tests the core interception logic.

const http = require("http");
const WebSocket = require("ws");

const CHROME_DEBUG_PORT = 9222;
const TEST_SERVER = "http://localhost:9111";

function httpGet(path) {
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: "127.0.0.1",
      port: CHROME_DEBUG_PORT,
      path,
      method: "GET",
    };
    const req = http.request(opts, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch(e) { resolve(data); }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

async function getDebugTargets() {
  return httpGet("/json");
}

async function createNewTarget() {
  return httpGet(`/json/new?${encodeURIComponent(TEST_SERVER)}`);
}

function cdpConnect(wsUrl) {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();

    ws.on("open", () => {
      const session = {
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const msgId = ++id;
            pending.set(msgId, { resolve: res, reject: rej });
            ws.send(JSON.stringify({ id: msgId, method, params }));
          });
        },
        on(callback) {
          ws.on("message", (raw) => {
            const msg = JSON.parse(raw);
            if (!msg.id) callback(msg);
          });
        },
        close() {
          ws.close();
        },
      };
      resolve(session);
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      }
    });
  });
}

async function main() {
  console.log("═══════════════════════════════════════════════");
  console.log("  HTTP Interceptor — Direct CDP Test");
  console.log("═══════════════════════════════════════════════\n");

  // 1. Connect to Chrome
  console.log("[1] Connecting to Chrome on debug port", CHROME_DEBUG_PORT, "...");
  let targets;
  try {
    targets = await getDebugTargets();
  } catch (err) {
    console.error(
      "❌ Cannot connect to Chrome. Launch Chrome with:\n" +
      '   /Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --remote-debugging-port=9222 --no-first-run --no-default-browser-check\n'
    );
    process.exit(1);
  }
  console.log(`   Found ${targets.length} existing target(s)`);

  // 2. Find a page target
  console.log("[2] Finding page target...");
  let target = targets.find(t => t.type === "page" && t.webSocketDebuggerUrl);
  if (!target) {
    // Create one and re-fetch
    await httpGet(`/json/new?about:blank`);
    await new Promise(r => setTimeout(r, 1000));
    const t2 = await getDebugTargets();
    target = t2.find(t => t.type === "page" && t.webSocketDebuggerUrl);
  }
  if (!target) {
    console.error("❌ No page target with WebSocket URL found");
    process.exit(1);
  }
  console.log(`   Target: ${target.id} (${target.url})`);

  // 3. Connect via WebSocket
  console.log("[3] Connecting CDP WebSocket...");
  const cdp = cdpConnect(target.webSocketDebuggerUrl);
  const session = await cdp;
  console.log("   ✅ Connected\n");

  // 4. Enable Fetch interception for our API
  console.log("[4] Enabling Fetch interception for */api2/*...");
  await session.send("Fetch.enable", {
    patterns: [
      {
        urlPattern: "*api2*",
        requestStage: "Response",
      },
    ],
  });
  console.log("   ✅ Fetch interception enabled\n");

  // 5. Set up interception handler
  let intercepted = false;
  session.on(async (event) => {
    if (event.method !== "Fetch.requestPaused") return;

    const { requestId, request, responseStatusCode, responseHeaders } = event.params;
    console.log("[5] 🎯 INTERCEPTED:", request.url);
    console.log("    Status:", responseStatusCode);

    // Get original body
    const { body, base64Encoded } = await session.send("Fetch.getResponseBody", {
      requestId,
    });

    const originalBody = base64Encoded ? Buffer.from(body, "base64").toString() : body;
    console.log("    Original body:", originalBody);

    // Modify the response
    const parsed = JSON.parse(originalBody);
    parsed.source = "INTERCEPTED-BY-CDP";
    parsed.data.secret = "MODIFIED-VALUE";
    parsed.data.injected = true;
    const modifiedBody = JSON.stringify(parsed);

    console.log("    Modified body:", modifiedBody);

    // Fulfill with modified response
    await session.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: responseStatusCode,
      responseHeaders: responseHeaders || [],
      body: Buffer.from(modifiedBody).toString("base64"),
    });

    console.log("    ✅ Response modified and sent to browser\n");
    intercepted = true;

    // 6. Verify — read the page content
    setTimeout(async () => {
      console.log("[6] Verifying page received modified response...");
      const result = await session.send("Runtime.evaluate", {
        expression: "document.getElementById('result').textContent",
      });
      console.log("    Page shows:", result.result.value);

      const pageData = JSON.parse(result.result.value);
      if (pageData.source === "INTERCEPTED-BY-CDP" && pageData.data.injected === true) {
        console.log("\n═══════════════════════════════════════════════");
        console.log("  ✅ SUCCESS — Response was intercepted and modified!");
        console.log("═══════════════════════════════════════════════\n");
      } else {
        console.log("\n  ❌ FAIL — Page shows original response");
      }

      // Close tab
      await session.send("Page.close");
      session.close();
      process.exit(0);
    }, 1000);
  });

  // 7. Navigate to test page (triggers the API call)
  console.log("[*] Navigating to test page...\n");
  await session.send("Page.enable");
  await session.send("Page.navigate", { url: TEST_SERVER });

  // Timeout
  setTimeout(() => {
    if (!intercepted) {
      console.error("❌ Timeout — no interception occurred after 10s");
      session.close();
      process.exit(1);
    }
  }, 10000);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});

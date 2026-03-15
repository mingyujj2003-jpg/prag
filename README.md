# HTTP Interceptor

Chrome extension for intercepting and modifying HTTP responses. A lightweight, self-hosted alternative to Requestly for development and testing.

## Use Case

You have a webapp that calls API 1 and API 2. API 2 can't be easily modified/redeployed. This extension lets you intercept API 2 responses in the browser and replace/transform them on the fly.

## Features

- **Static Response** — Replace entire response body with custom JSON
- **Transform** — Write JS to modify the response programmatically
- **Deep Merge** — Merge override fields into the original response
- **URL Pattern Matching** — Glob-style patterns (`*` wildcards)
- **Interception Log** — See what's being intercepted in real-time
- **Per-Rule Toggle** — Enable/disable rules individually

## How It Works

Uses `chrome.debugger` API to access Chrome DevTools Protocol (CDP). Intercepts responses at the `Fetch` domain level, allowing full response body modification — something Chrome's `webRequest` API cannot do.

## Install

### Load Unpacked (Development)

1. Open `chrome://extensions`
2. Enable "Developer mode" (top right)
3. Click "Load unpacked"
4. Select this directory

### Suppress Debugger Banner

The `chrome.debugger` API normally shows a yellow "**\<Extension\> started debugging this browser**" banner at the top of every tab. This is a Chrome security feature — but for internal dev tooling it's just noise.

**Option 1: Use the launch script (easiest)**

```bash
./launch-chrome.sh
# Launches Chrome with banner suppressed + extension auto-loaded
# Add --debug for remote debugging port (9222)
```

**Option 2: Manual flag**

```bash
# macOS
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --silent-debugger-extension-api

# With extension auto-loaded
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --silent-debugger-extension-api \
  --load-extension=/path/to/http-interceptor \
  --disable-extensions-except=/path/to/http-interceptor
```

**Option 3: Shell alias**

Add to `~/.zshrc` or `~/.bashrc`:

```bash
alias chrome-dev='/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --silent-debugger-extension-api'
```

**Note:** `--silent-debugger-extension-api` requires launching Chrome from the command line. If Chrome is already running, quit it first — the flag only takes effect on launch.

**Note:** This flag suppresses the banner for **all** extensions using `chrome.debugger`. It does not affect security in any other way — DevTools and CDP still function identically.

## Usage

1. Click the extension icon in the toolbar
2. Click **Attach** to connect to the current tab
3. Go to the **+ Add Rule** tab
4. Configure:
   - **Name**: Human-readable label
   - **URL Pattern**: Glob pattern to match (e.g. `https://api2.example.com/v1/*`)
   - **Type**: Static, Transform, or Merge
   - **Body/Code**: The replacement content or transform function
5. Save and reload your webapp

### Rule Types

**Static** — Replaces the entire response:
```json
{"status": "ok", "data": {"overridden": true}}
```

**Transform** — JS function that receives parsed body, returns modified:
```js
body.data.someField = "new_value";
body.data.items = body.data.items.filter(i => i.active);
return body;
```

**Merge** — Deep merges overrides into the original response:
```json
{"data": {"someField": "overridden"}}
```

## Architecture

```
manifest.json      → Extension config (Manifest V3)
background.js      → Service worker: CDP debugger, interception engine
popup.html/js      → UI for rule management
icons/             → Extension icons
```

## Limitations

- `chrome.debugger` shows a yellow banner unless Chrome is launched with `--silent-debugger-extension-api`
- Service workers can go idle in MV3 — may need re-attachment after long idle
- Only works on tabs you explicitly attach to
- Cannot intercept requests made before attachment

## License

MIT

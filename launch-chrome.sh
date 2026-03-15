#!/bin/bash
# Launch Chrome with debugger banner suppressed + extension auto-loaded
# Usage: ./launch-chrome.sh [--debug]

EXTENSION_DIR="$(cd "$(dirname "$0")" && pwd)"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

ARGS=(
  --silent-debugger-extension-api
  --load-extension="$EXTENSION_DIR"
  --disable-extensions-except="$EXTENSION_DIR"
)

# Optional: enable remote debugging port
if [[ "$1" == "--debug" ]]; then
  ARGS+=(--remote-debugging-port=9222)
  echo "Remote debugging enabled on port 9222"
fi

echo "Launching Chrome with HTTP Interceptor..."
echo "  Extension: $EXTENSION_DIR"
echo "  Debugger banner: suppressed"
echo ""

exec "$CHROME" "${ARGS[@]}"

// Simple test server: serves a test page + fake API endpoints
const http = require("http");

const PORT = 9111;

const testPage = `<!DOCTYPE html>
<html>
<body>
<h1>HTTP Interceptor Test</h1>
<pre id="result">Loading...</pre>
<script>
async function testAPI() {
  const res = await fetch('http://localhost:${PORT}/api2/data');
  const data = await res.json();
  document.getElementById('result').textContent = JSON.stringify(data, null, 2);
}
testAPI();
</script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(testPage);
  } else if (req.url === "/api2/data") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      status: "ok",
      source: "original-server",
      data: {
        items: [1, 2, 3],
        secret: "this-should-be-intercepted",
        timestamp: Date.now()
      }
    }));
  } else {
    res.writeHead(404);
    res.end("Not found");
  }
});

server.listen(PORT, () => {
  console.log(`Test server running on http://localhost:${PORT}`);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/server");
const http = require("node:http");

test("health endpoint reports VELTRIX", async () => {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.app, "VELTRIX");
  server.close();
});

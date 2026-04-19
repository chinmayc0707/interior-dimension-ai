const { createServer } = require("../server");

const port = 3999;
const server = createServer();

server.listen(port, "127.0.0.1", async () => {
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    const health = await fetch(`${baseUrl}/health`);
    assert(health.ok, "health endpoint failed");

    const analyze = await fetch(`${baseUrl}/api/analyze`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        roomType: "Living room",
        unitSystem: "imperial",
        notes: "Need a quick material plan.",
        imageMeta: {
          width: 1000,
          height: 700
        },
        reference: {
          label: "wall",
          length: "10",
          pixelSpan: "250"
        }
      })
    });
    assert(analyze.ok, "analysis endpoint failed");
    const payload = await analyze.json();
    assert(payload.measurements.length > 0, "analysis returned no measurements");
    console.log("Smoke test passed");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

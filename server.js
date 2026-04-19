const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const DEFAULT_MODEL = "gemini-2.5-flash";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml"
};

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const requestUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);

      if (req.method === "GET" && requestUrl.pathname === "/health") {
        return sendJson(res, 200, {
          ok: true,
          service: "interior-dimension-ai",
          aiConfigured: Boolean(process.env.GEMINI_API_KEY)
        });
      }

      if (req.method === "GET" && requestUrl.pathname === "/api/config") {
        return sendJson(res, 200, {
          aiConfigured: Boolean(process.env.GEMINI_API_KEY),
          model: process.env.GEMINI_MODEL || DEFAULT_MODEL
        });
      }

      if (req.method === "POST" && requestUrl.pathname === "/api/analyze") {
        const body = await readJson(req);
        const result = await analyzeInterior(body);
        return sendJson(res, 200, result);
      }

      if (req.method === "GET" || req.method === "HEAD") {
        return serveStatic(requestUrl.pathname, res, req.method === "HEAD");
      }

      return sendJson(res, 405, { error: "Method not allowed" });
    } catch (error) {
      const status = error.statusCode || 500;
      return sendJson(res, status, {
        error: status === 500 ? "Something went wrong while measuring the space." : error.message
      });
    }
  });
}

async function analyzeInterior(input) {
  validateAnalyzeInput(input);

  if (!process.env.GEMINI_API_KEY) {
    return buildFallbackAnalysis(input, "Add GEMINI_API_KEY to enable Gemini image understanding.");
  }

  try {
    return await analyzeWithGemini(input);
  } catch (error) {
    const fallback = buildFallbackAnalysis(input, "Gemini could not finish this request, so local scale math was used.");
    fallback.aiError = error.message;
    return fallback;
  }
}

async function analyzeWithGemini(input) {
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const prompt = buildGeminiPrompt(input);
  const parts = [{ text: prompt }];

  if (input.image && input.image.base64 && input.image.mimeType) {
    parts.unshift({
      inline_data: {
        mime_type: input.image.mimeType,
        data: stripDataUrl(input.image.base64)
      }
    });
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": process.env.GEMINI_API_KEY
    },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1600,
        responseMimeType: "application/json"
      }
    })
  });

  const raw = await response.text();

  if (!response.ok) {
    throw new Error(`Gemini API returned ${response.status}: ${raw.slice(0, 220)}`);
  }

  const data = JSON.parse(raw);
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("\n").trim();

  if (!text) {
    throw new Error("Gemini returned an empty analysis.");
  }

  const parsed = parseJsonPayload(text);
  return normalizeAnalysis(parsed, "gemini", model);
}

function buildGeminiPrompt(input) {
  const unit = unitLabel(input.unitSystem);
  const reference = input.reference || {};
  const meta = input.imageMeta || {};

  return [
    "You are an interior design measurement assistant. Estimate usable room and feature dimensions from a room photo or floor plan.",
    "Return JSON only. Do not include markdown.",
    "Use cautious ranges when exact dimensions cannot be known from the image.",
    "Do not claim construction-grade accuracy. Include a field note whenever physical verification is required.",
    "",
    `Room type: ${safeText(input.roomType) || "not specified"}`,
    `Target unit: ${unit}`,
    `Known reference label: ${safeText(reference.label) || "not provided"}`,
    `Known reference length: ${safeText(reference.length) || "not provided"} ${unit}`,
    `Reference pixel span: ${safeText(reference.pixelSpan) || "not provided"}`,
    `Image size: ${meta.width || "unknown"} x ${meta.height || "unknown"} pixels`,
    `Design notes: ${safeText(input.notes) || "not provided"}`,
    "",
    "Return this JSON shape:",
    JSON.stringify({
      summary: "one short practical summary",
      confidence: "low | medium | high",
      measurements: [
        {
          label: "wall A",
          estimate: "10.2 to 10.8",
          unit,
          confidence: "medium",
          method: "scaled from reference span"
        }
      ],
      scaleAssumptions: ["short scale assumption"],
      materialTakeoff: ["paint area, flooring area, or furniture clearance estimate"],
      layoutNotes: ["dimension based design note"],
      verificationSteps: ["field measurement to confirm"],
      warnings: ["measurement limitation"]
    })
  ].join("\n");
}

function buildFallbackAnalysis(input, notice) {
  const unit = unitLabel(input.unitSystem);
  const reference = input.reference || {};
  const meta = input.imageMeta || {};
  const refLength = Number(reference.length);
  const refPixels = Number(reference.pixelSpan);
  const imageWidth = Number(meta.width);
  const imageHeight = Number(meta.height);
  const hasScale = Number.isFinite(refLength) && refLength > 0 && Number.isFinite(refPixels) && refPixels > 0;
  const measurements = [];
  const assumptions = [];

  if (hasScale && Number.isFinite(imageWidth) && Number.isFinite(imageHeight)) {
    const unitsPerPixel = refLength / refPixels;
    const visibleWidth = round(imageWidth * unitsPerPixel);
    const visibleHeight = round(imageHeight * unitsPerPixel);
    const area = round(visibleWidth * visibleHeight);

    measurements.push(
      {
        label: "Visible image width",
        estimate: `${visibleWidth}`,
        unit,
        confidence: "low",
        method: "local scale from marked reference"
      },
      {
        label: "Visible image height",
        estimate: `${visibleHeight}`,
        unit,
        confidence: "low",
        method: "local scale from marked reference"
      },
      {
        label: "Visible surface area",
        estimate: `${area}`,
        unit: `${unit}2`,
        confidence: "low",
        method: "rectangular bounding estimate"
      }
    );
    assumptions.push(`Scale set from ${reference.label || "reference"} at ${refLength} ${unit}.`);
  } else {
    measurements.push(
      {
        label: "Reference scale",
        estimate: "needed",
        unit,
        confidence: "low",
        method: "mark two points and enter a known length"
      },
      {
        label: "Room envelope",
        estimate: "pending",
        unit,
        confidence: "low",
        method: "image understanding is available after GEMINI_API_KEY is set"
      }
    );
    assumptions.push("No reliable scale was supplied, so the local estimator avoided exact dimensions.");
  }

  const takeoffArea = measurements.find((item) => item.label === "Visible surface area");

  return normalizeAnalysis(
    {
      summary: hasScale
        ? "A provisional scale was created from the marked reference. Confirm every dimension on site before ordering materials."
        : "Upload a room photo or plan, mark a known reference, and set GEMINI_API_KEY for AI image understanding.",
      confidence: hasScale ? "low" : "low",
      measurements,
      scaleAssumptions: assumptions,
      materialTakeoff: takeoffArea
        ? [`Flooring allowance starts around ${takeoffArea.estimate} ${takeoffArea.unit}; add waste after confirming the true room shape.`]
        : ["Material quantities need a measured scale or Gemini analysis."],
      layoutNotes: [
        "Keep 2.5 to 3 ft of main walking clearance where possible.",
        "Confirm door swings, window heights, outlet positions, and built-in depth before final layouts."
      ],
      verificationSteps: [
        "Measure the longest wall with a tape or laser.",
        "Confirm ceiling height and opening widths.",
        "Re-run the estimate with at least one known reference in the image."
      ],
      warnings: [notice]
    },
    "local-estimator",
    "none"
  );
}

function normalizeAnalysis(payload, source, model) {
  return {
    source,
    model,
    summary: String(payload.summary || "Measurement estimate ready."),
    confidence: String(payload.confidence || "low"),
    measurements: Array.isArray(payload.measurements) ? payload.measurements.map(normalizeMeasurement) : [],
    scaleAssumptions: stringList(payload.scaleAssumptions),
    materialTakeoff: stringList(payload.materialTakeoff),
    layoutNotes: stringList(payload.layoutNotes),
    verificationSteps: stringList(payload.verificationSteps),
    warnings: stringList(payload.warnings)
  };
}

function normalizeMeasurement(item) {
  return {
    label: String(item.label || "Measurement"),
    estimate: String(item.estimate || item.value || "pending"),
    unit: String(item.unit || ""),
    confidence: String(item.confidence || "low"),
    method: String(item.method || "estimated")
  };
}

function validateAnalyzeInput(input) {
  if (!input || typeof input !== "object") {
    const error = new Error("Request body must be a JSON object.");
    error.statusCode = 400;
    throw error;
  }

  const image = input.image || {};
  if (image.base64 && stripDataUrl(image.base64).length > MAX_BODY_BYTES) {
    const error = new Error("Image is too large. Use an image under 12 MB.");
    error.statusCode = 413;
    throw error;
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        const error = new Error("Request is too large.");
        error.statusCode = 413;
        req.destroy(error);
        return;
      }
      body += chunk;
    });

    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        error.statusCode = 400;
        error.message = "Request body must be valid JSON.";
        reject(error);
      }
    });

    req.on("error", reject);
  });
}

function serveStatic(urlPath, res, headOnly) {
  const requestedPath = decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath);
  const normalized = path.normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, normalized);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    return sendJson(res, 403, { error: "Forbidden" });
  }

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      return sendJson(res, 404, { error: "Not found" });
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600"
    });

    if (headOnly) {
      res.end();
      return;
    }

    fs.createReadStream(filePath).pipe(res);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function parseJsonPayload(text) {
  const trimmed = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  return JSON.parse(trimmed);
}

function stripDataUrl(value) {
  return String(value).replace(/^data:[^;]+;base64,/, "");
}

function stringList(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item) => String(item)).filter(Boolean);
}

function unitLabel(unitSystem) {
  return unitSystem === "metric" ? "m" : "ft";
}

function safeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 700);
}

function round(value) {
  return Math.round(value * 100) / 100;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, "0.0.0.0", () => {
    console.log(`Interior Dimension AI running on http://localhost:${port}`);
  });
}

module.exports = {
  createServer,
  buildFallbackAnalysis,
  parseJsonPayload
};

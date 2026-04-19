const state = {
  image: null,
  imageMeta: null,
  referencePoints: [],
  lastAnalysis: null
};

const canvas = document.querySelector("#preview-canvas");
const ctx = canvas.getContext("2d");
const emptyState = document.querySelector("#empty-state");
const readout = document.querySelector("#measurement-readout");
const form = document.querySelector("#measure-form");
const imageInput = document.querySelector("#image-input");
const sampleButton = document.querySelector("#sample-button");
const downloadButton = document.querySelector("#download-button");
const results = document.querySelector("#results");
const apiStatus = document.querySelector("#api-status");

const fields = {
  roomType: document.querySelector("#room-type"),
  referenceLength: document.querySelector("#reference-length"),
  unitSystem: document.querySelector("#unit-system"),
  referenceLabel: document.querySelector("#reference-label"),
  notes: document.querySelector("#notes")
};

init();

function init() {
  drawBlankCanvas();
  fetchConfig();

  imageInput.addEventListener("change", handleImageUpload);
  sampleButton.addEventListener("click", loadSamplePlan);
  canvas.addEventListener("click", handleCanvasClick);
  form.addEventListener("submit", handleSubmit);
  downloadButton.addEventListener("click", downloadCsv);
}

async function fetchConfig() {
  try {
    const response = await fetch("/api/config");
    const config = await response.json();
    apiStatus.textContent = config.aiConfigured ? `Gemini ready: ${config.model}` : "Local scale mode";
    apiStatus.classList.toggle("ready", config.aiConfigured);
    apiStatus.classList.toggle("local", !config.aiConfigured);
  } catch {
    apiStatus.textContent = "Config unavailable";
    apiStatus.classList.add("local");
  }
}

function handleImageUpload(event) {
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  const reader = new FileReader();
  reader.onload = () => loadImage(reader.result, file.type);
  reader.readAsDataURL(file);
}

function loadSamplePlan() {
  const sample = document.createElement("canvas");
  sample.width = 1100;
  sample.height = 760;
  const sampleCtx = sample.getContext("2d");

  sampleCtx.fillStyle = "#f9fbf8";
  sampleCtx.fillRect(0, 0, sample.width, sample.height);
  sampleCtx.strokeStyle = "#171916";
  sampleCtx.lineWidth = 18;
  sampleCtx.strokeRect(120, 90, 860, 540);
  sampleCtx.lineWidth = 8;
  sampleCtx.strokeStyle = "#087f70";
  sampleCtx.strokeRect(165, 135, 310, 190);
  sampleCtx.strokeRect(520, 135, 410, 190);
  sampleCtx.strokeRect(165, 365, 510, 220);
  sampleCtx.strokeStyle = "#c94f45";
  sampleCtx.beginPath();
  sampleCtx.moveTo(705, 630);
  sampleCtx.lineTo(820, 630);
  sampleCtx.stroke();
  sampleCtx.fillStyle = "#171916";
  sampleCtx.font = "700 38px Arial";
  sampleCtx.fillText("Sample plan", 120, 55);
  sampleCtx.font = "700 26px Arial";
  sampleCtx.fillText("10 ft reference wall", 685, 690);

  fields.referenceLength.value = "10";
  fields.referenceLabel.value = "reference wall";
  fields.notes.value = "Estimate room envelope, furniture clearances, paint area, and rug size.";
  loadImage(sample.toDataURL("image/png"), "image/png", [
    { x: 705, y: 630 },
    { x: 820, y: 630 }
  ]);
}

function loadImage(dataUrl, mimeType, presetPoints = []) {
  const img = new Image();
  img.onload = () => {
    state.image = {
      element: img,
      dataUrl,
      mimeType,
      base64: dataUrl.split(",")[1] || dataUrl
    };
    state.imageMeta = {
      width: img.naturalWidth,
      height: img.naturalHeight
    };
    state.referencePoints = presetPoints;
    emptyState.classList.add("hidden");
    resizeCanvasToStage();
    drawImage();
    updateReadout();
  };
  img.src = dataUrl;
}

function resizeCanvasToStage() {
  const bounds = canvas.getBoundingClientRect();
  const width = Math.max(360, Math.round(bounds.width));
  const height = Math.max(320, Math.round(bounds.height));
  canvas.width = width;
  canvas.height = height;
}

function drawBlankCanvas() {
  ctx.fillStyle = "#e8eee9";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

function drawImage() {
  if (!state.image) {
    drawBlankCanvas();
    return;
  }

  const fit = getImageFit();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#e8eee9";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(state.image.element, fit.x, fit.y, fit.width, fit.height);
  drawReferenceOverlay(fit);
}

function drawReferenceOverlay(fit) {
  if (!state.referencePoints.length) {
    return;
  }

  const points = state.referencePoints.map((point) => imageToCanvas(point, fit));

  ctx.fillStyle = "#dce85d";
  ctx.strokeStyle = "#171916";
  ctx.lineWidth = 3;

  for (const point of points) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (points.length === 2) {
    ctx.strokeStyle = "#dce85d";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    ctx.lineTo(points[1].x, points[1].y);
    ctx.stroke();
  }
}

function handleCanvasClick(event) {
  if (!state.image) {
    return;
  }

  const fit = getImageFit();
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;

  if (x < fit.x || y < fit.y || x > fit.x + fit.width || y > fit.y + fit.height) {
    return;
  }

  if (state.referencePoints.length === 2) {
    state.referencePoints = [];
  }

  state.referencePoints.push(canvasToImage({ x, y }, fit));
  drawImage();
  updateReadout();
}

async function handleSubmit(event) {
  event.preventDefault();

  results.innerHTML = '<div class="loading">Measuring the space</div>';
  downloadButton.disabled = true;

  const payload = {
    roomType: fields.roomType.value,
    unitSystem: fields.unitSystem.value,
    notes: fields.notes.value,
    image: state.image
      ? {
          base64: state.image.base64,
          mimeType: state.image.mimeType
        }
      : null,
    imageMeta: state.imageMeta,
    reference: {
      label: fields.referenceLabel.value,
      length: fields.referenceLength.value,
      pixelSpan: getReferencePixelSpan()
    }
  };

  try {
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Measurement failed");
    }

    state.lastAnalysis = data;
    renderResults(data);
    downloadButton.disabled = !data.measurements?.length;
  } catch (error) {
    results.innerHTML = `<p class="muted">${escapeHtml(error.message)}</p>`;
  }
}

function renderResults(data) {
  const measurements = data.measurements || [];
  results.innerHTML = `
    <div class="summary-box">
      <strong>${escapeHtml(data.source === "gemini" ? "AI estimate" : "Local estimate")}</strong>
      <span>${escapeHtml(data.summary)}</span>
    </div>
    ${renderMeasurementTable(measurements)}
    ${renderList("Scale assumptions", data.scaleAssumptions)}
    ${renderList("Material takeoff", data.materialTakeoff)}
    ${renderList("Layout notes", data.layoutNotes)}
    ${renderList("Field verification", data.verificationSteps)}
    ${renderList("Warnings", data.warnings)}
  `;
}

function renderMeasurementTable(measurements) {
  if (!measurements.length) {
    return '<p class="muted">No measurements returned.</p>';
  }

  const rows = measurements.map((item) => `
    <tr>
      <td>${escapeHtml(item.label)}</td>
      <td>${escapeHtml(item.estimate)} ${escapeHtml(item.unit)}</td>
      <td>${escapeHtml(item.confidence)}</td>
      <td>${escapeHtml(item.method)}</td>
    </tr>
  `).join("");

  return `
    <table class="metric-table">
      <thead>
        <tr>
          <th>Item</th>
          <th>Estimate</th>
          <th>Confidence</th>
          <th>Method</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function renderList(title, items = []) {
  if (!items.length) {
    return "";
  }

  return `
    <div>
      <h3 class="result-title">${escapeHtml(title)}</h3>
      <ul class="result-list">
        ${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
      </ul>
    </div>
  `;
}

function downloadCsv() {
  if (!state.lastAnalysis?.measurements?.length) {
    return;
  }

  const rows = [
    ["Item", "Estimate", "Unit", "Confidence", "Method"],
    ...state.lastAnalysis.measurements.map((item) => [
      item.label,
      item.estimate,
      item.unit,
      item.confidence,
      item.method
    ])
  ];
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "interior-dimensions.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function getImageFit() {
  const imageRatio = state.image.element.naturalWidth / state.image.element.naturalHeight;
  const canvasRatio = canvas.width / canvas.height;
  const width = imageRatio > canvasRatio ? canvas.width : canvas.height * imageRatio;
  const height = imageRatio > canvasRatio ? canvas.width / imageRatio : canvas.height;

  return {
    width,
    height,
    x: (canvas.width - width) / 2,
    y: (canvas.height - height) / 2
  };
}

function canvasToImage(point, fit) {
  return {
    x: ((point.x - fit.x) / fit.width) * state.image.element.naturalWidth,
    y: ((point.y - fit.y) / fit.height) * state.image.element.naturalHeight
  };
}

function imageToCanvas(point, fit) {
  return {
    x: fit.x + (point.x / state.image.element.naturalWidth) * fit.width,
    y: fit.y + (point.y / state.image.element.naturalHeight) * fit.height
  };
}

function getReferencePixelSpan() {
  if (state.referencePoints.length !== 2) {
    return "";
  }

  const [a, b] = state.referencePoints;
  return Math.hypot(a.x - b.x, a.y - b.y).toFixed(2);
}

function updateReadout() {
  const span = getReferencePixelSpan();
  readout.textContent = span ? `Reference span: ${span} px` : "Reference span: not marked";
}

function csvCell(value) {
  return `"${String(value || "").replace(/"/g, '""')}"`;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

window.addEventListener("resize", () => {
  if (!state.image) {
    return;
  }
  resizeCanvasToStage();
  drawImage();
});

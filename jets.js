import { combineRuntimeOutput, createAvmRuntime } from "./avm.js";

const colors = ["#4377d9", "#d87932", "#c94655", "#2d9b8f"];
const names = ["f", "f′", "f″", "f‴"];

const runBtn = document.getElementById("run");
const clearBtn = document.getElementById("clear");
const statusEl = document.getElementById("status");
const sourceEl = document.getElementById("source");
const targetEl = document.getElementById("target");
const minEl = document.getElementById("xmin");
const maxEl = document.getElementById("xmax");
const stepsEl = document.getElementById("steps");
const logYEl = document.getElementById("log-y");
const outputEl = document.getElementById("output");
const chartEl = document.getElementById("jet-chart");
const depthEl = document.getElementById("depth");
const legendEl = document.getElementById("legend");
const modeEl = document.getElementById("chart-mode");

let runtime = null;
let running = false;
let rerunPending = false;
let rerunForceSource = false;
let runtimePoisoned = false;
let evaluatedSource = "";
let depth = 1;
let sourceDirty = true;
let liveTimer = 0;
let outputBase = "";
let seriesText = "";
let chartSeries = null;
let lastValueText = "";

function setStatus(text) {
  statusEl.textContent = text;
}

function setReady(ready) {
  runBtn.disabled = !ready;
}

function isErr(text) {
  return /(^|\n)err:/.test(String(text || ""));
}

function resultErr(result) {
  return isErr(result?.value) || isErr(result?.stderr);
}

function trimmed(text) {
  return String(text || "").replace(/(?:\n)+$/, "");
}

function cleanScalar(value, fallback) {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function sourceLooksComplete(text) {
  let quote = false;
  let escape = false;
  const stack = [];
  const pairs = { "}": "{", "]": "[", ")": "(" };

  for (const ch of String(text || "")) {
    if (quote) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === "\"") {
        quote = false;
      }
      continue;
    }

    if (ch === "\"") {
      quote = true;
    } else if (ch === "{" || ch === "[" || ch === "(") {
      stack.push(ch);
    } else if (ch === "}" || ch === "]" || ch === ")") {
      if (stack.pop() !== pairs[ch]) return true;
    }
  }

  return !quote && stack.length === 0;
}

function stepCount() {
  const parsed = Number.parseInt(stepsEl.value, 10);
  if (!Number.isFinite(parsed)) return Number(stepsEl.defaultValue);
  return Math.max(2, Math.min(1000, parsed));
}

function domainExpr() {
  const lo = cleanScalar(minEl.value, minEl.defaultValue);
  const hi = cleanScalar(maxEl.value, maxEl.defaultValue);
  const n = stepCount();
  const lf = `((${lo})+0.0)`;
  const hf = `((${hi})+0.0)`;
  return `(${lf}+((${hf}-${lf})*(!${n})/${n - 1}.0))`;
}

function rationalPointExpr(index, count = stepCount()) {
  const lo = cleanScalar(minEl.value, minEl.defaultValue);
  const hi = cleanScalar(maxEl.value, maxEl.defaultValue);
  return `((${lo})+(((${hi})-(${lo}))*${index}/${count - 1}))`;
}

function targetExpr() {
  return cleanScalar(targetEl.value, "zzrv");
}

function derExpr(base, order) {
  if (order === 0) return base;
  return `(${Array.from({ length: order }, () => "der").join(" ")} ${base})`;
}

function sourceBlock(source) {
  return `[\n${source}\n]`;
}

function evalQ(code, poisonOnErr = true) {
  try {
    const result = runtime.evalAvmQ(code);
    if (poisonOnErr && resultErr(result)) runtimePoisoned = true;
    return result;
  } catch (error) {
    if (poisonOnErr) runtimePoisoned = true;
    throw error;
  }
}

async function resetRuntime() {
  setStatus("Resetting...");
  runtime = await createAvmRuntime();
  runtimePoisoned = false;
  evaluatedSource = "";
  sourceDirty = true;
}

function targetIsDefault() {
  const value = String(targetEl.value ?? "").trim();
  return !value || value === "zzrv";
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function targetIsVisibleInSource() {
  if (targetIsDefault()) return true;
  const value = targetExpr();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) return true;
  const pattern = new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(value)}(?=$|[^A-Za-z0-9_])`);
  return pattern.test(sourceEl.value);
}

function activeTargetExpr() {
  return targetIsVisibleInSource() ? targetExpr() : "zzrv";
}

function targetChartCode(expr = targetExpr()) {
  return [`zzjy:${expr}`, "zzjy"].join("\n");
}

function formalChartCode() {
  const d = depth;
  const rows = [`zzx:${domainExpr()}`];
  for (let i = 0; i <= d; i += 1) {
    rows.push(`zzs${i}:${derExpr("zzjy", i)} peval zzx`);
  }
  const series = d === 0 ? "zzs0" : `(${Array.from({ length: d + 1 }, (_, i) => `zzs${i}`).join(";")})`;
  rows.push(series);
  return rows.join("\n");
}

function sweepChartCode(start, end, freshTarget = false) {
  const d = depth;
  const n = stepCount();
  const rows = [freshTarget ? `zzjf:${sourceBlock(evaluatedSource)}` : "zzjf:zzjy"];

  const chartRows = [];
  for (let order = 0; order <= d; order += 1) {
    const cells = [];
    for (let i = start; i < end; i += 1) {
      const y = `(series zzjf[series[0;((${rationalPointExpr(i, n)}),1/1)]])`;
      cells.push(`(std ${derExpr(y, order)})`);
    }
    chartRows.push(cells.join(","));
  }

  rows.push(d === 0 ? chartRows[0] : `(${chartRows.join(";")})`);
  return rows.join("\n");
}

function directChartCode() {
  return "zzjy";
}

function clearChart() {
  chartSeries = null;
  const ctx = chartEl.getContext("2d");
  if (!ctx) return;
  const { width, height, dpr } = chartSize();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
}

function chartSize() {
  const rect = chartEl.getBoundingClientRect();
  const width = Math.max(320, Math.round(rect.width || chartEl.clientWidth || 900));
  const height = Math.max(260, Math.round(rect.height || chartEl.clientHeight || 420));
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (chartEl.width !== pixelWidth || chartEl.height !== pixelHeight) {
    chartEl.width = pixelWidth;
    chartEl.height = pixelHeight;
  }
  return { width, height, dpr };
}

function cssVar(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function chartDomain(maxLen) {
  const lo = Number(cleanScalar(minEl.value, minEl.defaultValue));
  const hi = Number(cleanScalar(maxEl.value, maxEl.defaultValue));
  if (Number.isFinite(lo) && Number.isFinite(hi) && lo !== hi) {
    return { min: lo, max: hi, label: true };
  }
  return { min: 0, max: Math.max(1, maxLen - 1), label: false };
}

function niceStep(span, count) {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return nice * mag;
}

function niceTicks(min, max, count = 5) {
  const span = max - min;
  const step = niceStep(span, count);
  const start = Math.ceil(min / step) * step;
  const ticks = [];
  for (let value = start, guard = 0; value <= max + step * 0.5 && guard < 16; value += step, guard += 1) {
    if (value >= min - step * 0.5) ticks.push(Math.abs(value) < step * 1e-8 ? 0 : value);
  }
  if (!ticks.length) ticks.push(min, max);
  return ticks;
}

function fmtTick(value) {
  if (!Number.isFinite(value)) return "";
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 10000 || abs < 0.001) return value.toExponential(1);
  if (abs >= 100) return value.toFixed(0);
  if (abs >= 10) return value.toFixed(1).replace(/\.0$/, "");
  return value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function chartStats(series) {
  let min = Infinity;
  let max = -Infinity;
  let maxLen = 0;
  for (const row of series) {
    maxLen = Math.max(maxLen, row.length);
    for (const value of row) {
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return { min, max, maxLen: Math.max(2, maxLen) };
}

function logTickValues(minExp, maxExp, includeMinor) {
  const ticks = [];
  const factors = includeMinor ? [1, 2, 5] : [1];
  for (let exp = Math.floor(minExp) - 1; exp <= Math.ceil(maxExp) + 1; exp += 1) {
    for (const factor of factors) ticks.push(factor * 10 ** exp);
  }
  return ticks;
}

function makeLinearAxis(stats, tickCount) {
  let minY = stats.min;
  let maxY = stats.max;

  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
    minY = 0;
    maxY = 1;
  }
  if (minY === maxY) {
    const pad = Math.max(1, Math.abs(minY) * 0.12);
    minY -= pad;
    maxY += pad;
  } else {
    const pad = (maxY - minY) * 0.08;
    minY -= pad;
    maxY += pad;
  }

  return {
    minY,
    maxY,
    zero: minY < 0 && maxY > 0 ? 0 : null,
    toPos: (value) => value,
    ticks: niceTicks(minY, maxY, tickCount).map((value) => ({ value, pos: value })),
  };
}

function makePositiveLogAxis(stats, tickCount) {
  let minValue = Math.max(Number.MIN_VALUE, stats.min);
  let maxValue = Math.max(minValue * 10, stats.max);
  let minY = Math.log10(minValue);
  let maxY = Math.log10(maxValue);

  if (minY === maxY) {
    minY -= 1;
    maxY += 1;
  } else {
    const pad = (maxY - minY) * 0.08;
    minY -= pad;
    maxY += pad;
  }

  const span = maxY - minY;
  let ticks = logTickValues(minY, maxY, span <= 3)
    .filter((value) => value > 0)
    .map((value) => ({ value, pos: Math.log10(value) }))
    .filter((tick) => tick.pos >= minY - 1e-9 && tick.pos <= maxY + 1e-9);
  if (ticks.length > tickCount * 2) ticks = ticks.filter((tick) => tick.value === 10 ** Math.round(Math.log10(tick.value)));
  if (!ticks.length) ticks = [{ value: minValue, pos: minY }, { value: maxValue, pos: maxY }];

  return {
    minY,
    maxY,
    zero: null,
    toPos: (value) => (value > 0 && Number.isFinite(value) ? Math.log10(value) : Number.NaN),
    ticks,
  };
}

function signedLogFactor(maxAbs) {
  if (!Number.isFinite(maxAbs) || maxAbs <= 0) return 1;
  return 10 ** Math.floor(Math.log10(maxAbs) - 2);
}

function makeSignedLogAxis(stats, tickCount) {
  const maxAbs = Math.max(Math.abs(stats.min), Math.abs(stats.max), 1);
  const lin = signedLogFactor(maxAbs);
  const tx = (value) => {
    if (!Number.isFinite(value)) return Number.NaN;
    if (value === 0) return 0;
    return Math.sign(value) * Math.log10(1 + Math.abs(value) / lin);
  };

  let minY = tx(stats.min);
  let maxY = tx(stats.max);
  if (!Number.isFinite(minY) || !Number.isFinite(maxY) || minY === maxY) {
    minY = -1;
    maxY = 1;
  } else {
    const pad = (maxY - minY) * 0.08;
    minY -= pad;
    maxY += pad;
  }

  const maxTickExp = Math.ceil(Math.log10(maxAbs));
  const minTickExp = Math.floor(Math.log10(lin));
  const values = [0];
  for (let exp = minTickExp; exp <= maxTickExp; exp += 1) {
    const v = 10 ** exp;
    values.push(-v, v);
  }

  const ticks = values
    .map((value) => ({ value, pos: tx(value) }))
    .filter((tick) => tick.pos >= minY - 1e-9 && tick.pos <= maxY + 1e-9)
    .sort((a, b) => a.pos - b.pos);

  return {
    minY,
    maxY,
    zero: 0,
    toPos: tx,
    ticks: ticks.length ? ticks : [{ value: stats.min, pos: minY }, { value: stats.max, pos: maxY }],
  };
}

function makeYAxis(series, logScale, tickCount) {
  const stats = chartStats(series);
  if (!logScale) return { ...makeLinearAxis(stats, tickCount), maxLen: stats.maxLen };
  if (stats.min > 0) return { ...makePositiveLogAxis(stats, tickCount), maxLen: stats.maxLen };
  return { ...makeSignedLogAxis(stats, tickCount), maxLen: stats.maxLen };
}

function finiteSegments(row, xScale, yScale, yAxis) {
  const segments = [];
  let segment = [];
  for (let i = 0; i < row.length; i += 1) {
    const pos = yAxis.toPos(row[i]);
    if (!Number.isFinite(pos)) {
      if (segment.length) segments.push(segment);
      segment = [];
      continue;
    }
    segment.push({ x: xScale(i), y: yScale(pos) });
  }
  if (segment.length) segments.push(segment);
  return segments;
}

function traceSmoothPath(ctx, points) {
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  if (points.length === 1) return;
  if (points.length === 2) {
    ctx.lineTo(points[1].x, points[1].y);
    return;
  }

  const tension = 0.55;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1.x + ((p2.x - p0.x) * tension) / 6;
    const c1y = p1.y + ((p2.y - p0.y) * tension) / 6;
    const c2x = p2.x - ((p3.x - p1.x) * tension) / 6;
    const c2y = p2.y - ((p3.y - p1.y) * tension) / 6;
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2.x, p2.y);
  }
}

function drawChart(series) {
  const ctx = chartEl.getContext("2d");
  if (!ctx) return;

  chartSeries = series;
  const logScale = !!logYEl?.checked;
  const { width, height, dpr } = chartSize();
  const bg = cssVar("--panel", "#ffffff");
  const fg = cssVar("--fg", "#222222");
  const muted = cssVar("--muted", "#666666");
  const border = cssVar("--border", "rgba(0,0,0,.2)");
  const panel = cssVar("--panel-strong", bg);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const padL = 68;
  const padR = 22;
  const padT = 22;
  const padB = 42;
  const x0 = padL;
  const y0 = padT;
  const x1 = width - padR;
  const y1 = height - padB;
  const plotW = Math.max(1, x1 - x0);
  const plotH = Math.max(1, y1 - y0);

  const yAxis = makeYAxis(series, logScale, height > 420 ? 6 : 4);
  const { minY, maxY, maxLen } = yAxis;
  const xDomain = chartDomain(maxLen);
  const yScale = (value) => y1 - ((value - minY) / (maxY - minY)) * plotH;
  const xScale = (index) => x0 + (index / (maxLen - 1)) * plotW;
  const xAt = (value) => x0 + ((value - xDomain.min) / (xDomain.max - xDomain.min)) * plotW;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, plotW, plotH);
  ctx.clip();
  ctx.fillStyle = panel;
  ctx.fillRect(x0, y0, plotW, plotH);
  ctx.restore();

  const crisp = (value) => Math.round(value) + 0.5;
  const yTicks = yAxis.ticks;
  const xTicks = niceTicks(xDomain.min, xDomain.max, width > 760 ? 7 : 4);

  ctx.save();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.72;
  for (const tick of yTicks) {
    const y = crisp(yScale(tick.pos));
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
  }
  if (xDomain.label) {
    for (const tick of xTicks) {
      const x = crisp(xAt(tick));
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
      ctx.stroke();
    }
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = fg;
  ctx.lineWidth = 1.25;
  ctx.globalAlpha = 0.76;
  const zeroPos = yAxis.zero === null ? Number.NaN : yAxis.toPos(yAxis.zero);
  const axisY = Number.isFinite(zeroPos) && zeroPos >= minY && zeroPos <= maxY ? yScale(zeroPos) : y1;
  const axisX = xDomain.min < 0 && xDomain.max > 0 ? xAt(0) : x0;
  ctx.beginPath();
  ctx.moveTo(x0, crisp(axisY));
  ctx.lineTo(x1, crisp(axisY));
  ctx.moveTo(crisp(axisX), y0);
  ctx.lineTo(crisp(axisX), y1);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = muted;
  ctx.font = "12px Iosevka Term, IBM Plex Mono, Consolas, monospace";
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  for (const tick of yTicks) {
    ctx.fillText(fmtTick(tick.value), x0 - 10, yScale(tick.pos));
  }
  if (xDomain.label) {
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const tick of xTicks) {
      const x = xAt(tick);
      if (x < x0 - 1 || x > x1 + 1) continue;
      ctx.fillText(fmtTick(tick), x, y1 + 12);
    }
  }
  ctx.restore();

  for (let s = 0; s < series.length; s += 1) {
    const row = series[s];
    if (!row.length) continue;
    const segments = finiteSegments(row, xScale, yScale, yAxis);
    const color = colors[s % colors.length];

    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, plotW, plotH);
    ctx.clip();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const points of segments) {
      traceSmoothPath(ctx, points);
      ctx.strokeStyle = bg;
      ctx.globalAlpha = 0.62;
      ctx.lineWidth = 5.5;
      ctx.stroke();

      traceSmoothPath(ctx, points);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.98;
      ctx.lineWidth = 2.35;
      ctx.stroke();
    }
    ctx.restore();
  }
}

function setOutput(text) {
  outputEl.textContent = text || "";
}

function redrawChart() {
  if (chartSeries) drawChart(chartSeries);
}

function refreshOutput(note = "") {
  const parts = [];
  if (outputBase) parts.push(outputBase);
  if (seriesText) parts.push(seriesText);
  if (note) parts.push(note);
  setOutput(parts.join("\n"));
}

function setChartNote(text) {
  refreshOutput(text);
}

function appendOutput(text) {
  if (!text) return;
  outputEl.textContent = outputEl.textContent
    ? `${outputEl.textContent}\n${text}`
    : text;
}

function updateDepthButtons() {
  depthEl.querySelectorAll("button[data-depth]").forEach((button) => {
    const active = Number(button.dataset.depth) === depth;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function updateLegend(mode = "formal") {
  const count = mode === "direct" ? 1 : depth + 1;
  legendEl.replaceChildren();
  for (let i = 0; i < count; i += 1) {
    const item = document.createElement("span");
    item.className = "jet-legend-item";

    const swatch = document.createElement("span");
    swatch.className = "jet-swatch";
    swatch.style.backgroundColor = colors[i % colors.length];

    const label = document.createElement("span");
    label.textContent = mode === "direct" ? "y" : names[i];

    item.append(swatch, label);
    legendEl.appendChild(item);
  }
}

function updateMode(mode = "formal") {
  if (!modeEl) return;
  modeEl.textContent = mode === "direct" ? "values" : mode === "formal" ? "series" : mode;
}

function isCallableQ(q) {
  if (!q) return false;
  const tq = runtime.q.type(q);
  return tq === 2 || tq === 4 || tq === 11 || tq === 12;
}

function looksCallableText(text) {
  const value = trimmed(text);
  return value.startsWith("{[") || value.startsWith("{[]");
}

function isCallableResult(result, text) {
  if (looksCallableText(text)) return true;
  try {
    return isCallableQ(result.q);
  } catch (error) {
    return false;
  }
}

function scheduleLive(delay = 180) {
  if (!runtime) return;
  window.clearTimeout(liveTimer);
  liveTimer = window.setTimeout(() => {
    run(false);
  }, delay);
}

function markSourceDirty(delay = 360) {
  sourceDirty = true;
  scheduleLive(delay);
}

function evalSource() {
  const source = sourceEl.value;
  if (!source.trim()) return false;

  setStatus("Evaluating...");
  const result = evalQ(`zzrv:${sourceBlock(source)}\nzzrv`);
  seriesText = "";
  lastValueText = "";

  if (resultErr(result)) {
    outputBase = combineRuntimeOutput(result);
    refreshOutput();
    clearChart();
    updateLegend("direct");
    setStatus("Eval error");
    return false;
  }

  lastValueText = trimmed(result.value);
  outputBase = [trimmed(result.stdout), trimmed(result.stderr)].filter(Boolean).join("\n");
  refreshOutput();
  sourceDirty = false;
  evaluatedSource = source;
  return true;
}

function updateSeriesText(mode) {
  const count = mode === "direct" ? 1 : depth + 1;
  const lines = [];
  seriesText = "";

  for (let i = 0; i < count; i += 1) {
    const expr = mode === "direct" ? "zzjy" : derExpr("zzjy", i);
    const result = evalQ(expr);
    if (resultErr(result)) return false;
    const text = combineRuntimeOutput(result);
    if (!text) continue;
    lines.push(`${mode === "direct" ? "y" : names[i]}: ${text}`);
  }

  seriesText = lines.join("\n");
  return true;
}

function updateSweepText() {
  const count = depth + 1;
  const lines = [`chart: sweep ${stepCount()} samples`];
  for (let i = 0; i < count; i += 1) {
    lines.push(`${names[i]}: sampled`);
  }
  seriesText = lines.join("\n");
}

function sweepErrorText(error) {
  return `err: ${error && error.message ? error.message : String(error)}`;
}

function evalSweepSeries(freshTarget = false) {
  const n = stepCount();
  const d = depth;
  const rows = Array.from({ length: d + 1 }, () => []);
  const chunkSize = 32;

  try {
    for (let start = 0; start < n; start += chunkSize) {
      const end = Math.min(n, start + chunkSize);
      const result = evalQ(sweepChartCode(start, end, freshTarget));
      const text = combineRuntimeOutput(result);
      if (resultErr(result)) return { series: null, text };

      const chunk = runtime.q.series(result.q);
      if (!chunk || chunk.length < rows.length) return { series: null, text: text || "not chartable" };

      for (let i = 0; i < rows.length; i += 1) rows[i].push(...chunk[i]);
    }
  } catch (error) {
    return { series: null, text: sweepErrorText(error) };
  }

  return { series: rows, text: "" };
}

function finishSweep(series) {
  drawChart(series);
  updateLegend("sweep");
  updateMode("sweep");
  updateSweepText();
  setChartNote("");
  setStatus("Ready");
  return true;
}

function skipSweep(text) {
  clearChart();
  updateLegend("sweep");
  updateMode("sweep");
  seriesText = "";
  setChartNote(`chart: ${text || "not chartable"}`);
  setStatus("Chart skipped");
  return false;
}

function renderChart() {
  setStatus("Charting...");

  if (targetExpr() === "zzrv" && looksCallableText(lastValueText)) {
    const sweep = evalSweepSeries(true);
    return sweep.series ? finishSweep(sweep.series) : skipSweep(sweep.text);
  }

  const targetValue = activeTargetExpr();
  const defaultTarget = targetValue === "zzrv";
  const targetResult = evalQ(targetChartCode(targetValue), defaultTarget);
  const target = combineRuntimeOutput(targetResult);
  if (resultErr(targetResult)) {
    clearChart();
    updateLegend("formal");
    updateMode("formal");
    seriesText = "";
    setChartNote(`chart: ${target || "target error"}`);
    setStatus("Chart skipped");
    return false;
  }

  if (isCallableResult(targetResult, target)) {
    const sweep = evalSweepSeries(targetExpr() === "zzrv" && looksCallableText(target));
    return sweep.series ? finishSweep(sweep.series) : skipSweep(sweep.text);
  }

  const formalResult = evalQ(formalChartCode());
  const formal = combineRuntimeOutput(formalResult);
  if (!resultErr(formalResult)) {
    const series = runtime.q.series(formalResult.q);
    if (series) {
      drawChart(series);
      updateLegend("formal");
      updateMode("formal");
      updateSeriesText("formal");
      setChartNote("");
      setStatus("Ready");
      return true;
    }
  }

  const sweep = evalSweepSeries();
  if (sweep.series) return finishSweep(sweep.series);

  const directResult = evalQ(directChartCode());
  const direct = combineRuntimeOutput(directResult);
  if (!resultErr(directResult)) {
    const series = runtime.q.series(directResult.q);
    if (series) {
      drawChart(series);
      updateLegend("direct");
      updateMode("direct");
      updateSeriesText("direct");
      setChartNote("");
      setStatus("Ready");
      return true;
    }
  }

  clearChart();
  updateLegend("formal");
  updateMode("formal");
  seriesText = "";
  if (resultErr(formalResult) || sweep.text || resultErr(directResult)) {
    setChartNote(`chart: ${formal || sweep.text || direct || "not chartable"}`);
  } else {
    setChartNote("chart: not chartable");
  }
  setStatus("Chart skipped");
  return false;
}

async function run(forceSource = false) {
  if (!runtime) return;
  if (running) {
    rerunPending = true;
    rerunForceSource = rerunForceSource || forceSource;
    return;
  }
  if (!sourceEl.value.trim()) return;
  if ((forceSource || sourceDirty) && !sourceLooksComplete(sourceEl.value)) {
    setStatus("Editing...");
    return;
  }

  running = true;
  setReady(false);
  window.clearTimeout(liveTimer);

  try {
    if ((forceSource || sourceDirty) && evaluatedSource) await resetRuntime();
    if (runtimePoisoned) await resetRuntime();
    if ((forceSource || sourceDirty) && !evalSource()) return;
    renderChart();
  } catch (error) {
    console.error(error);
    clearChart();
    setChartNote(`err: ${error && error.message ? error.message : String(error)}`);
    setStatus("Runtime error");
  } finally {
    running = false;
    setReady(!!runtime);
    if (rerunPending) {
      const force = rerunForceSource;
      rerunPending = false;
      rerunForceSource = false;
      window.setTimeout(() => run(force), 0);
    }
  }
}

// Read the example's packed word from AVM before the editable program runs.
function initWord() {
  const buttons = document.querySelectorAll(".rat-choices button");
  for (const button of buttons) {
    const { q } = runtime.evalAvmQ(button.textContent);
    const bits = BigInt.asUintN(64, runtime.q.atomBits(q));
    const hex = bits.toString(16).padStart(16, "0").toUpperCase();
    function showWord() {
      for (const b of buttons) b.setAttribute("aria-pressed", String(b === button));
      document.getElementById("exponent").textContent = hex.slice(0, 2);
      document.getElementById("unit").textContent = hex.slice(2).match(/../g).join(" ");
      document.getElementById("fraction").textContent = button.textContent;
      document.getElementById("power").textContent = BigInt.asIntN(8, bits >> 56n);
      document.getElementById("odd").textContent = button.dataset.unit;
    }
    button.addEventListener("click", showWord);
    if (button.getAttribute("aria-pressed") === "true") showWord();
  }
}

async function loadRuntime() {
  setReady(false);
  setStatus("Loading...");
  try {
    runtime = await createAvmRuntime();
    initWord();
    setReady(true);
    setStatus("Ready");
    updateLegend("formal");
    run(true);
  } catch (error) {
    console.error(error);
    runtime = null;
    setReady(false);
    setStatus("Failed to load WASM");
  }
}

runBtn.addEventListener("click", () => {
  sourceDirty = true;
  run(true);
});

clearBtn.addEventListener("click", () => {
  setOutput("");
  clearChart();
});

depthEl.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-depth]");
  if (!button) return;
  depth = Number(button.dataset.depth);
  updateDepthButtons();
  updateLegend("formal");
  scheduleLive(40);
});

logYEl.addEventListener("change", () => {
  redrawChart();
});

sourceEl.addEventListener("input", () => {
  markSourceDirty();
});

sourceEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    sourceDirty = true;
    run(true);
  }
});

targetEl.addEventListener("input", () => {
  scheduleLive();
});

minEl.addEventListener("input", () => {
  scheduleLive();
});

maxEl.addEventListener("input", () => {
  scheduleLive();
});

stepsEl.addEventListener("input", () => {
  scheduleLive();
});

stepsEl.addEventListener("change", () => {
  stepsEl.value = String(stepCount());
  scheduleLive(40);
});

window.addEventListener("resize", () => {
  window.clearTimeout(liveTimer);
  liveTimer = window.setTimeout(redrawChart, 80);
});

updateDepthButtons();
updateLegend("formal");
loadRuntime();

const OULI_VER = "17";

const outEl = document.getElementById("out");
const outTextEl = document.getElementById("outText");
const caretEl = document.getElementById("caret");
const debugEl = document.getElementById("debug");

const DEBUG_ENABLED =
  (typeof location !== "undefined" && location.search && location.search.includes("debug=1")) ||
  (typeof localStorage !== "undefined" && localStorage.getItem("ouli.debug") === "1");

const STORY_BASE_URL = `./api/myoulipo?v=${OULI_VER}`;

const MS_CHAR = 50;
const MS_SPACE = 10;
const MS_LINE = 800;

let runToken = 0;
let skipRequested = false;
let baseStoryCache = null;

function dbg(text) {
  if (!DEBUG_ENABLED || !debugEl) return;
  debugEl.style.display = "block";
  debugEl.textContent += String(text) + "\n";
  debugEl.scrollTop = debugEl.scrollHeight;
}

function fatal(error) {
  const msg = `err:${error && error.message ? error.message : String(error)}`;
  try { console.error(msg); } catch (e) {}
  if (outTextEl) outTextEl.textContent = msg;
  else if (outEl) outEl.textContent = msg;
  showCaret(false);
  if (debugEl) {
    debugEl.style.display = "block";
    debugEl.textContent += msg + "\n";
  }
}

function showCaret(on) {
  if (!caretEl) return;
  caretEl.style.display = on ? "" : "none";
}

function clearOut() {
  if (outTextEl) outTextEl.textContent = "";
  else if (outEl) outEl.textContent = "";
  showCaret(true);
}

function appendText(text) {
  if (outTextEl) outTextEl.textContent += text;
  else if (outEl) outEl.textContent += text;
  const out = outEl || (outTextEl ? outTextEl.parentElement : null);
  if (out) out.scrollTop = out.scrollHeight;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeStoryLines(lines) {
  if (!Array.isArray(lines)) throw new Error("story payload was not an array");
  return lines.map((line) => String(line ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
}

function normalizeStoryText(text) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line, index, lines) => line !== "" || index < lines.length - 1);
}

function rotateStory(lines, start) {
  const n = lines.length;
  if (!n) return [];
  const offset = ((start % n) + n) % n;
  return lines.slice(offset).concat(lines.slice(0, offset));
}

async function fetchStory(url) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    let body = "";
    try { body = await response.text(); } catch (e) {}
    throw new Error(`${url} ${response.status}: ${body.slice(0, 120)}`);
  }
  const body = await response.text();
  try {
    const payload = JSON.parse(body);
    return normalizeStoryLines(payload);
  } catch (error) {
    dbg(`non-json story payload from ${url}; falling back to text lines`);
    const lines = normalizeStoryText(body);
    if (!lines.length) throw error;
    return lines;
  }
}

async function getBaseStory() {
  if (baseStoryCache) return baseStoryCache.slice();
  const lines = await fetchStory(STORY_BASE_URL);
  baseStoryCache = lines.slice();
  return lines;
}

async function getRandomStory() {
  const base = await getBaseStory();
  if (base.length <= 1) return base;
  const start = 1 + Math.floor(Math.random() * (base.length - 1));
  return rotateStory(base, start);
}

async function typeStory(lines, token) {
  for (let i = 0; i < lines.length; i += 1) {
    if (token !== runToken) return;
    const line = lines[i];

    for (let j = 0; j < line.length; j += 1) {
      if (token !== runToken) return;
      const ch = line[j];
      appendText(ch);
      if (!skipRequested) {
        if (ch === " ") await sleep(MS_SPACE);
        else await sleep(MS_CHAR);
      }
    }

    if (i + 1 < lines.length) {
      appendText("\n");
      if (!skipRequested) await sleep(MS_LINE);
    }
  }
}

async function runStory(randomize) {
  runToken += 1;
  const token = runToken;
  skipRequested = false;
  clearOut();

  const lines = randomize ? await getRandomStory() : await getBaseStory();
  if (!lines.length) throw new Error("story payload was empty");

  await typeStory(lines, token);
  if (token === runToken) showCaret(false);
}

function restart() {
  runStory(true).catch((error) => fatal(error));
}

function skip() {
  skipRequested = true;
}

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented) return;
  if (event.key === "r" || event.key === "R") {
    event.preventDefault();
    restart();
    return;
  }
  if (event.key === " ") {
    event.preventDefault();
    skip();
  }
});

runStory(false).catch((error) => fatal(error));

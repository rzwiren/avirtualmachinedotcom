import { createAvmRuntime } from "./avm.js";

async function get(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response;
}

async function boot() {
  const [runtime, source, lines] = await Promise.all([
    createAvmRuntime(),
    get("./start.l").then((response) => response.text()),
    get("./api/myoulipo").then((response) => response.json()),
  ]);
  if (!Array.isArray(lines) || !lines.length) throw new Error("Missing Oulipo story lines");

  function evaluate(code) {
    const { value, stderr } = runtime.evalAvm(code);
    if (stderr || value.startsWith("err:")) throw new Error(stderr || value);
  }

  // Turn a Lang expression into a callback that the browser can invoke later.
  const host = {
    story: lines.join("\n"),
    source,
    callback(code) {
      return (event) => {
        host.event = event;
        try {
          evaluate(code);
        } finally {
          delete host.event;
        }
      };
    },
  };
  globalThis.ouliHost = host;
  evaluate(source);
}

boot().catch((error) => {
  document.getElementById("outText").textContent = error.message;
  document.getElementById("caret").hidden = true;
  console.error(error);
});

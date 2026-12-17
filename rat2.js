import { bootNotebook } from "./notebook.js";

// Read the example's packed word from AVM before the editable program runs.
function initWord(runtime) {
  const buttons = document.querySelectorAll(".rat-choices button");
  for (const button of buttons) {
    const { q } = runtime.evalAvmQ(button.textContent);
    const bits = BigInt.asUintN(64, runtime.q.atomBits(q));
    const bytes = bits.toString(2).padStart(64, "0").match(/.{8}/g);
    function showWord() {
      for (const b of buttons) b.setAttribute("aria-pressed", String(b === button));
      document.getElementById("exponent").textContent = bytes[0];
      document.getElementById("unit").textContent = bytes.slice(1).join(" ");
      document.getElementById("fraction").textContent = button.textContent;
      document.getElementById("power").textContent = BigInt.asIntN(8, bits >> 56n);
      document.getElementById("odd").textContent = button.dataset.unit;
    }
    button.addEventListener("click", showWord);
    if (button.getAttribute("aria-pressed") === "true") showWord();
  }
}

bootNotebook({ onReady: initWord });

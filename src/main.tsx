import React from "react";
import ReactDOM from "react-dom/client";
import { AccessGate } from "./components/AccessGate";
import { DerivShell } from "./components/deriv/DerivShell";
import { initSoundSystem } from "./lib/sound";
import "./styles.css";

initSoundSystem();

const root = document.getElementById("root");

if (!root) {
  throw new Error("Elemento #root nao encontrado.");
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <AccessGate>
      <DerivShell />
    </AccessGate>
  </React.StrictMode>,
);

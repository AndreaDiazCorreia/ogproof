// The ogproof web app: Register and Check screens. Everything runs in this browser.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./components/App.tsx";
import { standalone } from "./services.ts";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing element: root");

// Added here because the standalone file's policy blocks every image source.
if (!standalone) addIcon();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/** The brand ring, inline so that no file is requested. */
function addIcon(): void {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5" fill="none" stroke="#45dccd" stroke-width="3"/></svg>';
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  document.head.append(link);
}

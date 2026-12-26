import ReactDOM from "react-dom/client";
import App from "./App";
import { initializeAppearance } from "./AppearanceSelect";
import "./styles.css";

import { migrateBrowserData } from "./migrate";

const root = document.getElementById("root")!;
migrateBrowserData().then(
  () => {
    initializeAppearance();
    ReactDOM.createRoot(root).render(<App />);
  },
  () => {
    root.textContent =
      "Could not open your local notes. Close other git-note tabs, check browser storage and reload.";
  },
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js");
  });
}

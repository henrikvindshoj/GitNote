import ReactDOM from "react-dom/client";
import App from "./App";
import { initializeAppearance } from "./AppearanceSelect";
import "./styles.css";

initializeAppearance();
ReactDOM.createRoot(document.getElementById("root")!).render(<App />);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js");
  });
}

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { LanguageProvider } from "./lib/i18n";
import "./globals.css";
import "./mindbridge.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode><LanguageProvider><App /></LanguageProvider></StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Ignore registration failure in restricted WebViews
    });
  });
}

import React from "react";
import { createRoot } from "react-dom/client";
import App, { THEME_OPTIONS, THEME_STORAGE_KEY } from "./App.jsx";

let initialTheme = "system";
try {
  const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (THEME_OPTIONS.includes(savedTheme)) initialTheme = savedTheme;
} catch {
  initialTheme = "system";
}

document.documentElement.dataset.theme = initialTheme;
if (globalThis.chrome?.runtime?.id) {
  document.documentElement.dataset.extensionPopup = "true";
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App initialTheme={initialTheme} />
  </React.StrictMode>
);

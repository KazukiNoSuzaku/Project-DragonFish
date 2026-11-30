import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource/cinzel/latin-700.css";
import "@fontsource/cormorant-garamond/latin-700.css";
import "@fontsource/shippori-mincho/latin-800.css";
import "@fontsource/sora/latin-600.css";
import "@fontsource/space-grotesk/latin-700.css";
import "@fontsource/zen-antique/latin-400.css";
import "./monaco";
import "./styles.css";
import { PLATFORM } from "./platform";
import { applyTheme, savedAppearance } from "./theme";

document.documentElement.dataset.platform = PLATFORM; // per-OS CSS (title bar, sidebar top)
applyTheme(savedAppearance()); // before the first paint, so the app never flashes the wrong theme

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

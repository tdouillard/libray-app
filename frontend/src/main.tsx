import "./polyfills";
import React from "react";
import ReactDOM from "react-dom/client";
import { defineHubElements } from "hub/kit";
// Pebble, the shared style of the Hub kit's elements (profile menu, settings page): the tokens and the components they use.
// base.css is left out: Tailwind's preflight already resets the page.
import "shared-style-lib/pebble/src/css/tokens.css";
import "shared-style-lib/pebble/src/css/button.css";
import "shared-style-lib/pebble/src/css/form.css";
import "shared-style-lib/pebble/src/css/dropdown.css";
import "shared-style-lib/pebble/src/css/menu.css";
import "shared-style-lib/pebble/src/css/appbar.css";
import "shared-style-lib/pebble/src/css/settings.css";
// The "What's new" panel of <hub-changelog> (the version line of the settings page): the kit's own stylesheet.
import "hub/kit/elements/changelog.css";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { initAppSettings } from "./appSettings";
import { startErrorLogs } from "./services/errorLogs";
import { initTheme } from "./theme";
import "./index.css";

startErrorLogs();
defineHubElements();
initTheme();
void initAppSettings();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);

import { getCurrentWindow } from "@tauri-apps/api/window";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PinImageView } from "./components/PinImageView";
import { ShelfDrawerView } from "./components/ShelfDrawerView";
import "./index.css";

function getWindowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

function Root() {
  const label = getWindowLabel();

  if (label === "shelf-drawer") {
    return <ShelfDrawerView />;
  }

  if (label.startsWith("pin-")) {
    const id = Number(label.split("-")[1]);
    if (!Number.isNaN(id) && id > 0) {
      return <PinImageView itemId={id} />;
    }
  }

  return <App />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);

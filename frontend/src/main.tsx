import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { readServerFromLink } from "./lib/http";
import "./styles.css";

readServerFromLink();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

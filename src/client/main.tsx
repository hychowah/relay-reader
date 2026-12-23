import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { listen } from "./sync.ts";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<App />);
listen();

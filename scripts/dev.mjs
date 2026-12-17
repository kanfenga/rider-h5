import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
const children = [];
let stopping = false;

function start(name, args) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  children.push(child);
  child.on("error", (error) => {
    console.error(`[${name}] failed:`, error.message);
    stop(1);
  });
  child.on("exit", (code, signal) => {
    if (!stopping) {
      console.error(`[${name}] exited (code=${code ?? "null"}, signal=${signal ?? "null"})`);
      stop(code ?? 1);
    }
  });
  return child;
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.killed) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
  }
  setTimeout(() => process.exit(code), 300);
}

console.log("Starting API on http://127.0.0.1:8000 and H5 on http://127.0.0.1:5173 ...");
start("api", [path.join(root, "scripts", "api-server.mjs")]);
start("web", [viteBin, "--host", "127.0.0.1", "--port", "5173"]);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => stop(0));
}

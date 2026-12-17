import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const venvPython = isWindows
  ? path.join(root, ".venv", "Scripts", "python.exe")
  : path.join(root, ".venv", "bin", "python");
const candidates = [
  process.env.API_PYTHON,
  venvPython,
  isWindows ? "python" : "python3",
  "python",
].filter(Boolean);
const python = candidates.find(
  (candidate) => candidate === "python" || candidate === "python3" || existsSync(candidate),
);

if (!python) {
  console.error("No Python interpreter found. Create .venv and install api/requirements-dev.txt.");
  process.exit(1);
}

const api = spawn(
  python,
  ["-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", "8000"],
  { cwd: root, stdio: "inherit", env: process.env },
);

api.on("exit", (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0));
});
api.on("error", (error) => {
  console.error(`Failed to start API with ${python}:`, error.message);
  process.exit(1);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    api.kill();
  });
}

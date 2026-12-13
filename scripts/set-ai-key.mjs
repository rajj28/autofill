// Saves the AI key you just copied, after checking that it works.
//   1. Copy the key.  2. npm run ai:key
// The key goes from the clipboard into .env.local (ignored by git) and is never printed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const PROVIDERS = [
  { name: "Groq", prefix: "gsk_", variable: "GROQ_API_KEY", url: "https://api.groq.com/openai/v1/models" },
  { name: "Anthropic", prefix: "sk-ant-", variable: "ANTHROPIC_API_KEY", url: "https://api.anthropic.com/v1/models" },
  { name: "OpenAI", prefix: "sk-", variable: "OPENAI_API_KEY", url: "https://api.openai.com/v1/models" },
];
const PASTE = {
  win32: ["powershell.exe", ["-NoProfile", "-Command", "Get-Clipboard -Raw"]],
  darwin: ["pbpaste", []],
  linux: ["xclip", ["-selection", "clipboard", "-o"]],
};

function fail(message) {
  console.error(message);
  process.exit(1);
}

const [command, args] = PASTE[process.platform] ?? fail("Set GROQ_API_KEY in .env.local by hand on this system.");
const key = execFileSync(command, args, { encoding: "utf8" }).trim();
const provider = PROVIDERS.find(({ prefix }) => key.startsWith(prefix));
if (!provider || /\s/.test(key)) fail("The clipboard doesn’t hold an AI key. Copy one from https://console.groq.com/keys and run this again.");

const response = await fetch(provider.url, {
  headers:
    provider.name === "Anthropic"
      ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
      : { authorization: `Bearer ${key}` },
}).catch(() => fail(`Couldn’t reach ${provider.name}. Check your connection and try again.`));
if (!response.ok) fail(`${provider.name} refused this key (${response.status}). Nothing was saved.`);

const file = ".env.local";
const current = existsSync(file) ? readFileSync(file, "utf8") : "";
const line = new RegExp(`^${provider.variable}=.*$`, "m");
// An older key is kept in its own file, never overwritten.
if (line.test(current)) renameSync(file, `${file}.${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}`);
const entry = `${provider.variable}="${key}"`;
writeFileSync(
  file,
  line.test(current) ? current.replace(line, () => entry) : `${current}${current && !current.endsWith("\n") ? "\n" : ""}${entry}\n`,
  { mode: 0o600 }
);
console.log(`${provider.name} key works and is saved in ${file}. Restart the app to use it.`);

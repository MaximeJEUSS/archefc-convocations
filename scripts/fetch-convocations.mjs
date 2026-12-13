// Récupère les événements/convocations Sportcorico et les écrit dans public/convocations.json
import { mkdir, writeFile } from "node:fs/promises";

const API = process.env.SPORTCORICO_API || "https://api.sportcorico.com";
const { SPORTCORICO_EMAIL, SPORTCORICO_PASSWORD } = process.env;
const DAYS_AHEAD = Number(process.env.DAYS_AHEAD || 30);

if (!SPORTCORICO_EMAIL || !SPORTCORICO_PASSWORD) {
  console.error("SPORTCORICO_EMAIL et SPORTCORICO_PASSWORD sont requis");
  process.exit(1);
}

const baseHeaders = {
  "X-Sportcorico-Origin": "DartClient",
  "Content-Type": "application/json; charset=UTF-8",
  Accept: "application/json; charset=UTF-8",
};

async function login() {
  const res = await fetch(`${API}/api/auth/login`, {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({
      email: SPORTCORICO_EMAIL,
      password: SPORTCORICO_PASSWORD,
      device_id: "github-actions",
      device_platform: "web",
      device_model: "github-actions",
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(`Login échoué (${res.status}): ${JSON.stringify(json)}`);
  return json.user.api_token;
}

async function fetchEvents(token) {
  const fmt = (d) => d.toISOString().slice(0, 10);
  const start = new Date();
  const end = new Date(Date.now() + DAYS_AHEAD * 86400000);
  const events = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({
      start_at: fmt(start),
      end_at: fmt(end),
      per_page: "50",
      page: String(page),
      web_calendar: "0",
    });
    const res = await fetch(`${API}/api/events/v3?${params}`, {
      headers: { ...baseHeaders, Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(`Events échoué (${res.status}): ${JSON.stringify(json)}`);
    if (Array.isArray(json.events)) {
      events.push(...json.events);
      break;
    }
    events.push(...json.events.data);
    if (page >= (json.events.total_pages || 1)) break;
  }
  return events;
}

const token = await login();
const events = await fetchEvents(token);
events.sort((a, b) => String(a.begin_at).localeCompare(String(b.begin_at)));
await mkdir("public", { recursive: true });
await writeFile(
  "public/convocations.json",
  JSON.stringify({ generated_at: new Date().toISOString(), events }, null, 2)
);
console.log(`${events.length} événements écrits dans public/convocations.json`);

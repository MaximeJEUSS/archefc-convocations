// Récupère les événements/convocations Sportcorico et les écrit dans public/convocations.json
import { mkdir, writeFile } from "node:fs/promises";

const API = process.env.SPORTCORICO_API || "https://api.sportcorico.com";
const { SPORTCORICO_EMAIL, SPORTCORICO_PASSWORD } = process.env;
const DAYS_AHEAD = Number(process.env.DAYS_AHEAD || 30);
const DAYS_BACK = Number(process.env.DAYS_BACK || 21);
const PREVIOUS_URL =
  process.env.PREVIOUS_URL || "https://maximejeuss.github.io/archefc-convocations/convocations.json";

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
  const start = new Date(Date.now() - DAYS_BACK * 86400000);
  const end = new Date(Date.now() + DAYS_AHEAD * 86400000);
  const events = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({
      start_at: fmt(start),
      end_at: fmt(end),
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

async function fetchConvocation(token, id) {
  const params = new URLSearchParams({ eventable_type: "App\\Models\\Event", eventable_id: String(id) });
  const res = await fetch(`${API}/api/events/v2/find?${params}`, {
    headers: { ...baseHeaders, Authorization: `Bearer ${token}` },
  });
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(`Find ${id} échoué (${res.status}): ${JSON.stringify(json)}`);
  return json;
}

const teamName = (e) => {
  const group = (e.group?.name || "").toLowerCase();
  const sides = String(e.title || "").split(" - ").map((s) => s.trim());
  return (group && sides.find((s) => s.toLowerCase().startsWith(group))) || e.title || `Événement #${e.id}`;
};
const firstName = (s) =>
  String(s || "").trim().toLocaleLowerCase("fr-FR").replace(/(^|[\s-])(\p{L})/gu, (_, sep, l) => sep + l.toLocaleUpperCase("fr-FR"));
const lastName = (s) => String(s || "").trim().toLocaleUpperCase("fr-FR");
const playerName = (p) =>
  [firstName(p.first_name), lastName(p.last_name)].filter(Boolean).join(" ") || p.nickname || p.full_name || `Joueur #${p.id}`;

// event_role.code : 1 = Staff, 2 = Joueurs
const PLAYER_ROLE = 2;

const token = await login();
const events = await fetchEvents(token);
events.sort((a, b) => String(a.begin_at).localeCompare(String(b.begin_at)));

const convocations = [];
for (const e of events) {
  const { event, convoked_players = [] } = await fetchConvocation(token, e.id);
  const ev = event || e;
  const players = convoked_players.filter((p) => !p.event_role || p.event_role.code === PLAYER_ROLE);
  if (!ev.is_match || !players.length || !String(ev.title || "").includes(" - ")) continue;
  convocations.push({
    id: e.id,
    team: teamName(event || e),
    title: (event || e).title,
    begin_at: (event || e).begin_at,
    players: players.map(playerName),
  });
}

// Par équipe : prochain match convoqué, sinon la dernière convocation passée.
const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
const byTeam = new Map();
for (const c of convocations) {
  const list = byTeam.get(c.team) || [];
  list.push(c);
  byTeam.set(c.team, list);
}
const selected = [...byTeam.values()].map((list) => {
  list.sort((a, b) => String(a.begin_at).localeCompare(String(b.begin_at)));
  return list.find((c) => String(c.begin_at).slice(0, 10) >= today) || list[list.length - 1];
});
// Équipes sans convocation récente : on garde la dernière carte déjà publiée, sans limite de date.
try {
  const res = await fetch(`${PREVIOUS_URL}?t=${Date.now()}`, { cache: "no-store" });
  if (res.ok) {
    const previous = (await res.json()).convocations || [];
    const teams = new Set(selected.map((c) => c.team));
    for (const c of previous) {
      if (c?.team && !teams.has(c.team)) {
        selected.push(c);
        teams.add(c.team);
      }
    }
  } else {
    console.warn(`Version publiée indisponible (${res.status})`);
  }
} catch (err) {
  console.warn(`Version publiée illisible : ${err.message}`);
}
selected.sort((a, b) => a.team.localeCompare(b.team, "fr", { numeric: true, sensitivity: "base" }));

await mkdir("public", { recursive: true });
await writeFile(
  "public/convocations.json",
  JSON.stringify({ generated_at: new Date().toISOString(), convocations: selected }, null, 2)
);
console.log(`${selected.length} convocations écrites dans public/convocations.json`);
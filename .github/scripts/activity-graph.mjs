// Draws the "Contribution activity" line graph embedded in the profile README.
// Runs in the daily profile-graphics workflow and writes a light and a dark SVG.
// It replaces the public github-readme-activity-graph service, which answers
// every request with 402 DEPLOYMENT_DISABLED.
//
//   GITHUB_TOKEN=<token> node .github/scripts/activity-graph.mjs <user> <outDir>

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DAYS = 31;
const [user, outDir = "dist"] = process.argv.slice(2);
const token = process.env.GITHUB_TOKEN;
if (!user || !token) {
  console.error("usage: GITHUB_TOKEN=<token> node activity-graph.mjs <user> [outDir]");
  process.exit(1);
}

async function fetchDays() {
  const to = new Date();
  const from = new Date(to.getTime() - DAYS * 86_400_000);
  const query = `query ($user: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $user) {
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar { weeks { contributionDays { date contributionCount } } }
      }
    }
  }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { user, from: from.toISOString(), to: to.toISOString() } }),
  });
  if (!res.ok) throw new Error(`GitHub GraphQL answered HTTP ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.errors) throw new Error(`GitHub GraphQL errors: ${JSON.stringify(body.errors)}`);
  if (!body.data.user) throw new Error(`no GitHub user named ${user}`);
  const days = body.data.user.contributionsCollection.contributionCalendar.weeks
    .flatMap((w) => w.contributionDays)
    .map((d) => ({ date: d.date, count: d.contributionCount }));
  return days.slice(-DAYS);
}

// A y-axis top that is a round number, with about five gridlines under it.
function axis(max) {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  const step = steps.find((s) => max / s <= 6) ?? Math.ceil(max / 6 / 1000) * 1000;
  return { step, top: Math.max(step, Math.ceil(max / step) * step) };
}

// Monotone cubic (Fritsch-Carlson), the same curve as d3's curveMonotoneX: smooth,
// but it never overshoots a point, so a zero day can't dip the line below the axis.
function monotonePath(pts) {
  const n = pts.length;
  if (n < 2) return `M${pts[0].x},${pts[0].y}`;
  const h = pts[1].x - pts[0].x;
  const s = pts.slice(0, -1).map((p, i) => (pts[i + 1].y - p.y) / h);
  const m = pts.map((_, i) =>
    i === 0 ? s[0] : i === n - 1 ? s[n - 2] : s[i - 1] * s[i] <= 0 ? 0 : (s[i - 1] + s[i]) / 2,
  );
  for (let i = 0; i < n - 1; i++) {
    if (s[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / s[i], b = m[i + 1] / s[i], r = a * a + b * b;
    if (r > 9) { const t = 3 / Math.sqrt(r); m[i] = t * a * s[i]; m[i + 1] = t * b * s[i]; }
  }
  const f = (v) => v.toFixed(1);
  let d = `M${f(pts[0].x)},${f(pts[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const p = pts[i], q = pts[i + 1];
    d += ` C${f(p.x + h / 3)},${f(p.y + (m[i] * h) / 3)} ${f(q.x - h / 3)},${f(q.y - (m[i + 1] * h) / 3)} ${f(q.x)},${f(q.y)}`;
  }
  return d;
}

const THEMES = {
  dark: { bg: "#0D1117", title: "#A78BFA", text: "#A78BFA", muted: "#8B949E", grid: "#30363D", line: "#7C3AED", point: "#F97316", area: "#7C3AED" },
  light: { bg: "#FFFFFF", title: "#6D28D9", text: "#6D28D9", muted: "#59636E", grid: "#D0D7DE", line: "#7C3AED", point: "#EA580C", area: "#7C3AED" },
};

function render(days, t) {
  const W = 1000, H = 380, L = 70, R = 30, T = 80, B = 60;
  const pw = W - L - R, ph = H - T - B;
  const { step, top } = axis(Math.max(...days.map((d) => d.count)));
  const x = (i) => L + (pw * i) / (days.length - 1);
  const y = (v) => T + ph - (ph * v) / top;
  const pts = days.map((d, i) => ({ x: x(i), y: y(d.count) }));
  const curve = monotonePath(pts);
  const fmt = (iso, opts) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
  const range = `${fmt(days[0].date, { month: "short", day: "numeric" })} – ${fmt(days.at(-1).date, { month: "short", day: "numeric", year: "numeric" })}`;
  const total = days.reduce((sum, d) => sum + d.count, 0);
  const font = `font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"`;

  const yTicks = [];
  for (let v = 0; v <= top; v += step) {
    yTicks.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${t.grid}" stroke-dasharray="3 4"/>`);
    yTicks.push(`<text x="${L - 10}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="${t.text}">${v}</text>`);
  }
  const xTicks = days.map((d, i) =>
    `<line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${T + ph}" stroke="${t.grid}" stroke-dasharray="3 4"/>` +
    `<text x="${x(i)}" y="${T + ph + 18}" text-anchor="middle" font-size="11" fill="${t.text}">${Number(d.date.slice(8))}</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contribution activity, ${range}: ${total} contributions" ${font}>
<title>Contribution activity, ${range}: ${total} contributions</title>
<defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.area}" stop-opacity="0.28"/><stop offset="1" stop-color="${t.area}" stop-opacity="0.02"/></linearGradient></defs>
<rect width="${W}" height="${H}" rx="8" fill="${t.bg}"/>
<text x="${W / 2}" y="36" text-anchor="middle" font-size="18" font-weight="600" fill="${t.title}">Contribution activity</text>
<text x="${W / 2}" y="58" text-anchor="middle" font-size="12" fill="${t.muted}">${range} · ${total} contributions</text>
${yTicks.join("\n")}
${xTicks.join("\n")}
<path d="${curve} L${x(days.length - 1)},${y(0)} L${x(0)},${y(0)} Z" fill="url(#fill)"/>
<path d="${curve}" fill="none" stroke="${t.line}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
${pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="${t.point}"/>`).join("\n")}
<text x="${L + pw / 2}" y="${H - 12}" text-anchor="middle" font-size="12" fill="${t.text}">Days</text>
<text transform="translate(20 ${T + ph / 2}) rotate(-90)" text-anchor="middle" font-size="12" fill="${t.text}">Contributions</text>
</svg>
`;
}

const days = await fetchDays();
if (days.length < 2) throw new Error(`expected ${DAYS} days of contributions, got ${days.length}`);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "activity-graph.svg"), render(days, THEMES.light));
writeFileSync(join(outDir, "activity-graph-dark.svg"), render(days, THEMES.dark));
console.log(`activity graph: ${days[0].date} to ${days.at(-1).date}, ${days.reduce((s, d) => s + d.count, 0)} contributions`);

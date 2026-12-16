// Dynamic pixel-studio profile README generator.
// Zero dependencies (Node 18+). Works for any GitHub account.
//
// Username is taken from (in order): PROFILE_USERNAME, GITHUB_REPOSITORY_OWNER, argv[2].
// Optional env: PROFILE_NAME, PROFILE_BIO, PROJECT_COUNT (default 4), GITHUB_TOKEN.

import { mkdir, readFile, writeFile } from 'node:fs/promises';

const OWNER =
  process.env.PROFILE_USERNAME || process.env.GITHUB_REPOSITORY_OWNER || process.argv[2];
if (!OWNER) {
  console.error('Usage: PROFILE_USERNAME=<user> node scripts/generate.mjs');
  process.exit(1);
}
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

async function readReadmeConfig() {
  try {
    const text = await readFile('README.md', 'utf8');
    const m = text.match(/<!--\s*profile-config\s*([\s\S]*?)-->/i);
    if (!m) return {};
    const cfg = {};
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^\s*([a-zA-Z_]+)\s*:\s*(.*?)\s*$/);
      if (kv && kv[2]) cfg[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, '');
    }
    return cfg;
  } catch {
    return {};
  }
}

const CFG = await readReadmeConfig();
const PROJECT_COUNT = Math.min(6, Math.max(2, Number(CFG.projects ?? process.env.PROJECT_COUNT) || 4));

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */
const headers = {
  'User-Agent': 'pixel-profile-readme',
  Accept: 'application/vnd.github+json',
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
};

async function rest(path) {
  const r = await fetch(`https://api.github.com${path}`, { headers });
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return r.json();
}

async function gql(query, variables) {
  if (!TOKEN) return null;
  try {
    const r = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
    });
    const j = await r.json();
    if (j.errors) {
      console.warn('GraphQL errors:', j.errors.map((e) => e.message).join('; '));
      return null;
    }
    return j.data;
  } catch (e) {
    console.warn('GraphQL failed:', e.message);
    return null;
  }
}

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const truncate = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

function wrap(text, width, maxLines) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length <= width) cur = (cur + ' ' + w).trim();
    else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = truncate(kept[maxLines - 1] + ' …', width);
    return kept.map((l) => truncate(l, width));
  }
  return lines.map((l) => truncate(l, width));
}

function hash(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}
function rng(seed) {
  let a = typeof seed === 'string' ? hash(seed) : seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LANG_COLORS = {
  JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5', Java: '#b07219',
  'C#': '#178600', 'C++': '#f34b7d', C: '#8a8a8a', Go: '#00ADD8', Rust: '#dea584',
  HTML: '#e34c26', CSS: '#563d7c', SCSS: '#c6538c', Vue: '#41b883', Svelte: '#ff3e00',
  Shell: '#89e051', Kotlin: '#A97BFF', Swift: '#F05138', PHP: '#4F5D95', Ruby: '#c9272d',
  Dart: '#00B4AB', Lua: '#4a6fd8', 'Jupyter Notebook': '#DA5B0B', Dockerfile: '#4b6c7a',
  Markdown: '#7b8794', 'Objective-C': '#438eff', R: '#198CE7', Scala: '#c22d40',
};
const langColor = (n) => LANG_COLORS[n] || `hsl(${hash(n || 'x') % 360}, 65%, 58%)`;

const iso = (d) => d.toISOString().slice(0, 10);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const FONT = `'Courier New', Consolas, Menlo, 'DejaVu Sans Mono', monospace`;
function svg(w, h, inner, defs = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${FONT}" shape-rendering="geometricPrecision">
<defs>${defs}</defs>
${inner}
</svg>
`;
}

function sprite(seed, x, y, cell, color) {
  const r = rng(seed);
  const N = 7, half = 4;
  let out = '';
  for (let row = 0; row < N; row++) {
    for (let c = 0; c < half; c++) {
      if (r() < (c === half - 1 ? 0.7 : 0.5)) {
        const op = r() < 0.25 ? 0.55 : 1;
        for (const cc of new Set([c, N - 1 - c])) {
          out += `<rect x="${x + cc * cell}" y="${y + row * cell}" width="${cell}" height="${cell}" fill="${color}" opacity="${op}" shape-rendering="crispEdges"/>`;
        }
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* data                                                                */
/* ------------------------------------------------------------------ */
const QUERY = `query($login:String!){ user(login:$login){
  pinnedItems(first:6,types:REPOSITORY){ nodes{ ... on Repository{
    name description stargazerCount forkCount url primaryLanguage{ name color } } } }
  contributionsCollection{
    totalCommitContributions totalPullRequestContributions
    contributionCalendar{ weeks{ contributionDays{ date contributionCount } } }
  } } }`;

async function eventsActivity() {
  const map = new Map();
  let commits = 0, prs = 0;
  for (let p = 1; p <= 3; p++) {
    let ev;
    try { ev = await rest(`/users/${OWNER}/events/public?per_page=100&page=${p}`); } catch { break; }
    if (!ev.length) break;
    for (const e of ev) {
      const d = e.created_at.slice(0, 10);
      const bump = (n = 1) => map.set(d, (map.get(d) || 0) + n);
      if (e.type === 'PushEvent') {
        const n = e.payload.size ?? e.payload.commits?.length ?? 1;
        commits += n; bump(n);
      } else if (e.type === 'PullRequestEvent' && e.payload.action === 'opened') {
        prs++; bump();
      } else if (['IssuesEvent', 'CreateEvent', 'PullRequestReviewEvent'].includes(e.type)) bump();
    }
  }
  return { map, commits, prs };
}

async function load() {
  const user = await rest(`/users/${OWNER}`);
  const repos = await rest(`/users/${OWNER}/repos?per_page=100&sort=pushed`);
  const own = repos.filter((r) => !r.fork);

  // languages -> shelf books
  const langCount = {};
  for (const r of own) if (r.language) langCount[r.language] = (langCount[r.language] || 0) + 1;
  let langs = Object.entries(langCount).sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 12);
  if (!langs.length) langs = ['JavaScript', 'HTML', 'CSS'];

  // commits
  const commits = [];
  for (const r of own.slice(0, 6)) {
    try {
      const cs = await rest(`/repos/${r.full_name}/commits?author=${OWNER}&per_page=4`);
      for (const c of cs) {
        commits.push({
          repo: r.name,
          sha: c.sha.slice(0, 7),
          msg: c.commit.message.split('\n')[0],
          date: c.commit.author.date,
        });
      }
    } catch { /* empty repo etc. */ }
  }
  commits.sort((a, b) => b.date.localeCompare(a.date));

  // contributions
  let map = new Map(), commitTotal = 0, prTotal = 0, pinned = [];
  const g = await gql(QUERY, { login: OWNER });
  if (g?.user) {
    const cc = g.user.contributionsCollection;
    for (const w of cc.contributionCalendar.weeks)
      for (const d of w.contributionDays) map.set(d.date, d.contributionCount);
    commitTotal = cc.totalCommitContributions;
    prTotal = cc.totalPullRequestContributions;
    pinned = g.user.pinnedItems.nodes.filter(Boolean).map((n) => ({
      name: n.name, description: n.description, stars: n.stargazerCount, forks: n.forkCount,
      lang: n.primaryLanguage?.name, color: n.primaryLanguage?.color,
    }));
  } else {
    console.warn('No GraphQL data (no token?) - falling back to public events (~90 days).');
    const ev = await eventsActivity();
    map = ev.map; commitTotal = ev.commits; prTotal = ev.prs;
  }

  let projects = pinned;
  if (!projects.length) {
    projects = [...own]
      .sort((a, b) => b.stargazers_count - a.stargazers_count || b.pushed_at.localeCompare(a.pushed_at))
      .map((r) => ({
        name: r.name, description: r.description, stars: r.stargazers_count,
        forks: r.forks_count, lang: r.language, color: null,
      }));
  }
  projects = projects.slice(0, PROJECT_COUNT);

  // avatar (embedded so it renders inside an <img> SVG)
  let avatar = null;
  try {
    const r = await fetch(`${user.avatar_url}${user.avatar_url.includes('?') ? '&' : '?'}s=64`);
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      avatar = `data:${r.headers.get('content-type') || 'image/png'};base64,${buf.toString('base64')}`;
    }
  } catch { /* use sprite */ }

  const weather = await loadWeather();

  return {
    user,
    name: CFG.name || process.env.PROFILE_NAME || user.name || user.login,
    bio: CFG.bio || process.env.PROFILE_BIO || user.bio || '',
    langs, commits: commits.slice(0, 10), map, commitTotal, prTotal, projects, avatar, weather,
    stars: own.reduce((s, r) => s + r.stargazers_count, 0),
    repoCount: user.public_repos,
    latestRepo: own[0]?.name,
  };
}

async function loadWeather() {
  const lat = Number(CFG.lat ?? process.env.WEATHER_LAT ?? 13.0827);
  const lon = Number(CFG.lon ?? process.env.WEATHER_LON ?? 80.2707);
  const city = CFG.city ?? process.env.WEATHER_CITY ?? '';
  const tzMin = Number(CFG.tz ?? process.env.TZ_OFFSET_MINUTES ?? 330);
  const localNow = new Date(Date.now() + tzMin * 60000);
  const localHour = localNow.getUTCHours();
  const forced = (CFG.weather || process.env.WEATHER_MODE || '').trim().toLowerCase();

  const mapWmo = (code, clouds, isDay, temp) => {
    const thunder = [95, 96, 99].includes(code);
    const rain = thunder || [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code);
    const snow = [71, 73, 75, 77, 85, 86].includes(code);
    const overcast = code === 3 || code === 45 || code === 48 || clouds >= 80;
    const cloudy = overcast || code === 2 || clouds >= 40;
    const condition = snow ? 'snow' : rain ? 'rain' : cloudy ? 'cloudy' : 'clear';
    const label = snow ? 'Snow' : thunder ? 'Thunderstorm' : rain ? 'Rain' : overcast ? 'Overcast' : cloudy ? 'Cloudy' : 'Clear';
    return { condition, overcast, thunder, isDay, temp, label, city, localHour, localMin: localNow.getUTCMinutes() };
  };

  if (forced) {
    const [condPart, todPart] = forced.split('-');
    const isDay = todPart ? todPart === 'day' : (localHour >= 6 && localHour < 18);
    const thunder = condPart === 'storm';
    const condition = thunder ? 'rain' : ['rain', 'snow', 'cloudy', 'overcast', 'clear'].includes(condPart) ? (condPart === 'overcast' ? 'cloudy' : condPart) : 'clear';
    const overcast = condPart === 'overcast' || thunder;
    const label = thunder ? 'Thunderstorm' : condition.charAt(0).toUpperCase() + condition.slice(1);
    return { condition, overcast, thunder, isDay, temp: 28, label, city, localHour, localMin: localNow.getUTCMinutes() };
  }

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,is_day,weather_code,cloud_cover`;
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const j = await r.json();
      const c = j.current;
      if (c && typeof c.weather_code === 'number') {
        return mapWmo(c.weather_code, Number(c.cloud_cover) || 0, c.is_day === 1, Math.round(Number(c.temperature_2m)));
      }
    }
  } catch { /* fallback to local time */ }

  const isDay = localHour >= 6 && localHour < 18;
  return { condition: 'clear', overcast: false, thunder: false, isDay, temp: null, label: isDay ? 'Clear' : 'Clear Night', city, localHour, localMin: localNow.getUTCMinutes() };
}

function streaks(map) {
  if (!map.size) return { current: 0, best: 0, active: 0 };
  const start = new Date([...map.keys()].sort()[0] + 'T00:00:00Z');
  const today = new Date(iso(new Date()) + 'T00:00:00Z');
  const counts = [];
  for (let d = new Date(start); d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
    counts.push(map.get(iso(d)) || 0);
  }
  let best = 0, run = 0, active = 0;
  for (const c of counts) {
    if (c > 0) { run++; active++; best = Math.max(best, run); } else run = 0;
  }
  let i = counts.length - 1;
  if (counts[i] === 0) i--; // today may not have activity yet
  let current = 0;
  while (i >= 0 && counts[i] > 0) { current++; i--; }
  return { current, best, active };
}

/* ------------------------------------------------------------------ */
/* section: pixel room                                                 */
/* ------------------------------------------------------------------ */
const PIXEL_FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '01010', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['10010', '10010', '10010', '11111', '00010', '00010', '00010'],
  5: ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
};

function pixelText(str, startX, startY, fill) {
  let out = '';
  let x = startX;
  for (const ch of str) {
    const g = PIXEL_FONT[ch] || PIXEL_FONT[' '];
    const w = g[0].length;
    for (let r = 0; r < g.length; r++) {
      let c = 0;
      while (c < w) {
        if (g[r][c] === '1') {
          let run = 1;
          while (c + run < w && g[r][c + run] === '1') run++;
          out += `<rect x="${x + c}" y="${startY + r}" width="${run}" height="1" fill="${fill}"/>`;
          c += run;
        } else c++;
      }
    }
    x += w + 1;
  }
  return out;
}

function pixelTextWidth(str) {
  let total = 0;
  for (let i = 0; i < str.length; i++) {
    const g = PIXEL_FONT[str[i]] || PIXEL_FONT[' '];
    total += g[0].length + (i < str.length - 1 ? 1 : 0);
  }
  return total;
}

function roomSvg(d) {
  const W = 880, H = 448;
  const r = rng(OWNER);
  const wx = d.weather || { condition: 'clear', overcast: false, thunder: false, isDay: true, temp: null, label: 'Clear', localHour: 12, localMin: 0 };
  const safeId = OWNER.replace(/[^a-zA-Z0-9_-]/g, '');

  const style = `<style>.cloud{animation:drift linear infinite}@keyframes drift{from{transform:translateX(-14px)}to{transform:translateX(48px)}}.scroll{animation:scroll 14s linear infinite}@keyframes scroll{to{transform:translateY(var(--h))}}.flicker{animation:fl 3.2s ease-in-out infinite}@keyframes fl{50%{opacity:.11}}.tw{animation:tw 2.4s ease-in-out infinite}@keyframes tw{50%{opacity:.2}}.rain{animation:rain 1.2s linear infinite}@keyframes rain{to{transform:translateY(36px)}}.snow{animation:snow 4s linear infinite}@keyframes snow{to{transform:translate(4px,37px)}}.flash{animation:flash 7s ease-in-out infinite}@keyframes flash{0%,92%,96%,100%{opacity:0}93%,95%{opacity:.32}}.steam{animation:steam 2.4s ease-out infinite}@keyframes steam{from{transform:translateY(0);opacity:.6}to{transform:translateY(-6px);opacity:0}}.sway{transform-origin:42px 78px;animation:sway 5s ease-in-out infinite}@keyframes sway{50%{transform:rotate(2deg)}}.breathe{transform-origin:184px 90px;animation:br 3.6s ease-in-out infinite}@keyframes br{50%{transform:scaleY(1.06)}}.tail{transform-origin:176px 87px;animation:tail 2.8s ease-in-out infinite}@keyframes tail{50%{transform:rotate(-14deg)}}.zzz{animation:zzz 3s ease-out infinite}@keyframes zzz{from{transform:translate(0,0);opacity:0}30%{opacity:1}to{transform:translate(4px,-8px);opacity:0}}@media (prefers-reduced-motion: reduce){*{animation:none!important}}</style>`;

  let s = '';

  // wall + paneling + baseboard + wood plank floor
  s += `<rect x="0" y="0" width="220" height="90" fill="#1c2130"/>`;
  for (let x = 0; x < 220; x += 16) s += `<rect x="${x}" y="0" width="8" height="90" fill="#232a3b" opacity=".35"/>`;
  s += `<rect x="0" y="88" width="220" height="2" fill="#563a27"/><rect x="0" y="90" width="220" height="22" fill="#3a2c24"/>`;
  for (let row = 0; row < 3; row++) {
    const py = 95 + row * 6;
    for (let px = -2 - row * 4; px < 220; px += 46) s += `<rect x="${px}" y="${py}" width="44" height="1" fill="#33261f"/>`;
  }

  // dynamic weather window (10,14 -> 58,52)
  const skyBg = wx.isDay
    ? (wx.condition === 'rain' ? '#364b68' : wx.condition === 'snow' ? '#7ea2c2' : wx.overcast ? '#5e7694' : wx.condition === 'cloudy' ? '#6fb2eb' : '#7cc4ff')
    : (wx.condition === 'rain' ? '#0d131d' : '#101722');
  const weatherTitle = `${wx.city ? `${wx.city} · ` : ''}${wx.temp != null ? `${wx.temp}°C · ` : ''}${wx.label}${wx.isDay ? '' : ' (Night)'}`;

  let sky = '';
  if (!wx.isDay) {
    [[16, 20, '0.0'], [40, 18, '0.6'], [50, 28, '1.2'], [28, 32, '1.8'], [20, 40, '2.4'], [46, 42, '3.0']].forEach(([sx, sy, del]) => {
      sky += `<rect x="${sx}" y="${sy}" width="1" height="1" fill="#ffffff" class="tw" style="animation-delay:${del}s"/>`;
    });
    sky += `<rect x="44" y="20" width="6" height="6" fill="#f5f0d8"/><rect x="46" y="20" width="4" height="4" fill="${skyBg}"/>`;
  } else if (!wx.overcast && wx.condition !== 'rain' && wx.condition !== 'snow') {
    sky += `<rect x="44" y="19" width="8" height="8" fill="#ffd84d"/><rect x="43" y="21" width="10" height="4" fill="#ffd84d"/>`;
  }

  // animated drifting clouds
  const cloudFill = wx.isDay ? (wx.condition === 'rain' ? '#9aa8ba' : wx.overcast ? '#cfd8e3' : '#ffffff') : '#5b6577';
  const clouds = (wx.condition === 'cloudy' || wx.condition === 'rain' || wx.condition === 'snow')
    ? [[20, 22, 0], [29, 31, 7], [38, 40, 14]]
    : [[20, 22, 0]];
  for (const [cy, dur, del] of clouds) {
    sky += `<g class="cloud" style="animation-duration:${dur}s;animation-delay:-${del}s"><rect x="12" y="${cy}" width="12" height="3" fill="${cloudFill}"/><rect x="14" y="${cy - 2}" width="7" height="2" fill="${cloudFill}"/></g>`;
  }

  // animated rain or snow particles
  if (wx.condition === 'rain') {
    const drops = [
      [10, '0.00'], [17, '0.23'], [24, '0.46'], [31, '0.69'], [38, '0.92'], [45, '1.15'], [52, '0.18'],
      [11, '0.41'], [18, '0.64'], [25, '0.87'], [32, '1.10'], [39, '0.13'], [46, '0.36'], [53, '0.59'],
    ];
    for (const [rx, del] of drops) {
      sky += `<rect x="${rx}" y="14" width="1" height="3" fill="#a5c8ff" class="rain" style="animation-delay:-${del}s"/>`;
    }
    if (wx.thunder) sky += `<rect x="10" y="14" width="48" height="38" fill="#e0f2fe" opacity="0" class="flash"/>`;
  } else if (wx.condition === 'snow') {
    const flakes = [
      [12, '0.0'], [20, '0.7'], [28, '1.4'], [36, '2.1'], [44, '2.8'], [52, '3.5'],
      [15, '0.4'], [23, '1.1'], [31, '1.8'], [39, '2.5'], [47, '3.2'], [55, '3.9'],
    ];
    for (const [fx, del] of flakes) {
      sky += `<rect x="${fx}" y="14" width="1.5" height="1.5" fill="#ffffff" class="snow" style="animation-delay:-${del}s"/>`;
    }
  }

  s += `<g><title>${esc(weatherTitle)}</title><rect x="8" y="12" width="52" height="42" fill="#11151d"/><rect x="10" y="14" width="48" height="38" fill="${skyBg}"/><g clip-path="url(#sky-${safeId})">${sky}</g><rect x="33" y="14" width="2" height="38" fill="#11151d"/><rect x="10" y="32" width="48" height="2" fill="#11151d"/><rect x="6" y="54" width="56" height="3" fill="#6b4a32"/></g>`;

  // framed pixel-bitmap name plaque centered at x=107.5
  const nm = truncate(d.name.toUpperCase(), 13).replace(/[^A-Z0-9 .-]/g, ' ').trim() || OWNER.toUpperCase().slice(0, 12);
  const tw = pixelTextWidth(nm);
  const plaqueInnerW = Math.max(46, tw + 8);
  const plaqueX = Math.round(107.5 - (plaqueInnerW + 2) / 2);
  s += `<rect x="${plaqueX}" y="10" width="${plaqueInnerW + 2}" height="13" fill="#11151d"/><rect x="${plaqueX + 1}" y="11" width="${plaqueInnerW}" height="11" fill="#f4e9d4"/>`;
  s += `<g shape-rendering="crispEdges">${pixelText(nm, Math.round(107.5 - tw / 2), 13, '#2b2118')}</g>`;

  // wall clock (local time via TZ_OFFSET_MINUTES)
  const mdeg = (wx.localMin || 0) * 6;
  const hdeg = ((wx.localHour || 0) % 12) * 30 + (wx.localMin || 0) / 2;
  const hx = (192 + 3.5 * Math.sin((hdeg * Math.PI) / 180)).toFixed(2);
  const hy = (16 - 3.5 * Math.cos((hdeg * Math.PI) / 180)).toFixed(2);
  const mx = (192 + 5.5 * Math.sin((mdeg * Math.PI) / 180)).toFixed(2);
  const my = (16 - 5.5 * Math.cos((mdeg * Math.PI) / 180)).toFixed(2);
  s += `<circle cx="192" cy="16" r="7" fill="#f4e9d4"/><circle cx="192" cy="16" r="7" fill="none" stroke="#11151d" stroke-width="1.2"/>
<line x1="192" y1="16" x2="${hx}" y2="${hy}" stroke="#2b2118" stroke-width="1"/><line x1="192" y1="16" x2="${mx}" y2="${my}" stroke="#2b2118" stroke-width=".7"/>`;

  // shelves + one book per language + accent items
  s += `<rect x="170" y="44" width="44" height="2" fill="#6b4a32"/><rect x="170" y="46" width="44" height="1" fill="#563a27"/>
<rect x="170" y="62" width="44" height="2" fill="#6b4a32"/><rect x="170" y="64" width="44" height="1" fill="#563a27"/>`;
  const bx = [0, 0];
  d.langs.slice(0, 10).forEach((lang, i) => {
    const shelf = i < 6 ? 0 : 1;
    const bw = 2 + Math.floor(r() * 5);
    const bh = 9 + Math.floor(r() * 4);
    const x = 171 + bx[shelf];
    bx[shelf] += bw + 1;
    const maxRight = shelf === 1 ? 198 : 213;
    if (x + bw > maxRight) return;
    const y = (shelf === 0 ? 44 : 62) - bh;
    const c = langColor(lang);
    s += `<g><title>${esc(lang)}</title><rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="${c}"/><rect x="${x}" y="${y + 2}" width="${bw}" height="1" fill="#000" opacity=".28"/></g>`;
  });
  for (let t = 0; t < 3; t++) {
    const tx = 200 + t * 5;
    s += `<rect x="${tx}" y="56" width="4" height="3" fill="#e3b341"/><rect x="${tx + 1}" y="59" width="2" height="2" fill="#e3b341"/><rect x="${tx}" y="61" width="4" height="1" fill="#9e6a03"/>`;
  }

  // desk + monitor
  s += `<rect x="66" y="66" width="92" height="4" fill="#6b4a32"/><rect x="66" y="70" width="92" height="2" fill="#563a27"/>
<rect x="70" y="72" width="3" height="18" fill="#563a27"/><rect x="151" y="72" width="3" height="18" fill="#563a27"/>
<rect x="82" y="28" width="60" height="36" fill="#3b4252"/><rect x="84" y="30" width="56" height="32" fill="#0b1220"/>
<rect x="109" y="64" width="6" height="3" fill="#3b4252"/><rect x="104" y="66" width="16" height="1" fill="#3b4252"/>`;

  const lines = d.commits.length
    ? d.commits.map((c) => `${truncate(c.repo || c.sha, 12)}: ${truncate(c.msg, 22)}`)
    : ['no recent commits', 'go write some code!'];
  const headerPlus = ['$ git log --oneline', ...lines];
  const fullScroll = [...headerPlus, ...headerPlus];
  const LH = 4.2;
  const scrollDist = (headerPlus.length * LH).toFixed(1);
  let scr = `<g class="scroll" style="--h:-${scrollDist}px">`;
  fullScroll.forEach((l, i) => {
    const isCmd = l.startsWith('$');
    scr += `<text x="86" y="${(35 + i * LH).toFixed(1)}" font-family="ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,monospace" font-size="2.6" fill="${isCmd ? '#c9d1d9' : '#7ee787'}">${esc(truncate(l, 34))}</text>`;
  });
  scr += `</g><rect x="84" y="30" width="56" height="32" fill="#1f6feb" opacity=".06" class="flicker"/>`;
  s += `<g clip-path="url(#scr-${safeId})">${scr}</g>`;

  // keyboard + coffee mug with animated steam + desk lamp with flickering light cone
  s += `<rect x="96" y="63" width="32" height="3" fill="#3b4252"/><rect x="97" y="63" width="30" height="1" fill="#626875"/>
<rect x="138" y="58" width="6" height="8" fill="#d9d2c3"/><rect x="144" y="60" width="2" height="3" fill="#d9d2c3"/>
<rect x="139" y="54" width="1" height="3" fill="#c9d1d9" class="steam" style="animation-delay:0.0s" opacity=".6"/>
<rect x="141" y="54" width="1" height="3" fill="#c9d1d9" class="steam" style="animation-delay:0.5s" opacity=".6"/>
<rect x="143" y="54" width="1" height="3" fill="#c9d1d9" class="steam" style="animation-delay:1.0s" opacity=".6"/>
<rect x="74" y="38" width="2" height="28" fill="#3b4252"/><rect x="70" y="34" width="12" height="5" fill="#f2cc60"/>
<polygon points="70,39 82,39 92,66 62,66" fill="#f2cc60" opacity=".07" class="flicker"/>`;

  // potted swaying plant
  s += `<rect x="36" y="78" width="12" height="12" fill="#9a5b3a"/><rect x="35" y="78" width="14" height="2" fill="#7b492e"/>
<rect x="41" y="62" width="2" height="16" fill="#2ea043" class="sway"/><rect x="36" y="66" width="6" height="3" fill="#2ea043" class="sway"/>
<rect x="43" y="64" width="7" height="3" fill="#2ea043" class="sway"/><rect x="34" y="71" width="7" height="3" fill="#2ea043" class="sway"/>
<rect x="44" y="70" width="6" height="3" fill="#2ea043" class="sway"/>`;

  // chair
  s += `<rect x="110" y="74" width="18" height="3" fill="#30363d"/><rect x="124" y="60" width="3" height="16" fill="#30363d"/><rect x="117" y="77" width="3" height="13" fill="#30363d"/>`;

  // sleeping cat with breathe, tail, and zzz animations
  s += `<g class="breathe"><rect x="176" y="84" width="16" height="6" fill="#e8a65d"/><rect x="188" y="81" width="6" height="5" fill="#e8a65d"/>
<rect x="188" y="80" width="2" height="2" fill="#c47f3a"/><rect x="192" y="80" width="2" height="2" fill="#c47f3a"/><rect x="178" y="86" width="10" height="1" fill="#c47f3a"/></g>
<g class="tail"><rect x="170" y="86" width="7" height="2" fill="#c47f3a"/></g>
<g class="zzz"><g shape-rendering="crispEdges"><rect x="196" y="72" width="4" height="0.8" fill="#9198a1"/><rect x="199.2" y="72.8" width="0.8" height="0.8" fill="#9198a1"/><rect x="198.4" y="73.6" width="0.8" height="0.8" fill="#9198a1"/><rect x="197.6" y="74.4" width="0.8" height="0.8" fill="#9198a1"/><rect x="196.8" y="75.2" width="0.8" height="0.8" fill="#9198a1"/><rect x="196" y="76" width="0.8" height="0.8" fill="#9198a1"/><rect x="196" y="76.8" width="4" height="0.8" fill="#9198a1"/></g></g>`;

  const defs = `<clipPath id="room-${safeId}"><rect width="${W}" height="${H}" rx="12"/></clipPath>
<clipPath id="sky-${safeId}"><rect x="10" y="14" width="48" height="38"/></clipPath>
<clipPath id="scr-${safeId}"><rect x="84" y="30" width="56" height="32"/></clipPath>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(d.name)}'s pixel studio">${style}<defs>${defs}</defs><g clip-path="url(#room-${safeId})"><g transform="scale(4)" shape-rendering="crispEdges">${s}</g></g><text x="866" y="438" text-anchor="end" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',sans-serif" font-size="10" font-weight="600" fill="#ffffff" fill-opacity=".42">@${esc(OWNER)}</text></svg>\n`;
}

/* ------------------------------------------------------------------ */
/* section: about                                                      */
/* ------------------------------------------------------------------ */
function aboutSvg(d) {
  const W = 800, H = 170;
  const bio = d.bio || `${d.langs[0]} developer.${d.latestRepo ? ` Working on ${d.latestRepo} right now.` : ''}`;
  const bioLines = wrap(bio, 58, 2);
  let s = `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="12" fill="#0f131c" stroke="#232a3a"/>
<text x="32" y="36" font-size="11" letter-spacing="3" fill="#39d353">&gt; ABOUT</text>
<text x="32" y="70" font-size="24" font-weight="700" fill="#ffffff">${esc(truncate(d.name.toUpperCase(), 28))}</text>`;
  bioLines.forEach((l, i) => { s += `<text x="32" y="${96 + i * 18}" font-size="12.5" fill="#c3cad6">${esc(l)}</text>`; });
  s += `<text x="32" y="146" font-size="10" letter-spacing="1" fill="#7d8590">${d.user.followers} FOLLOWERS  ·  ${d.repoCount} REPOSITORIES  ·  ${d.stars} STARS</text>`;
  s += `<rect x="662" y="26" width="108" height="108" fill="#dfe9f5" stroke="#8fb4de" stroke-width="3"/>`;
  s += d.avatar
    ? `<image href="${d.avatar}" x="668" y="32" width="96" height="96" style="image-rendering:pixelated" preserveAspectRatio="xMidYMid slice"/>`
    : sprite(OWNER, 668, 38, 12, '#3b82c4');
  return svg(W, H, s);
}

/* ------------------------------------------------------------------ */
/* section: stats                                                      */
/* ------------------------------------------------------------------ */
function statsSvg(d, st) {
  const W = 800, H = 92;
  const cells = [
    [d.commitTotal, 'COMMITS'], [d.prTotal, 'PULL REQS'], [d.stars, 'STARS'], [st.best, 'BEST STREAK'],
  ];
  let s = `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="12" fill="#0f131c" stroke="#232a3a"/>`;
  cells.forEach(([v, label], i) => {
    const cx = 100 + i * 200;
    s += `<text x="${cx}" y="52" text-anchor="middle" font-size="34" font-weight="700" fill="#ffffff">${v}</text>
<text x="${cx}" y="74" text-anchor="middle" font-size="10" letter-spacing="2" fill="#8b949e">${label}</text>`;
    if (i) s += `<rect x="${i * 200}" y="22" width="1" height="48" fill="#232a3a"/>`;
  });
  return svg(W, H, s);
}

/* ------------------------------------------------------------------ */
/* section: projects                                                   */
/* ------------------------------------------------------------------ */
function projectsSvg(d) {
  const W = 800, CW = 392, CH = 100, GAP = 16, TOP = 46;
  const rows = Math.ceil(d.projects.length / 2);
  const H = TOP + rows * (CH + GAP) - GAP + 4;
  let s = `<text x="2" y="26" font-size="15" font-weight="700" letter-spacing="3" fill="#39d353">&gt; PROJECTS</text>`;
  d.projects.forEach((p, i) => {
    const x = (i % 2) * (CW + GAP), y = TOP + Math.floor(i / 2) * (CH + GAP);
    const color = p.color || langColor(p.lang);
    s += `<rect x="${x + 1}" y="${y}" width="${CW - 2}" height="${CH}" rx="10" fill="#0f131c" stroke="#232a3a"/>
<rect x="${x + 14}" y="${y + 14}" width="64" height="64" rx="4" fill="${color}" opacity=".16"/>
${sprite(p.name, x + 18, y + 18, 8, color)}
<text x="${x + 92}" y="${y + 30}" font-size="13" font-weight="700" fill="#e6edf3">${esc(truncate(p.name, 26))}</text>`;
    wrap(p.description || 'A project in progress.', 40, 2).forEach((l, j) => {
      s += `<text x="${x + 92}" y="${y + 48 + j * 13}" font-size="10" fill="#8b949e">${esc(l)}</text>`;
    });
    s += `<text x="${x + 92}" y="${y + 88}" font-size="10" fill="#8b949e">★ ${p.stars}  ·  ${p.forks} forks</text>`;
    if (p.lang) {
      s += `<circle cx="${x + CW - 24 - Math.min(p.lang.length, 14) * 6}" cy="${y + 85}" r="4" fill="${color}"/>
<text x="${x + CW - 16}" y="${y + 88}" text-anchor="end" font-size="10" fill="#8b949e">${esc(truncate(p.lang, 14))}</text>`;
    }
  });
  return svg(W, H, s);
}

/* ------------------------------------------------------------------ */
/* section: activity                                                   */
/* ------------------------------------------------------------------ */
function activitySvg(d, st) {
  const W = 800, H = 196, WEEKS = 26, CELL = 13, GAP = 3;
  const end = new Date(iso(new Date()) + 'T00:00:00Z');
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - end.getUTCDay() - (WEEKS - 1) * 7);
  const days = [];
  for (let dt = new Date(start); dt <= end; dt.setUTCDate(dt.getUTCDate() + 1)) {
    days.push({ date: iso(dt), dow: dt.getUTCDay(), count: d.map.get(iso(dt)) || 0 });
  }
  const max = Math.max(1, ...days.map((x) => x.count));
  const palette = ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'];
  let s = `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="12" fill="#0f131c" stroke="#232a3a"/>
<text x="32" y="36" font-size="11" letter-spacing="3" fill="#39d353">/ ACTIVITY</text>`;
  days.forEach((x, i) => {
    const col = Math.floor(i / 7);
    const lvl = x.count === 0 ? 0 : Math.max(1, Math.ceil((x.count / max) * 4));
    const cx = 32 + col * (CELL + GAP), cy = 56 + x.dow * (CELL + GAP);
    s += `<rect x="${cx}" y="${cy}" width="${CELL}" height="${CELL}" rx="2" fill="${palette[lvl]}"><title>${x.date}: ${x.count}</title>${i === days.length - 1 ? '<animate attributeName="opacity" values="1;.35;1" dur="1.8s" repeatCount="indefinite"/>' : ''
      }</rect>`;
  });
  const mx = 540;
  [
    ['CURRENT STREAK', plural(st.current, 'day')],
    ['BEST STREAK', plural(st.best, 'day')],
    ['TOTAL ACTIVE DAYS', String(st.active)],
  ].forEach(([label, val], i) => {
    s += `<text x="${mx}" y="${62 + i * 44}" font-size="10" letter-spacing="2" fill="#8b949e">${label}</text>
<text x="${mx}" y="${84 + i * 44}" font-size="20" font-weight="700" fill="#ffffff">${esc(val)}</text>`;
  });
  return svg(W, H, s);
}

/* ------------------------------------------------------------------ */
/* README                                                              */
/* ------------------------------------------------------------------ */
function defaultConfigBlock(d) {
  return `<!-- profile-config (edit any value below and save README.md to update graphics automatically)
name: ${d.name}
bio: ${d.bio || `${d.langs[0]} developer.`}
city: ${d.weather.city || 'Chennai'}
lat: ${CFG.lat ?? process.env.WEATHER_LAT ?? 13.0827}
lon: ${CFG.lon ?? process.env.WEATHER_LON ?? 80.2707}
tz: ${CFG.tz ?? process.env.TZ_OFFSET_MINUTES ?? 330}
projects: ${PROJECT_COUNT}
-->`;
}

function readmeTemplate(d, v) {
  const img = (n, alt) => `<img src="./assets/${n}.svg?v=${v}" width="100%" alt="${esc(alt)}" />`;
  return `<div align="center">

${img('room', `${d.name}'s pixel studio`)}

</div>

<sub>The monitor scrolls my latest commits; the shelf holds a book for each language I write; the window reflects live weather &amp; time.</sub>

<a href="https://github.com/${OWNER}">GitHub</a>

${img('about', `About ${d.name}`)}

${img('stats', 'GitHub stats')}

<a href="https://github.com/${OWNER}?tab=repositories">
${img('projects', 'Projects')}
</a>

${img('activity', 'Contribution activity')}

<sub>Pixel Studio · auto-generated from live GitHub data · refreshed hourly</sub>

${defaultConfigBlock(d)}
`;
}

async function syncReadme(d) {
  const v = new Date().toISOString().slice(0, 16).replace(/\D/g, '');
  let existing = '';
  try { existing = await readFile('README.md', 'utf8'); } catch {}

  if (!existing || !existing.includes('./assets/')) {
    return readmeTemplate(d, v);
  }

  let updated = existing.replace(
    /(\.\/assets\/(?:room|about|stats|projects|activity)\.svg)(?:\?v=[0-9]+)?/g,
    `$1?v=${v}`,
  );
  if (!/<!--\s*profile-config/i.test(updated)) {
    updated = `${updated.trimEnd()}\n\n${defaultConfigBlock(d)}\n`;
  }
  return updated;
}

/* ------------------------------------------------------------------ */
/* run                                                                 */
/* ------------------------------------------------------------------ */
const data = await load();
const st = streaks(data.map);
await mkdir('assets', { recursive: true });
await writeFile('assets/room.svg', roomSvg(data));
await writeFile('assets/about.svg', aboutSvg(data));
await writeFile('assets/stats.svg', statsSvg(data, st));
await writeFile('assets/projects.svg', projectsSvg(data));
await writeFile('assets/activity.svg', activitySvg(data, st));
await writeFile('README.md', await syncReadme(data));
console.log(`Generated profile for @${OWNER}: ${data.langs.length} languages, ${data.commits.length} commits, ${data.projects.length} projects.`);

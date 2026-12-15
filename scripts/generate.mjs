// Dynamic pixel-studio profile README generator.
// Zero dependencies (Node 18+). Works for any GitHub account.
//
// Username is taken from (in order): PROFILE_USERNAME, GITHUB_REPOSITORY_OWNER, argv[2].
// Optional env: PROFILE_NAME, PROFILE_BIO, PROJECT_COUNT (default 4), GITHUB_TOKEN.

import { mkdir, writeFile } from 'node:fs/promises';

const OWNER =
  process.env.PROFILE_USERNAME || process.env.GITHUB_REPOSITORY_OWNER || process.argv[2];
if (!OWNER) {
  console.error('Usage: PROFILE_USERNAME=<user> node scripts/generate.mjs');
  process.exit(1);
}
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const PROJECT_COUNT = Math.min(6, Math.max(2, Number(process.env.PROJECT_COUNT) || 4));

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

  // recent commits -> monitor
  const commits = [];
  for (const r of own.slice(0, 5)) {
    try {
      const cs = await rest(`/repos/${r.full_name}/commits?author=${OWNER}&per_page=5`);
      for (const c of cs) {
        commits.push({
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

  return {
    user,
    name: process.env.PROFILE_NAME || user.name || user.login,
    bio: process.env.PROFILE_BIO || user.bio || '',
    langs, commits: commits.slice(0, 10), map, commitTotal, prTotal, projects, avatar,
    stars: own.reduce((s, r) => s + r.stargazers_count, 0),
    repoCount: user.public_repos,
    latestRepo: own[0]?.name,
  };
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
function roomSvg(d) {
  const W = 800, H = 450;
  const r = rng(OWNER);
  let s = '';

  // wall + floor
  s += `<rect width="${W}" height="${H}" fill="#1b2135"/>`;
  for (let x = 0; x < W; x += 24) s += `<rect x="${x}" y="0" width="12" height="330" fill="#1f2640"/>`;
  s += `<rect y="340" width="${W}" height="110" fill="#5b3a27"/>`;
  for (let y = 340; y < H; y += 22) s += `<rect y="${y}" width="${W}" height="3" fill="#47301f"/>`;
  s += `<rect y="330" width="${W}" height="10" fill="#2c1d13"/>`;

  // window
  s += `<rect x="48" y="58" width="164" height="124" fill="#2a2f48"/>
<rect x="56" y="66" width="148" height="108" fill="#6cb8f5"/>
<rect x="156" y="80" width="12" height="24" fill="#ffd23f"/><rect x="150" y="86" width="24" height="12" fill="#ffd23f"/><rect x="153" y="83" width="18" height="18" fill="#ffd23f"/>
<rect x="70" y="84" width="30" height="8" fill="#fff"/><rect x="62" y="90" width="40" height="8" fill="#fff"/>
<rect x="126" y="66" width="8" height="108" fill="#2a2f48"/><rect x="56" y="116" width="148" height="8" fill="#2a2f48"/>
<rect x="40" y="182" width="180" height="10" fill="#4a3a2c"/>`;

  // plant
  s += `<rect x="107" y="240" width="5" height="48" fill="#2f7d3a"/>
<rect x="84" y="250" width="24" height="10" fill="#3fa34d"/><rect x="112" y="238" width="28" height="10" fill="#3fa34d"/>
<rect x="90" y="266" width="18" height="8" fill="#2f7d3a"/><rect x="112" y="262" width="26" height="8" fill="#2f7d3a"/>
<rect x="98" y="226" width="14" height="14" fill="#3fa34d"/>
<rect x="84" y="286" width="56" height="8" fill="#c0653f"/><rect x="88" y="294" width="48" height="36" fill="#a8553a"/>`;

  // name sign
  const nm = truncate(d.name.toUpperCase(), 16);
  const fs = nm.length > 12 ? 15 : nm.length > 9 ? 18 : 22;
  s += `<rect x="338" y="0" width="2" height="26" fill="#8a8f9e"/><rect x="460" y="0" width="2" height="26" fill="#8a8f9e"/>
<rect x="296" y="24" width="208" height="42" fill="#f3efe2" stroke="#3a3a3a" stroke-width="3"/>
<text x="400" y="52" text-anchor="middle" font-size="${fs}" font-weight="700" letter-spacing="3" fill="#222">${esc(nm)}</text>`;

  // clock
  const now = new Date();
  const mdeg = now.getUTCMinutes() * 6;
  const hdeg = (now.getUTCHours() % 12) * 30 + now.getUTCMinutes() / 2;
  s += `<circle cx="690" cy="48" r="24" fill="#f3efe2" stroke="#3a3a3a" stroke-width="4"/>
<rect x="689" y="27" width="2" height="5" fill="#333"/><rect x="689" y="64" width="2" height="5" fill="#333"/>
<rect x="669" y="47" width="5" height="2" fill="#333"/><rect x="706" y="47" width="5" height="2" fill="#333"/>
<line x1="690" y1="48" x2="690" y2="38" stroke="#222" stroke-width="3" transform="rotate(${hdeg.toFixed(1)} 690 48)"/>
<line x1="690" y1="48" x2="690" y2="32" stroke="#222" stroke-width="2" transform="rotate(${mdeg} 690 48)"/>
<line x1="690" y1="52" x2="690" y2="30" stroke="#d33" stroke-width="1">
<animateTransform attributeName="transform" type="rotate" from="0 690 48" to="360 690 48" dur="60s" repeatCount="indefinite"/></line>`;

  // shelves + one book per language
  const shelves = [150, 235];
  for (const y of shelves) s += `<rect x="585" y="${y}" width="200" height="8" fill="#7a4a2a"/><rect x="585" y="${y + 8}" width="200" height="3" fill="#4c2d19"/>`;
  d.langs.forEach((lang, i) => {
    const shelf = i < 6 ? 0 : 1;
    const idx = i < 6 ? i : i - 6;
    const w = 12 + Math.floor(r() * 8), h = 30 + Math.floor(r() * 24);
    // position by accumulating widths deterministically
    d._bx = d._bx || [0, 0];
    const x = 594 + d._bx[shelf];
    d._bx[shelf] += w + 3;
    if (x + w > 780) return;
    const y = shelves[shelf] - h, c = langColor(lang);
    s += `<g><title>${esc(lang)}</title><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>
<rect x="${x}" y="${y + 6}" width="${w}" height="3" fill="#fff" opacity=".35"/>
<rect x="${x}" y="${y + h - 9}" width="${w}" height="3" fill="#fff" opacity=".35"/>
<rect x="${x + w - 3}" y="${y}" width="3" height="${h}" fill="#000" opacity=".25"/></g>`;
    void idx;
  });

  // chair (behind desk)
  s += `<rect x="345" y="222" width="80" height="64" fill="#2b3040"/><rect x="335" y="286" width="100" height="14" fill="#343a4d"/>
<rect x="380" y="300" width="10" height="30" fill="#1c202b"/><rect x="350" y="326" width="70" height="6" fill="#1c202b"/>
<rect x="346" y="332" width="8" height="6" fill="#111"/><rect x="381" y="332" width="8" height="6" fill="#111"/><rect x="416" y="332" width="8" height="6" fill="#111"/>`;

  // desk
  s += `<rect x="225" y="262" width="10" height="68" fill="#6e4528"/><rect x="555" y="262" width="10" height="68" fill="#6e4528"/>
<rect x="215" y="262" width="360" height="12" fill="#8a5a35"/><rect x="215" y="272" width="360" height="3" fill="#5c3a22"/>`;

  // monitor
  s += `<rect x="400" y="250" width="20" height="12" fill="#1a1e29"/><rect x="380" y="257" width="60" height="5" fill="#1a1e29"/>
<rect x="290" y="120" width="240" height="132" fill="#232837" stroke="#0f1219" stroke-width="3"/>
<rect x="299" y="129" width="222" height="114" fill="#0b1f1c"/>
<text x="306" y="143" font-size="9.5" fill="#4fd1a1">$ git log --oneline</text>
<rect x="422" y="135" width="6" height="9" fill="#4fd1a1"><animate attributeName="opacity" values="1;0;1" dur="1s" repeatCount="indefinite"/></rect>`;
  const lines = d.commits.length
    ? d.commits.map((c) => `${c.sha} ${truncate(c.msg, 27)}`)
    : ['no commits yet', 'go write some code!'];
  const n = lines.length;
  const LH = 14;
  const list = [...lines, ...lines];
  s += `<g clip-path="url(#scr)"><g font-size="9.5" fill="#7dffb2">`;
  list.forEach((l, i) => { s += `<text x="306" y="${166 + i * LH}">${esc(l)}</text>`; });
  s += `<animateTransform attributeName="transform" type="translate" from="0 0" to="0 -${n * LH}" dur="${Math.max(6, n * 2.2)}s" repeatCount="indefinite"/></g></g>`;

  // desk items
  s += `<rect x="330" y="256" width="100" height="6" fill="#cfd3dc"/><rect x="450" y="258" width="12" height="4" fill="#cfd3dc"/>
<rect x="540" y="244" width="18" height="18" fill="#f3efe2"/><rect x="558" y="248" width="5" height="9" fill="none" stroke="#f3efe2" stroke-width="2"/>
<rect x="545" y="232" width="2" height="8" fill="#fff" opacity=".5"><animate attributeName="opacity" values=".6;0;.6" dur="2s" repeatCount="indefinite"/></rect>
<rect x="551" y="228" width="2" height="8" fill="#fff" opacity=".5"><animate attributeName="opacity" values="0;.6;0" dur="2s" repeatCount="indefinite"/></rect>
<rect x="236" y="256" width="26" height="6" fill="#4a4f60"/><line x1="249" y1="256" x2="260" y2="214" stroke="#4a4f60" stroke-width="3"/><polygon points="248,208 276,214 262,224" fill="#e8c85a"/>`;

  // cat
  s += `<rect x="610" y="318" width="48" height="22" fill="#e8943a"/><rect x="654" y="310" width="22" height="20" fill="#e8943a"/>
<rect x="654" y="304" width="6" height="7" fill="#e8943a"/><rect x="670" y="304" width="6" height="7" fill="#e8943a"/>
<rect x="598" y="322" width="12" height="6" fill="#e8943a"/><rect x="594" y="312" width="6" height="12" fill="#c9762a"/>
<rect x="622" y="318" width="6" height="22" fill="#c9762a"/><rect x="636" y="318" width="6" height="22" fill="#c9762a"/>
<rect x="660" y="316" width="3" height="3" fill="#222"/><rect x="668" y="316" width="3" height="3" fill="#222"/>`;

  s += `<text x="780" y="438" text-anchor="end" font-size="10" fill="#fff" opacity=".35">@${esc(OWNER)}</text>`;

  const defs = `<clipPath id="card"><rect width="${W}" height="${H}" rx="14"/></clipPath>
<clipPath id="scr"><rect x="299" y="150" width="222" height="93"/></clipPath>`;
  return svg(W, H, `<g clip-path="url(#card)" shape-rendering="crispEdges">${s}</g>`, defs);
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
    s += `<rect x="${cx}" y="${cy}" width="${CELL}" height="${CELL}" rx="2" fill="${palette[lvl]}"><title>${x.date}: ${x.count}</title>${
      i === days.length - 1 ? '<animate attributeName="opacity" values="1;.35;1" dur="1.8s" repeatCount="indefinite"/>' : ''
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
function readme(d) {
  const v = new Date().toISOString().slice(0, 13).replace(/\D/g, '');
  const img = (n, alt) => `<img src="./assets/${n}.svg?v=${v}" width="100%" alt="${esc(alt)}" />`;
  return `<div align="center">

${img('room', `${d.name}'s pixel studio`)}

</div>

<sub>The monitor scrolls my latest commits; the shelf holds a book for each language I write.</sub>

<a href="https://github.com/${OWNER}">GitHub</a>

${img('about', `About ${d.name}`)}

${img('stats', 'GitHub stats')}

<a href="https://github.com/${OWNER}?tab=repositories">
${img('projects', 'Projects')}
</a>

${img('activity', 'Contribution activity')}

<sub>Pixel Studio · auto-generated from live GitHub data · refreshed every 6 hours</sub>
`;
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
await writeFile('README.md', readme(data));
console.log(`Generated profile for @${OWNER}: ${data.langs.length} languages, ${data.commits.length} commits, ${data.projects.length} projects.`);

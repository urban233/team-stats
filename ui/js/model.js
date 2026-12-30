  // Data model: helpers, state, periods and scopes, and the fairness engine.

  // In the app, the core answers. A shared copy is the same page without it.
  const inApp = !!window.__TAURI__;

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const nf = n => Math.round(Number(n) || 0).toLocaleString('en-US');
  const pc = x => ((Number(x) || 0) * 100).toFixed(x && x < 0.1 ? 1 : 0) + '%';
  const plu = (n, w) => `${nf(n)} ${w}${Math.round(n) === 1 ? '' : 's'}`;
  const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const STEPS = 5; // shades of the folder table

  const GH_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
  const REPO_SPEC_RE = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]*)\/([\w.-]+?)(?:\.git)?(?:[\/?#].*)?$/;
  const BOT_RE = /\[bot\]|^(dependabot|renovate|github-actions|claude)\b/i;

  const DEF_RULES = {
    period: 'week:latest',
    scope: 'all',
    depth: 2,
    measure: 'adj',
    orgOnly: true,
    r_del: true, delFree: 100, delPct: 5,
    r_gen: true,
    gen: `*lock.json\n*.lock\n*lock.yaml\nCargo.lock\ngo.sum\n*.min.js\n*.min.css\n*.map\n*.snap\ndist/*\n*/dist/*\nbuild/*\n*/build/*\ntarget/*\n*/target/*\nvendor/*\n*/vendor/*\nnode_modules/*\n*/node_modules/*\n*generated*\n*.pdb\n*.cif\n*.svg\n*.bak*`,
    r_edit: true,
    r_cap: true, cap: 400,
    r_rev: true,
    r_bot: true,
    r_name: true,
    names: '',
    logins: ''
  };

  const LOSS_LABELS = [
    ['gen', 'Generated or third-party files'],
    ['edit', 'Edited lines counted twice'],
    ['del', 'Bulk removals'],
    ['cap', 'Tapered large commits'],
    ['rev', 'Reverts'],
    ['out', 'Left out by hand']
  ];

  // ISO week helpers (UTC, matches Python isocalendar)
  function isoWeekKey(dateStr) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dayNum = dt.getUTCDay() || 7;
    dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((dt - yearStart) / 86400000) + 1) / 7);
    return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function isoWeekBounds(weekKey) {
    const [y, w] = weekKey.split('-W').map(Number);
    const jan4 = new Date(Date.UTC(y, 0, 4));
    const jan4Day = jan4.getUTCDay() || 7;
    const mon = new Date(Date.UTC(y, 0, 4 - (jan4Day - 1) + (w - 1) * 7));
    const sun = new Date(mon.getTime() + 6 * 86400000);
    return [mon.toISOString().slice(0, 10), sun.toISOString().slice(0, 10)];
  }

  function dstr(d) {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || '';
    const [y, m, x] = d.split('-');
    return `${+x} ${MON[m - 1]} ${y}`;
  }

  function dshort(d) {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || '';
    const [, m, x] = d.split('-');
    return `${+x} ${MON[m - 1]}`;
  }

  function ini(name) {
    const w = String(name || '?').trim().split(/[\s._-]+/).filter(Boolean);
    return ((w[0]?.[0] || '?') + (w.length > 1 ? w.at(-1)[0] : '')).toUpperCase();
  }

  const num = (v, d) => Number.isFinite(+v) ? Math.max(0, +v) : d;

  // Global state (supports multiple bundled/loaded projects: orgs & single repos)
  let projects = {};
  let activeProjectId = '';
  const EMPTY = {
    schemaVersion: 2,
    id: 'empty',
    label: 'No project yet',
    kind: 'org',
    generatedAt: '',
    org: '',
    monorepo: '',
    windowDays: 60,
    repos: [],
    members: [],
    commits: [],
    prs: [],
    reports: {},
    rules: {},
    overrides: {}
  };
  let data = EMPTY;
  let cfg = { ...DEF_RULES };
  let over = {};
  let scope = 'all'; // 'all' | 'monorepo' | 'repo:<name>'
  let periodSel = 'week:latest'; // 'week:YYYY-Www' | 'days:N'
  let view = 'overview';
  let shown = 25;
  let prShown = 40;
  let M = null;
  let availableWeeks = [];

  const isSingleRepo = () => data.kind === 'repo';
  const isUserProfile = () => data.kind === 'user';
  const isShared = () => !!data.shared;
  const repoFullPath = r => (r && r.includes('/')) ? r : `${data.org}/${r || data.monorepo}`;
  const projectDisplayName = () => isShared() ? data.label : isUserProfile()
    ? `${data.profile?.name || data.members?.[0]?.name || data.org} (@${data.profile?.login || data.org})`
    : isSingleRepo() ? `${data.org}/${data.monorepo}` : (data.org || data.id || 'project');

  function collectWeeks() {
    const set = new Set(Object.keys(data.reports || {}));
    for (const c of data.commits || []) if (c.d) set.add(isoWeekKey(c.d));
    for (const pr of data.prs || []) {
      if (pr.merged) set.add(isoWeekKey(pr.merged));
      if (pr.created) set.add(isoWeekKey(pr.created));
    }
    return [...set].filter(Boolean).sort().reverse();
  }

  function activeWeekKey() {
    if (periodSel.startsWith('week:')) {
      const k = periodSel.slice(5);
      return k === 'latest' ? (availableWeeks[0] || '') : k;
    }
    return availableWeeks[0] || '';
  }

  function isSingleWeekPeriod() {
    return periodSel.startsWith('week:');
  }

  function getDateWindow() {
    const allDates = (data.commits || []).map(c => c.d).filter(Boolean);
    const latest = allDates.reduce((m, d) => d > m ? d : m, '') || new Date().toISOString().slice(0, 10);
    if (periodSel.startsWith('week:')) {
      const wk = activeWeekKey();
      if (!wk) return { start: '', end: '', label: 'No data', weekKey: '' };
      const [s, e] = isoWeekBounds(wk);
      return { start: s, end: e, label: `${wk} (${dshort(s)} – ${dshort(e)})`, weekKey: wk };
    }
    const days = Number(periodSel.split(':')[1] || 0);
    if (!days) return { start: '', end: '', label: 'All loaded history', weekKey: '' };
    const [y, m, d] = latest.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, d - days + 1)).toISOString().slice(0, 10);
    return { start, end: latest, label: `Last ${days} days (${dshort(start)} – ${dshort(latest)})`, weekKey: '' };
  }

  function repoMatchesScope(repoName) {
    if (scope === 'all') return true;
    if (scope === 'monorepo') return repoName.toLowerCase() === (data.monorepo || '').toLowerCase();
    if (scope.startsWith('repo:')) return repoName === scope.slice(5);
    return true;
  }

  function scopeLabel() {
    if (isUserProfile()) {
      if (scope.startsWith('repo:')) return `Repo: ${scope.slice(5)}`;
      return `All contributed repositories (${(data.repos || []).length})`;
    }
    if (isSingleRepo()) return `Repository: ${data.org}/${data.monorepo}`;
    if (scope === 'all') return `All repositories (${(data.repos || []).length || 'org'})`;
    if (scope === 'monorepo') return `Monorepo only (${data.monorepo})`;
    if (scope.startsWith('repo:')) return `Repository: ${scope.slice(5)}`;
    return 'All repositories';
  }

  function buildReportScopeKey() {
    return scope === 'monorepo' ? 'monorepo' : 'all';
  }

  // Which files count as generated. Answers are remembered, because the patterns rarely change.
  let genCache = { patterns: null };
  function generatedMatcher(patterns) {
    if (genCache.patterns === patterns) return genCache.test;
    const pats = (patterns || '').split('\n').map(x => x.trim()).filter(Boolean);
    const re = pats.length
      ? new RegExp('^(?:' + pats.map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*')).join('|') + ')$', 'i')
      : null;
    const paths = new Map();
    const test = p => {
      let hit = paths.get(p);
      if (hit === undefined) paths.set(p, hit = !!re && (re.test(p) || re.test(p.split('/').pop())));
      return hit;
    };
    genCache = { patterns, test };
    return test;
  }

  // Core analytics computation (preserves OPP fairness engine + adds PRs & reviews)
  function computeModel(win = getDateWindow()) {
    const isGen = generatedMatcher(cfg.gen);

    const aliasMap = new Map(
      cfg.r_name
        ? (cfg.names || '').split('\n').map(l => {
            const i = l.lastIndexOf('=');
            return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()];
          }).filter(x => x[0] && x[1])
        : []
    );
    const loginCfgMap = new Map(
      (cfg.logins || '').split('\n').map(l => {
        const i = l.lastIndexOf('=');
        return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim().replace(/^@/, '')];
      }).filter(x => x[0] && GH_RE.test(x[1]))
    );

    const memberByLogin = new Map();
    const memberByName = new Map();
    for (const m of data.members || []) {
      memberByLogin.set(m.login.toLowerCase(), m);
      memberByName.set(m.name.toLowerCase(), m);
    }

    // Revert detection across scoped commits
    const scopedAll = (data.commits || []).filter(c => repoMatchesScope(c.r || data.monorepo));
    const undone = new Set();
    if (cfg.r_rev) {
      for (const c of scopedAll) {
        if (c.x) undone.add(c.h); // shared copies mark reverts, since they carry no messages
        const m = (c.s || '').match(/^Revert "(.+)"$/);
        if (m) {
          undone.add(c.h);
          const orig = scopedAll.filter(x => x.s === m[1] && x.d <= c.d).sort((a, b) => a.d < b.d ? 1 : -1)[0];
          if (orig) undone.add(orig.h);
        }
      }
    }

    const inWindow = d => !d ? false : ((!win.start || d >= win.start) && (!win.end || d <= win.end));

    // Resolve commits within window
    const wDel = Math.min(100, num(cfg.delPct, 5)) / 100;
    const delFree = num(cfg.delFree, 100);
    const capLim = Math.max(1, num(cfg.cap, 400));
    const lost = { gen: 0, edit: 0, del: 0, cap: 0, rev: 0, out: 0 };

    const R = [];
    for (const rawC of scopedAll) {
      if (!inWindow(rawC.d)) continue;
      if (cfg.r_bot && (BOT_RE.test(rawC.a || '') || BOT_RE.test(rawC.l || ''))) continue;

      let name = aliasMap.get((rawC.a || '').toLowerCase()) || rawC.a || 'Unknown';
      let login = rawC.l || loginCfgMap.get(name.toLowerCase()) || '';
      const mem = (login && memberByLogin.get(login.toLowerCase())) || memberByName.get(name.toLowerCase());
      if (mem) { name = mem.name; login = mem.login; }
      const isOrgMember = !!mem;
      if (cfg.orgOnly && data.members.length && !isOrgMember) continue;

      const c = { ...rawC, a: name, l: login };
      const addSum = c.f.reduce((s, f) => s + (f[0] || 0), 0);
      const delSum = c.f.reduce((s, f) => s + (f[1] || 0), 0);
      const raw = addSum + delSum;
      const o = Object.hasOwn(over, c.h) ? over[c.h] : '';

      if (o === 'full') {
        R.push({ c, add: addSum, del: delSum, raw, adj: raw, loss: {}, why: ['Counted in full by hand'], files: c.f.map(f => [f[2], f[0] + f[1], f[0] + f[1]]) });
        continue;
      }
      if (o === 'out' || undone.has(c.h)) {
        const k = o === 'out' ? 'out' : 'rev';
        lost[k] += raw;
        R.push({ c, add: addSum, del: delSum, raw, adj: 0, loss: { [k]: raw }, why: [o === 'out' ? 'Left out by hand' : 'Revert pair'], files: c.f.map(f => [f[2], f[0] + f[1], 0]) });
        continue;
      }

      let g = 0, ed = 0, PD = 0;
      const tmp = c.f.map(([a, d, p]) => {
        const t = a + d;
        if (cfg.r_gen && isGen(p)) { g += t; return [p, t, 0, 0]; }
        const e = Math.min(a, d);
        if (cfg.r_edit) ed += e;
        PD += d - e;
        return [p, t, (cfg.r_edit ? e : 2 * e) + (a - e), d - e];
      });
      const keep = cfg.r_del && PD > delFree ? delFree + (PD - delFree) * wDel : PD;
      const k = PD ? keep / PD : 1;
      const S = tmp.reduce((s, f) => s + f[2] + f[3] * k, 0);
      const T = cfg.r_cap && S > capLim ? capLim * (1 + Math.log(S / capLim)) : S;
      const q = S ? T / S : 1;
      lost.gen += g; lost.edit += ed; lost.del += PD - keep; lost.cap += S - T;
      const why = [];
      if (g) why.push('Generated / third-party');
      if (PD - keep >= 1) why.push('Bulk removal');
      if (S - T >= 1) why.push('Very large commit');
      if (!why.length && ed) why.push('Edited lines counted once');

      R.push({
        c, add: addSum, del: delSum, raw, adj: T,
        loss: { gen: g, edit: ed, del: PD - keep, cap: S - T },
        why,
        files: tmp.map(f => [f[0], f[1], (f[2] + f[3] * k) * q])
      });
    }

    // Time buckets for sparkline charts
    const B = [];
    let bucketUnit = 'day';
    const dayNum = s => Date.UTC(...s.split('-').map((v, i) => i === 1 ? v - 1 : +v)) / 864e5;
    if (isSingleWeekPeriod() && win.start && win.end) {
      bucketUnit = 'day';
      const s = dayNum(win.start);
      for (let i = 0; i < 7; i++) {
        const dt = new Date((s + i) * 864e5);
        const wd = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i];
        B.push(`${wd} ${dt.getUTCDate()} ${MON[dt.getUTCMonth()]}`);
      }
      B.of = d => Math.max(0, Math.min(6, Math.floor(dayNum(d) - s)));
    } else {
      const ds = R.map(x => x.c.d).sort();
      if (ds.length) {
        const a = dayNum(win.start || ds[0]), b = dayNum(win.end || ds.at(-1));
        if (b - a <= 21) {
          bucketUnit = 'day';
          for (let t = a; t <= b; t++) {
            const dt = new Date(t * 864e5);
            B.push(`${dt.getUTCDate()} ${MON[dt.getUTCMonth()]}`);
          }
          B.of = d => Math.max(0, Math.min(B.length - 1, Math.floor(dayNum(d) - a)));
        } else if (b - a <= 180) {
          bucketUnit = 'week';
          const s = a - (a + 3) % 7;
          for (let t = s; t <= b; t += 7) {
            const dt = new Date(t * 864e5);
            B.push(`Week of ${dt.getUTCDate()} ${MON[dt.getUTCMonth()]}`);
          }
          B.of = d => Math.max(0, Math.min(B.length - 1, Math.floor((dayNum(d) - s) / 7)));
        } else {
          bucketUnit = 'month';
          const [sy, sm] = (win.start || ds[0]).split('-').map(Number);
          const idxOf = d => { const [py, pm] = d.split('-').map(Number); return (py - sy) * 12 + (pm - sm); };
          const totalM = Math.max(0, idxOf(win.end || ds.at(-1)));
          for (let i = 0; i <= totalM; i++) {
            B.push(`${MON[(sm - 1 + i) % 12]} ${sy + Math.floor((sm - 1 + i) / 12)}`);
          }
          B.of = d => Math.max(0, Math.min(B.length - 1, idxOf(d)));
        }
      }
    }

    // Initialize people map with all org members so nobody disappears on quiet weeks
    const D = new Map();
    const ensureDev = (name, login, mem) => {
      const key = (login || name).toLowerCase();
      let d = D.get(key);
      if (!d) {
        const m = mem || (login && memberByLogin.get(login.toLowerCase())) || memberByName.get(name.toLowerCase()) || null;
        d = {
          key,
          a: m ? m.name : name,
          gh: m ? m.login : (login || ''),
          avatarUrl: m ? m.avatarUrl : '',
          isOrg: !!m,
          add: 0, del: 0, raw: 0, adj: 0, n: 0,
          days: new Set(),
          cols: B.map(() => 0),
          fold: new Map(),
          repos: new Map(),
          lost: {},
          first: '', last: '',
          R: [],
          prsOpened: [], prsMerged: [], prsReviewed: new Map()
        };
        D.set(key, d);
      }
      return d;
    };

    for (const m of data.members || []) ensureDev(m.name, m.login, m);

    const dep = +cfg.depth || 2;
    const ix = cfg.measure === 'raw' ? 1 : 2;
    const F = new Map();
    const RepoAgg = new Map();
    for (const r of data.repos || []) {
      if (repoMatchesScope(r.name)) {
        RepoAgg.set(r.name, {
          name: r.name, fullName: r.fullName || (isShared() ? '' : repoFullPath(r.name)), isMonorepo: !!r.isMonorepo, isPrivate: !!r.isPrivate,
          description: r.description || '', language: r.language || '', languageColor: r.languageColor || '',
          add: 0, del: 0, raw: 0, adj: 0, commits: 0, prsOpened: 0, prsMerged: 0, reviews: 0, authors: new Set()
        });
      }
    }

    const prefixRepo = scope === 'all' && !isSingleRepo();
    for (const x of R) {
      const d = ensureDev(x.c.a, x.c.l, null);
      d.add += x.add; d.del += x.del; d.raw += x.raw; d.adj += x.adj; d.n++;
      d.days.add(x.c.d);
      if (B.length) d.cols[B.of(x.c.d)] += x.adj;
      d.R.push(x);
      if (!d.first || x.c.d < d.first) d.first = x.c.d;
      if (!d.last || x.c.d > d.last) d.last = x.c.d;
      for (const k in x.loss) d.lost[k] = (d.lost[k] || 0) + x.loss[k];

      const rn = x.c.r || data.monorepo;
      let rd = d.repos.get(rn);
      if (!rd) d.repos.set(rn, rd = { commits: 0, add: 0, del: 0, raw: 0, adj: 0 });
      rd.commits++; rd.add += x.add; rd.del += x.del; rd.raw += x.raw; rd.adj += x.adj;

      let ra = RepoAgg.get(rn);
      if (!ra) RepoAgg.set(rn, ra = { name: rn, fullName: repoFullPath(rn), isMonorepo: rn === data.monorepo, isPrivate: false, description: '', language: '', languageColor: '', add: 0, del: 0, raw: 0, adj: 0, commits: 0, prsOpened: 0, prsMerged: 0, reviews: 0, authors: new Set() });
      ra.commits++; ra.add += x.add; ra.del += x.del; ra.raw += x.raw; ra.adj += x.adj; ra.authors.add(d.a);

      for (const f of x.files) {
        const fp = f[0].split('/').slice(0, -1).slice(0, dep).join('/') || '(root)';
        const fk = prefixRepo ? `${rn}/${fp}` : fp;
        d.fold.set(fk, (d.fold.get(fk) || 0) + f[2]);
        let fm = F.get(fk);
        if (!fm) F.set(fk, fm = { t: 0, adj: 0, m: new Map() });
        fm.t += f[ix]; fm.adj += f[2];
        fm.m.set(d.key, (fm.m.get(d.key) || 0) + f[ix]);
      }
    }

    // Pull Requests & Reviews
    const scopedPRs = [];
    for (const pr of data.prs || []) {
      if (!repoMatchesScope(pr.r)) continue;
      if (cfg.r_bot && BOT_RE.test(pr.a || '')) continue;
      const openedInWin = inWindow(pr.created);
      const mergedInWin = pr.merged && inWindow(pr.merged);
      const reviewsInWin = (pr.reviews || []).filter(rv => inWindow(rv.d) && !(cfg.r_bot && BOT_RE.test(rv.a || '')));
      if (!openedInWin && !mergedInWin && !reviewsInWin.length) continue;

      const authorMem = memberByLogin.get((pr.a || '').toLowerCase());
      if (cfg.orgOnly && data.members.length && !authorMem && !reviewsInWin.some(rv => memberByLogin.has(rv.a.toLowerCase()))) continue;

      scopedPRs.push({ ...pr, openedInWin, mergedInWin, reviewsInWin });

      let ra = RepoAgg.get(pr.r);
      if (ra) {
        if (openedInWin) ra.prsOpened++;
        if (mergedInWin) ra.prsMerged++;
      }

      if (!cfg.orgOnly || authorMem || !data.members.length) {
        const d = ensureDev(authorMem ? authorMem.name : pr.a, pr.a, authorMem);
        if (openedInWin) d.prsOpened.push(pr);
        if (mergedInWin) d.prsMerged.push(pr);
        if (ra && (openedInWin || mergedInWin)) ra.authors.add(d.a);
      }

      for (const rv of reviewsInWin) {
        if ((rv.a || '').toLowerCase() === (pr.a || '').toLowerCase()) continue;
        const rvMem = memberByLogin.get((rv.a || '').toLowerCase());
        if (cfg.orgOnly && data.members.length && !rvMem) continue;
        const rd = ensureDev(rvMem ? rvMem.name : rv.a, rv.a, rvMem);
        const prKey = `${pr.r}#${pr.n}`;
        if (!rd.prsReviewed.has(prKey)) rd.prsReviewed.set(prKey, { pr, review: rv });
        if (ra) { ra.reviews++; ra.authors.add(rd.a); }
      }
    }

    const devs = [...D.values()].sort((a, b) =>
      (b.adj - a.adj) || (b.prsMerged.length - a.prsMerged.length) || (b.prsReviewed.size - a.prsReviewed.size) || a.a.localeCompare(b.a)
    );
    const usedIds = new Set();
    for (const d of devs) {
      const slug = (d.gh || d.a).normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
      let id = 'person-' + slug, i = 2;
      while (usedIds.has(id)) id = `person-${slug}-${i++}`;
      usedIds.add(id);
      d.id = id;
    }

    const TR = devs.reduce((s, d) => s + d.raw, 0);
    const TA = devs.reduce((s, d) => s + d.adj, 0);
    const TAdd = devs.reduce((s, d) => s + d.add, 0);
    const TDel = devs.reduce((s, d) => s + d.del, 0);
    const TPrOpened = devs.reduce((s, d) => s + d.prsOpened.length, 0);
    const TPrMerged = devs.reduce((s, d) => s + d.prsMerged.length, 0);
    const TPrReviewed = devs.reduce((s, d) => s + d.prsReviewed.size, 0);
    for (const d of devs) {
      d.sr = TR ? d.raw / TR : 0;
      d.sa = TA ? d.adj / TA : 0;
    }

    const repoList = [...RepoAgg.values()].sort((a, b) => (b.adj - a.adj) || (b.commits - a.commits) || (b.prsMerged - a.prsMerged) || (b.isMonorepo - a.isMonorepo));

    return {
      win, R, scopedPRs, lost, devs, F, B, bucketUnit, repoList,
      TR, TA, TAdd, TDel, TPrOpened, TPrMerged, TPrReviewed,
      topCol: Math.max(1, ...devs.flatMap(d => d.cols))
    };
  }

  function getActiveWeekReport() {
    const wk = activeWeekKey();
    const rep = (data.reports || {})[wk];
    if (!rep) return { weekKey: wk, report: null, scoped: null };
    const sk = buildReportScopeKey();
    return { weekKey: wk, report: rep, scoped: rep[sk] || rep.all || null, scopeKey: sk };
  }

  function computeStreaks(cal) {
    if (!cal || !cal.length) return { longest: 0, current: 0, activeDays: 0, total: 0 };
    let longest = 0, run = 0, activeDays = 0, total = 0;
    for (const day of cal) {
      total += day.n || 0;
      if ((day.n || 0) > 0) { activeDays++; run++; if (run > longest) longest = run; }
      else run = 0;
    }
    let current = 0;
    for (let i = cal.length - 1; i >= 0; i--) {
      if ((cal[i].n || 0) > 0) current++;
      else if (i === cal.length - 1) continue; // today may not have a push yet
      else break;
    }
    return { longest, current, activeDays, total };
  }

  // A copy of a project that is safe to publish.
  // It is built from an allow-list: nothing from the source appears unless it is copied here by name.

  function shareProject(source, keepNames) {
    const p = resolveSnapshotPaths(source), kind = p.kind || 'org';
    const src = { ...DEF_RULES, orgOnly: kind !== 'repo', ...(p.rules || {}) };
    const members = p.members || [], low = s => (s || '').toLowerCase();

    const pairs = text => new Map((text || '').split('\n').map(l => {
      const i = l.lastIndexOf('=');
      return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()];
    }).filter(x => x[0] && x[1]));
    const aliases = src.r_name ? pairs(src.names) : new Map(), logins = pairs(src.logins);
    const byLogin = new Map(members.map(m => [low(m.login), m]));
    const byName = new Map(members.map(m => [low(m.name), m]));

    const people = new Map();
    const number = key => people.get(key) || people.set(key, people.size + 1).get(key);
    members.forEach(m => number(low(m.login)));
    const person = (rawName, rawLogin) => {
      if (BOT_RE.test(rawName || '') || BOT_RE.test(rawLogin || '')) return ['Bot [bot]', ''];
      let name = aliases.get(low(rawName)) || rawName || 'Unknown';
      let login = rawLogin || (logins.get(low(name)) || '').replace(/^@+/, '');
      const m = byLogin.get(low(login)) || byName.get(low(name));
      if (m) { name = m.name; login = m.login; }
      if (keepNames) return [name, login];
      const n = number(low(login || name));
      return [`Person ${n}`, `person-${n}`];
    };
    const account = login => BOT_RE.test(login || '') ? 'Bot [bot]' : keepNames ? login || '' : `person-${number(low(login))}`;

    const names = new Map();
    let hidden = 0;
    const repoName = name => names.get(name) || names.set(name, `Repository ${++hidden}`).get(name);
    const repos = (p.repos || []).map(r => {
      const full = r.fullName || (r.name.includes('/') ? r.name : `${p.org || ''}/${r.name}`);
      const personal = !keepNames && (kind === 'user' || byLogin.has(low(full.split('/')[0])));
      const open = r.isPrivate === false && !personal;
      if (open) names.set(r.name, r.name);
      return {
        name: repoName(r.name), fullName: open ? full : '', description: open ? r.description || '' : '',
        isPrivate: r.isPrivate !== false, isMonorepo: !!r.isMonorepo, language: r.language || '', languageColor: r.languageColor || ''
      };
    });

    const all = p.commits || [], undone = new Set();
    for (const c of all) {
      const m = (c.s || '').match(/^Revert "(.+)"$/);
      if (!m) continue;
      undone.add(c.h);
      const orig = all.filter(x => x.s === m[1] && x.d <= c.d).sort((a, b) => a.d < b.d ? 1 : -1)[0];
      if (orig) undone.add(orig.h);
    }
    const isGen = generatedMatcher(src.gen), over = p.overrides || {}, overrides = {};
    const commits = all.map((c, i) => {
      const h = `c${i + 1}`, [a, l] = person(c.a, c.l);
      if (over[c.h] === 'full' || over[c.h] === 'out') overrides[h] = over[c.h];
      return {
        h, r: repoName(c.r || p.monorepo || ''), a, l, d: c.d, s: '',
        f: c.f.map(f => [f[0], f[1], isGen(f[2]) ? '(generated)' : '']), ...(undone.has(c.h) ? { x: 1 } : {})
      };
    });
    const prs = (p.prs || []).map((pr, i) => ({
      r: repoName(pr.r), n: i + 1, t: '', a: account(pr.a), state: pr.state || '', draft: !!pr.draft,
      created: pr.created || '', merged: pr.merged || '', closed: pr.closed || '',
      add: pr.add || 0, del: pr.del || 0, files: pr.files || 0,
      reviews: (pr.reviews || []).map(rv => ({ a: account(rv.a), state: rv.state || '', d: rv.d }))
    }));

    const org = !keepNames && (kind === 'user' || byLogin.has(low(p.org))) ? '' : p.org || '';
    const monorepo = p.monorepo && kind !== 'user' ? repoName(p.monorepo) : '';
    const label = kind === 'org' ? p.label || org
      : kind === 'repo' ? (org && monorepo === p.monorepo ? `${org}/${monorepo}` : monorepo)
      : keepNames ? p.label || org : 'Developer profile';
    const rules = Object.fromEntries(Object.keys(DEF_RULES).map(k => [k, src[k]]));
    Object.assign(rules, { scope: 'all', gen: '(generated)', names: '', logins: '' });
    if (String(rules.period).startsWith('week:')) rules.period = 'week:latest';

    const out = {
      schemaVersion: 2, id: 'shared', label, kind, shared: { names: !!keepNames },
      generatedAt: p.generatedAt || '', org, monorepo,
      windowDays: p.windowDays || 0, sinceDate: p.sinceDate || '',
      repos,
      members: members.map((m, i) => keepNames
        ? { login: m.login, name: m.name, avatarUrl: m.avatarUrl || '', htmlUrl: m.htmlUrl || '' }
        : { login: `person-${i + 1}`, name: `Person ${i + 1}`, avatarUrl: '', htmlUrl: '' }),
      commits, prs, reports: {}, rules, overrides
    };
    if (p.prsSince !== undefined) out.prsSince = p.prsSince;
    if (kind === 'user') {
      out.calendar = (p.calendar || []).map(x => ({ d: x.d, n: x.n }));
      out.ghTotals = { calendarTotal: p.ghTotals?.calendarTotal || 0, restrictedContributions: p.ghTotals?.restrictedContributions || 0 };
      if (keepNames && p.profile) {
        out.profile = Object.fromEntries(['login', 'name', 'bio', 'company', 'location', 'avatarUrl', 'htmlUrl', 'followers', 'ownedRepos']
          .filter(k => k in p.profile).map(k => [k, p.profile[k]]));
      }
    }
    return out;
  }

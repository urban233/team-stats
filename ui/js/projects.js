  // Projects: normalising and switching.

  function resolveSnapshotPaths(snap) {
    if (!Array.isArray(snap.paths) || !snap.paths.length) return snap;
    const tbl = snap.paths;
    const commits = (snap.commits || []).map(c => ({
      ...c,
      f: (c.f || []).map(item => [item[0], item[1], typeof item[2] === 'number' ? (tbl[item[2]] || '') : item[2]])
    }));
    return { ...snap, commits, paths: undefined };
  }

  function normalizeProject(rawSnap) {
    const snap = resolveSnapshotPaths(rawSnap || {});
    const kind = snap.kind || ((snap.repos || []).length === 1 && snap.org && snap.monorepo && snap.org.toLowerCase() !== snap.monorepo.toLowerCase() ? 'repo' : 'org');
    const id = snap.id || (kind === 'user' ? `@${snap.org}` : kind === 'repo' ? `${snap.org}/${snap.monorepo}` : (snap.org || 'project'));
    const label = snap.label || (kind === 'user' ? `@${snap.org} (Profile)` : kind === 'repo' ? id : `${snap.org || id} (Org)`);
    return {
      schemaVersion: 2,
      id, label, kind,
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
      overrides: {},
      ...snap,
      id, label, kind
    };
  }

  function saveCurrentProjectState() {
    if (!activeProjectId || !projects[activeProjectId]) return;
    projects[activeProjectId] = { ...data, rules: { ...cfg, scope, period: periodSel }, overrides: { ...over } };
  }

  function activateProject(id, render = true) {
    const snap = projects[id];
    if (!snap) return;
    activeProjectId = id;
    data = snap;
    cfg = { ...DEF_RULES, orgOnly: snap.kind !== 'repo', ...(snap.rules || {}) };
    over = { ...(snap.overrides || {}) };
    scope = snap.kind === 'repo' ? 'all' : (cfg.scope || 'all');
    availableWeeks = collectWeeks();
    const hasReports = Object.keys(data.reports || {}).length > 0;
    if (cfg.period && (cfg.period.startsWith('days:') || cfg.period.startsWith('week:'))) {
      periodSel = cfg.period;
    } else if (snap.kind === 'user') {
      periodSel = 'days:60';
    } else if (snap.kind === 'repo' && !hasReports) {
      periodSel = 'days:0';
    } else {
      periodSel = availableWeeks.length ? 'week:' + availableWeeks[0] : 'days:30';
    }
    fillRulesForm();
    if (render) {
      if (view.startsWith('person-')) { view = 'overview'; history.replaceState(null, '', '#overview'); }
      shown = 25;
      draw();
    }
  }

  function putProject(rawSnap, show = true) {
    saveCurrentProjectState();
    const snap = normalizeProject(rawSnap);
    delete projects.empty;
    projects[snap.id] = snap;
    if (show || !projects[activeProjectId]) activateProject(snap.id, true);
    else draw();
  }

  function loadBundle(raw) {
    projects = {};
    if (raw && raw.schemaVersion === 3 && raw.projects && typeof raw.projects === 'object') {
      for (const [id, p] of Object.entries(raw.projects)) {
        const norm = normalizeProject({ ...p, id });
        projects[norm.id] = norm;
      }
      const startId = (raw.activeProject && projects[raw.activeProject]) ? raw.activeProject : Object.keys(projects)[0];
      if (startId) activateProject(startId, true);
    } else {
      const norm = normalizeProject(raw || data);
      projects[norm.id] = norm;
      activateProject(norm.id, true);
    }
  }

  // Sync rules form fields
  const ruleFields = ['depth', 'measure', 'orgOnly', 'r_del', 'delFree', 'delPct', 'r_gen', 'gen', 'r_edit', 'r_cap', 'cap', 'r_rev', 'r_bot', 'r_name', 'names', 'logins'];
  function fillRulesForm() {
    for (const k of ruleFields) {
      const e = $(k);
      if (!e) continue;
      if (e.type === 'checkbox') e.checked = !!cfg[k];
      else e.value = cfg[k];
    }
    $('cfg-mono').value = data.monorepo || '';
  }

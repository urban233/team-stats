  // Start-up: theme, routing and events.

  applyTheme();
  for (const b of document.querySelectorAll('[data-set-theme]')) b.onclick = () => {
    theme = b.dataset.setTheme;
    try { localStorage.setItem('theme', theme); } catch {}
    applyTheme();
  };

  // The sidebar is a panel in a wide window and lies over the page in a narrow one.
  const narrowWindow = matchMedia('(max-width: 860px)');
  function showSidebar(on) {
    document.body.classList.toggle('no-sidebar', !on);
    $('sidebar-btn').setAttribute('aria-expanded', on);
  }
  let wantsSidebar = true;
  try { wantsSidebar = localStorage.getItem('sidebar') !== 'hidden'; } catch {}
  const fitSidebar = () => showSidebar(!narrowWindow.matches && wantsSidebar);
  fitSidebar();
  narrowWindow.addEventListener('change', fitSidebar);
  $('sidebar-btn').onclick = () => {
    const on = document.body.classList.contains('no-sidebar');
    showSidebar(on);
    if (narrowWindow.matches) return;
    wantsSidebar = on;
    try { localStorage.setItem('sidebar', on ? 'shown' : 'hidden'); } catch {}
    redrawTimeline();
  };

  const toTop = () => $('main').scrollTo(0, 0);
  function redraw() { shown = 25; prShown = 40; draw(); }

  function route() {
    const h = location.hash.slice(1);
    const next = pages().some(p => p[0] === h) || h.startsWith('person-') ? h : h === 'main' ? view : 'overview';
    const changed = next !== view;
    view = next;
    redraw();
    if (narrowWindow.matches) showSidebar(false);
    if (changed) toTop();
  }
  addEventListener('hashchange', route);

  function redrawTimeline() {
    if (!M) return;
    const d = view.startsWith('person-') ? M.devs.find(x => x.id === view) : null;
    drawTimeline(d ? d.key : null);
  }
  let lastWidth = innerWidth, resizeTimer;
  addEventListener('resize', () => {
    if (innerWidth === lastWidth) return;
    lastWidth = innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(redrawTimeline, 120);
  });

  // Toolbar
  $('project-select').onchange = e => {
    const v = e.target.value;
    if (v === '__add__') {
      e.target.value = activeProjectId;
      location.hash = '#projects';
      setTimeout(() => $('add-input').focus(), 60);
      return;
    }
    saveCurrentProjectState();
    activateProject(v, true);
  };
  $('repo-filter').onchange = e => { scope = e.target.value; redraw(); };
  $('period').onchange = e => { periodSel = e.target.value; redraw(); };
  const stepWeek = by => {
    const wk = availableWeeks[availableWeeks.indexOf(activeWeekKey()) + by];
    if (wk) { periodSel = 'week:' + wk; redraw(); }
  };
  $('week-prev').onclick = () => stepWeek(1);
  $('week-next').onclick = () => stepWeek(-1);

  // Rules
  let inputTimer;
  const soon = () => { clearTimeout(inputTimer); inputTimer = setTimeout(draw, 150); };
  for (const k of ruleFields) {
    $(k).addEventListener('input', e => {
      const t = e.target;
      cfg[k] = t.type === 'checkbox' ? t.checked : typeof DEF_RULES[k] === 'number' ? num(t.value || DEF_RULES[k], DEF_RULES[k]) : t.value;
      soon();
    });
  }
  $('cfg-mono').addEventListener('input', e => {
    data.monorepo = e.target.value.trim();
    for (const r of data.repos || []) r.isMonorepo = r.name.toLowerCase() === data.monorepo.toLowerCase();
    soon();
  });
  $('reset').onclick = () => {
    // Names and usernames describe the team, so they are not part of the defaults.
    cfg = { ...DEF_RULES, orgOnly: data.kind !== 'repo', names: cfg.names, logins: cfg.logins };
    fillRulesForm();
    draw();
  };

  for (const s of document.querySelectorAll('.sort')) s.onchange = redraw;
  $('pr-state-filter').onchange = $('pr-author-filter').onchange = () => { prShown = 40; drawPRs(); };

  // Pointer: timeline and calendar
  document.addEventListener('pointermove', e => {
    const cell = e.target.closest?.('[data-tip]');
    if (cell) {
      const [title, value, name] = cell.dataset.tip.split('|');
      showTip(e, 'cell', title, [[value, name]]);
      return;
    }
    if ($('tip').dataset.from === 'cell') $('tip').hidden = true;
    hoverTimeline(e);
  });
  addEventListener('scroll', () => { $('tip').hidden = true; }, { passive: true, capture: true });

  document.addEventListener('click', e => {
    const hit = sel => e.target.closest?.(sel);
    let b;
    if (hit('.plot')) clickTimeline(e);
    else if ((b = hit('[data-more]'))) {
      if (b.dataset.more === 'prs') prShown += 40; else shown += 35;
      const y = $('main').scrollTop; draw(); $('main').scrollTo(0, y);
    } else if ((b = hit('.repo-focus-btn'))) { scope = scope === b.dataset.repo && b.matches('.row') ? 'all' : b.dataset.repo; if (narrowWindow.matches) showSidebar(false); redraw(); toTop(); }
    else if ((b = hit('[data-pick]'))) pick(b.dataset.pick);
    else if (hit('#close-details')) closeDetails();
    else if ((b = hit('[data-pick-week]'))) { periodSel = 'week:' + b.dataset.pickWeek; redraw(); }
    else if ((b = hit('[data-switch-project]'))) { saveCurrentProjectState(); activateProject(b.dataset.switchProject, true); location.hash = '#overview'; }
    else if ((b = hit('.open-profile-btn'))) openProfile(b.dataset.userLogin);
  });
  function closeDetails() {
    const row = document.querySelector('[data-pick][aria-selected] button');
    if (picked) pick(picked);
    row?.focus();
  }
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (narrowWindow.matches) { showSidebar(false); $('sidebar-btn').focus(); }
    else if (!$('details').hidden) closeDetails();
  });
  document.addEventListener('change', e => {
    const h = e.target.dataset?.h;
    if (!h) return;
    if (e.target.value) over[h] = e.target.value; else delete over[h];
    draw();
  });

  function openProfile(login) {
    const key = Object.keys(projects).find(k => k.toLowerCase() === '@' + login.toLowerCase());
    if (key) {
      saveCurrentProjectState();
      activateProject(key, true);
      location.hash = '#overview';
      return;
    }
    $('add-input').value = '@' + login;
    say('add-status', `Add @${login} as a project to see their work in all repositories.`);
    location.hash = '#projects';
  }

  const copyText = (btn, text) => {
    const done = () => {
      const old = btn.dataset.label ||= btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = old; }, 1800);
    };
    navigator.clipboard.writeText(text).then(done, () => { btn.textContent = 'Copying was blocked'; });
  };
  $('copy-md').onclick = e => copyText(e.currentTarget, buildMarkdownReport());

  // A picture that does not load leaves the initials below it.
  document.addEventListener('error', e => { if (e.target.closest?.('.av')) e.target.remove(); }, true);

  // A shared copy holds its data. The app asks for it.
  if (inApp) startApp().catch(e => {
    $('title').textContent = 'The projects could not be opened';
    $('v-overview').classList.add('no-data');
    $('sub').textContent = String(e);
  });
  else {
    loadBundle({ schemaVersion: 3, projects: { shared: JSON.parse($('shared-data').textContent) } });
    route();
  }

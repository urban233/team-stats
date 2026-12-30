  // What only the app can do: projects, sign-in, updates, reports and files. The core does the work.

  const call = (command, args) => window.__TAURI__.core.invoke(command, args);
  const app = { login: '', via: '', browserSignIn: false, cli: false, claude: false, auto: false, reportOk: false,
    jobs: {}, problems: {}, code: null, writing: new Set(), reportProblems: {} };

  const isEmpty = () => !!projects.empty;
  const repoWord = n => n === 1 ? '1 repository' : `${n} repositories`;

  async function startApp() {
    loadBundle(data);
    window.__TAURI__.event.listen('core', e => heard(e.payload));
    const { projects: saved, active, broken, jobs, ...rest } = await call('load');
    Object.assign(app, rest);
    for (const id of jobs) app.jobs[id] = {};
    if (Object.keys(saved).length) loadBundle({ schemaVersion: 3, activeProject: active, projects: saved });
    for (const id in projects) seen[id] = choices(id);
    if (broken.length) app.problems[''] = `This project file could not be read, so its project is missing: ${broken.join(', ')}`;
    revealed = false;
    if (isEmpty() && location.hash !== '#projects') location.hash = '#projects';
    else route();
  }

  // Rules and choices are saved shortly after they change.
  const seen = {};
  let saveTimer;
  function choices(id) {
    const p = projects[id], rules = { ...p.rules };
    if (String(rules.period).startsWith('week:')) rules.period = 'week:latest';
    return JSON.stringify({ rules, overrides: p.overrides || {}, monorepo: p.monorepo || '' });
  }
  function keepChoices() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveChoices, 400);
  }
  async function saveChoices() {
    clearTimeout(saveTimer);
    if (isEmpty()) return;
    saveCurrentProjectState();
    const id = activeProjectId, now = choices(id);
    if (seen[id] === now) return;
    seen[id] = now;
    await call('save_choices', { id, choices: JSON.parse(now) }).catch(e => { app.problems[id] = String(e); drawNotice(); });
  }

  // News from the core
  async function heard(news) {
    const { id } = news;
    if (news.kind === 'progress') {
      app.jobs[id] = news;
      drawJobs();
    } else if (news.kind === 'updated') {
      const added = !projects[id] || isEmpty();
      if (id === activeProjectId) await saveChoices();
      delete app.jobs[news.job];
      delete app.problems[news.job];
      const fresh = await call('project', { id });
      if (!fresh) return;
      if (news.job !== id) delete projects[news.job];
      const show = added || id === activeProjectId || news.job === activeProjectId;
      putProject(fresh, show);
      seen[id] = choices(id);
      if (!Object.keys(app.jobs).some(j => !projects[j])) $('add-status').textContent = '';
      if (added) {
        $('add-input').value = '';
        call('open_project', { id });
        location.hash = '#overview';
      }
    } else if (news.kind === 'failed') {
      delete app.jobs[id];
      if (projects[id]) app.problems[id] = `The update did not work, and the earlier data is still here. ${news.error}`;
      else $('add-status').textContent = `${id} was not added. ${news.error}`;
      draw();
    } else if (news.kind === 'account') {
      app.code = null;
      Object.assign(app, { login: news.login, via: news.via });
      $('account-status').textContent = news.error || '';
      drawAccount();
    } else if (news.kind === 'report') {
      const key = `${id} ${news.week}`;
      app.writing.delete(key);
      if (news.error) app.reportProblems[key] = news.error;
      else {
        delete app.reportProblems[key];
        const reports = { ...projects[id]?.reports, [news.week]: news.report };
        if (projects[id]) projects[id].reports = reports;
        if (id === activeProjectId) data.reports = reports;
      }
      draw();
    }
  }

  // Drawing
  const jobText = job => !job.total ? 'Updating' : `Updating ${job.done} of ${job.total}`;

  function problemsOf(id) {
    const failed = Object.entries(projects[id]?.failed || {});
    return [app.problems[id], failed.length ? `${repoWord(failed.length)} could not be read and ${failed.length === 1 ? 'keeps its' : 'keep their'} earlier data: ${failed.map(([name, why]) => `${name} (${why.replace(/\.$/, '')})`).join(', ')}.` : ''].filter(Boolean).join(' ');
  }

  // The list of projects shows their problems itself.
  function drawNotice() {
    $('notice').textContent = [app.problems[''], view === 'projects' ? '' : problemsOf(activeProjectId)].filter(Boolean).join(' ');
  }

  function drawJobs() {
    const job = app.jobs[activeProjectId], btn = $('update-btn');
    btn.hidden = isEmpty();
    btn.disabled = !!job;
    btn.textContent = job ? jobText(job) : 'Update';
    $('projects-list').innerHTML = isEmpty() ? '<li><span>No projects yet.</span></li>' : Object.values(projects).map(p => {
      const at = p.generatedAt ? new Date(p.generatedAt) : null, j = app.jobs[p.id];
      return `<li><button type="button" class="text" data-switch-project="${esc(p.id)}"${p.id === activeProjectId ? ' aria-current="true"' : ''}>${esc(p.label || p.id)}</button>
        <span>${plu((p.commits || []).length, 'commit')}${j ? `. ${jobText(j)}${j.repo ? `, last ${esc(j.repo)}` : ''}` : at ? `, updated ${at.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}</span>
        <div class="controls"><button type="button" class="quiet" data-update="${esc(p.id)}" aria-label="Update ${esc(p.label || p.id)}"${j ? ' disabled' : ''}>Update</button><button type="button" class="quiet" data-remove="${esc(p.id)}" aria-label="Remove ${esc(p.label || p.id)}"${j ? ' disabled' : ''}>Remove</button></div>
        ${problemsOf(p.id) ? `<p class="problem">${esc(problemsOf(p.id))}</p>` : ''}</li>`;
    }).join('');
    const adding = Object.keys(app.jobs).filter(id => !projects[id]);
    $('add-btn').disabled = adding.length > 0;
    $('add-btn').textContent = adding.length ? 'Adding' : 'Add project';
    if (adding.length) {
      const j = app.jobs[adding[0]];
      $('add-status').textContent = `Loading ${adding[0]}${j.total ? `: ${j.done} of ${repoWord(j.total)} read` : ''}. The first time can take several minutes for large repositories.`;
    }
  }

  function drawAccount() {
    const el = $('account');
    if (app.code) {
      el.innerHTML = `<p>Enter this code on GitHub to sign in:</p><p class="sign-in-code">${esc(app.code)}</p>
        <div class="controls"><button type="button" class="main" data-account="open">Open GitHub</button><button type="button" data-account="cancel">Cancel</button></div>`;
    } else if (app.login) {
      el.innerHTML = `<p>Signed in as <b>@${esc(app.login)}</b>${app.via === 'cli' ? ', with the sign-in of the GitHub CLI' : ''}.</p>
        <div class="controls"><button type="button" data-account="out">Sign out</button></div>`;
    } else {
      el.innerHTML = `<p>Without signing in, only public repositories can be read, and without their pull requests.</p>
        ${app.browserSignIn || app.cli ? '' : '<p class="note">To sign in, install the GitHub CLI and run <code>gh auth login</code>. Then open Team Stats again.</p>'}
        <div class="controls">${app.browserSignIn ? '<button type="button" class="main" data-account="in">Sign in with GitHub</button>' : ''}
        ${app.cli ? `<button type="button"${app.browserSignIn ? '' : ' class="main"'} data-account="cli">Use the GitHub CLI’s sign-in</button>` : ''}</div>`;
    }
    $('auto-update').checked = app.auto;
  }

  function drawProjects() {
    drawNotice();
    drawJobs();
    drawAccount();
    $('share-btn').disabled = isEmpty();
  }

  // Asks before something that cannot be undone or that sends data away.
  function ask(title, text, yes) {
    const box = $('ask');
    $('ask-title').textContent = title;
    $('ask-text').textContent = text;
    $('ask-yes').textContent = yes;
    box.returnValue = '';
    box.showModal();
    return new Promise(done => box.addEventListener('close', () => done(box.returnValue === 'yes'), { once: true }));
  }

  // Actions
  async function update(id) {
    app.jobs[id] = {};
    delete app.problems[id];
    drawProjects();
    await saveChoices();
    await call('update', { id }).catch(error => heard({ kind: 'failed', id, error }));
  }

  async function writeReport(week) {
    if (!app.reportOk) {
      const ok = await ask('Send this week to Claude?', 'Claude Code runs on this computer with your own account. It gets the names of the people, commit messages, pull request titles, folder names and figures of the week. It gets no code.\n\nThis uses your Claude plan or credit. You will not be asked again.', 'Write the report');
      if (!ok) return;
      app.reportOk = true;
    }
    const id = activeProjectId;
    app.writing.add(`${id} ${week}`);
    delete app.reportProblems[`${id} ${week}`];
    draw();
    await call('write_report', { id, week, prompt: reportPrompt(week) }).catch(error => heard({ kind: 'report', id, week, error }));
  }

  async function remove(id) {
    const label = projects[id].label || id;
    if (!await ask(`Remove ${label}?`, 'This deletes its data, rules and weekly reports from this computer, and the local copies of its repositories. GitHub stays as it is.', 'Remove')) return;
    try {
      await call('remove', { id });
    } catch (e) {
      app.problems[id] = String(e);
      return draw();
    }
    delete projects[id];
    delete app.problems[id];
    const next = Object.keys(projects)[0];
    if (!next) loadBundle(EMPTY);
    else if (id === activeProjectId) activateProject(next, true);
    else draw();
  }

  const account = {
    async in() { app.code = await call('sign_in'); },
    async cli() { Object.assign(app, await call('sign_in_with_cli')); },
    async open() { await call('open_link', { url: 'https://github.com/login/device' }); },
    async cancel() { await call('cancel_sign_in'); app.code = null; },
    async out() { await call('sign_out'); app.login = app.via = ''; }
  };

  if (inApp) {
    $('update-btn').onclick = () => update(activeProjectId);
    $('auto-update').onchange = e => { app.auto = e.target.checked; call('set_auto', { on: app.auto }); };
    $('add-form').onsubmit = async e => {
      e.preventDefault();
      const status = $('add-status');
      status.textContent = 'Looking for it on GitHub.';
      $('add-btn').disabled = true;
      try {
        const days = $('add-days').value;
        const id = await call('add', { input: $('add-input').value, days: days === '' ? null : +days });
        if (projects[id]) status.textContent = `${id} is here already, and is being updated.`;
        app.jobs[id] ||= {};
      } catch (error) { status.textContent = String(error); }
      drawJobs();
    };
    $('import-btn').onclick = async () => {
      try {
        const names = await call('import');
        if (!names) return;
        for (const id of names) {
          putProject(await call('project', { id }), id === names[0]);
          seen[id] = choices(id);
        }
        $('import-status').textContent = `Imported ${joinWords(names)}. Update to add what happened since.`;
      } catch (error) { $('import-status').textContent = String(error); }
    };
    $('share-btn').onclick = async () => {
      try {
        saveCurrentProjectState();
        const copy = shareProject(projects[activeProjectId], $('share-names').checked);
        const saved = await call('share', { project: JSON.stringify(copy), name: data.org || 'project' });
        if (saved) $('share-status').textContent = `Saved as ${saved}. Open it once to check it before you send it.`;
      } catch (error) { $('share-status').textContent = String(error); }
    };
    document.addEventListener('click', async e => {
      const hit = sel => e.target.closest?.(sel);
      let b;
      if ((b = hit('a[href^="https:"]'))) { e.preventDefault(); call('open_link', { url: b.href }); }
      else if ((b = hit('[data-update]'))) update(b.dataset.update);
      else if ((b = hit('[data-remove]'))) remove(b.dataset.remove);
      else if ((b = hit('[data-write-report]'))) writeReport(b.dataset.writeReport);
      else if ((b = hit('[data-switch-project]'))) call('open_project', { id: b.dataset.switchProject });
      else if ((b = hit('[data-account]'))) {
        b.disabled = true;
        $('account-status').textContent = '';
        await account[b.dataset.account]().catch(error => { $('account-status').textContent = String(error); });
        drawAccount();
      }
    });
    $('project-select').addEventListener('change', () => { if (!isEmpty()) call('open_project', { id: activeProjectId }); });
  }

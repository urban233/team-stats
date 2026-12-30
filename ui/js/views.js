  // Views: everything that turns the model into markup.

  const sectionOf = v => v.startsWith('person-') ? 'person' : v;
  const PAGES = [['overview', 'Overview'], ['reports', 'Reports'], ['prs', 'Pull requests'], ['commits', 'Commits'], ['rules', 'Rules'], ['projects', 'Projects']];
  const pages = () => isShared() ? PAGES.filter(p => p[0] === 'overview' || p[0] === 'rules') : PAGES;
  const mix = p => `color-mix(in srgb,var(--mark) ${p}%,var(--ground))`;

  const avatarHtml = (p, size = '') =>
    `<span class="av ${size}" aria-hidden="true">${esc(ini(p.name || p.a || p.login))}${p.avatarUrl ? `<img src="${esc(p.avatarUrl)}" alt="" loading="lazy">` : ''}</span>`;
  const ghLink = d => d.gh && data.shared?.names !== false ? `<a href="https://github.com/${esc(d.gh)}" target="_blank" rel="noopener">@${esc(d.gh)}</a>` : '';
  const diff = (add, del) => `<span class="diff"><span class="add">+${nf(add)}</span> <span class="del">−${nf(del)}</span></span>`;
  const list = items => (items || []).length ? `<ul class="points">${items.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
  const tags = items => (items || []).length ? `<p class="tags">${items.map(t => `<span>${esc(t)}</span>`).join('')}</p>` : '';
  const isQuiet = d => !d.n && !d.prsMerged.length && !d.prsOpened.length && !d.prsReviewed.size;
  const reportFor = (members, d) => (members || {})[d.gh] || (members || {})[d.a] || null;
  const repoLabel = name => isUserProfile() && name.startsWith(data.org + '/') ? name.slice(data.org.length + 1) : name;
  const weekSpan = wk => { const [s, e] = isoWeekBounds(wk); return `${dshort(s)} – ${dshort(e)}`; };
  const weekName = wk => `Week ${+wk.split('-W')[1]}`;
  const breakable = s => esc(s).replace(/[/_]/g, '$&<wbr>');
  const joinWords = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`;

  function populateHeaderControls() {
    const single = isSingleRepo(), userMode = isUserProfile();
    const ids = Object.keys(projects), repos = data.repos || [];

    const pSel = $('project-select');
    pSel.innerHTML = ids.map(id => `<option value="${esc(id)}">${esc(projects[id].label || id)}</option>`).join('') +
      (isShared() ? '' : '<option value="__add__">Add another project…</option>');
    if (projects[activeProjectId]) pSel.value = activeProjectId;

    const rf = $('repo-filter');
    rf.hidden = single;
    rf.innerHTML = `<option value="all">All ${repos.length} repositories</option>` +
      (userMode || !repos.some(r => r.isMonorepo) || repos.length < 2 ? '' : '<option value="monorepo">Monorepo only</option>') +
      (repos.length ? `<optgroup label="One repository">${repos.map(r => `<option value="repo:${esc(r.name)}">${esc(r.name)}</option>`).join('')}</optgroup>` : '');
    if (![...rf.options].some(o => o.value === scope)) scope = 'all';
    rf.value = scope;

    availableWeeks = collectWeeks();
    const ps = $('period');
    const wkOpts = availableWeeks.slice(0, 52).map(wk =>
      `<option value="week:${wk}">${weekName(wk)}, ${weekSpan(wk)}${wk.slice(0, 4) !== availableWeeks[0].slice(0, 4) ? ' ' + wk.slice(0, 4) : ''}${data.reports?.[wk] ? ' (report)' : ''}</option>`).join('');
    ps.innerHTML = '<optgroup label="Longer periods">' +
      [7, 14, 30, 60, 90, 365].map(n => `<option value="days:${n}">Last ${n} days</option>`).join('') +
      '<option value="days:0">All history</option></optgroup>' +
      (wkOpts ? `<optgroup label="Weeks">${wkOpts}</optgroup>` : '');
    if (periodSel === 'week:latest' && availableWeeks.length) periodSel = 'week:' + availableWeeks[0];
    if (![...ps.options].some(o => o.value === periodSel)) {
      if (/^week:\d{4}-W\d{2}$/.test(periodSel) && availableWeeks.includes(periodSel.slice(5))) {
        // Weeks older than the menu's 52 can still be picked on the timeline.
        const wk = periodSel.slice(5);
        ps.insertAdjacentHTML('beforeend', `<option value="${periodSel}">${weekName(wk)}, ${weekSpan(wk)} ${wk.slice(0, 4)}</option>`);
      } else {
        periodSel = (!single && !userMode && availableWeeks.length) ? 'week:' + availableWeeks[0] : (userMode ? 'days:60' : 'days:0');
      }
    }
    ps.value = periodSel;

    const cur = isSingleWeekPeriod() ? availableWeeks.indexOf(activeWeekKey()) : -1;
    $('week-prev').disabled = cur < 0 || cur >= availableWeeks.length - 1;
    $('week-next').disabled = cur <= 0;

    if (inApp) drawProjects();

    $('nav').innerHTML = pages().map(([v, label]) => {
      const here = v === view || (v === 'overview' && view.startsWith('person-'));
      return `<a href="#${v}"${here ? ` aria-current="${v === view ? 'page' : 'true'}"` : ''}>${label}</a>`;
    }).join('');
    const nav = $('nav'), here = nav.querySelector('[aria-current]');
    if (here) nav.scrollLeft = here.offsetLeft - nav.offsetLeft - (nav.clientWidth - here.offsetWidth) / 2;
    $('synced').textContent = data.generatedAt ? `GitHub data from ${dstr(data.generatedAt.slice(0, 10))}, ${data.generatedAt.slice(11, 16)} UTC.` : '';
    if (isShared()) $('synced').textContent += ` This is a shared copy without commit messages, pull request titles, file names and private repository names${data.shared.names ? '' : ', and without people’s names'}.`;
    for (const id of ['o-digest', 'o-folders', 'p-ai', 'p-folders', 'p-prs-block', 'p-commits-block', 'rules-team', 'rules-gen']) $(id).hidden = isShared();
  }

  function draw() {
    chainKeys = chainOrder();
    populateHeaderControls();
    M = computeModel();
    if (sectionOf(view) === 'overview') comparePeriods();
    const sec = sectionOf(view);
    const person = sec === 'person' ? M.devs.find(d => d.id === view) || null : null;

    for (const v of ['overview', 'reports', 'person', 'prs', 'commits', 'rules', ...(inApp ? ['projects'] : [])]) $('v-' + v).hidden = v !== sec;
    drawLead(sec, person);
    drawTimeline(person ? person.key : null);

    if (sec === 'overview') drawOverview();
    else if (sec === 'reports') drawReports();
    else if (sec === 'person') drawPerson(person);
    else if (sec === 'prs') drawPRs();
    else if (sec === 'commits') $('c-commits').innerHTML = commitTableHtml(M.R, $('sort2').value, true);
    else if (sec === 'rules') $('steps').innerHTML = waterfallHtml(M.TR, M.TA, M.lost);
    if (inApp) keepChoices();
  }

  const headline = (commits, merged) => {
    const parts = [];
    if (commits) parts.push(plu(commits, 'commit'));
    if (merged) parts.push(plu(merged, 'merged pull request'));
    return parts.length ? parts.join(' and ') : 'No commits in this period';
  };

  // Red header: what period this is, and what happened in it
  function drawLead(sec, person) {
    const { R, devs, repoList, TR, TA, TAdd, TDel, TPrOpened, TPrMerged, TPrReviewed } = M;
    const userMode = isUserProfile();
    $('filters').hidden = sec === 'projects';
    $('top').className = 'on-' + sec;
    document.title = `${person ? person.a : PAGES.find(p => p[0] === sec)?.[1] || 'Person'} · ${projectDisplayName()}`;

    const lead = $('lead-person');
    const who = sec === 'overview' && userMode ? (data.profile || data.members?.[0]) : person;
    lead.hidden = !who;
    if (who) {
      const login = who.gh || who.login;
      const facts = userMode && sec === 'overview' ? [who.company, who.location, who.ownedRepos ? plu(who.ownedRepos, 'repository').replace('repositorys', 'repositories') : '', who.followers ? plu(who.followers, 'follower') : ''].filter(Boolean) : [];
      lead.innerHTML = `${avatarHtml(who, 'big')}<div><p class="who-name">${esc(who.a || who.name || login)}</p>
        <p>${ghLink({ gh: login })}${facts.map(f => `<span>${esc(f)}</span>`).join('')}</p></div>
        ${person && !userMode && person.gh ? `<button type="button" class="quiet open-profile-btn" data-user-login="${esc(person.gh)}">Work in all repositories</button>` : ''}`;
    }

    const set = (title, sub) => { $('title').textContent = title; $('sub').innerHTML = sub; };
    const adjusted = (raw, add, del, adj) => !raw ? '' :
      `With ${nf(add)} lines added and ${nf(del)} removed, the work counts as <a href="#rules">${nf(adj)} adjusted lines</a>.`;

    if (sec === 'overview') {
      const active = devs.filter(d => !isQuiet(d)).length;
      const repos = repoList.filter(r => r.commits || r.prsOpened || r.prsMerged || r.reviews).length;
      const did = [TPrOpened ? `opened ${plu(TPrOpened, 'pull request')}` : '', TPrReviewed ? `reviewed ${nf(TPrReviewed)}` : ''].filter(Boolean);
      const where = isSingleRepo() || scope !== 'all' ? '' : ` in ${repos === 1 ? '1 repository' : `${nf(repos)} repositories`}`;
      const subject = userMode ? `Work${where} on ${plu(devs[0]?.days.size || 0, 'day')}.` : active ? `${nf(active)} of ${nf(devs.length)} people ${active === 1 ? 'was' : 'were'} active${where}.` : '';
      const doing = did.length ? ` ${userMode ? 'Also' : 'They'} ${joinWords(did)}${TPrOpened ? '' : TPrReviewed === 1 ? ' pull request' : ' pull requests'}.` : '';
      set(headline(R.length, TPrMerged), R.length || did.length ? `${subject}${doing} ${adjusted(TR, TAdd, TDel, TA)}${esc(compareSentence())}` : 'Choose another period, or select a week on the timeline.');
    } else if (sec === 'person') {
      if (person) set(headline(person.n, person.prsMerged.length), adjusted(person.raw, person.add, person.del, person.adj));
      else set('This person is not in the project', '<a href="#overview">Go to the overview</a>');
    } else if (sec === 'reports') {
      set('Weekly report', '');
    } else if (sec === 'prs') {
      set('Pull requests', 'Opened, merged or reviewed in this period.');
    } else if (sec === 'commits') {
      set('Commits', 'If a rule judges a commit wrongly, change how that commit counts.');
    } else if (sec === 'rules') {
      set('How lines are counted', 'Raw line counts reward deletions, lock files and imports. These rules turn them into adjusted lines.');
    } else {
      set('Projects', projects.empty ? 'Sign in to GitHub, then add an organization, a repository or a developer.' : 'Each project is an organization, a repository or a developer. Everything stays on this computer.');
    }
  }

  function drawOverview() {
    const empty = !(data.commits || []).length && !(data.prs || []).length;
    $('v-overview').classList.toggle('no-data', empty);
    if (empty) {
      $('title').textContent = 'Nothing to show yet';
      $('sub').innerHTML = '<a href="#projects">Add a repository, a developer or an organization</a> to see its activity here.';
      return;
    }
    drawCalendar();
    if (!isShared()) drawDigest();
    drawCompare();
    drawPeople();
    drawLanguages();
    drawRepos();
    if (!isShared()) drawFolders();
  }

  // A report on a week that went on after it was written.
  function isStale(weekKey, report) {
    const written = (report.generatedAt || '').slice(0, 10);
    return !!written && (data.commits || []).some(c => c.d > written && isoWeekKey(c.d) === weekKey);
  }

  function drawDigest() {
    const { weekKey, report, scoped, scopeKey } = getActiveWeekReport();
    const el = $('o-digest');
    if (!report || !scoped) {
      el.innerHTML = `<div class="empty"><h2>No report for ${esc(weekKey ? weekName(weekKey).toLowerCase() : 'this period')} yet</h2>${reportOffer(weekKey)}</div>`;
      return;
    }
    const notes = [];
    if (!isSingleWeekPeriod()) notes.push(`This is the latest weekly report, for ${weekSpan(weekKey)}.`);
    if (scope.startsWith('repo:') && !isUserProfile()) notes.push('It covers all repositories, not only the selected one.');
    el.innerHTML = `
      <div class="digest">
        <div>
          <p class="summary">${esc(scoped.teamSummary || '')}</p>
          <p class="note">Written by ${esc(report.generatedBy || 'an AI agent')}${scopeKey === 'monorepo' ? ' about the monorepo' : ''}. ${notes.join(' ')} <a href="#reports">Read the full report</a></p>
          ${isStale(weekKey, report) ? reportOffer(weekKey, true) : ''}
        </div>
        ${list(scoped.highlights)}
      </div>`;
  }

  function drawPeople() {
    const el = $('o-people');
    el.hidden = isUserProfile();
    if (el.hidden) return;
    const { scoped } = getActiveWeekReport();
    const weekly = isSingleWeekPeriod();
    const rank = d => { const i = chainKeys.indexOf(d.key); return i < 0 ? 1e6 : i; };
    const people = [...M.devs].sort((a, b) => isQuiet(a) - isQuiet(b) || rank(a) - rank(b));
    const active = people.filter(d => !isQuiet(d)), quiet = people.filter(isQuiet);

    el.innerHTML = `<h2>${isSingleRepo() ? 'Contributors' : 'People'}</h2>
      ${active.map(d => {
        const mr = weekly ? reportFor(scoped?.members, d) : null;
        const repos = [...d.repos].sort((a, b) => b[1].adj - a[1].adj).slice(0, 3);
        const folders = isShared() ? [] : [...d.fold].filter(f => f[1] >= 0.5).sort((a, b) => b[1] - a[1]).slice(0, 3);
        const where = !isSingleRepo() && scope === 'all'
          ? repos.map(([n, r]) => `${esc(n)} (${plu(r.commits, 'commit')})`)
          : folders.map(([k]) => `<span class="path">${breakable(k)}</span>`);
        return `<article class="person">
          <div class="person-id ${chainClass(d.key)}">${avatarHtml(d, 'mid')}<div><h3><a href="#${d.id}">${esc(d.a)}</a></h3>${ghLink(d)}</div></div>
          <div class="person-text">
            ${mr ? `<p>${esc(mr.summary || '')}</p>${tags(mr.focusAreas)}` : ''}
            ${where.length ? `<p class="note">Mostly in ${joinWords(where)}</p>` : ''}
          </div>
          <dl class="figures">
            <div><dt>Adjusted lines</dt><dd>${nf(d.adj)}</dd></div>
            <div><dt>Raw lines</dt><dd>${diff(d.add, d.del)}</dd></div>
            <div><dt>Share of all lines</dt><dd>${pc(d.sa)} <span class="soft">(${pc(d.sr)} raw)</span></dd></div>
            <div><dt>Commits</dt><dd>${nf(d.n)}</dd></div>
            <div><dt>Pull requests merged</dt><dd>${nf(d.prsMerged.length)} <span class="soft">(${nf(d.prsOpened.length)} opened)</span></dd></div>
            <div><dt>Pull requests reviewed</dt><dd>${nf(d.prsReviewed.size)}</dd></div>
          </dl>
        </article>`;
      }).join('')}
      ${quiet.length ? `<p class="quiet-people">No commits or pull requests in this period from ${joinWords(quiet.map(d => `<a href="#${d.id}">${esc(d.a)}</a>`))}.</p>` : ''}`;
  }

  function drawCalendar() {
    const el = $('o-calendar'), cal = data.calendar || [];
    el.hidden = !isUserProfile() || !cal.length;
    if (el.hidden) return;
    const st = computeStreaks(cal), gt = data.ghTotals || {};
    const nonzero = cal.map(x => x.n).filter(n => n > 0).sort((a, b) => a - b);
    const q = p => nonzero[Math.min(nonzero.length - 1, Math.floor(nonzero.length * p))] || 1;
    const lim = [q(0.25), q(0.55), q(0.85)];
    const shade = n => !n ? 'var(--well)' : mix(n <= lim[0] ? 25 : n <= lim[1] ? 48 : n <= lim[2] ? 74 : 100);
    const lead = (new Date(cal[0].d + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const months = [];
    cal.forEach((x, i) => { if (x.d.endsWith('-01')) months.push(`<span style="grid-column:${Math.floor((i + lead) / 7) + 1}">${MON[x.d.slice(5, 7) - 1]}</span>`); });
    el.innerHTML = `<h2>The past 12 months</h2>
      <p class="note">${nf(gt.calendarTotal || st.total)} contributions on ${plu(st.activeDays, 'day')}${gt.restrictedContributions ? `, ${nf(gt.restrictedContributions)} of them in private repositories` : ''}. The longest streak was ${plu(st.longest, 'day')}, and the current one is ${plu(st.current, 'day')}.</p>
      <div class="scroll" tabindex="0" role="region" aria-label="Contribution calendar">
        <div class="calendar"><div class="cal-months">${months.join('')}</div>
        <div class="cal-grid">${cal.map((x, i) => `<i style="background:${shade(x.n)}${i ? '' : `;grid-row:${lead + 1}`}" data-tip="${esc(dstr(x.d))}|${nf(x.n)}|contribution${x.n === 1 ? '' : 's'}"></i>`).join('')}</div></div>
      </div>
      <div class="key"><span>None</span><i style="background:var(--well)"></i>${[25, 48, 74, 100].map(p => `<i style="background:${mix(p)}"></i>`).join('')}<span>Most</span></div>`;
  }

  function drawLanguages() {
    const el = $('o-languages');
    const totals = new Map();
    if (isUserProfile()) for (const r of M.repoList) {
      if (!r.language || (!r.adj && !r.commits)) continue;
      const t = totals.get(r.language) || totals.set(r.language, { color: r.languageColor, val: 0 }).get(r.language);
      t.val += Math.max(1, r.adj);
    }
    const langs = [...totals].sort((a, b) => b[1].val - a[1].val);
    el.hidden = !langs.length;
    if (el.hidden) return;
    const sum = langs.reduce((s, l) => s + l[1].val, 0);
    const col = l => /^#[0-9a-f]{3,8}$/i.test(l.color || '') ? l.color : 'var(--mark)';
    el.innerHTML = `<h2>Languages</h2><p class="note">By the main language of each repository, weighted by adjusted lines.</p>
      <div class="langs" aria-hidden="true">${langs.map(([, l]) => `<span style="flex-grow:${(l.val / sum * 1000).toFixed(0)};background:${col(l)}"></span>`).join('')}</div>
      <ul class="lang-key">${langs.map(([n, l]) => `<li><i style="background:${col(l)}"></i>${esc(n)} <b>${pc(l.val / sum)}</b></li>`).join('')}</ul>`;
  }

  function drawRepos() {
    const el = $('o-repos'), userMode = isUserProfile();
    el.hidden = isSingleRepo() || scope !== 'all' || !M.repoList.length;
    if (el.hidden) return;
    const busy = M.repoList.filter(r => r.commits || r.prsMerged || r.prsOpened || r.reviews);
    const idle = M.repoList.filter(r => !busy.includes(r));
    const max = Math.max(1, ...busy.map(r => r.adj));
    const before = P?.model && new Map(P.model.repoList.map(r => [r.name, r.adj]));
    const focus = r => `<button type="button" class="text repo-focus-btn" data-repo="${esc(!userMode && r.isMonorepo ? 'monorepo' : 'repo:' + r.name)}" title="Show only ${esc(r.name)}">${breakable(repoLabel(r.name))}</button>`;
    el.innerHTML = `<h2>Repositories</h2>
      <p class="note">Select a repository to see only its activity.</p>
      ${busy.length ? `<table class="stack repos"><thead><tr>
        <th>Repository</th><th>Adjusted lines</th>${before ? `<th class="n">${esc(P.then)}</th>` : ''}<th class="n">Raw lines</th><th class="n">Commits</th><th class="n">Merged</th><th class="n">${userMode ? 'Reviews' : 'People'}</th>
      </tr></thead><tbody>${busy.map(r => {
        const desc = [r.isMonorepo && !userMode ? 'Monorepo.' : '', r.isPrivate ? 'Private.' : '', r.language ? esc(r.language) + '.' : '', esc(r.description)].filter(Boolean).join(' ');
        const was = before?.get(r.name) || 0;
        return `<tr>
        <td>${focus(r)} ${isShared() && !r.fullName ? '' : `<a class="out" href="https://github.com/${esc(r.fullName || repoFullPath(r.name))}" target="_blank" rel="noopener" aria-label="${esc(r.name)} on GitHub">GitHub</a>`}${desc ? `<br><span class="note">${desc}</span>` : ''}</td>
        <td data-l="Adjusted lines"><div class="bar-cell"><b>${nf(r.adj)}</b>${r.adj >= 0.5 ? `<i style="--v:${(r.adj / max).toFixed(4)}"></i>` : ''}</div></td>
        ${before ? `<td class="n" data-l="${esc(P.then)}"><div>${nf(was)}<br><span class="note">${changeText(r.adj, was)}</span></div></td>` : ''}
        <td class="n" data-l="Raw lines">${diff(r.add, r.del)}</td>
        <td class="n" data-l="Commits">${nf(r.commits)}</td>
        <td class="n" data-l="Merged">${nf(r.prsMerged)}</td>
        <td class="n" data-l="${userMode ? 'Reviews' : 'People'}">${nf(userMode ? r.reviews : r.authors.size)}</td></tr>`;
      }).join('')}</tbody></table>` : ''}
      ${idle.length ? `<p class="note after">No activity in this period: ${joinWords(idle.map(focus))}.</p>` : ''}`;
  }

  function drawFolders() {
    const userMode = isUserProfile(), { devs, F } = M;
    $('heat-title').textContent = userMode ? 'Folders' : 'Who works where';
    $('heat-sub').textContent = `${cfg.measure === 'raw' ? 'Raw' : 'Adjusted'} lines per folder${scope === 'all' && !isSingleRepo() ? ', in all repositories' : ''}.`;

    let rows = [...F].filter(f => f[1].t >= 0.5).sort((a, b) => b[1].t - a[1].t);
    if (rows.length > 16) {
      const o = { t: 0, m: new Map() }, rest = rows.splice(15);
      for (const [, v] of rest) { o.t += v.t; for (const [k, n] of v.m) o.m.set(k, (o.m.get(k) || 0) + n); }
      rows.push([null, o, rest.length]);
    }
    const name = ([k, , n]) => k === null ? `${nf(n)} other folders` : `<span class="path">${breakable(k)}</span>`;
    const heat = $('heat'), key = $('key');
    key.innerHTML = '';
    heat.className = userMode ? 'stack folders' : 'heat';
    if (!rows.length) { heat.innerHTML = '<tbody><tr><td class="note">No files changed in this period.</td></tr></tbody>'; return; }

    if (userMode) {
      const top = Math.max(...rows.filter(r => r[0] !== null).map(r => r[1].t));
      heat.innerHTML = `<thead><tr><th>Folder</th><th>Lines</th></tr></thead><tbody>${rows.map(r => `<tr><td>${name(r)}</td><td data-l="Lines"><div class="bar-cell"><b>${nf(r[1].t)}</b>${r[0] === null ? '' : `<i style="--v:${(r[1].t / top).toFixed(4)}"></i>`}</div></td></tr>`).join('')}</tbody>`;
      return;
    }
    const rank = d => { const i = chainKeys.indexOf(d.key); return i < 0 ? 1e6 : i; };
    const cols = devs.filter(d => rows.some(r => (r[1].m.get(d.key) || 0) >= 0.5)).sort((a, b) => rank(a) - rank(b));
    const hm = Math.max(1, ...rows.flatMap(f => [...f[1].m.values()]));
    heat.innerHTML = `<thead><tr><th>Folder</th>${cols.map(d => `<th class="n"><a href="#${d.id}">${esc(d.a)}</a></th>`).join('')}<th class="n">Total</th></tr></thead><tbody>${rows.map(r =>
      `<tr><th scope="row">${name(r)}</th>${cols.map(d => {
        const n = r[1].m.get(d.key) || 0, p = STEP[Math.min(5, Math.floor(Math.sqrt(n / hm) * 6))];
        return n >= 0.5 ? `<td class="n cell${p > 50 ? ' deep' : ''}" style="background:${mix(p)}">${nf(n)}</td>` : '<td class="cell"></td>';
      }).join('')}<td class="n"><b>${nf(r[1].t)}</b></td></tr>`).join('')}</tbody>`;
    key.innerHTML = `<span>Fewer</span>${STEP.map(p => `<i style="background:${mix(p)}"></i>`).join('')}<span>More, up to ${nf(hm)} lines</span>`;
  }

  function waterfallHtml(raw, adj, lost) {
    if (!raw) return '<p class="note">No lines changed in this period.</p>';
    let run = raw;
    const step = (label, value, from, to, total) =>
      `<div class="step${total ? ' total' : ''}"><span>${label}</span><b>${value}</b><div><i style="left:${(from / raw * 100).toFixed(2)}%;width:${(Math.max(0, to - from) / raw * 100).toFixed(2)}%"></i></div></div>`;
    return step('Raw lines', nf(raw), 0, raw, true) +
      LOSS_LABELS.filter(([k]) => lost[k] >= 0.5).map(([k, label]) => {
        const end = run; run -= lost[k];
        return step(label, '−' + nf(lost[k]), Math.max(0, run), end, false);
      }).join('') + step('Adjusted lines', nf(adj), 0, adj, true);
  }

  function commitTableHtml(R, sort, showAuthor) {
    const has = x => Object.hasOwn(over, x.c.h);
    const cmp = {
      cut: (a, b) => (b.raw - b.adj) - (a.raw - a.adj),
      big: (a, b) => (b.adj - a.adj) || (b.raw - a.raw),
      new: (a, b) => a.c.d < b.c.d ? 1 : a.c.d > b.c.d ? -1 : 0
    }[sort];
    const C = (sort === 'cut' ? R.filter(x => x.raw - x.adj >= 1 || has(x)) : [...R]).sort(cmp);
    if (!C.length) return '<p class="note">No commits in this period.</p>';
    return `<table class="stack commits"><thead><tr>
      <th>Commit</th>${showAuthor ? '<th>Person</th>' : ''}<th class="n">Raw lines</th><th class="n">Adjusted</th><th>Rules applied</th><th>Count it</th>
    </tr></thead><tbody>${C.slice(0, shown).map(({ c, add, del, adj, why }) => {
      const o = has({ c }) ? over[c.h] : '', sha = c.h.split(':').pop(), repo = c.r || data.monorepo;
      const link = /^[0-9a-f]{7,40}$/i.test(sha)
        ? `<a class="sha" href="https://github.com/${esc(repoFullPath(repo))}/commit/${esc(sha)}" target="_blank" rel="noopener">${esc(sha.slice(0, 8))}</a>` : `<span class="sha">${esc(sha)}</span>`;
      return `<tr>
        <td>${esc(c.s)}<br><span class="note">${link} in ${esc(repo)}, ${dstr(c.d)}, ${plu(c.f.length, 'file')}</span></td>
        ${showAuthor ? `<td data-l="Person">${esc(c.a)}</td>` : ''}
        <td class="n" data-l="Raw lines">${diff(add, del)}</td>
        <td class="n" data-l="Adjusted"><b>${nf(adj)}</b></td>
        <td data-l="Rules applied">${esc(why.join(', ') || 'None')}</td>
        <td data-l="Count it"><select data-h="${esc(c.h)}" aria-label="How to count: ${esc(c.s)}">${[['', 'By the rules'], ['full', 'In full'], ['out', 'Not at all']].map(([v, t]) => `<option value="${v}"${v === o ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
      </tr>`;
    }).join('')}</tbody></table>${C.length > shown ? `<div class="controls"><button type="button" data-more="commits">Show more</button><span class="note">${nf(shown)} of ${nf(C.length)}</span></div>` : ''}`;
  }

  function prTableHtml(prs, showAuthor = true) {
    if (!prs.length) return '<p class="note">No pull requests match.</p>';
    const when = p => p.merged || p.created || '';
    const sorted = [...prs].sort((a, b) => when(b).localeCompare(when(a)) || b.n - a.n);
    const nameOf = login => M.devs.find(d => d.gh.toLowerCase() === (login || '').toLowerCase())?.a || '@' + login;
    return `<table class="stack prs"><thead><tr>
      <th>Pull request</th>${showAuthor ? '<th>Author</th>' : ''}<th>State</th><th class="n">Raw lines</th><th>Reviewed by</th>
    </tr></thead><tbody>${sorted.slice(0, prShown).map(pr => {
      const state = pr.draft && pr.state === 'OPEN' ? 'Draft' : { MERGED: 'Merged', OPEN: 'Open', CLOSED: 'Closed' }[pr.state] || pr.state;
      const by = [...new Set((pr.reviews || []).filter(r => (r.a || '').toLowerCase() !== (pr.a || '').toLowerCase()).map(r => r.a))];
      return `<tr>
        <td><a href="https://github.com/${esc(repoFullPath(pr.r))}/pull/${pr.n}" target="_blank" rel="noopener">${esc(pr.t)}</a><br><span class="note">#${pr.n} in ${esc(pr.r)}, opened ${dstr(pr.created)}${pr.merged ? `, merged ${dstr(pr.merged)}` : ''}, ${plu(pr.files, 'file')}</span></td>
        ${showAuthor ? `<td data-l="Author">${esc(nameOf(pr.a))}</td>` : ''}
        <td data-l="State"><span class="state ${esc(state.toLowerCase())}">${esc(state)}</span></td>
        <td class="n" data-l="Raw lines">${diff(pr.add, pr.del)}</td>
        <td data-l="Reviewed by">${by.length ? by.map(a => esc(nameOf(a))).join(', ') : '<span class="soft">Nobody</span>'}</td></tr>`;
    }).join('')}</tbody></table>${sorted.length > prShown ? `<div class="controls"><button type="button" data-more="prs">Show more</button><span class="note">${nf(prShown)} of ${nf(sorted.length)}</span></div>` : ''}`;
  }

  function drawPRs() {
    const state = $('pr-state-filter').value, sel = $('pr-author-filter'), prev = sel.value || 'all';
    sel.innerHTML = '<option value="all">Everyone</option>' + M.devs.filter(d => d.gh).map(d => `<option value="${esc(d.gh)}">${esc(d.a)}</option>`).join('');
    sel.value = [...sel.options].some(o => o.value === prev) ? prev : 'all';
    let prs = M.scopedPRs;
    if (state !== 'all') prs = prs.filter(p => p.state === state);
    if (sel.value !== 'all') prs = prs.filter(p => (p.a || '').toLowerCase() === sel.value.toLowerCase());
    $('title').textContent = plu(prs.length, 'pull request');
    $('prs-table').innerHTML = prTableHtml(prs);
  }

  function drawReports() {
    const { weekKey, report, scoped, scopeKey } = getActiveWeekReport();
    const weeks = Object.keys(data.reports || {}).sort().reverse();
    $('rep-weeks').innerHTML = weeks.map(wk => `<button type="button" data-pick-week="${wk}" aria-pressed="${wk === weekKey}">${weekSpan(wk)}</button>`).join('');
    $('copy-md').hidden = !scoped;
    const body = $('rep-body');
    if (!report || !scoped) {
      $('title').textContent = weekKey ? `No report for ${weekName(weekKey).toLowerCase()} yet` : 'No reports yet';
      $('sub').textContent = weeks.length ? 'Choose a week that has one, or let Claude Code write this one.' : 'Claude Code can write one from the commits, pull requests and reviews of a week.';
      body.innerHTML = weekKey ? `<div class="empty">${reportOffer(weekKey)}</div>` : '';
      return;
    }
    $('title').textContent = `${weekName(weekKey)}, ${dshort(isoWeekBounds(weekKey)[0])} to ${dstr(isoWeekBounds(weekKey)[1])}`;
    $('sub').textContent = `Written by ${report.generatedBy || 'an AI agent'} from the commits, pull requests and reviews ${scopeKey === 'monorepo' ? `in the monorepo, ${data.monorepo}` : 'in all repositories'}.`;
    const rank = d => { const i = chainKeys.indexOf(d.key); return i < 0 ? 1e6 : i; };
    body.innerHTML = `${isStale(weekKey, report) ? `<div class="empty block">${reportOffer(weekKey, true)}</div>` : ''}
      <div class="digest block"><p class="summary">${esc(scoped.teamSummary || '')}</p>${list(scoped.highlights)}</div>
      ${[...M.devs].sort((a, b) => isQuiet(a) - isQuiet(b) || rank(a) - rank(b)).map(d => {
        const mr = reportFor(scoped.members, d);
        if (!mr && isQuiet(d)) return '';
        const facts = [d.n ? plu(d.n, 'commit') : '', d.prsMerged.length ? `${nf(d.prsMerged.length)} merged` : '', d.prsReviewed.size ? `${nf(d.prsReviewed.size)} reviewed` : ''].filter(Boolean);
        const work = d.prsMerged.length
          ? d.prsMerged.slice(0, 8).map(p => `<li><a href="https://github.com/${esc(repoFullPath(p.r))}/pull/${p.n}" target="_blank" rel="noopener">${esc(p.t)}</a> <span class="note">#${p.n} in ${esc(p.r)}</span></li>`)
          : d.R.slice(0, 8).map(x => `<li>${esc(x.c.s)} <span class="note">in ${esc(x.c.r || data.monorepo)}</span></li>`);
        return `<article class="person report">
          <div class="person-id ${chainClass(d.key)}">${avatarHtml(d, 'mid')}<div><h3><a href="#${d.id}">${esc(d.a)}</a></h3><span class="note">${facts.join(', ')}</span></div></div>
          <div class="person-text">
            <p>${mr ? esc(mr.summary || '') : 'The report does not mention this person.'}</p>
            ${tags(mr?.focusAreas)}
          </div>
          <div>${list(mr?.bullets)}
            ${work.length ? `<details><summary>${d.prsMerged.length ? 'Merged pull requests' : 'Commits'} behind this</summary><ul class="points small">${work.join('')}</ul></details>` : ''}
          </div>
        </article>`;
      }).join('')}`;
  }

  function drawPerson(d) {
    $('p-body').hidden = !d;
    if (!d) return;
    const sizes = d.R.filter(x => x.adj > 0).map(x => x.adj).sort((a, b) => a - b);
    const median = sizes.length ? (sizes[(sizes.length - 1) >> 1] + sizes[sizes.length >> 1]) / 2 : 0;
    $('p-stats').innerHTML = `<dl class="figures wide">${[
      ['Adjusted lines', nf(d.adj)],
      ['Raw lines', diff(d.add, d.del)],
      ['Share of all adjusted lines', pc(d.sa)],
      ['Commits', nf(d.n)],
      ['Median commit', plu(median, 'line')],
      ['Days with commits', nf(d.days.size)],
      ['Pull requests merged', `${nf(d.prsMerged.length)} <span class="soft">(${nf(d.prsOpened.length)} opened)</span>`],
      ['Pull requests reviewed', nf(d.prsReviewed.size)]
    ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

    if (isShared()) return void ($('p-steps').innerHTML = waterfallHtml(d.raw, d.adj, d.lost));

    const sk = buildReportScopeKey(), activeWk = activeWeekKey();
    const get = wk => reportFor(data.reports?.[wk]?.[sk]?.members, d) || reportFor(data.reports?.[wk]?.all?.members, d);
    const mine = get(activeWk);
    const others = Object.keys(data.reports || {}).sort().reverse().filter(wk => wk !== activeWk && get(wk));
    const ai = $('p-ai');
    ai.hidden = !mine && !others.length;
    ai.innerHTML = `${mine ? `<div class="digest"><div><p class="summary">${esc(mine.summary || '')}</p>${tags(mine.focusAreas)}<p class="note">From the AI report for ${weekSpan(activeWk)}.</p></div>${list(mine.bullets)}</div>` : ''}
      ${others.length ? `<details><summary>Reports from ${others.length === 1 ? '1 other week' : `${others.length} other weeks`}</summary>${others.map(wk => {
        const r = get(wk);
        return `<div class="past"><h3>${weekSpan(wk)}</h3><div><p>${esc(r.summary || '')}</p>${list(r.bullets)}</div></div>`;
      }).join('')}</details>` : ''}`;

    const folders = [...d.fold].filter(f => f[1] >= 0.5).sort((a, b) => b[1] - a[1]).slice(0, 12);
    const max = folders[0]?.[1] || 1;
    $('p-fold').innerHTML = folders.map(([k, n]) =>
      `<div class="step total"><span class="path">${breakable(k)}</span><span><b>${nf(n)}</b> <span class="soft">${pc(n / (M.F.get(k)?.adj || 1))}</span></span><div><i style="width:${(n / max * 100).toFixed(1)}%"></i></div></div>`
    ).join('') || '<p class="note">No files changed in this period.</p>';
    $('p-steps').innerHTML = waterfallHtml(d.raw, d.adj, d.lost);

    const own = [...new Map([...d.prsOpened, ...d.prsMerged].map(p => [`${p.r}#${p.n}`, p])).values()];
    const reviewed = [...d.prsReviewed.values()];
    $('p-prs-sub').textContent = `${nf(d.prsOpened.length)} opened, ${nf(d.prsMerged.length)} merged and ${nf(reviewed.length)} reviewed in this period.`;
    const verdict = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes requested', COMMENTED: 'commented', DISMISSED: 'dismissed' };
    $('p-prs').innerHTML = (own.length ? prTableHtml(own, false) : '') +
      (reviewed.length ? `<h3 class="gap">Reviewed</h3><ul class="points small">${reviewed.map(({ pr, review }) =>
        `<li><a href="https://github.com/${esc(repoFullPath(pr.r))}/pull/${pr.n}" target="_blank" rel="noopener">${esc(pr.t)}</a> <span class="note">#${pr.n} in ${esc(pr.r)} by @${esc(pr.a)}, ${esc(verdict[review.state] || review.state)} ${dstr(review.d)}</span></li>`).join('')}</ul>` : '');
    $('p-commits').innerHTML = commitTableHtml(d.R, $('sort1').value, false);
  }

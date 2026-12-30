  // Comparison with the period before. It covers the team and its repositories, never people.

  const latestDate = p => [p.merged, p.created, p.closed, ...(p.reviews || []).map(r => r.d)].reduce((m, d) => d > m ? d : m, '');

  // The first day from which this file has everything. Earlier periods cannot be compared.
  let coverage_ = { data: null };
  function coverage() {
    if (coverage_.data === data) return coverage_;
    const first = (data.commits || []).reduce((m, c) => c.d && c.d < m ? c.d : m, '9999');
    const from = data.sinceDate || first;
    let prs = data.prsSince || '';
    if (data.prsSince === undefined) {
      // Files from before the collector recorded this: it read at most 1,000 pull requests per
      // repository, most recently updated first, so the end of a long list marks the cut-off.
      const byRepo = new Map();
      for (const p of data.prs || []) byRepo.set(p.r, [...(byRepo.get(p.r) || []), p]);
      for (const l of byRepo.values()) if (l.length >= 300) prs = [prs, ...l.slice(-20).map(latestDate)].reduce((m, d) => d > m ? d : m);
    }
    return coverage_ = { data, from, prs: prs > from ? prs : from };
  }

  function previousPeriod() {
    const { start, end, weekKey } = getDateWindow();
    if (!start || !end) return null;
    const lastCommit = (data.commits || []).reduce((m, c) => c.d > m ? c.d : m, '');
    const synced = (data.generatedAt || '').slice(0, 10), asOf = synced > lastCommit ? synced : lastCommit;
    const s = toDay(start), len = toDay(end) - s + 1;
    // A week that is still running is compared with the same days of the week before.
    const days = weekKey && asOf >= start && asOf < end ? toDay(asOf) - s + 1 : len;
    const win = { start: fromDay(s - len), end: fromDay(s - len + days - 1), label: '', weekKey: '' };
    const { from, prs } = coverage();
    if (win.start < from) return { why: `The data starts on ${dstr(from)}, so there is no complete earlier period to compare with.` };
    const running = days < len, before = weekKey && isoWeekKey(win.start);
    return {
      win, hasPrs: win.start >= prs, prsFrom: prs,
      now: weekKey ? `${weekName(weekKey)}${running ? ' so far' : ''}` : `Last ${len} days`,
      then: !weekKey ? `The ${len} days before` : running ? `Same days in ${weekName(before).toLowerCase()}` : weekName(before)
    };
  }

  let P = null; // the period before: { win, now, then, hasPrs, model } or { why } or null
  function comparePeriods() {
    P = previousPeriod();
    if (P?.win) P.model = computeModel(P.win);
  }

  function changeText(now, then) {
    now = Math.round(now); then = Math.round(then);
    if (now === then) return 'No change';
    if (!then) return 'None before';
    if (!now) return 'None now';
    if (now / then >= 3) return `${(now / then).toFixed(now / then < 10 ? 1 : 0)} times as many`;
    const p = Math.round(Math.abs(now - then) / then * 100);
    return p < 1 ? 'About the same' : `${p}% ${now > then ? 'more' : 'fewer'}`;
  }

  function compareSentence() {
    if (!P?.model) return '';
    const m = P.model, what = [plu(m.R.length, 'commit')];
    if (P.hasPrs) what.push(plu(m.TPrMerged, 'merged pull request'));
    return ` ${P.then.replace(/^Same/, 'The same')} had ${what.join(' and ')}.`;
  }

  function drawCompare() {
    const el = $('o-compare');
    el.hidden = !P;
    if (!P) return;
    if (P.why) { el.innerHTML = `<h2>Compared with before</h2><p class="note">${esc(P.why)}</p>`; return; }
    const people = m => m.devs.filter(d => !isQuiet(d)).length;
    const hasPrs = (data.prs || []).length > 0;
    const rows = [
      ['Adjusted lines', M.TA, P.model.TA],
      ['Commits', M.R.length, P.model.R.length],
      ...(hasPrs && P.hasPrs ? [
        ['Pull requests opened', M.TPrOpened, P.model.TPrOpened],
        ['Pull requests merged', M.TPrMerged, P.model.TPrMerged],
        ['Pull requests reviewed', M.TPrReviewed, P.model.TPrReviewed]
      ] : []),
      isUserProfile() ? ['Days with commits', new Set(M.R.map(x => x.c.d)).size, new Set(P.model.R.map(x => x.c.d)).size]
        : ['People active', people(M), people(P.model)]
    ];
    const bar = (n, max, cls) => `<div class="bar-cell ${cls}"><b>${nf(n)}</b>${n >= 0.5 ? `<i style="--v:${(n / max).toFixed(4)}"></i>` : ''}</div>`;
    el.innerHTML = `<h2>Compared with before</h2>
      <p class="note">More is not better by itself. Holidays, reviews and design work all move these numbers.${hasPrs && !P.hasPrs ? ` Pull requests are left out, because this file has all of them only from ${dstr(P.prsFrom)}.` : ''}</p>
      <table class="stack wide compare"><thead><tr><th>Activity</th><th>${esc(P.now)}</th><th>${esc(P.then)}</th><th>Change</th></tr></thead><tbody>${rows.map(([name, a, b]) => {
        const max = Math.max(a, b, 1);
        return `<tr><td>${name}</td><td data-l="${esc(P.now)}">${bar(a, max, '')}</td><td data-l="${esc(P.then)}">${bar(b, max, 'before')}</td><td data-l="Change">${changeText(a, b)}</td></tr>`;
      }).join('')}</tbody></table>`;
  }

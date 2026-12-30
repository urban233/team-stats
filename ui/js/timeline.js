  // Timeline: every person (or repository, in a developer profile) has a row of columns on one shared
  // scale. A column stands for a day, a week or a month, and time without commits is bare ground.

  const DAY = 864e5;
  const toDay = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
  const fromDay = n => new Date(n * DAY).toISOString().slice(0, 10);
  const mondayOf = n => n - (n + 3) % 7;
  const MAX_ROWS = 8;

  // Who is on the timeline, in an order that never depends on the selected period.
  // Organizations keep their roster order; elsewhere the busiest come first.
  function rowOrder() {
    const byRepo = isUserProfile();
    const count = new Map();
    for (const c of data.commits || []) {
      const k = byRepo ? (c.r || data.monorepo) : (c.l || c.a || '').toLowerCase();
      count.set(k, (count.get(k) || 0) + 1);
    }
    if (byRepo) return [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]);
    const roster = (data.members || []).map(m => m.login.toLowerCase());
    if (data.kind === 'org' && roster.length <= MAX_ROWS) return roster;
    return [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]);
  }

  let rowKeys = [];
  const rankOf = key => { const i = rowKeys.indexOf(key); return i < 0 ? 1e6 : i; };

  // The full-history model is costly, so keep it until something it depends on changes.
  let history_ = { key: '', model: null };
  function historyModel() {
    const { depth, measure, ...rules } = cfg;
    const key = JSON.stringify([activeProjectId, data.generatedAt, (data.commits || []).length, data.org, data.monorepo, scope, rules, over]);
    if (history_.key !== key) history_ = { key, model: computeModel({ start: '', end: '', label: '', weekKey: '' }) };
    return history_.model;
  }

  function timelineRows(onlyKey) {
    const H = historyModel();
    const rows = new Map();
    const put = (key, name) => rows.get(key) || rows.set(key, { key, name, days: new Map(), total: 0 }).get(key);
    if (isUserProfile()) {
      for (const x of H.R) {
        const r = put(x.c.r || data.monorepo, x.c.r || data.monorepo);
        r.days.set(x.c.d, (r.days.get(x.c.d) || 0) + x.adj); r.total += x.adj;
      }
    } else {
      for (const d of H.devs) {
        const r = put(d.key, d.a);
        for (const x of d.R) r.days.set(x.c.d, (r.days.get(x.c.d) || 0) + x.adj);
        r.total = d.adj;
      }
    }
    if (onlyKey) return rows.has(onlyKey) ? [rows.get(onlyKey)] : [];
    return [...rows.values()].sort((a, b) => rankOf(a.key) - rankOf(b.key) || b.total - a.total);
  }

  function timelineScale(rows, width) {
    const ds = rows.flatMap(r => [...r.days.keys()]).sort();
    if (!ds.length) return null;
    const first = toDay(data.sinceDate && data.sinceDate < ds[0] ? data.sinceDate : ds[0]);
    const synced = data.generatedAt ? toDay(data.generatedAt.slice(0, 10)) : 0;
    const last = Math.max(toDay(ds.at(-1)), synced);
    const span = last - first + 1;
    let unit = span <= 92 ? 'day' : span <= 92 * 7 ? 'week' : 'month';
    const buckets = [];
    if (unit === 'month') {
      let [y, m] = fromDay(first).split('-').map(Number);
      for (;;) {
        const a = Date.UTC(y, m - 1, 1) / DAY, b = Date.UTC(y, m, 1) / DAY - 1;
        if (a > last) break;
        buckets.push([a, b]);
        if (++m > 12) { m = 1; y++; }
      }
    } else {
      const step = unit === 'day' ? 1 : 7;
      for (let t = mondayOf(first); t <= mondayOf(last) + 6; t += step) buckets.push([t, t + step - 1]);
    }
    // Narrow screens show the most recent stretch that fits and still holds the selection.
    const fit = Math.max(7, Math.floor(width / 10));
    let from = Math.max(0, buckets.length - fit);
    if (from && M.win.start) {
      const sel = buckets.findIndex(b => b[1] >= toDay(M.win.start));
      if (sel >= 0 && sel < from) from = unit === 'day' ? sel - sel % 7 : sel;
    }
    return { unit, buckets: buckets.slice(from, from + fit), first, last };
  }

  // Rounded columns on the ground line. Heights follow the square root, so quiet days stay visible.
  function columnPath(values, pitch, ground, tallest, top) {
    const w = Math.max(2, Math.min(18, pitch - (pitch > 6 ? 2 : 1))), r = Math.min(w / 2, 6), n = x => x.toFixed(1);
    return values.map((v, i) => {
      if (v < 0.5) return '';
      const x = i * pitch + (pitch - w) / 2, h = Math.max(3, tallest * Math.sqrt(v / top)), k = Math.min(r, h);
      return `M${n(x)} ${n(ground)}V${n(ground - h + k)}Q${n(x)} ${n(ground - h)} ${n(x + r)} ${n(ground - h)}H${n(x + w - r)}Q${n(x + w)} ${n(ground - h)} ${n(x + w)} ${n(ground - h + k)}V${n(ground)}Z`;
    }).join('');
  }

  const bucketLabel = (unit, [a, b]) => {
    if (unit === 'day') { const d = new Date(a * DAY); return `${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][d.getUTCDay()]}, ${dshort(fromDay(a))}`; }
    if (unit === 'week') return `${dshort(fromDay(a))} – ${dstr(fromDay(b))}`;
    const [y, m] = fromDay(a).split('-'); return `${MON[m - 1]} ${y}`;
  };

  let TL = null;          // what the pointer handlers need to know about the drawn timeline

  function drawTimeline(personKey) {
    const box = $('timeline');
    $('tip').hidden = true;
    const usable = ['overview', 'person'].includes(sectionOf(view));
    const all = usable ? timelineRows(personKey) : [];
    const rows = all.filter(r => personKey || r.total >= 0.5 || (data.kind === 'org' && data.members.length <= MAX_ROWS)).slice(0, MAX_ROWS);
    TL = null;
    box.hidden = !rows.some(r => r.days.size);
    if (box.hidden) { box.innerHTML = ''; return; }

    const narrow = box.clientWidth <= 528;
    const single = !!personKey;
    const byRepo = isUserProfile();
    const rowH = single ? 132 : narrow ? 78 : rows.length > 5 ? 46 : 56;
    const labelH = !single && narrow ? 28 : 0;

    box.className = 'timeline' + (single ? ' single' : '');
    box.innerHTML = `
      ${single ? '' : `<div class="names" style="--row:${rowH}px">${rows.map(r => {
        const d = byRepo ? null : M.devs.find(x => x.key === r.key);
        const p = byRepo ? M.repoList.find(x => x.name === r.key) : d;
        const quiet = !p || !(p.adj >= 0.5 || (byRepo ? p.commits : p.n));
        const label = byRepo
          ? `<button type="button" class="text name repo-focus-btn" data-repo="repo:${esc(r.key)}" title="Show only ${esc(r.key)}">${esc(r.name.split('/').pop())}</button>`
          : `<a class="name" href="#${esc(d ? d.id : 'overview')}">${esc(r.name)}</a>`;
        const owner = byRepo && repoLabel(r.name).includes('/') ? ' in ' + r.name.split('/')[0] : '';
        return `<div>${byRepo ? '' : avatarHtml(d || r)}<div>${label}<span class="fig">${quiet ? 'No commits' : `${nf(p.adj)} lines`}${esc(owner)}</span></div></div>`;
      }).join('')}</div>`}
      <div class="plot"></div>`;

    const plot = box.querySelector('.plot');
    const W = Math.max(260, plot.clientWidth);
    const S = timelineScale(rows, W);
    const pitch = W / S.buckets.length;
    const index = new Map();
    S.buckets.forEach(([a, b], i) => { for (let t = a; t <= b; t++) index.set(t, i); });
    const live = S.buckets.map(([a, b]) => b >= S.first && a <= S.last);
    for (const r of rows) {
      r.values = S.buckets.map(() => 0);
      for (const [d, v] of r.days) { const i = index.get(toDay(d)); if (i !== undefined) r.values[i] += v; }
    }
    const top = Math.max(1, ...rows.flatMap(r => r.values));
    const H = rows.length * rowH, axis = 26;

    // Selected period
    const a = M.win.start ? toDay(M.win.start) : -Infinity, b = M.win.end ? toDay(M.win.end) : Infinity;
    const inSel = S.buckets.map(([s, e]) => e >= a && s <= b);
    const s0 = inSel.indexOf(true), s1 = inSel.lastIndexOf(true);
    const whole = s0 === 0 && s1 === S.buckets.length - 1;

    // Axis: one label per week, month or year, thinned until labels have room.
    let ticks = [];
    S.buckets.forEach(([s], i) => {
      const iso = fromDay(s);
      if (S.unit === 'day' && i % 7 === 0) ticks.push([i, dshort(iso)]);
      if (S.unit === 'week' && +iso.slice(8) <= 7) ticks.push([i, MON[iso.slice(5, 7) - 1] + (iso.slice(5, 7) === '01' ? ' ' + iso.slice(0, 4) : '')]);
      if (S.unit === 'month' && iso.slice(5, 7) === '01') ticks.push([i, iso.slice(0, 4)]);
    });
    const every = Math.max(1, Math.ceil(ticks.length * 58 / W));
    ticks = ticks.filter((_, i) => i % every === 0);

    const from = live.indexOf(true) * pitch, to = (live.lastIndexOf(true) + 1) * pitch;
    const grounds = rows.map((_, i) => (i + 1) * rowH - 5.5);
    const columns = rows.map((r, i) => columnPath(r.values, pitch, grounds[i], rowH - labelH - 11, top)).join('');

    const what = single ? rows[0].name : byRepo ? `${rows.length} repositories` : `${rows.length} people`;
    plot.innerHTML = `
      <svg width="${W}" height="${H + axis}" viewBox="0 0 ${W} ${H + axis}" role="img" aria-label="Adjusted lines per ${S.unit} for ${esc(what)}, ${dstr(fromDay(S.buckets[0][0]))} to ${dstr(fromDay(S.last))}">
        ${s0 >= 0 && !whole ? `<rect class="selection" x="${(s0 * pitch).toFixed(1)}" y="0" width="${((s1 - s0 + 1) * pitch).toFixed(1)}" height="${H}" rx="8"/>` : ''}
        <rect class="cursor" y="0" height="${H}" rx="4" hidden/>
        <path class="columns" d="${columns}"/>
        <path class="ground" d="${grounds.map(y => `M${from.toFixed(1)} ${y}H${to.toFixed(1)}`).join('')}"/>
        <g class="axis">${ticks.map(([i, t]) => `<text x="${(i * pitch + 2).toFixed(1)}" y="${H + 18}">${t}</text>`).join('')}</g>
      </svg>`;

    const more = all.filter(r => r.total >= 0.5).length - rows.length;
    const others = more > 0 ? ` The ${rows.length} busiest of ${rows.length + more} are shown.` : '';
    const pick = S.unit === 'month' ? '' : ' Select a week to see it.';
    box.insertAdjacentHTML('beforeend', `<p class="note caption">Adjusted lines per ${S.unit}. The tallest column is ${plu(Math.round(top), 'line')}; heights follow the square root, so quiet ${S.unit}s stay visible.${pick}${others}</p>`);
    TL = { S, rows, pitch, plot, single, clickable: S.unit !== 'month' };
    plot.classList.toggle('clickable', TL.clickable);
  }

  function timelineBucket(e) {
    if (!TL || !TL.plot.contains(e.target)) return -1;
    const x = e.clientX - TL.plot.getBoundingClientRect().left;
    return x < 0 ? -1 : Math.min(TL.S.buckets.length - 1, Math.floor(x / TL.pitch));
  }

  function hoverTimeline(e) {
    const i = timelineBucket(e), tip = $('tip');
    const cursor = TL && TL.plot.querySelector('.cursor');
    if (i < 0) {
      if (cursor) cursor.setAttribute('hidden', '');
      if (tip.dataset.from === 'timeline') tip.hidden = true;
      return;
    }
    cursor.removeAttribute('hidden');
    cursor.setAttribute('x', (i * TL.pitch).toFixed(1));
    cursor.setAttribute('width', TL.pitch.toFixed(1));
    const busy = TL.rows.filter(r => r.values[i] >= 0.5);
    showTip(e, 'timeline', bucketLabel(TL.S.unit, TL.S.buckets[i]), busy.length ? busy.map(r => [nf(r.values[i]), TL.single ? 'adjusted lines' : r.name]) : [['', 'No adjusted lines']]);
  }

  function clickTimeline(e) {
    const i = timelineBucket(e);
    if (i < 0 || !TL.clickable) return;
    const wk = isoWeekKey(fromDay(TL.S.buckets[i][0]));
    if (!availableWeeks.includes(wk)) return;
    periodSel = 'week:' + wk;
    shown = 25; prShown = 40;
    draw();
  }

  function showTip(e, from, title, rows) {
    const tip = $('tip');
    tip.dataset.from = from;
    tip.replaceChildren();
    const h = document.createElement('p');
    h.textContent = title;
    tip.append(h);
    for (const [value, name] of rows) {
      const row = document.createElement('div'), b = document.createElement('b'), s = document.createElement('span');
      b.textContent = value; s.textContent = name;
      if (value) row.append(b);
      row.append(s);
      tip.append(row);
    }
    tip.hidden = false;
    const r = tip.getBoundingClientRect(), gap = 16;
    const x = e.clientX + gap + r.width > innerWidth ? e.clientX - gap - r.width : e.clientX + gap;
    tip.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, Math.min(innerHeight - r.height - 8, e.clientY + gap))}px)`;
  }

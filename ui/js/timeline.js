  // Timeline: every person (or repository, in a developer profile) is a protein chain.
  // Each bucket of time is one or more helix turns whose height follows adjusted lines;
  // time without commits is a flat strand.

  const DAY = 864e5;
  const toDay = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
  const fromDay = n => new Date(n * DAY).toISOString().slice(0, 10);
  const mondayOf = n => n - (n + 3) % 7;
  const CHAIN_COLORS = 4;
  const MAX_CHAINS = 8;

  // Who is on the timeline, in an order that never depends on the selected period.
  // Organizations keep their roster order; elsewhere the busiest come first.
  function chainOrder() {
    const byRepo = isUserProfile();
    const count = new Map();
    for (const c of data.commits || []) {
      const k = byRepo ? (c.r || data.monorepo) : (c.l || c.a || '').toLowerCase();
      count.set(k, (count.get(k) || 0) + 1);
    }
    if (byRepo) return [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]);
    const roster = (data.members || []).map(m => m.login.toLowerCase());
    if (data.kind === 'org' && roster.length <= MAX_CHAINS) return roster;
    return [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]);
  }

  let chainKeys = [];
  function chainClass(key) {
    const i = chainKeys.indexOf(key);
    return 'chain-' + (i >= 0 && i < CHAIN_COLORS ? i + 1 : 'x');
  }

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
    const rank = k => { const i = chainKeys.indexOf(k); return i < 0 ? 1e6 : i; };
    return [...rows.values()].sort((a, b) => rank(a.key) - rank(b.key) || b.total - a.total);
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

  // One chain as three paths: flat strand, far side of the helix, near side.
  function ribbonPaths(values, live, pitch, cy, amp, top) {
    const height = values.map(v => v >= 0.5 ? 3 + (amp - 3) * Math.sqrt(v / top) : 0);
    const at = u => {
      const i = Math.min(values.length - 1, Math.max(0, Math.floor(u)));
      const f = u - i, a = height[i], b = height[f < 0.5 ? i - 1 : i + 1] || 0;
      const edge = a && b ? (a + b) / 2 : 0;
      const t = Math.abs(f - 0.5) * 2, s = t * t * (3 - 2 * t);
      return a + (edge - a) * s;
    };
    const turns = Math.max(1, Math.round(pitch / 17));
    const half = pitch / turns / 2, w = half * 0.92, N = 8;
    const n = x => x.toFixed(1);
    let near = '', far = '', strand = '';
    for (let i = 0; i < values.length; i++) {
      if (!live[i]) continue;
      if (!height[i]) {
        strand += `M${n(i * pitch)} ${n(cy)}H${n((i + 1) * pitch)}`;
        continue;
      }
      for (let j = 0; j < turns * 2; j++) {
        const x0 = i * pitch + j * half, left = [], right = [];
        for (let k = 0; k <= N; k++) {
          const x = x0 + half * k / N;
          const y = cy + at(Math.min(x / pitch, i + 0.9999)) * Math.cos(Math.PI * (j + k / N));
          left.push(`${n(x - w / 2)} ${n(y)}`);
          right.unshift(`${n(x + w / 2)} ${n(y)}`);
        }
        const d = `M${left.join('L')}L${right.join('L')}Z`;
        if (j % 2) far += d; else near += d;
      }
    }
    return { near, far, strand };
  }

  const bucketLabel = (unit, [a, b]) => {
    if (unit === 'day') { const d = new Date(a * DAY); return `${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][d.getUTCDay()]}, ${dshort(fromDay(a))}`; }
    if (unit === 'week') return `${dshort(fromDay(a))} – ${dstr(fromDay(b))}`;
    const [y, m] = fromDay(a).split('-'); return `${MON[m - 1]} ${y}`;
  };

  let TL = null;          // what the pointer handlers need to know about the drawn timeline
  let revealed = false;   // the entrance plays once per page load

  function drawTimeline(personKey) {
    const box = $('timeline');
    $('tip').hidden = true;
    const usable = ['overview', 'person'].includes(sectionOf(view));
    const all = usable ? timelineRows(personKey) : [];
    const rows = all.filter(r => personKey || r.total >= 0.5 || (data.kind === 'org' && data.members.length <= MAX_CHAINS)).slice(0, MAX_CHAINS);
    TL = null;
    box.hidden = !rows.some(r => r.days.size);
    if (box.hidden) { box.innerHTML = ''; return; }

    const narrow = matchMedia('(max-width: 820px)').matches;
    const single = !!personKey;
    const byRepo = isUserProfile();
    const rowH = single ? 150 : narrow ? (byRepo ? 114 : 96) : rows.length > 5 ? 66 : 84;
    const labelH = !single && narrow ? (byRepo ? 48 : 30) : 0;

    box.className = 'wrap timeline' + (single ? ' single' : '');
    box.innerHTML = `
      ${single ? '' : `<div class="names" style="--row:${rowH}px">${rows.map(r => {
        const d = byRepo ? null : M.devs.find(x => x.key === r.key);
        const p = byRepo ? M.repoList.find(x => x.name === r.key) : d;
        const quiet = !p || !(p.adj >= 0.5 || (byRepo ? p.commits : p.n));
        const fig = quiet ? 'No commits' : `${nf(p.adj)} lines`;
        const label = byRepo
          ? `<button type="button" class="chain-name repo-focus-btn" data-repo="repo:${esc(r.key)}" title="Show only ${esc(r.key)}">${esc(r.name.split('/').pop())}</button>${r.name.includes('/') && !r.name.startsWith(data.org + '/') ? `<span>${esc(r.name.split('/')[0])}</span>` : ''}`
          : `<a class="chain-name" href="#${esc(d ? d.id : 'overview')}">${esc(r.name)}</a>`;
        return `<div class="${chainClass(r.key)}">${byRepo ? '<i class="swatch"></i>' : avatarHtml(d || r)}<div>${label}<span>${fig}</span></div></div>`;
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
    const lines = ticks.map(([i]) => `M${(i * pitch).toFixed(1)} 0V${H}`).join('');
    ticks = ticks.filter((_, i) => i % every === 0);

    const amp = (rowH - labelH) / 2 - (single ? 14 : 9);
    const chains = rows.map((r, i) => {
      const p = ribbonPaths(r.values, live, pitch, i * rowH + labelH + (rowH - labelH) / 2, amp, top);
      return `<g class="${chainClass(r.key)}"><path class="strand" d="${p.strand}"/><path class="far" d="${p.far}"/><path class="near" d="${p.near}"/></g>`;
    }).join('');

    const what = single ? rows[0].name : byRepo ? `${rows.length} repositories` : `${rows.length} people`;
    plot.innerHTML = `
      <svg width="${W}" height="${H + axis}" viewBox="0 0 ${W} ${H + axis}" role="img" aria-label="Adjusted lines per ${S.unit} for ${esc(what)}, ${dstr(fromDay(S.buckets[0][0]))} to ${dstr(fromDay(S.last))}">
        ${s0 >= 0 && !whole ? `<rect class="selection" x="${(s0 * pitch).toFixed(1)}" y="0" width="${((s1 - s0 + 1) * pitch).toFixed(1)}" height="${H}" rx="6"/>` : ''}
        <path class="weeks-grid" d="${lines}"/>
        <rect class="cursor" y="0" height="${H}" rx="4" hidden/>
        <g class="chains${revealed ? '' : ' reveal'}">${chains}</g>
        <g class="axis">${ticks.map(([i, t]) => `<text x="${(i * pitch + 2).toFixed(1)}" y="${H + 18}">${t}</text>`).join('')}</g>
      </svg>`;
    revealed = true;

    const more = all.filter(r => r.total >= 0.5).length - rows.length;
    const others = more > 0 ? ` The ${rows.length} busiest of ${rows.length + more} are shown.` : '';
    const pick = S.unit === 'month' ? '' : ' Select a week to see it.';
    box.insertAdjacentHTML('beforeend', `<p class="caption">Each coil is a ${S.unit}. Taller coils mean more adjusted lines, and a flat strand means no commits.${pick}${others}</p>`);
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
    showTip(e, 'timeline', bucketLabel(TL.S.unit, TL.S.buckets[i]), TL.rows.map(r => [nf(r.values[i]), TL.single ? 'adjusted lines' : r.name, chainClass(r.key)]));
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
    for (const [value, name, cls] of rows) {
      const row = document.createElement('div'), b = document.createElement('b'), s = document.createElement('span');
      if (cls) { const k = document.createElement('i'); k.className = cls; row.append(k); }
      b.textContent = value; s.textContent = name;
      row.append(b, s);
      tip.append(row);
    }
    tip.hidden = false;
    const r = tip.getBoundingClientRect(), gap = 16;
    const x = e.clientX + gap + r.width > innerWidth ? e.clientX - gap - r.width : e.clientX + gap;
    tip.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, Math.min(innerHeight - r.height - 8, e.clientY + gap))}px)`;
  }

import { el } from './ui.js';
import { sampleMap, direction } from './sample-map.js';
import { errorChart, score, statistics, shortDate, format } from './error-chart.js';

const labels = {
  'improved-broadcast': 'Improved Broadcast — nominal',
  'original-four-tier': 'Original four-product comparison',
  'retrospective-old-maneuvers': 'Retrospective — original candidate maneuvers',
  'retrospective-corrected-maneuvers': 'Retrospective — corrected candidate maneuvers',
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'glyph');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#' + name);
  svg.append(use);
  return svg;
}
const box = (cls, ...children) => el('div', {class:cls}, ...children);
const button = (label, content, action, cls = '') =>
  el('button', {class:cls, title:label, 'aria-label':label, onclick:action}, content);
const select = (label, options) => el('select', {'aria-label':label, title:label},
  options.map(([value, title]) => el('option', {value}, title)));
const heading = (symbol, name) => el('h2', {}, icon(symbol), name);
const keys = ['x_itrf_m','y_itrf_m','z_itrf_m','vx_itrf_ms','vy_itrf_ms','vz_itrf_ms'];
const component = (s, k) => (Number(s[k])/1000).toFixed(6);
const utc = s => s.epoch_utc.replace(/ UTC$/, '').replace('T',' ').replace(/\.000$/, '') + ' UTC';
const status = c => el('span', {class:'case-status ' + (c.samples.length ? 'issued' : 'rejected')},
  c.status.toLowerCase().replaceAll('_', ' '));
const errorText = (c,d) => score(c,d) == null ? 'Unscored' : format(score(c,d)) + ' m';

function downloadOEM(c) {
  const url = URL.createObjectURL(new Blob([c.oem], {type:'text/plain;charset=utf-8'}));
  el('a', {href:url, download:c.oem_file.split('/').pop()}).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function renderPresentation(root) {
  root.replaceChildren(el('p', {role:'status'}, 'Loading saved forecasts…'));
  try {
    const response = await fetch('presentation/snapshot.json');
    if (!response.ok) throw new Error('Snapshot unavailable (' + response.status + ')');
    campaign(root, await response.json());
  } catch (e) {
    root.replaceChildren(heading('table','Saved presentation'), el('p', {}, e.message),
      button('Reload saved campaign', 'Retry', () => renderPresentation(root), 'btn'));
  }
}

function campaign(root, data) {
  let cases, current, sample = 0, rows, playing, sortKey = 'date', ascending = true;
  const group = select('Archived experiment', ['improved-broadcast', ...data.groups.filter(g => g !== 'improved-broadcast')]
    .map(g => [g, labels[g] || g]));
  const tier = select('Product tier', [['all','All tiers'],['broadcast','Broadcast'],['ultra-rapid','Ultra-rapid'],
    ['rapid','Rapid'],['final','Final']]);
  const exports = el('details', {class:'exports'},
    el('summary', {}, icon('download'), 'Downloads', icon('arrow')),
    box('export-menu', ...[
      ['TWO_MONTH_OEM_PACKAGE.zip','All OEMs · ZIP','S3A_TWO_MONTH_OEM.zip'],
      ['OEM_OUTPUT_REPORT.pdf','Output explanation · PDF'],
      ['coverage.csv','Complete coverage · CSV']
    ].map(([file,title,name]) => el('a', {href:'presentation/'+file,download:name||file,
      onclick:() => { exports.open = false; }}, title))));
  document.addEventListener('click', e => { if (!exports.contains(e.target)) exports.open = false; });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { exports.open = false; globe.classList.remove('enlarged'); }
  });

  const globeCanvas = el('canvas', {class:'sample-canvas', role:'img',
    'aria-label':'Geocentric directions of saved samples. Use the day slider to inspect each point.'});
  const stamp = box('sample-time');
  const dayLabel = el('strong');
  const timeline = el('input', {type:'range', min:0, max:7, value:0, step:1, 'aria-label':'Sample day'});
  const prev = button('Previous sample', icon('arrow'), () => changeDay(sample-1), 'reverse');
  const next = button('Next sample', icon('arrow'), () => changeDay(sample+1));
  const play = button('Play daily samples', '▶', () => {
    if (playing) { pause(); return; }
    if (sample === current.samples.length-1) setDay(0);
    play.textContent = 'Ⅱ'; play.title = 'Pause'; play.setAttribute('aria-label', 'Pause');
    playing = setInterval(() => {
      if (!root.classList.contains('active') || document.hidden) return pause();
      setDay(sample+1);
      if (sample === current.samples.length-1) pause();
    }, 1400);
  }, 'sample-play');
  function pause() {
    clearInterval(playing); playing = null;
    play.textContent = '▶'; play.title = 'Play daily samples'; play.setAttribute('aria-label', play.title);
  }
  function changeDay(i) { pause(); setDay(i); }
  timeline.oninput = () => changeDay(Number(timeline.value));

  const globe = box('orbit-card');
  const world = sampleMap(globeCanvas, changeDay);
  const tools = box('map-tools',
    button('Zoom in','+', () => world.magnify(1.25)),
    button('Zoom out','−', () => world.magnify(0.8)),
    button('Center selected sample',icon('target'), world.center));
  globeCanvas.title = 'Drag to rotate the globe or select a sample point';
  const mode = button('Switch projection', '2D map', () => {
    const flat = globe.classList.toggle('flat');
    mode.textContent = flat ? '3D globe' : '2D map';
    globeCanvas.title = flat ? 'Select a sample point' : 'Drag to rotate the globe or select a sample point';
    tools.hidden = flat; world.projection(flat);
  });
  const expand = button('Toggle full view', icon('expand'), () => globe.classList.toggle('enlarged'));
  const empty = box('no-samples');
  globe.append(box('earth-scene', globeCanvas,
    box('map-top', heading('world','Sample positions'), mode, expand), tools, empty, stamp),
    box('playback', play, prev, timeline, next, dayLabel));

  const horizon = select('Error horizon', [['7','Day 7'],['1','Day 1'],['0','Cutoff']]);
  const log = el('input', {type:'checkbox'});
  const metrics = box('error-stats');
  const chartCanvas = el('canvas', {tabindex:0, role:'img', 'aria-label':'Position error in metres by cutoff date. Left and right arrows select adjacent cutoffs.'});
  const tooltip = el('div', {class:'plot-tip', hidden:true});
  const legend = box('plot-key');
  const graph = errorChart(chartCanvas, tooltip, legend, c => {
    if (!rows.has(c)) { filter.value = 'all'; renderList(); }
    inspect(c, true);
    if (c.samples.length) setDay(Number(horizon.value));
  });
  const chart = box('campaign-panel plot-panel',
    box('panel-head',heading('chart','Position error'),el('label', {class:'log-check'}, log, 'Log'), horizon),
    metrics, box('error-plot', chartCanvas, tooltip), legend);
  function plot() {
    const stats = statistics(cases, horizon.value);
    const metric = (title, value, unit) => box('',el('span', {}, title),el('strong', {}, value,
      unit ? el('small', {}, ' ' + unit) : null));
    metrics.replaceChildren(metric('Median',format(stats.median),'m'),metric('Peak',format(stats.peak),'m'),
      metric('Scored',stats.n,'/ ' + cases.length));
    graph.set(cases, horizon.value, log.checked, current);
  }
  horizon.onchange = plot; log.onchange = plot;

  const filter = select('Filter forecast list', [['all','All statuses'],['issued','Issued'],['missing','Not issued'],['unscored','Day 7 unscored']]);
  const totals = el('div', {id:'presentation-counts'});
  const list = box('forecast-list');
  const archive = box('campaign-panel archive-panel',
    box('panel-head',heading('table','Forecast archive'),filter), totals, list);
  const details = el('div', {id:'presentation-details',class:'campaign-panel inspect-panel'});
  const vector = box('current-vector');
  const allStates = box('saved-states');
  const caution = el('div', {class:'campaign-caution',role:'note',hidden:true});
  const notes = el('details', {class:'campaign-notes'}, el('summary', {},'Method and limitations'),
    el('p', {}, 'The archive contains one ITRF state per day, from cutoff through day 7. Markers show geocentric directions only. No path is interpolated. The error chart connects scores at successive forecast cutoffs, with gaps for missing scores. Statistics include only scored cases in the selected experiment and tier.'),
    el('p', {}, 'Final and Rapid inputs are retrospective. Product publication vintages were not verified. Maneuver replays use future reference-derived events. No covariance was saved in the campaign CSVs. Displayed state vectors are rounded to six decimals. OEM downloads retain the archived precision.'));
  root.replaceChildren(
    box('campaign-head',box('campaign-title',box('title-line',el('h1', {}, data.satellite), el('span', {},'Saved campaign')),
      el('div', {class:'campaign-range'},'03 Sep – 02 Nov 2024  ·  05:59:42 UTC cutoffs')),
      el('label', {}, 'Experiment', group),el('label', {}, 'Product tier', tier),exports),
    caution, box('campaign-grid',globe,chart,archive,details),notes);

  function setDay(index) {
    const states = current.samples;
    sample = states.length ? Math.min(states.length-1, Math.max(0, index)) : 0;
    world.show(states, sample);
    timeline.max = Math.max(0, states.length-1);
    timeline.value = sample;
    timeline.disabled = play.disabled = states.length < 2;
    prev.disabled = sample === 0;
    next.disabled = sample >= states.length-1;
    empty.hidden = Boolean(states.length);
    stamp.hidden = !states.length;
    dayLabel.textContent = states.length ? 'Day ' + sample : '—';
    if (!states.length) {
      allStates.replaceChildren();
      empty.textContent = 'No ephemeris issued';
      return;
    }
    const s = states[sample], point = direction(s);
    const coord = (angle, pos, neg) => (Math.abs(angle)*180/Math.PI).toFixed(2) + '°' + (angle >= 0 ? pos : neg);
    stamp.replaceChildren(el('b', {}, utc(s)), el('span', {}, coord(point.lat,'N','S') + '  ' + coord(point.lon,'E','W') + ' · Geocentric'));
    vector.replaceChildren(box('vector-head',el('strong', {},'Day ' + sample + ' · ITRF'), el('span', {}, utc(s))),
      box('vector-grid', ...keys.map((key,i) => box('', el('span', {}, ['X','Y','Z','VX','VY','VZ'][i] + (i<3?' (km)':' (km/s)')),
        el('b', {},component(s,key))))));
    allStates.querySelectorAll('tbody tr').forEach((row,i) => row.classList.toggle('selected', i === sample));
  }

  function inspect(c, reveal = false) {
    pause();
    const previous = rows.get(current);
    previous?.classList.remove('selected');
    previous?.querySelector('button').removeAttribute('aria-current');
    current = c;
    const row = rows.get(c);
    if (row) {
      row.classList.add('selected');
      row.querySelector('button').setAttribute('aria-current','true');
      if (reveal) list.scrollTop = Math.max(0, row.offsetTop - list.clientHeight/2);
    }
    graph.select(c);
    details.replaceChildren(box('panel-head', heading('cube','State vector'), c.oem ?
      button('Download this OEM',[icon('download'),'OEM'],() => downloadOEM(c),'oem') : null),
      box('case-name',el('strong', {},shortDate(c.date)+' 2024 · '+c.tier),status(c)),
      box('case-errors',...['0','1','7'].map(d => box('',el('span', {},d==='0'?'Cutoff':'Day '+d),el('strong', {},errorText(c,d))))));
    if (c.samples.length) {
      const headers = ['UTC','Day','X (km)','Y (km)','Z (km)','VX (km/s)','VY (km/s)','VZ (km/s)'];
      allStates.replaceChildren(el('table', {}, el('thead', {}, el('tr', {},headers.map(h => el('th', {}, h)))),
        el('tbody', {}, c.samples.map((s,i) => el('tr', {},
          el('td', {}, button('Inspect day '+i, utc(s), () => changeDay(i))), el('td', {}, Number(s.elapsed_days)),
          keys.map(k => el('td', {},component(s,k))))))));
      details.append(vector, el('details', {},el('summary', {},'All saved samples ('+c.samples.length+')'),allStates));
    } else {
      details.append(el('p', {class:'reject-note'},'No ephemeris was issued for this cutoff. See the fit metadata below.'));
    }
    details.append(el('details', {},el('summary', {},'Saved inputs, fit and environment metadata'),
      el('pre', {},JSON.stringify({inputs:c.inputs,fit:c.fit,environment:c.environment,sourceCsvSha256:c.sourceSha256},null,2))));
    setDay(0);
  }

  function renderList() {
    const matches = cases.filter(c => filter.value === 'all' ||
      (filter.value === 'issued' && c.samples.length) ||
      (filter.value === 'missing' && !c.samples.length) ||
      (filter.value === 'unscored' && score(c,7) == null));
    const field = c => ['0','1','7'].includes(sortKey) ? score(c,sortKey) : c[sortKey];
    matches.sort((a,b) => {
      const x = field(a), y = field(b);
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return (ascending ? 1 : -1) * (x < y ? -1 : x > y ? 1 : 0);
    });
    rows = new Map();
    const columns = [['date','Cutoff'],['tier','Tier'],['status','Status'],['1','Day 1 (m)'],['7','Day 7 (m)']];
    const head = el('tr', {}, columns.map(([key,title]) => el('th',
      {'aria-sort':sortKey === key ? (ascending ? 'ascending' : 'descending') : 'none'},
      button('Sort by '+title, title + (sortKey === key ? (ascending ? ' ↑' : ' ↓') : ''), () => {
        ascending = key === sortKey ? !ascending : key === 'date' || key === 'tier' || key === 'status';
        sortKey = key; renderList(); list.scrollTop = 0;
        list.querySelector('th[aria-sort]:not([aria-sort="none"]) button').focus({preventScroll:true});
      }))));
    const body = el('tbody');
    for (const c of matches) {
      const open = button('View '+c.case, shortDate(c.date), () => inspect(c));
      if (c === current) open.setAttribute('aria-current','true');
      const row = el('tr', {class:c === current ? 'selected' : '', onclick:e => {
        if (!open.contains(e.target)) inspect(c);
      }},el('td', {},open),el('td', {},c.tier),el('td', {},status(c)),
        ...[1,7].map(d => el('td', {title:c.scores[d]?.status || 'Not scored'}, format(score(c,d)))));
      rows.set(c, row); body.append(row);
    }
    list.replaceChildren(el('table', {}, el('thead', {}, head), body));
    if (!matches.length) list.append(el('p', {}, 'No matching forecasts. Choose another status.'));
  }
  filter.onchange = () => {
    renderList(); list.scrollTop = 0;
    if (!rows.has(current) && rows.size) inspect(rows.keys().next().value);
  };

  function refresh() {
    const groupCases = data.cases.filter(c => c.group === group.value);
    const tiers = new Set(groupCases.map(c => c.tier));
    for (const option of tier.options) option.disabled = option.value === 'all' ? tiers.size === 1 : !tiers.has(option.value);
    if (tiers.size === 1) tier.value = groupCases[0].tier;
    tier.disabled = tiers.size === 1;
    cases = groupCases.filter(c => tier.value === 'all' || c.tier === tier.value);
    const replay = group.value.startsWith('retrospective-');
    caution.hidden = !replay && !cases.some(c => ['rapid','final'].includes(c.tier));
    caution.textContent = replay ? 'Retrospective replay uses maneuver events derived from future reference data.'
      : 'Rapid and Final inputs are retrospective. Publication times were not verified.';
    const issued = cases.filter(c => c.samples.length).length;
    totals.textContent = cases.length+' attempts  ·  '+issued+' issued  ·  '+(cases.length-issued)+' not issued';
    filter.value = 'all';
    const match = cases.find(c => c.case === current?.case) || cases.find(c => c.date === current?.date) || cases[0];
    current = match;
    renderList(); plot(); inspect(match, true);
  }
  group.onchange = () => { tier.value = 'all'; refresh(); };
  tier.onchange = refresh;
  refresh();
}

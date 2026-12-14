import { el } from './ui.js';

export function score(c, day) {
  const s = c?.scores[day];
  return s?.status === 'SCORED' && Number.isFinite(s.positionErrorM) ? s.positionErrorM : null;
}

export const format = n => n == null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 2 });
export const shortDate = date => new Date(date + 'T00:00Z')
  .toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short' });

export function statistics(cases, day) {
  const values = cases.map(c => score(c, day)).filter(v => v != null).sort((a,b) => a-b);
  const n = values.length, mid = Math.floor(n / 2);
  return { n, median: n ? (values[mid] + values[Math.floor((n-1)/2)]) / 2 : null,
    peak: n ? values[n-1] : null };
}

// Keep one x slot per UTC cutoff, including rejected fits and missing references.
export function errorChart(canvas, tooltip, legend, choose) {
  const g = canvas.getContext('2d');
  let dates = [], series = [], selected, day, hover, log, xAt, yAt;
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || !dates.length) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = w * ratio; canvas.height = h * ratio;
    g.scale(ratio, ratio);
    const css = getComputedStyle(canvas);
    const color = name => css.getPropertyValue('--' + name).trim();
    const l = 50, r = w - 20, top = 14, bottom = h - 27;
    const values = series.flatMap(s => s.values).filter(v => v != null);
    const highest = Math.max(...values, 0.01);
    const base = 10 ** Math.floor(Math.log10(highest / 4));
    const step = [1, 2, 2.5, 5, 10].find(n => 4*n*base >= highest) * base;
    const low = log ? Math.floor(Math.log10(Math.min(...values, 1))) : 0;
    const high = log ? Math.max(low+1, Math.ceil(Math.log10(highest))) : 4*step;
    xAt = i => l + i*(r-l)/Math.max(1, dates.length-1);
    yAt = v => bottom - ((log ? Math.log10(v) : v) - low)/(high-low)*(bottom-top);
    g.font = '11px system-ui'; g.fillStyle = color('muted');
    g.textAlign = 'right';
    for (let tick = low; tick <= high + 1e-8; tick += log ? 1 : step) {
      const v = log ? 10 ** tick : tick, y = yAt(v);
      g.strokeStyle = color('line'); g.beginPath(); g.moveTo(l, y); g.lineTo(r, y); g.stroke();
      g.fillText(v >= 1000 ? (v/1000) + 'k' : +v.toPrecision(4), l-9, y+4);
    }
    const divisions = Math.max(1, Math.min(6, Math.floor((r-l)/67)));
    g.textAlign = 'center';
    for (let i = 0; i <= divisions; i++) {
      const k = Math.round((dates.length - 1)*i/divisions);
      g.fillText(shortDate(dates[k]), Math.min(w-22, xAt(k)), h-6);
    }
    for (const line of series) {
      const path = new Path2D(), area = new Path2D();
      let start = null;
      line.values.forEach((v, i, arr) => {
        if (v == null) return;
        const x = xAt(i), y = yAt(v);
        if (start == null) { start = x; path.moveTo(x,y); area.moveTo(x,bottom); }
        else path.lineTo(x,y);
        area.lineTo(x,y);
        if (arr[i+1] == null) { area.lineTo(x,bottom); area.closePath(); start = null; }
      });
      g.strokeStyle = color(line.color); g.lineWidth = 2; g.lineJoin = 'round';
      if (series.length === 1) {
        const fill = g.createLinearGradient(0, top, 0, bottom);
        fill.addColorStop(0, g.strokeStyle + '55'); fill.addColorStop(1, g.strokeStyle + '04');
        g.fillStyle = fill; g.fill(area);
      }
      g.stroke(path);
      g.fillStyle = color(line.color);
      line.values.forEach((v,i) => {
        if (v == null) return;
        g.beginPath(); g.arc(xAt(i), yAt(v), 2.3, 0, 2*Math.PI); g.fill();
      });
    }
    const index = hover ?? dates.indexOf(selected.date);
    if (index < 0) return;
    const x = xAt(index);
    g.strokeStyle = color('muted'); g.lineWidth = 1; g.setLineDash([4,4]);
    g.beginPath(); g.moveTo(x, top); g.lineTo(x,bottom); g.stroke(); g.setLineDash([]);
    for (const line of series) {
      const v = line.values[index];
      if (v == null || (hover == null && line.cases[index] !== selected)) continue;
      g.fillStyle = color(line.color); g.strokeStyle = color('ink'); g.lineWidth = 2;
      g.beginPath(); g.arc(x, yAt(v), 5, 0, 2*Math.PI); g.fill(); g.stroke();
    }
    if (hover != null) {
      tooltip.replaceChildren(el('strong', {}, shortDate(dates[index]) + ' · Day ' + day),
        ...series.map(s => el('div', {}, s.label + '  ' + (s.values[index] == null ? 'Unscored' : format(s.values[index]) + ' m'))));
      tooltip.style.left = Math.max(0, Math.min(w - tooltip.offsetWidth, x > w/2 ? x - tooltip.offsetWidth - 10 : x+10)) + 'px';
    }
  }
  function indexAt(x) {
    return Math.max(0, Math.min(dates.length-1, Math.round((x - xAt(0))/(xAt(1)-xAt(0)))));
  }
  canvas.onpointermove = e => {
    if (!xAt) return;
    hover = indexAt(e.offsetX); tooltip.hidden = false; draw();
  };
  canvas.onpointerleave = () => { hover = null; tooltip.hidden = true; draw(); };
  canvas.onclick = e => {
    if (!xAt) return;
    const index = indexAt(e.offsetX);
    const distance = s => s.values[index] == null ? Infinity : Math.abs(yAt(s.values[index]) - e.offsetY);
    const nearest = [...series].filter(s => s.cases[index]).sort((a,b) => distance(a)-distance(b));
    if (nearest.length) choose(nearest[0].cases[index]);
  };
  canvas.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const next = dates.indexOf(selected.date) + (e.key === 'ArrowRight' ? 1 : -1);
    const line = series.find(s => s.cases.includes(selected));
    if (line?.cases[next]) choose(line.cases[next]);
  };
  new ResizeObserver(draw).observe(canvas);
  new MutationObserver(draw).observe(document.documentElement, { attributes:true, attributeFilter:['data-theme'] });
  return {
    set(cases, horizon, logarithmic, current) {
      hover = null; tooltip.hidden = true;
      day = horizon; selected = current;
      dates = [...new Set(cases.map(c => c.date))].sort();
      series = [...new Set(cases.map(c => c.tier))].map((tier,i) => {
        const byDate = new Map(cases.filter(c => c.tier === tier).map(c => [c.date, c]));
        const rows = dates.map(date => byDate.get(date));
        return { label:tier, color:['accent','warn','violet','ok'][i], cases:rows, values:rows.map(c => score(c, day)) };
      });
      log = logarithmic && series.every(s => s.values.every(v => v == null || v > 0));
      legend.replaceChildren(...series.map(s => el('span', {}, el('i', {style:'background:var(--'+s.color+')'}), s.label)),
        el('small', {}, log ? 'Log scale' : 'Linear scale'));
      draw();
    },
    select(c) { selected = c; hover = null; tooltip.hidden = true; draw(); }
  };
}

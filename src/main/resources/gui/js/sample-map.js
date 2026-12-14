// Rasterize the bundled Natural Earth arcs once. Flood the ocean from the
// Pacific so the same coastlines can be shaded in either projection.
const W = 2160, H = W / 2, RAD = Math.PI / 180;
function landMask(lines) {
  const mask = new Uint8Array(W * H);
  for (const arc of lines) {
    let x, y;
    for (let i = 0; i < arc.length; i += 2) {
      const u = Math.min(W - 1, Math.floor((180 + arc[i]) * W / 360));
      const v = Math.min(H - 1, Math.floor((90 - arc[i + 1]) * H / 180));
      if (i) {
        // Take the short path across the antimeridian.
        if (Math.abs(u - x) > W / 2) x += u > x ? W : -W;
        const steps = Math.max(Math.abs(u - x), Math.abs(v - y), 1);
        for (let s = 0; s <= steps; s++)
          mask[Math.round(y + (v - y) * s / steps) * W + (W + Math.round(x + (u - x) * s / steps)) % W] = 1;
      }
      x = u; y = v;
    }
  }
  const queue = new Int32Array(W * H);
  let size = 0;
  function visit(i) {
    if (mask[i] === 0) { mask[i] = 2; queue[size++] = i; }
  }
  for (const [lon, lat] of [[-145, 0], [0, -20], [80, -25], [0, 85], [18, 35], [35, 43], [51, 42]])
    visit((90 - lat) * H / 180 * W + (180 + lon) * W / 360);
  for (let i = 0; i < size; i++) {
    const p = queue[i];
    if (p % W) visit(p - 1);
    if (p % W < W - 1) visit(p + 1);
    visit(p - W); visit(p + W);
  }
  return mask;
}

// Orthographic globe and equirectangular map of geocentric directions.
// Never interpolate the daily vectors or draw a path between them.
export function direction(s) {
  const x = Number(s.x_itrf_m), y = Number(s.y_itrf_m), z = Number(s.z_itrf_m);
  return { lon: Math.atan2(y, x), lat: Math.atan2(z, Math.hypot(x, y)) };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export function sampleMap(canvas, pick) {
  const g = canvas.getContext('2d');
  let mask, points = [], selected, flat = false, zoom = 1;
  let lon = 0, lat = 0, drag, targets = [], frame;
  fetch('vendor/borders-50m.json').then(r => r.json()).then(data => {
    mask = landMask(data.lines);
    schedule();
  }).catch(() => { canvas.title = 'Coastlines unavailable. Showing the coordinate grid only.'; });

  function center() {
    const point = points[selected];
    lon = point ? point.lon - 0.38 : 0;
    lat = point ? point.lat * 0.62 : 0;
    zoom = 1;
    schedule();
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = null; draw(); });
  }
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const scale = Math.min(window.devicePixelRatio || 1, drag ? 0.8 : 1.8, Math.sqrt(2200000 / (w*h)));
    const cx = w / 2, cy = h / 2;
    const r = flat ? Math.min(w / 2, h) : Math.min(w * 0.43, h * 0.455) * zoom;
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const c = Math.cos(lat), s = Math.sin(lat);
    const image = g.createImageData(canvas.width, canvas.height);
    for (let v = 0; v < image.height; v++) {
      const y = (cy - v / scale) / r;
      for (let u = 0; u < image.width; u++) {
        const x = (u / scale - cx) / r;
        if (flat ? Math.abs(x) > 1 || Math.abs(y) > 0.5 : x*x + y*y > 1) continue;
        const z = flat ? 1 : Math.sqrt(1 - x*x - y*y);
        const a = flat ? x * 180 : (lon + Math.atan2(x, z*c - y*s)) / RAD;
        const b = flat ? y * 180 : Math.asin(clamp(y*c + z*s, -1, 1)) / RAD;
        const i = (Math.floor((180 + a) * W / 360) % W + W) % W;
        const j = clamp(Math.floor((90 - b) * H / 180), 0, H - 1);
        const type = mask ? mask[j * W + i] : 2;
        const light = flat ? 0.94 : 0.64 + 0.45*z + 0.28*(y - x);
        const rim = flat ? 0 : 120 * Math.pow(1 - z, 3);
        const grid = Math.min(Math.abs(a - Math.round(a/15)*15), Math.abs(b - Math.round(b/15)*15));
        const line = 32 * Math.max(0, 1 - grid * r / 50) + (type === 1 ? 45 : 0);
        const p = (v * image.width + u) * 4;
        image.data[p] = (type === 2 ? 7 : 29) * light + line + rim * 0.35;
        image.data[p+1] = (type === 2 ? 39 : 100) * light + line + rim;
        image.data[p+2] = (type === 2 ? 79 : 151) * light + line + 1.7*rim;
        image.data[p+3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
    g.scale(scale, scale);
    function dot(x, y, radius, fill, stroke) {
      g.beginPath(); g.arc(x, y, radius, 0, 2*Math.PI);
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.stroke(); }
    }
    if (!flat) {
      g.shadowColor = '#359cff'; g.shadowBlur = 16 * scale;
      dot(cx, cy, r, null, '#7bc8ff');
      g.shadowBlur = 0;
    }
    targets = [];
    // Paint the selected marker last when two daily samples nearly coincide.
    for (const index of [...points.keys()].sort((a,b) => (a === selected) - (b === selected))) {
      const point = points[index], dl = point.lon - lon;
      const sin = Math.sin(point.lat), cos = Math.cos(point.lat);
      if (!flat && s*sin + c*cos*Math.cos(dl) < 0) continue;
      const x = cx + r*(flat ? point.lon/Math.PI : cos*Math.sin(dl));
      const y = cy - r*(flat ? point.lat/Math.PI : c*sin - s*cos*Math.cos(dl));
      targets.push({x, y, index});
      if (index !== selected) {
        dot(x, y, 3.6, '#52e5ed', '#efffff');
        continue;
      }
      dot(x, y, 12, '#ffb94c44', '#ffce70');
      dot(x, y, 5, '#ffbe49', '#fff');
      const sign = x < w - 104 ? 1 : -1, up = y > 52 ? -1 : 1;
      g.strokeStyle = '#ffda91'; g.beginPath(); g.moveTo(x + sign*8, y + up*8);
      g.lineTo(x + sign*24, y + up*24); g.lineTo(x + sign*36, y + up*24); g.stroke();
      g.fillStyle = '#09172aee';
      g.fillRect(x + (sign === 1 ? 36 : -94), y + up*24 - 11, 58, 22);
      g.font = 'bold 12px monospace'; g.fillStyle = '#ffd382';
      g.fillText('DAY ' + index, x + (sign === 1 ? 46 : -84), y + up*24 + 4);
    }
  }
  new ResizeObserver(schedule).observe(canvas);
  canvas.onpointerdown = e => {
    if (e.button !== 0) return;
    drag = { x:e.offsetX, y:e.offsetY, lon, lat };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e => {
    if (!drag || flat) return;
    lon = (drag.lon - (e.offsetX - drag.x) / (160 * zoom)) % (2*Math.PI);
    lat = clamp(drag.lat + (e.offsetY - drag.y) / (160 * zoom), -Math.PI/2, Math.PI/2);
    schedule();
  };
  canvas.onpointerup = e => {
    const click = drag && Math.hypot(e.offsetX - drag.x, e.offsetY - drag.y) < 6;
    drag = null; schedule();
    if (click) {
      const distance = p => Math.hypot(e.offsetX - p.x, e.offsetY - p.y);
      const closest = targets.sort((a,b) => distance(a) - distance(b))[0];
      if (closest && distance(closest) < 15) pick(closest.index);
    }
  };
  canvas.onlostpointercapture = () => { drag = null; schedule(); };
  return {
    center,
    magnify(factor) { zoom = clamp(zoom * factor, 0.65, 3); schedule(); },
    projection(isFlat) { flat = isFlat; center(); },
    show(samples, index) { points = samples.map(direction); selected = index; center(); }
  };
}

// Tiny SVG charts. points: [[time, value], ...]
export function lineChart(points, {w = 640, h = 180, color = '#c8a05a', fill = true, zero = false, fmt = (v) => v.toFixed(2), label = ''} = {}) {
  const pts = points.filter((p) => isFinite(p[1]));
  if (pts.length < 2) return '<p class="muted">Not enough history yet.</p>';
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = 8, x0 = xs[0], x1 = xs[xs.length - 1];
  const X = (t) => pad + (t - x0) / (x1 - x0 || 1) * (w - pad * 2);
  const Y = (v) => pad + (hi - v) / (hi - lo) * (h - pad * 2);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
  const id = 'g' + Math.random().toString(36).slice(2, 8);
  const area = fill ? `<path d="${d}L${X(x1).toFixed(1)},${h - pad}L${X(x0).toFixed(1)},${h - pad}Z" fill="url(#${id})"/>` : '';
  const zl = zero && lo < 0 && hi > 0 ? `<line x1="${pad}" x2="${w - pad}" y1="${Y(0)}" y2="${Y(0)}" stroke="rgba(239,233,221,.18)" stroke-dasharray="3 4"/>` : '';
  const last = pts[pts.length - 1];
  return `<figure class="chart"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${label}">
    <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${zl}${area}<path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
    <circle cx="${X(last[0])}" cy="${Y(last[1])}" r="3.2" fill="${color}"/></svg>
    <figcaption><span>${fmt(lo)}</span><span>${label}</span><span>${fmt(hi)}</span></figcaption></figure>`;
}

// Diverging bar: long vs short share
export function splitBar(longV, shortV) {
  const t = longV + shortV || 1, l = longV / t * 100;
  return `<div class="split-bar" title="${l.toFixed(0)}% long"><i style="width:${l.toFixed(1)}%"></i></div>`;
}

/* Pocket Ledger charts: small SVG builders with a pixel look. Return SVG strings.
   Labels come only from the fixed category list and formatted numbers. */
(function (root) {
  'use strict';

  /* Ring chart. segments: [{ value, color, label }]. */
  function donut(segments, centreText) {
    const R = 42, C = 2 * Math.PI * R;
    const total = segments.reduce((s, x) => s + x.value, 0);
    let rings = `<circle cx="60" cy="60" r="${R}" fill="none" stroke="#1c2133" stroke-width="18"/>`;
    let offset = 0;
    if (total > 0) {
      for (const s of segments) {
        if (s.value <= 0) continue;
        const len = (s.value / total) * C;
        rings += `<circle class="seg" cx="60" cy="60" r="${R}" fill="none" stroke="${s.color}" stroke-width="18"` +
          ` stroke-dasharray="${len.toFixed(3)} ${(C - len).toFixed(3)}" stroke-dashoffset="${(-offset).toFixed(3)}"` +
          ` transform="rotate(-90 60 60)"><title>${s.label}</title></circle>`;
        offset += len;
      }
    }
    // Squeeze long totals so they fit inside the ring's hole (66 units wide).
    const plain = centreText.replace(/&[a-z#0-9]+;/g, '_');
    const fit = plain.length > 7 ? ' textLength="58" lengthAdjust="spacingAndGlyphs"' : '';
    return `<svg viewBox="0 0 120 120" role="img" aria-label="Spending by category">${rings}` +
      `<text x="60" y="63" text-anchor="middle" class="donut-text"${fit}>${centreText}</text></svg>`;
  }

  /* One bar per day. highlight: index of today (or -1). label(i, value) gives each bar's tooltip. */
  function bars(values, highlight, label) {
    const W = 10, GAP = 3, H = 80, n = values.length;
    const max = Math.max(...values, 0);
    let out = '';
    values.forEach((v, i) => {
      const h = max > 0 && v > 0 ? Math.max(3, Math.round((v / max) * H)) : 1;
      const cls = i === highlight ? 'bar today' : v > 0 ? 'bar' : 'bar empty';
      out += `<rect class="${cls}" x="${i * (W + GAP)}" y="${H - h}" width="${W}" height="${h}"><title>${label(i, v)}</title></rect>`;
    });
    const width = n * (W + GAP) - GAP;
    return `<svg viewBox="0 0 ${width} ${H}" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="Spending per day">${out}</svg>`;
  }

  const api = { donut, bars };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Charts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

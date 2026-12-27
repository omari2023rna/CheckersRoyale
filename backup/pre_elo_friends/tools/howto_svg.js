/**
 * Checkers Royale 2.00 — Accurate SVG Board Diagrams for "How to Play"
 * All mini-boards strictly reflect 8x8 flying-kings rules (dark squares only).
 */
(function (root) {
  'use strict';

  function miniBoard(opts) {
    const rows = opts.rows || 4;
    const cols = opts.cols || 4;
    const sq = 32;
    const w = cols * sq;
    const h = rows * sq;
    let out = `<svg class="ht-svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">`;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const dark = (r + c) % 2 === 1;
        out += `<rect x="${c * sq}" y="${r * sq}" width="${sq}" height="${sq}" fill="${dark ? '#769656' : '#EEEED2'}"/>`;
      }
    }
    if (opts.highlights) {
      for (const hl of opts.highlights) {
        out += `<rect x="${hl[1] * sq}" y="${hl[0] * sq}" width="${sq}" height="${sq}" fill="${hl[2] || 'rgba(246,246,105,0.52)'}"/>`;
      }
    }
    if (opts.arrows) {
      for (const a of opts.arrows) {
        const x1 = a[1] * sq + sq / 2, y1 = a[0] * sq + sq / 2;
        const x2 = a[3] * sq + sq / 2, y2 = a[2] * sq + sq / 2;
        const col = a[4] || '#F6F669';
        out += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${a[5] ? '4 3' : ''}"/>`;
        out += `<circle cx="${x2}" cy="${y2}" r="4.5" fill="${col}"/>`;
      }
    }
    if (opts.pieces) {
      for (const p of opts.pieces) {
        const cx = p[1] * sq + sq / 2, cy = p[0] * sq + sq / 2;
        const isW = p[2] > 0;
        const isK = Math.abs(p[2]) === 2;
        const fill = isW ? '#F7F7F2' : '#252525';
        const stroke = isK ? '#D9AD45' : (isW ? '#9e9c92' : '#111111');
        const sw = isK ? 3 : 2;
        out += `<circle cx="${cx}" cy="${cy}" r="11.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
        out += `<circle cx="${cx}" cy="${cy}" r="7.5" fill="none" stroke="${isW ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.16)'}" stroke-width="1.2"/>`;
        if (isK) {
          out += `<path d="M${cx - 5.5} ${cy + 3.5}L${cx - 6.5} ${cy - 2.5}L${cx - 2.5} ${cy}L${cx} ${cy - 4.5}L${cx + 2.5} ${cy}L${cx + 6.5} ${cy - 2.5}L${cx + 5.5} ${cy + 3.5}Z" fill="#D9AD45"/>`;
        }
      }
    }
    if (opts.dots) {
      for (const d of opts.dots) {
        const cx = d[1] * sq + sq / 2, cy = d[0] * sq + sq / 2;
        if (d[2] === 'cap') {
          out += `<circle cx="${cx}" cy="${cy}" r="12" fill="none" stroke="rgba(0,0,0,0.28)" stroke-width="3"/>`;
        } else {
          out += `<circle cx="${cx}" cy="${cy}" r="5" fill="rgba(0,0,0,0.22)"/>`;
        }
      }
    }
    out += '</svg>';
    return out;
  }

  root.CheckersHowToSVG = {
    manMove: () => miniBoard({
      rows: 4, cols: 4,
      pieces: [[2, 1, 1]],
      dots: [[1, 0, 'move'], [1, 2, 'move']],
      arrows: [[2, 1, 1, 0, '#16a34a', true], [2, 1, 1, 2, '#16a34a', true]]
    }),
    kingMove: () => miniBoard({
      rows: 4, cols: 4,
      pieces: [[2, 1, 2]],
      dots: [[1, 0, 'move'], [1, 2, 'move'], [0, 3, 'move'], [3, 0, 'move'], [3, 2, 'move']],
      arrows: [[2, 1, 0, 3, '#eab308', true], [2, 1, 3, 0, '#eab308', true]]
    }),
    capture: () => miniBoard({
      rows: 4, cols: 4,
      pieces: [[3, 0, 1], [2, 1, -1]],
      dots: [[1, 2, 'cap']],
      arrows: [[3, 0, 1, 2, '#f97316', false]]
    }),
    multiCapture: () => miniBoard({
      rows: 5, cols: 5,
      pieces: [[4, 0, 1], [3, 1, -1], [1, 3, -1]],
      dots: [[2, 2, 'cap'], [0, 4, 'cap']],
      arrows: [[4, 0, 2, 2, '#f97316', false], [2, 2, 0, 4, '#f97316', false]]
    }),
    promotion: () => miniBoard({
      rows: 3, cols: 4,
      highlights: [[0, 1, 'rgba(250,204,21,0.38)'], [0, 3, 'rgba(250,204,21,0.38)']],
      pieces: [[1, 2, 1], [0, 1, 2]],
      arrows: [[1, 2, 0, 1, '#eab308', false]]
    }),
    flyingCapture: () => miniBoard({
      rows: 5, cols: 5,
      pieces: [[4, 0, 2], [2, 2, -1]],
      dots: [[1, 3, 'cap'], [0, 4, 'cap']],
      arrows: [[4, 0, 0, 4, '#eab308', false]]
    })
  };
})(typeof window !== 'undefined' ? window : globalThis);

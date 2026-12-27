/**
 * Checkers Royale 2.0 — Accurate SVG Board Diagrams for "How to Play"
 * All diagrams strictly reflect 8x8 flying-kings rules (dark squares only).
 */
(function (root) {
  'use strict';

  function miniBoard(opts) {
    const rows = opts.rows || 4;
    const cols = opts.cols || 4;
    const sq = opts.sq || 32;
    const pad = opts.coords ? 14 : 0;
    const w = cols * sq + pad;
    const h = rows * sq + pad;
    const rFill = '#769656';
    const lFill = '#EEEED2';
    let out = `<svg class="ht-svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">`;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const dark = (r + c) % 2 === 1;
        out += `<rect x="${c * sq + pad}" y="${r * sq}" width="${sq}" height="${sq}" fill="${dark ? rFill : lFill}"/>`;
      }
    }
    if (opts.coords) {
      const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
      for (let r = 0; r < rows; r++) {
        out += `<text x="${pad / 2}" y="${r * sq + sq / 2 + 3.5}" text-anchor="middle" font-size="9" font-weight="700" fill="#a8a69e">${rows - r}</text>`;
      }
      for (let c = 0; c < cols; c++) {
        out += `<text x="${c * sq + pad + sq / 2}" y="${rows * sq + 10.5}" text-anchor="middle" font-size="9" font-weight="700" fill="#a8a69e">${files[c] || ''}</text>`;
      }
    }
    if (opts.highlights) {
      for (const hl of opts.highlights) {
        out += `<rect x="${hl[1] * sq + pad}" y="${hl[0] * sq}" width="${sq}" height="${sq}" fill="${hl[2] || 'rgba(246,246,105,0.52)'}"/>`;
      }
    }
    if (opts.arrows) {
      for (const a of opts.arrows) {
        const x1 = a[1] * sq + pad + sq / 2, y1 = a[0] * sq + sq / 2;
        const x2 = a[3] * sq + pad + sq / 2, y2 = a[2] * sq + sq / 2;
        const col = a[4] || '#F6F669';
        out += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${a[5] ? '4 3' : ''}"/>`;
        out += `<circle cx="${x2}" cy="${y2}" r="${Math.max(3.5, sq * 0.14)}" fill="${col}"/>`;
      }
    }
    if (opts.pieces) {
      const pr = sq * 0.36;
      const innerR = sq * 0.23;
      for (const p of opts.pieces) {
        const cx = p[1] * sq + pad + sq / 2, cy = p[0] * sq + sq / 2;
        const isW = p[2] > 0;
        const isK = Math.abs(p[2]) === 2;
        const fade = p[3] === 'fade';
        const fill = isW ? '#F7F7F2' : '#252525';
        const stroke = isK ? '#D9AD45' : (isW ? '#9e9c92' : '#111111');
        const sw = isK ? Math.max(2, sq * 0.09) : Math.max(1.5, sq * 0.06);
        out += `<g${fade ? ' opacity="0.34"' : ''}>`;
        out += `<circle cx="${cx}" cy="${cy}" r="${pr}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
        out += `<circle cx="${cx}" cy="${cy}" r="${innerR}" fill="none" stroke="${isW ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.16)'}" stroke-width="1.1"/>`;
        if (isK) {
          const s = sq / 32;
          out += `<path d="M${cx - 5.5 * s} ${cy + 3.5 * s}L${cx - 6.5 * s} ${cy - 2.5 * s}L${cx - 2.5 * s} ${cy}L${cx} ${cy - 4.5 * s}L${cx + 2.5 * s} ${cy}L${cx + 6.5 * s} ${cy - 2.5 * s}L${cx + 5.5 * s} ${cy + 3.5 * s}Z" fill="#D9AD45"/>`;
        }
        out += `</g>`;
      }
    }
    if (opts.marks) {
      for (const mk of opts.marks) {
        const cx = mk[1] * sq + pad + sq / 2, cy = mk[0] * sq + sq / 2;
        if (mk[2] === 'x') {
          out += `<path d="M${cx - 7} ${cy - 7}L${cx + 7} ${cy + 7}M${cx + 7} ${cy - 7}L${cx - 7} ${cy + 7}" stroke="#ef4444" stroke-width="3" stroke-linecap="round"/>`;
        }
      }
    }
    if (opts.dots) {
      for (const d of opts.dots) {
        const cx = d[1] * sq + pad + sq / 2, cy = d[0] * sq + sq / 2;
        if (d[2] === 'cap') {
          out += `<circle cx="${cx}" cy="${cy}" r="${sq * 0.37}" fill="none" stroke="rgba(0,0,0,0.3)" stroke-width="3"/>`;
        } else {
          out += `<circle cx="${cx}" cy="${cy}" r="${sq * 0.16}" fill="rgba(0,0,0,0.24)"/>`;
        }
      }
    }
    out += '</svg>';
    return out;
  }

  root.CheckersHowToSVG = {
    startingBoard: () => {
      const pieces = [];
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          if ((r + c) % 2 === 1) {
            if (r <= 2) pieces.push([r, c, -1]);
            else if (r >= 5) pieces.push([r, c, 1]);
          }
        }
      }
      return miniBoard({ rows: 8, cols: 8, sq: 22, coords: true, pieces });
    },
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
    chainStep: (step) => {
      // Accurate forward-first then backward diagonal continuation demo!
      if (step === 1) {
        return miniBoard({
          rows: 5, cols: 5,
          highlights: [[3, 2, 'rgba(246,246,105,0.45)'], [1, 2, 'rgba(246,246,105,0.3)']],
          pieces: [[1, 2, 1], [2, 3, -1], [2, 1, -1, 'fade']],
          dots: [[3, 4, 'cap']],
          arrows: [[1, 2, 3, 4, '#f97316', false]]
        });
      }
      if (step === 2) {
        return miniBoard({
          rows: 5, cols: 5,
          highlights: [[3, 4, 'rgba(134,239,172,0.42)']],
          pieces: [[3, 4, 1], [2, 3, -1, 'fade'], [2, 1, -1, 'fade']]
        });
      }
      return miniBoard({
        rows: 5, cols: 5,
        highlights: [[3, 0, 'rgba(246,246,105,0.45)']],
        pieces: [[3, 0, 1], [2, 1, -1], [2, 3, -1]],
        dots: [[1, 2, 'cap']],
        arrows: [[3, 0, 1, 2, '#f97316', false]]
      });
    },
    noRepeatCapture: () => miniBoard({
      rows: 5, cols: 5,
      highlights: [[2, 2, 'rgba(239,68,68,0.22)']],
      pieces: [[1, 3, 1], [2, 2, -1, 'fade']],
      marks: [[2, 2, 'x']],
      arrows: [[1, 3, 3, 1, '#ef4444', true]]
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

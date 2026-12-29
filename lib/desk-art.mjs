// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。

// A local vector illustration. The edge of each ridge is deterministic,
// so the printed guide and the browser use the same composition.
const shapes = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  task: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M8.5 10l1 1 2-2M14 10h2M8.5 16l1 1 2-2M14 16h2"/>',
  project: '<path d="M3 8V6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm0 2h18"/>',
  pending: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2.5"/>',
  sign: '<path d="M4 20h16M4 15l.5-3L14.9 1.9a1.6 1.6 0 0 1 2.3 0l2.9 3a1.6 1.6 0 0 1 0 2.3L9.5 17.6 4 18zm9-11 6 6"/>',
  mail: '<rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="m3 6 9 7 9-7"/>',
  wake: '<path d="M18 9a6 6 0 0 0-12 0c0 5-2 5-2 8h16c0-3-2-3-2-8M10 20c1 1.7 3 1.7 4 0"/>',
  book: '<path d="M12 6Q7 3 2.5 5v14Q7 17 12 20V6q5-3 9.5-1v14Q17 17 12 20"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="M20 12H4m6-6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  archive: '<rect x="3" y="3.5" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  shield: '<path d="M12 2 4 5v6c0 5 3 8.5 8 11 5-2.5 8-6 8-11V5z"/><path d="m8.5 12 2 2 4.5-5"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4m-5 0h10"/>',
  meeting: '<path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-6 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm2 5h10M7 13h6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>',
  list: '<path d="M4 6h.01M4 12h.01M4 18h.01M8 6h12M8 12h12M8 18h12"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1"/>',
  download: '<path d="M5 15v5h14v-5M12 3v12m-5-5 5 5 5-5"/>',
  again: '<path d="M4 11a8 8 0 1 1 2 6M4 5v6h6"/>',
  tune: '<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>',
};
export const icon = (name, size = 18) => '<svg aria-hidden="true" focusable="false" class="glyph" viewBox="0 0 24 24" width="' +
  size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + shapes[name] + '</svg>';

export const emblem = '<svg class="emblem" aria-hidden="true" width="40" height="40" viewBox="0 0 42 42" fill="none">' +
  '<circle cx="27" cy="11" r="5.5" fill="#f2b46c"/><path fill="#f5f1df" d="M2 28 17 7l7 10-5 6-2-3-6 8h8l10-13 11 13H30l-1.4-2.3L25 31H6z"/>' +
  '<path d="M6 35q7-3 15-1t15-1" stroke="#9cc8b3" stroke-width="2.5" stroke-linecap="round"/></svg>';

// Keep the illustration free of remote fonts, files, scripts and links.
function hillside() {
  let state = 121726;
  const random = () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
  const round = n => Math.round(n * 10) / 10;
  const segments = (points, jitter) => {
    const out = [points[0]];
    function walk(a, b, scale) {
      const dx = b[0] - a[0];
      if (dx < 5) { out.push(b); return; }
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + (random() - 0.5) * scale];
      walk(a, m, scale * .61);
      walk(m, b, scale * .61);
    }
    points.slice(1).forEach((p, i) => walk(points[i], p, jitter * Math.min(1, (p[0] - points[i][0]) / 24)));
    return out;
  };
  const ridge = (points, fill, jitter = 12) => {
    const line = segments(points, jitter);
    const d = line.map(([x, y]) => round(x) + ',' + round(y)).join(' ');
    return '<path fill="' + fill + '" d="M' + d + 'V290H' + points[0][0] + 'Z"/>';
  };
  const trees = (start, end, y, height, color) => {
    const result = [];
    for (let x = start; x < end; x += 2.2 + random() * 5) {
      const h = round(height * (.22 + random() * .78)), a = round(x), b = round(y(x));
      result.push('M' + a + ' ' + b + 'l' + round(h * .13) + ' ' + (-h) + ' ' + round(h * .22) + ' ' + h + 'z');
    }
    return '<path fill="' + color + '" d="' + result.join('') + '"/>';
  };
  const glitter = Array.from({ length: 55 }, () => {
    const y = 197 + random() * 91, x = 610 + (random() - .5) * (110 + (y - 195) * 3.6);
    return 'M' + round(x) + ' ' + round(y) + 'h' + round(3 + random() * 27);
  }).join('');
  return [
    '<svg aria-hidden="true" class="landscape" viewBox="0 0 920 288" preserveAspectRatio="xMaxYMid slice" xmlns="http://www.w3.org/2000/svg">',
    '<defs>',
    '<linearGradient id="air" x2="0" y2="1"><stop stop-color="#eadfc3"/><stop offset=".6" stop-color="#f6efd9"/><stop offset="1" stop-color="#c2d6c8"/></linearGradient>',
    '<linearGradient id="mist" x2="0" y2="1"><stop stop-color="#93aea2"/><stop offset=".52" stop-color="#e2e5d4"/></linearGradient>',
    '<linearGradient id="water" x2=".04" y2="1"><stop stop-color="#dae4d5"/><stop offset="1" stop-color="#76a399"/></linearGradient>',
    '<linearGradient id="wash"><stop stop-color="#f5f4ea"/><stop offset=".28" stop-color="#f5f4ea" stop-opacity=".99"/><stop offset=".48" stop-color="#f5f4ea" stop-opacity=".62"/><stop offset=".68" stop-color="#f5f4ea" stop-opacity="0"/></linearGradient>',
    '<linearGradient id="rock" x2=".12" y2="1"><stop stop-color="#4b7972"/><stop offset=".58" stop-color="#83a89c"/></linearGradient>',
    '<linearGradient id="lake" x2="0" y2="1"><stop stop-color="#3a736a"/><stop offset="1" stop-color="#0d473f"/></linearGradient>',
    '<linearGradient id="sun" x2="0" y2="1"><stop stop-color="#e69254"/><stop offset="1" stop-color="#f8c482"/></linearGradient>',
    '</defs><path fill="url(#air)" d="M0 0h920v288H0z"/>',
    '<circle fill="url(#sun)" cx="628" cy="82" r="40"/><circle fill="none" stroke="#fff8df" opacity=".74" cx="628" cy="82" r="48"/>',
    '<path fill="none" stroke="#fff8dc" stroke-width="2" opacity=".85" d="M485 78h81m9 0h29m-103 8h92m26-35h127m-98 8h47m18 0h72M514 98h162"/>',
    ridge([[201,144],[312,99],[368,104],[420,58],[462,90],[494,84],[557,117],[591,95],[649,123],[702,79],[724,90],[780,50],[798,70],[869,41],[930,75]],'url(#mist)',14),
    ridge([[520,161],[603,128],[639,136],[693,113],[720,120],[762,94],[818,80],[840,98],[882,74],[926,68]],'#a3bdb2',9),
    '<path fill="#f6f1df" opacity=".48" d="M323 108q111-4 183 16t196 3q-116 39-253 21z"/>',
    ridge([[211,181],[309,150],[347,125],[391,135],[426,105],[448,107],[505,140],[556,147],[602,170],[649,177],[771,193]],'url(#rock)',11),
    ridge([[546,198],[592,179],[648,165],[701,148],[731,125],[756,129],[807,95],[835,105],[893,50],[931,66]],'#5d8b80',12),
    '<path fill="#c3cec0" opacity=".7" d="M435 159Q520 146 618 169L783 168 562 193 475 174z"/>',
    ridge([[610,198],[689,177],[750,150],[775,158],[832,130],[848,130],[880,115],[930,94]],'#356960',9),
    '<path fill="url(#water)" d="M0 176Q361 181 504 182T920 194V288H0z"/>',
    '<path stroke="#fff6d2" stroke-opacity=".63" stroke-width="1.5" d="'+glitter+'"/>',
    '<path fill="#8faea0" d="M589 183q27-11 41-10t43 10l30 4H580zM359 173q41-33 55-21t37 12l85 25-185-4z"/>',
    trees(764,927,x=>202-(x-764)*.44,18,'#265d55'),
    '<path d="M664 211q84-7 121-29l51-19 30-5 59-52v108z" fill="#265d55"/>',
    '<path d="M690 210h230m-219 4h146m-39 4h96m-314-26h88m-212 17h78m-54 7h72m76 53h134" fill="none" stroke="#e5ead6" opacity=".75"/>',
    '<g transform="translate(660 232)"><path d="m-25 0 49-1-5 5h-36zM-3-1v-37h1v37z" fill="#244e47"/><path fill="#fff6df" d="M-5-36q-1 17-18 32l18-1z"/><path d="M0-33Q14-21 14-6L0-4z" fill="#d8874a"/><path d="M-19 9h36m-32 4h20" opacity=".6" stroke="#346d65"/></g>',
    '<path fill="none" stroke="#305f56" stroke-width="1.6" stroke-linecap="round" d="M523 51q6-2 11 4 2-8 10-8M547 66q4-1 8 3 2-6 7-6M502 70q4-2 8 2 1-5 7-5M564 42q3-1 6 2 1-5 6-5"/>',
    trees(742,924,x=>293-(x-742)*.33,39,'#20594f'),
    '<path fill="url(#lake)" d="M684 290q81-12 107-30l52-15 37-15 45-20v81z"/>',
    '<path fill="#0c433c" d="M760 290q80-46 164-46v50z"/>',
    '<path fill="url(#wash)" d="M0 0h920v288H0z"/></svg>',
  ].join('');
}
export const landscape = hillside();

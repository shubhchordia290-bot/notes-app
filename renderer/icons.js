(function () {
  'use strict';
  const N = (window.N = window.N || {});

  // Thin, rounded line icons (SF-Symbols flavoured).
  const P = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>',
    trash: '<path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7M10 11v5M14 11v5"/>',
    edit: '<path d="M4 20h4.2L19.4 8.8a1.9 1.9 0 000-2.7l-1.5-1.5a1.9 1.9 0 00-2.7 0L4 15.8V20zM13.6 6.2l4.2 4.2"/>',
    pin: '<path d="M9 4h6l-.8 5.4L17 12.6V14H7v-1.4l2.8-3.2L9 4zM12 14v6"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2.4"/><path d="M5.5 15V6.6A2.6 2.6 0 018.1 4H16"/>',
    more: '<circle cx="5.5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="18.5" cy="12" r="1.2" fill="currentColor"/>',
    expand: '<path d="M4 9.5V4h5.5M20 9.5V4h-5.5M4 14.5V20h5.5M20 14.5V20h-5.5"/>',
    shrink: '<path d="M9.5 4v5.5H4M14.5 4v5.5H20M9.5 20v-5.5H4M14.5 20v-5.5H20"/>',
    open: '<path d="M14 4h6v6M20 4l-8 8M18 14v4.5A1.5 1.5 0 0116.5 20h-11A1.5 1.5 0 014 18.5v-11A1.5 1.5 0 015.5 6H10"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.8"/><rect x="13" y="4" width="7" height="7" rx="1.8"/><rect x="4" y="13" width="7" height="7" rx="1.8"/><rect x="13" y="13" width="7" height="7" rx="1.8"/>',
    list: '<path d="M9 7h11M9 12h11M9 17h11"/><circle cx="4.8" cy="7" r="1" fill="currentColor"/><circle cx="4.8" cy="12" r="1" fill="currentColor"/><circle cx="4.8" cy="17" r="1" fill="currentColor"/>',
    folder: '<path d="M3.5 7.5A2 2 0 015.5 5.5h3.6l2 2h7.4a2 2 0 012 2v8a2 2 0 01-2 2h-13a2 2 0 01-2-2v-9z"/>',
    note: '<path d="M7 3.5h7.5L19 8v11.5a1 1 0 01-1 1H7a1 1 0 01-1-1v-15a1 1 0 011-1zM14.5 3.5V8H19M9 12.5h7M9 16h5"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    sort: '<path d="M8 5v14M8 19l-3-3M8 19l3-3M16 19V5M16 5l-3 3M16 5l3 3"/>',
    export: '<path d="M12 15V4M8.2 7.8L12 4l3.8 3.8M5 12v6.5A1.5 1.5 0 006.5 20h11a1.5 1.5 0 001.5-1.5V12"/>',
    jump: '<path d="M9 9V6.5A2.5 2.5 0 106.5 9H9zm0 0h6m-6 0v6m6-6V6.5A2.5 2.5 0 1117.5 9H15zm0 0v6m0 0h2.5a2.5 2.5 0 11-2.5 2.5V15zm0 0H9m0 0v2.5A2.5 2.5 0 116.5 15H9z"/>',
    up: '<path d="M6 14l6-6 6 6"/>',
    down: '<path d="M6 10l6 6 6-6"/>',
    ul: '<circle cx="5" cy="7" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="5" cy="17" r="1.2" fill="currentColor"/><path d="M10 7h10M10 12h10M10 17h10"/>',
    ol: '<path d="M10 7h10M10 12h10M10 17h10M4.5 5.5L6 4.5V9.5M4.2 14.2c.2-1 2-1 2 .1 0 .9-1.800 1.700-1.800 2.700H6.300"/>',
    check: '<rect x="4" y="5" width="6" height="6" rx="1.6"/><path d="M5.6 8l1.4 1.4L9 6.8M13 8h7M4 16.5h6M13 16.5h7"/>',
    quote: '<path d="M6 17.5c-1.200-.8-2-2.100-2-3.800 0-2.900 2-5 4.800-5.700M14 17.5c-1.200-.8-2-2.100-2-3.800 0-2.900 2-5 4.800-5.700"/>',
    link: '<path d="M10 14a4 4 0 005.700 0l3-3a4 4 0 00-5.700-5.700l-1 1M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1-1"/>',
    codeblock: '<rect x="3.500" y="5" width="17" height="14" rx="2.500"/><path d="M9.500 10l-2 2 2 2M14.500 10l2 2-2 2"/>',
    table: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16M4 14.500h16M10 5v14"/>',
    rule: '<path d="M4 12h16"/><path d="M8 7h8M8 17h8" opacity=".35"/>',
    sparkle: '<path d="M10.5 3.5c.7 4.6 2.4 6.3 7 7-4.6.7-6.3 2.4-7 7-.7-4.6-2.4-6.3-7-7 4.6-.7 6.3-2.4 7-7z"/><path d="M18.5 15.5c.3 1.7.8 2.2 2.5 2.5-1.7.3-2.2.8-2.5 2.5-.3-1.7-.8-2.2-2.5-2.5 1.7-.3 2.2-.8 2.5-2.5z"/>',
    sliders: '<path d="M4 7h8M16.5 7H20M4 12h2.500M11 12h9M4 17h10M18.500 17H20"/><circle cx="14.2" cy="7" r="2.2"/><circle cx="8.7" cy="12" r="2.2"/><circle cx="16.2" cy="17" r="2.2"/>',
    sidebar: '<rect x="3.5" y="5" width="17" height="14" rx="2.6"/><path d="M9.5 5v14"/>',
    send: '<path d="M12 19V5.500M6.200 11.200L12 5.400l5.800 5.800"/>',
    stop: '<rect x="7.5" y="7.5" width="9" height="9" rx="1.8" fill="currentColor"/>',
    compose: '<path d="M11.500 5H7a2.500 2.500 0 00-2.500 2.500V17A2.500 2.500 0 007 19.500h9.500A2.500 2.500 0 0019 17v-4.500"/><path d="M18.100 4.400a1.700 1.700 0 012.400 2.400l-7.300 7.300-3.200.8.800-3.200 7.300-7.300z"/>',
    chevron: '<path d="M9.5 6.500L15 12l-5.500 5.500"/>',
    pinfill:'<path d="M9 4h6l-.8 5.4L17 12.600V14H7v-1.400l2.800-3.200L9 4zM12 14v6" fill="currentColor"/>',
  };

  N.icon = (name, size) =>
    `<svg viewBox="0 0 24 24" width="${size || 18}" height="${size || 18}" fill="none" stroke="currentColor" ` +
    `stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

  // Fill every [data-icon] placeholder in the document.
  N.paintIcons = (root) => {
    (root || document).querySelectorAll('[data-icon]').forEach((el) => {
      if (el.dataset.painted === el.dataset.icon) return;
      el.innerHTML = N.icon(el.dataset.icon, el.classList.contains('tiny') ? 15 : 18) + (el.dataset.keep ? el.innerHTML : '');
      el.dataset.painted = el.dataset.icon;
    });
  };
})();

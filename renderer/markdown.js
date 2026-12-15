(function () {
  'use strict';
  const N = (window.N = window.N || {});

  marked.setOptions({ gfm: true, breaks: true });

  N.esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Markdown -> sanitized HTML
  N.render = (src) => DOMPurify.sanitize(marked.parse(src || ''), { USE_PROFILES: { html: true } });

  // Markdown -> readable plain text (for card excerpts)
  N.plain = (src) =>
    String(src || '')
      .replace(/```[^\n]*\n?/g, '')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*>\s?/gm, '')
      .replace(/^\s*[-*_]{3,}\s*$/gm, '')
      .replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/gm, '')
      .replace(/^\s*[-*+]\s+\[ \]\s+/gm, '☐ ')
      .replace(/^\s*[-*+]\s+\[[xX]\]\s+/gm, '☑ ')
      .replace(/^\s*[-*+]\s+/gm, '• ')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__)(.*?)\1/g, '$2')
      .replace(/(\*|_)(.*?)\1/g, '$2')
      .replace(/~~(.*?)~~/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\|/g, '  ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim();

  N.words = (s) => (String(s).trim() ? String(s).trim().split(/\s+/).length : 0);

  const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

  // Flip the nth "- [ ]" task in the source (skipping fenced code).
  N.toggleTask = (src, index) => {
    const lines = src.split('\n');
    let fence = false, n = -1;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*(```|~~~)/.test(lines[i])) { fence = !fence; continue; }
      if (fence) continue;
      const m = lines[i].match(TASK);
      if (m && ++n === index) {
        lines[i] = lines[i].replace(TASK, (_a, a, c, b) => a + (c === ' ' ? 'x' : ' ') + b);
        break;
      }
    }
    return lines.join('\n');
  };

  // Human friendly dates, Apple-Notes style.
  N.fmtDate = (ms) => {
    const d = new Date(ms), now = new Date();
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(now) - day(d)) / 86400000);
    if (diff === 0) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (diff === 1) return 'Yesterday';
    if (diff > 1 && diff < 7) return d.toLocaleDateString([], { weekday: 'long' });
    return d.toLocaleDateString([], { year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric' });
  };
})();

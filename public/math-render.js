import { enc } from './activities.js';

const mathPattern = /\$\$([\s\S]+?)\$\$|\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g;
let katexPromise;

function ensureKatex() {
  if (window.katex) return Promise.resolve(window.katex);
  if (!katexPromise) {
    if (!document.querySelector('link[href="/katex/katex.min.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/katex/katex.min.css';
      document.head.appendChild(link);
    }
    katexPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/katex/katex.min.js';
      script.onload = () => window.katex ? resolve(window.katex) : reject(new Error('KaTeX unavailable'));
      script.onerror = () => reject(new Error('Failed to load KaTeX'));
      document.head.appendChild(script);
    }).catch(() => {
      katexPromise = null;
      return null;
    });
  }
  return katexPromise;
}

function formatText(text, katex) {
  let html = '';
  let last = 0;
  mathPattern.lastIndex = 0;
  for (const match of text.matchAll(mathPattern)) {
    const start = match.index;
    if (start > last) html += enc(text.slice(last, start));
    const displayMode = match[1] !== undefined;
    const expr = (displayMode ? match[1] : match[2]).trim();
    html += katex.renderToString(expr, { displayMode, throwOnError: false, strict: false, trust: false });
    last = start + match[0].length;
  }
  if (last < text.length) html += enc(text.slice(last));
  return html;
}

export function renderMathIn(root = document) {
  const candidates = [];
  for (const node of root.querySelectorAll('[data-math]')) {
    const raw = node.dataset.mathRaw ?? node.textContent ?? '';
    mathPattern.lastIndex = 0;
    if (!raw.includes('$') || !mathPattern.test(raw)) continue;
    if (node.dataset.mathRendered === raw) continue;
    node.dataset.mathRaw = raw;
    candidates.push({ node, raw });
  }
  if (!candidates.length) return;
  void ensureKatex().then(katex => {
    if (!katex) return;
    for (const { node, raw } of candidates) {
      if (!node.isConnected || node.dataset.mathRaw !== raw) continue;
      node.innerHTML = formatText(raw, katex);
      node.dataset.mathRendered = raw;
    }
  });
}

// Bundled by esbuild and injected into the page under test.
// Everything here runs in the browser.
import { virtual } from '@guidepup/virtual-screen-reader/browser.js';
import { computeAccessibleName } from 'dom-accessibility-api';

const nodes = [];
const OVERLAY_ID = '__hear-it-overlay';

function elementOf(node) {
  if (!node) return null;
  return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
}

function rectOf(node) {
  if (!node) return null;
  let r;
  if (node.nodeType === Node.TEXT_NODE) {
    const range = document.createRange();
    range.selectNodeContents(node);
    r = range.getBoundingClientRect();
  } else if (node.nodeType === Node.ELEMENT_NODE) {
    r = node.getBoundingClientRect();
  } else {
    return null;
  }
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
}

function cssPath(el) {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';
  const parts = [];
  let cur = el;
  while (cur && cur.nodeType === Node.ELEMENT_NODE && parts.length < 4) {
    let part = cur.localName;
    if (cur.id) {
      parts.unshift(`${part}#${CSS.escape(cur.id)}`);
      break;
    }
    const cls = [...cur.classList].filter((c) => !/^[_-]|\d{3,}/.test(c)).slice(0, 2);
    if (cls.length) part += '.' + cls.map((c) => CSS.escape(c)).join('.');
    const parent = cur.parentElement;
    if (parent) {
      const same = [...parent.children].filter((c) => c.localName === cur.localName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
    }
    parts.unshift(part);
    if (cur.localName === 'body') break;
    cur = parent;
  }
  return parts.join(' > ');
}

function snippet(el) {
  if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';
  const html = el.outerHTML.replace(/\s+/g, ' ');
  if (html.length <= 160) return html;
  const open = html.match(/^<[^>]*>/);
  return (open ? open[0] : html.slice(0, 120)) + '…';
}

function isPinned(el) {
  for (let cur = el; cur && cur !== document.body; cur = cur.parentElement) {
    const pos = getComputedStyle(cur).position;
    if (pos === 'fixed' || pos === 'sticky') return true;
  }
  return false;
}

function accessibleName(el) {
  try {
    return computeAccessibleName(el).trim();
  } catch {
    return null;
  }
}

function describe(node) {
  const el = elementOf(node);
  const isElement = node && node.nodeType === Node.ELEMENT_NODE;
  return {
    nodeType: node ? (node.nodeType === Node.TEXT_NODE ? 'text' : 'element') : 'none',
    tag: el ? el.localName : '',
    name: isElement ? accessibleName(node) : null,
    href: el && el.closest('a[href]') ? el.closest('a[href]').href : null,
    selector: cssPath(el),
    html: isElement ? snippet(node) : '',
    rect: rectOf(node),
    pinned: el ? isPinned(el) : false,
  };
}

async function walk(maxSteps, startSelector) {
  nodes.length = 0;
  const steps = [];
  let complete = false;
  const container = startSelector ? document.querySelector(startSelector) : document.body;
  if (!container) throw new Error(`--start "${startSelector}" matches nothing on the page`);
  await virtual.start({ container, displayCursor: false });
  try {
    let first = null;
    for (let i = 0; i < maxSteps; i++) {
      const node = virtual.activeNode;
      const phrase = (await virtual.lastSpokenPhrase()) || '';
      if (i === 0) first = node;
      // "end of document" sits on the same node as "document", so compare the phrase too.
      else if (node === first && phrase === steps[0].phrase) { complete = true; break; } // wrapped around
      nodes.push(node);
      steps.push({ k: nodes.length - 1, phrase, ...describe(node) });
      if (i > 0 && (phrase === 'end of document' || (node === container && phrase.startsWith('end of ')))) { complete = true; break; }
      await virtual.next();
    }
  } finally {
    await virtual.stop();
  }
  return { steps, complete };
}

function hiddenFocusables() {
  const sel = 'a[href], button, input:not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"])';
  const out = [];
  for (const host of document.querySelectorAll('[aria-hidden="true"]')) {
    for (const el of [host, ...host.querySelectorAll(sel)]) {
      if (!el.matches(sel) || el.disabled) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      out.push({ selector: cssPath(el), html: snippet(el), rect: rectOf(el) });
    }
  }
  return out.slice(0, 20);
}

// querySelectorAll that also looks inside open shadow roots (web component sites).
function deepQueryAll(sel, root = document, out = []) {
  out.push(...root.querySelectorAll(sel));
  for (const el of root.querySelectorAll('*')) if (el.shadowRoot) deepQueryAll(sel, el.shadowRoot, out);
  return out;
}

function rendered(sel) {
  return deepQueryAll(sel).some((el) => el.getClientRects().length > 0 && !el.closest('[aria-hidden="true"]'));
}

function meta() {
  return {
    title: document.title || '',
    lang: document.documentElement.getAttribute('lang') || '',
    url: location.href,
    hasH1: rendered('h1, [role="heading"][aria-level="1"]'),
    hasMain: rendered('main, [role="main"]'),
    hiddenFocusables: hiddenFocusables(),
  };
}

function overlayRoot() {
  let root = document.getElementById(OVERLAY_ID);
  if (!root) {
    // Lives on <html>, outside <body>, so the virtual screen reader never reads it.
    root = document.createElement('div');
    root.id = OVERLAY_ID;
    root.setAttribute('aria-hidden', 'true');
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    document.documentElement.appendChild(root);
  }
  return root;
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

// Scroll the node walked as number k into view and draw the box and the caption for step i.
function show(i, k, info) {
  const node = nodes[k];
  const el = elementOf(node);
  const vh = innerHeight;
  const isDocument = el === document.body || el === document.documentElement;
  document.documentElement.style.scrollBehavior = 'auto';

  let box = null;
  if (el && !isDocument) {
    const r = node.nodeType === Node.TEXT_NODE ? rectOf(node) : rectOf(el);
    if (r && (r.w > 0 || r.h > 0)) {
      const isEnd = info.phrase.startsWith('end of ');
      let target;
      if (r.h > vh * 0.7) target = isEnd ? r.y + r.h - vh * 0.75 : r.y - vh * 0.12;
      else target = r.y + r.h / 2 - vh * 0.42;
      const top = scrollY;
      const visible = r.y >= top + 8 && r.y + r.h <= top + vh - 110;
      if (!visible || r.h > vh * 0.7) scrollTo(scrollX, Math.max(0, target));
      const now = node.nodeType === Node.TEXT_NODE ? rectOf(node) : rectOf(el);
      box = { x: now.x - scrollX, y: now.y - scrollY, w: now.w, h: now.h, dashed: isEnd };
    }
  } else if (isDocument) {
    scrollTo(scrollX, info.phrase === 'end of document' ? document.body.scrollHeight : 0);
  }

  const root = overlayRoot();
  const color = info.problem ? '#ff3b30' : '#ffd60a';
  const pad = 4;
  const boxHtml = box
    ? `<div style="position:absolute;left:${box.x - pad}px;top:${box.y - pad}px;width:${Math.max(box.w, 2) + pad * 2}px;height:${Math.max(box.h, 2) + pad * 2}px;border:3px ${box.dashed ? 'dashed' : 'solid'} ${color};border-radius:6px;box-shadow:0 0 0 9999px rgba(0,0,0,.28);"></div>`
    : '';
  const badge = info.problem
    ? `<div style="display:inline-block;margin-bottom:8px;padding:3px 10px;border-radius:4px;background:#ff3b30;color:#fff;font:600 15px/1.3 system-ui,Segoe UI,Arial,sans-serif;">${esc(info.problem)}</div><br>`
    : '';
  root.innerHTML = `${boxHtml}
<div style="position:absolute;left:0;right:0;bottom:0;padding:14px 24px 16px;background:rgba(12,12,14,.92);color:#fff;border-top:3px solid ${color};">
  ${badge}<div style="font:600 28px/1.25 system-ui,Segoe UI,Arial,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(info.phrase || '(silence)')}</div>
  <div style="margin-top:4px;font:14px/1.3 ui-monospace,Consolas,monospace;color:#b8b8be;">hear-it · step ${i + 1} of ${info.total} · ${esc(info.clock)}</div>
</div>`;
}

function hide() {
  const root = document.getElementById(OVERLAY_ID);
  if (root) root.remove();
}

window.__hearIt = { walk, meta, show, hide };

// Persistence: localStorage library and URL-fragment sharing. No server involved.

const LIB_KEY = 'rbm.library.v1';
const SESSION_KEY = 'rbm.session.v1';

function safeGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadLibrary() {
  const lib = safeGet(LIB_KEY, []);
  return Array.isArray(lib) ? lib.filter((e) => e && typeof e.name === 'string' && typeof e.source === 'string') : [];
}

export function saveToLibrary(name, source) {
  const lib = loadLibrary().filter((e) => e.name !== name);
  lib.unshift({ name, source, saved: new Date().toISOString() });
  return safeSet(LIB_KEY, lib);
}

export function deleteFromLibrary(name) {
  return safeSet(LIB_KEY, loadLibrary().filter((e) => e.name !== name));
}

export function loadSession() {
  return safeGet(SESSION_KEY, null);
}

export function saveSession(session) {
  return safeSet(SESSION_KEY, session);
}

/** Encode shared state into a URL fragment: #p=…&q=…&r=abc */
export function encodeFragment({ p, q, r }) {
  const parts = [];
  if (p !== undefined) parts.push(`p=${encodeURIComponent(p)}`);
  if (q !== undefined && q !== '') parts.push(`q=${encodeURIComponent(q)}`);
  if (r) parts.push(`r=${r}`);
  return `#${parts.join('&')}`;
}

export function decodeFragment(hash) {
  const out = {};
  const body = (hash || '').replace(/^#/, '');
  if (!body) return out;
  for (const part of body.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq);
    let v;
    try {
      v = decodeURIComponent(part.slice(eq + 1));
    } catch {
      continue;
    }
    if (k === 'p' || k === 'q') out[k] = v;
    if (k === 'r' && /^[01]{3}$/.test(v)) out.r = v;
  }
  return out;
}

/** Link to the current page (any subpath) with the given fragment. */
export function shareUrl(fragment) {
  const { origin, pathname, search } = window.location;
  return `${origin}${pathname}${search}${fragment}`;
}

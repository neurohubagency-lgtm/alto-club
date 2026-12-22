/* Alto prototype runtime: tiny template renderer for the screens */
(function () {
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch) {
      const p = typeof patch === 'function' ? patch(this.state) : patch;
      this.state = Object.assign({}, this.state, p);
      if (this.__render) this.__render();
    }
    renderVals() { return {}; }
  }
  window.DCLogic = DCLogic;

  const PREFIX = 'alto-club:';
  window.altoStore = {
    get(k) { try { const v = localStorage.getItem(PREFIX + k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };

  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  const WHOLE = /^\{\{\s*([^}]+?)\s*\}\}$/;

  function lookup(expr, scope) {
    expr = expr.trim();
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    if (expr === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(expr)) return Number(expr);
    if (/^'.*'$|^".*"$/.test(expr)) return expr.slice(1, -1);
    const parts = expr.split('.');
    let v = scope;
    for (const k of parts) { if (v == null) return undefined; v = v[k]; }
    return v;
  }
  function interp(str, scope) {
    const m = str.match(WHOLE);
    if (m) return { whole: true, v: lookup(m[1], scope) };
    return { whole: false, v: str.replace(HOLE, (_, e) => { const v = lookup(e, scope); return v == null ? '' : String(v); }) };
  }

  const EVENTS = { onclick: 'click', onchange: 'change', onkeydown: 'keydown', oninput: 'input', onsubmit: 'submit', onblur: 'blur', onfocus: 'focus' };

  function renderNode(node, scope, out) {
    if (node.nodeType === 3) { out.push(document.createTextNode(interp(node.nodeValue, scope).v ?? '')); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'sc-if') {
      const r = interp(node.getAttribute('value') || '', scope).v;
      if (r) for (const c of node.childNodes) renderNode(c, scope, out);
      return;
    }
    if (tag === 'sc-for') {
      const list = interp(node.getAttribute('list') || '', scope).v || [];
      const as = node.getAttribute('as') || 'item';
      list.forEach((item, i) => {
        const s = Object.create(scope); s[as] = item; s[as + 'Index'] = i;
        for (const c of node.childNodes) renderNode(c, s, out);
      });
      return;
    }
    const el = node.namespaceURI === 'http://www.w3.org/2000/svg' ? document.createElementNS(node.namespaceURI, node.tagName) : document.createElement(node.tagName);
    el._dc = {};
    for (const a of Array.from(node.attributes)) {
      const name = a.name;
      if (name.startsWith('hint-')) continue;
      const r = interp(a.value, scope);
      const lname = name.toLowerCase();
      if (EVENTS[lname]) { if (typeof r.v === 'function') el._dc[EVENTS[lname]] = r.v; continue; }
      if (r.whole) {
        const v = r.v;
        if (lname === 'value') { el._dc.value = v == null ? '' : String(v); el.setAttribute('value', el._dc.value); continue; }
        if (lname.startsWith('aria-') || lname.startsWith('data-')) { el.setAttribute(name, String(v)); continue; }
        if (v === false || v == null) continue;
        el.setAttribute(name, v === true ? '' : String(v));
      } else {
        el.setAttribute(name, r.v);
      }
    }
    const kids = [];
    const src = tag === 'template' ? node.content.childNodes : node.childNodes;
    for (const c of src) renderNode(c, scope, kids);
    for (const k of kids) el.appendChild(k);
    if (tag === 'textarea' && el._dc.value === undefined) el._dc.value = el.textContent;
    out.push(el);
  }

  function sameKind(a, b) {
    return a.nodeType === b.nodeType && (a.nodeType !== 1 || a.tagName === b.tagName);
  }
  function morph(cur, next) {
    if (cur.nodeType === 3) { if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue; return; }
    // attributes
    for (const a of Array.from(cur.attributes)) if (!next.hasAttribute(a.name)) cur.removeAttribute(a.name);
    for (const a of Array.from(next.attributes)) if (cur.getAttribute(a.name) !== a.value) cur.setAttribute(a.name, a.value);
    cur._dc = next._dc;
    if (next._dc && next._dc.value !== undefined && (cur.tagName === 'INPUT' || cur.tagName === 'TEXTAREA' || cur.tagName === 'SELECT')) {
      if (cur.value !== next._dc.value) cur.value = next._dc.value;
    }
    if (cur.tagName === 'TEXTAREA') return;
    morphChildren(cur, next);
  }
  function morphChildren(cur, next) {
    const nk = Array.from(next.childNodes);
    let i = 0;
    for (; i < nk.length; i++) {
      const c = cur.childNodes[i];
      if (!c) { cur.appendChild(nk[i]); continue; }
      if (sameKind(c, nk[i])) morph(c, nk[i]); else cur.replaceChild(nk[i], c);
    }
    while (cur.childNodes.length > nk.length) cur.removeChild(cur.lastChild);
  }
  function applyValues(root) {
    root.querySelectorAll('input,textarea,select').forEach((el) => {
      if (el._dc && el._dc.value !== undefined && el.value !== el._dc.value) el.value = el._dc.value;
    });
  }

  function boot() {
    const tpl = document.getElementById('tpl');
    const mount = document.getElementById('app');
    const script = document.querySelector('script[type="text/x-dc"]');
    let Comp = DCLogic;
    if (script) {
      // eslint-disable-next-line no-new-func
      Comp = new Function('DCLogic', script.textContent + '\n;return Component;')(DCLogic);
    }
    const inst = new Comp({});
    const pageKey = 'page:' + (location.pathname.split('/').pop() || 'index.html');
    const saved = window.altoStore.get(pageKey);
    if (saved && inst.state) {
      const merged = Object.assign({}, inst.state);
      Object.keys(saved).forEach((k) => { if (k in merged) merged[k] = saved[k]; });
      inst.state = merged;
    }
    const origSet = inst.setState.bind(inst);
    inst.setState = (p) => { origSet(p); window.altoStore.set(pageKey, inst.state); };
    const holder = document.createElement('div');
    const render = () => {
      const vals = inst.renderVals() || {};
      const out = [];
      for (const c of tpl.content.childNodes) renderNode(c, vals, out);
      holder.textContent = '';
      out.forEach((n) => holder.appendChild(n));
      if (!mount.firstChild) { out.forEach((n) => mount.appendChild(n)); applyValues(mount); }
      else morphChildren(mount, holder);
    };
    inst.__render = () => { if (!inst.__queued) { inst.__queued = true; Promise.resolve().then(() => { inst.__queued = false; render(); }); } };
    const handle = (type) => (e) => {
      let el = e.target;
      while (el && el !== mount) {
        const isField = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
        const want = (type === 'input' && isField) ? 'change' : type;
        if (type === 'change' && isField) { el = null; break; }
        if (el._dc && el._dc[want]) { el._dc[want](e); break; }
        el = el.parentNode;
      }
    };
    ['click', 'input', 'change', 'keydown'].forEach((t) => mount.addEventListener(t, handle(t)));
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();

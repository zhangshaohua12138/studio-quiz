/* studio-store.js · 13 个体验小工具共用的数据层（零依赖）
 *
 * 对外（每个工具用自己的名字，见 assets/store-<tool>.js）：
 *   get(key)            -> Promise<value>          单份状态（配置、默认值）
 *   set(key, value)     -> Promise<true>
 *   list(collection)    -> Promise<[对象]>         集合，元素带 id / createdAt
 *   push(collection,item)-> Promise<item>          追加一条，返回带 id 的对象
 *   remove(collection,id)-> Promise<true>
 *   clear(collection?)  -> Promise<true>           clear() 清该场次全部
 *   status() onStatus(fn) mode() isRemote() label()
 *   session() setSession(id) setMode(m) use(m)
 *   subscribe(collection, fn)  远端 SSE / 本地 BroadcastChannel
 *
 * 两种后端：
 *   remote —— studio.jevious.top 上的统一服务，多人共享（签到手机与大屏、全院问卷、抽奖留档）
 *   local  —— 只存这台浏览器，离线照样用
 *   启动即 remote；连不上任何一次请求就整体回退 local 并更新页内状态小字，功能不断。
 *
 * 覆盖方式：
 *   ?store=local|remote   临时切（地址栏）
 *   ?api=https://x/api    临时换服务地址
 *   window.STUDIO_API / window.STUDIO_STORE_MODE / window.STUDIO_SESSION
 */
(function (global) {
  'use strict';

  if (global.StudioStore && global.StudioStore.version >= 2) return;

  var REMOTE_DEFAULT = 'https://studio.jevious.top/api';
  var TIMEOUT = 3500;
  var MODE_LS = 'studio-store-mode';
  var SID_LS = 'studio-session';

  function param(k) {
    try { return new URLSearchParams(global.location.search).get(k); } catch (e) { return null; }
  }
  function lsGet(k) {
    try { var v = global.localStorage.getItem(k); return v === null ? null : v; } catch (e) { return null; }
  }
  function lsSet(k, v) {
    try {
      if (v === null) global.localStorage.removeItem(k);
      else global.localStorage.setItem(k, v);
    } catch (e) {}
  }
  function clone(v) {
    if (v === undefined || v === null) return v;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }
  function newId() {
    try { if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID(); } catch (e) {}
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function sameSite() {
    try {
      var h = global.location.hostname;
      return !h || h === 'localhost' || h === '127.0.0.1' || h === 'studio.jevious.top' ||
             /^192\.168\./.test(h) || /^10\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
    } catch (e) { return true; }
  }
  function baseUrl() {
    var q = param('api');
    if (q) return String(q).replace(/\/+$/, '');
    if (global.STUDIO_API) return String(global.STUDIO_API).replace(/\/+$/, '');
    return sameSite() ? '/api' : REMOTE_DEFAULT;
  }

  function create(tool, opt) {
    opt = opt || {};
    var base = baseUrl();
    var apiRoot = base + '/' + tool;
    var prefix = 'studio-' + tool + '-';

    /* ---------- 场次 ---------- */
    var sid = String(param('session') || global.STUDIO_SESSION || lsGet(prefix + 'session') || '').trim().slice(0, 40);
    if (!sid) {
      sid = 's' + new Date().toISOString().slice(0, 10).replace(/-/g, '');
      lsSet(prefix + 'session', sid);
    }

    /* ---------- 模式 ---------- */
    var requested = String(
      param('store') || global.STUDIO_STORE_MODE || lsGet(MODE_LS) || 'remote'
    ).toLowerCase() === 'local' ? 'local' : 'remote';
    var degraded = false;
    var listeners = [];
    var modeFns = [];
    var dataFns = [];

    function mode() { return requested === 'remote' && !degraded ? 'remote' : 'local'; }
    try { global.STUDIO_API = base; } catch (e0) {}   /* 页面 tooltip 可以直接显示真实地址 */

    function status() {
      var m = mode();
      return {
        tool: tool, mode: m, requested: requested, connected: m === 'remote',
        degraded: degraded, sessionId: sid, api: base,
        label: m === 'remote' ? '已连接'
             : (requested === 'remote' ? '本地模式（离线）' : '本地模式')
      };
    }
    function paint() {
      var s = status();
      var els = [];
      try {
        els = [].slice.call(global.document.querySelectorAll('[data-store-badge],.store-badge,.store-flag,#storeBadge,#storeStatus,#storeMode,.store-mode'));
      } catch (e) {}
      els.forEach(function (el) {
        el.textContent = s.label;
        el.setAttribute('data-mode', s.mode);
        el.setAttribute('title', s.mode === 'remote'
          ? '数据存在单位服务器，换设备、换浏览器都在：' + base
          : '数据只保存在这台设备的浏览器里（连不上服务器时自动这样，功能不受影响）');
      });
      try {
        /* 页面若自己画状态标签，靠这两个事件名重绘（各工具历史实现用的名字不同） */
        try { global.dispatchEvent(new CustomEvent('studio-store', { detail: s })); } catch (e1) {}
        try { global.dispatchEvent(new CustomEvent('studio-store-status', { detail: s })); } catch (e2) {}
      } catch (e) {}
      listeners.slice().forEach(function (fn) { try { fn(s); } catch (e) {} });
      modeFns.slice().forEach(function (fn) { try { fn(s.mode, s); } catch (e) {} });
    }
    function degrade(err) {
      if (degraded) return;
      degraded = true;
      if (global.console && console.warn) {
        console.warn('[store:' + tool + '] 远程接口不可用，已回退本机存储', err && err.message);
      }
      paint();
    }

    /* ---------- 传输 ---------- */
    function request(path, opts) {
      var o = opts || {};
      var init = {
        method: o.method || 'GET',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        credentials: 'omit'
      };
      if (o.body !== undefined) init.body = JSON.stringify(o.body);
      var ctrl = null, timer = null;
      try {
        if (typeof global.AbortController === 'function') {
          ctrl = new global.AbortController();
          init.signal = ctrl.signal;
          timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, TIMEOUT);
        }
      } catch (e) {}
      return global.fetch(apiRoot + path, init).then(function (res) {
        if (timer) clearTimeout(timer);
        if (!res.ok) {
          var err = new Error('HTTP ' + res.status);
          err.status = res.status;
          throw err;
        }
        if (res.status === 204) return null;
        return res.text().then(function (t) {
          if (!t) return null;
          try { return JSON.parse(t); } catch (e) { return null; }
        });
      }, function (err) {
        if (timer) clearTimeout(timer);
        throw err;
      });
    }
    function remote(method, path, body) {
      if (mode() !== 'remote') return Promise.reject(new Error('local mode'));
      return request(path, { method: method, body: body }).catch(function (err) {
        degrade(err);
        throw err;
      });
    }

    /* ---------- local 实现 ---------- */
    function lsKey(kind, name) { return prefix + sid + ':' + kind + ':' + name; }
    function localGet(key) {
      var raw = lsGet(lsKey('s', key));
      if (raw === null) return null;
      try { return JSON.parse(raw); } catch (e) { return null; }
    }
    function localList(col) {
      var raw = lsGet(lsKey('c', col));
      if (!raw) return [];
      try { var arr = JSON.parse(raw); return Array.isArray(arr) ? arr : []; } catch (e) { return []; }
    }
    function localWrite(col, arr) { lsSet(lsKey('c', col), JSON.stringify(arr)); }

    /* ---------- 跨标签（同机多窗口） ---------- */
    var bc = null;
    function initLocalBus() {
      if (bc || typeof global.BroadcastChannel !== 'function') return;
      try {
        bc = new global.BroadcastChannel(prefix + 'bus');
        bc.onmessage = function (e) {
          var d = e && e.data;
          if (!d) return;
          dataFns.slice().forEach(function (fn) { try { fn(d.col, d.ev); } catch (err) {} });
        };
      } catch (e) { bc = null; }
    }
    function announce(col, ev) {
      dataFns.slice().forEach(function (fn) { try { fn(col, ev); } catch (e) {} });
      if (bc) { try { bc.postMessage({ col: col, ev: ev }); } catch (e) {} }
    }

    /* ---------- 远端推送 ---------- */
    var esMap = {};
    function initStream(col) {
      if (typeof global.EventSource !== 'function') return;
      if (esMap[col]) return;
      try {
        var url = apiRoot + '/stream?collection=' + encodeURIComponent(col) + '&session=' + encodeURIComponent(sid);
        var es = new global.EventSource(url);
        es.onmessage = function (e) {
          var ev = null;
          try { ev = JSON.parse(e.data); } catch (err) { ev = null; }
          dataFns.slice().forEach(function (fn) { try { fn(col, ev); } catch (err) {} });
        };
        es.onerror = function () { /* EventSource 自己会重连 */ };
        esMap[col] = es;
      } catch (e) {}
    }

    /* ---------- 对外方法 ---------- */
    function get(key, dflt) {
      key = String(key || 'config');
      if (mode() === 'remote') {
        return remote('GET', '/state?key=' + encodeURIComponent(key) + '&session=' + encodeURIComponent(sid))
          .then(function (r) { return r && r.value !== undefined ? r.value : (dflt === undefined ? null : dflt); })
          .catch(function () { return localGet(key) !== null ? localGet(key) : (dflt === undefined ? null : dflt); });
      }
      var v = localGet(key);
      return Promise.resolve(v === null ? (dflt === undefined ? null : dflt) : v);
    }

    function set(key, val) {
      key = String(key || 'config');
      var payload = clone(val);
      lsSet(lsKey('s', key), JSON.stringify(payload));
      if (mode() === 'remote') {
        return remote('PUT', '/state', { key: key, value: payload, session: sid })
          .then(function () { return true; })
          .catch(function () { return true; });
      }
      return Promise.resolve(true);
    }

    function list(col) {
      col = String(col || 'items');
      if (mode() === 'remote') {
        return remote('GET', '/items?collection=' + encodeURIComponent(col) + '&session=' + encodeURIComponent(sid))
          .then(function (r) {
            var rows = (r && r.items) || [];
            var out = rows.map(function (row) {
              var d = row.data;
              if (d === null || typeof d !== 'object') d = { value: d };
              if (!d.id) d.id = row.id;
              if (!d.createdAt) d.createdAt = row.created_at;
              return d;
            });
            lsSet(lsKey('c', col), JSON.stringify(out.slice(-500)));
            return out;
          })
          .catch(function () { return localList(col); });
      }
      return Promise.resolve(localList(col));
    }

    function push(col, item) {
      col = String(col || 'items');
      var base0 = clone(item) || {};
      if (!base0.id) base0.id = newId();
      if (!base0.createdAt) base0.createdAt = Date.now();
      if (mode() === 'remote') {
        return remote('POST', '/items', { collection: col, session: sid, item: base0 })
          .then(function (r) {
            var id = r && r.ids && r.ids[0];
            var out = clone(base0);
            if (id) out.id = id;
            var cache = localList(col);
            cache.push(out);
            localWrite(col, cache.slice(-500));
            announce(col, { type: 'push', item: out });
            return out;
          })
          .catch(function () {
            var arr = localList(col);
            arr.push(base0);
            localWrite(col, arr);
            announce(col, { type: 'push', item: base0 });
            return base0;
          });
      }
      var arr2 = localList(col);
      arr2.push(base0);
      localWrite(col, arr2);
      announce(col, { type: 'push', item: base0 });
      return Promise.resolve(base0);
    }

    function remove(col, id) {
      col = String(col || 'items');
      if (mode() === 'remote') {
        return remote('DELETE', '/items/' + encodeURIComponent(String(id)) + '?session=' + encodeURIComponent(sid))
          .then(function () {
            localWrite(col, localList(col).filter(function (x) { return String(x.id) !== String(id); }));
            announce(col, { type: 'remove', id: id });
            return true;
          })
          .catch(function () {
            localWrite(col, localList(col).filter(function (x) { return String(x.id) !== String(id); }));
            announce(col, { type: 'remove', id: id });
            return true;
          });
      }
      localWrite(col, localList(col).filter(function (x) { return String(x.id) !== String(id); }));
      announce(col, { type: 'remove', id: id });
      return Promise.resolve(true);
    }

    function clear(col) {
      if (col) {
        col = String(col);
        if (mode() === 'remote') {
          return remote('DELETE', '/items?collection=' + encodeURIComponent(col) + '&session=' + encodeURIComponent(sid))
            .then(function () { localWrite(col, []); announce(col, { type: 'clear' }); return true; })
            .catch(function () { localWrite(col, []); announce(col, { type: 'clear' }); return true; });
        }
        localWrite(col, []);
        announce(col, { type: 'clear' });
        return Promise.resolve(true);
      }
      /* 不带集合：整场清空（状态 + 所有集合） */
      var stale = [];
      try {
        for (var i = 0; i < global.localStorage.length; i++) {
          var k = global.localStorage.key(i);
          if (k && k.indexOf(prefix + sid + ':') === 0) stale.push(k);
        }
      } catch (e) {}
      stale.forEach(function (k) { try { global.localStorage.removeItem(k); } catch (e) {} });
      if (mode() === 'remote') {
        var jobs = [
          remote('DELETE', '/state?session=' + encodeURIComponent(sid)).catch(function () { return true; })
        ];
        return Promise.all(jobs).then(function () { announce('*', { type: 'clear-all' }); return true; });
      }
      announce('*', { type: 'clear-all' });
      return Promise.resolve(true);
    }

    /* ---------- 状态订阅 ---------- */
    function onStatus(fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.push(fn);
      try { fn(status()); } catch (e) {}
      return function () {
        var i = listeners.indexOf(fn);
        if (i > -1) listeners.splice(i, 1);
      };
    }
    function onMode(fn) {
      if (typeof fn !== 'function') return function () {};
      modeFns.push(fn);
      try { fn(mode(), status()); } catch (e) {}
      return function () {
        var i = modeFns.indexOf(fn);
        if (i > -1) modeFns.splice(i, 1);
      };
    }
    function subscribe(col, fn) {
      if (typeof col === 'function') { fn = col; col = '*'; }
      if (typeof fn !== 'function') return function () {};
      dataFns.push(fn);
      initLocalBus();
      if (mode() === 'remote' && col !== '*') initStream(col);
      return function () {
        var i = dataFns.indexOf(fn);
        if (i > -1) dataFns.splice(i, 1);
      };
    }

    function setMode(m) {
      m = m === 'remote' ? 'remote' : 'local';
      requested = m;
      degraded = false;
      lsSet(MODE_LS, m);
      paint();
      return mode();
    }
    function setSession(id) {
      var clean = String(id || '').trim().slice(0, 40);
      if (!clean) return sid;
      sid = clean;
      lsSet(prefix + 'session', sid);
      Object.keys(esMap).forEach(function (k) {
        try { esMap[k].close(); } catch (e) {}
        delete esMap[k];
      });
      paint();
      return sid;
    }

    /* 启动即按当前模式播报一次状态 */
    try {
      if (global.document && global.document.readyState === 'loading') {
        global.document.addEventListener('DOMContentLoaded', function () { paint(); });
      } else {
        setTimeout(paint, 0);
      }
    } catch (e) {}

    return {
      tool: tool,
      version: 2,
      api: apiRoot,
      /* 六件套 */
      get: get, set: set, list: list, push: push, remove: remove, clear: clear,
      /* 状态 */
      status: status, onStatus: onStatus, onMode: onMode, subscribe: subscribe,
      mode: mode, isRemote: function () { return mode() === 'remote'; },
      label: function () { return status().label; },
      phase: function () {   /* 'remote' | 'fallback' | 'local' —— 给页面自绘状态标签用 */
        var st = status();
        if (st.mode === 'remote') return 'remote';
        return st.degraded ? 'fallback' : 'local';
      },
      wanted: function () { return requested; },
      use: setMode, setMode: setMode,
      session: function () { return sid; }, sessionId: function () { return sid; },
      setSession: setSession,
      ready: function () {
        if (mode() !== 'remote') return Promise.resolve('local');
        return request('/state?key=__ping&session=' + encodeURIComponent(sid), { method: 'GET' })
          .then(function () { paint(); return 'remote'; })
          .catch(function (err) { degrade(err); return 'local'; });
      }
    };
  }

  global.StudioStore = {
    version: 2,
    create: create,
    apiBase: baseUrl,
    remote: REMOTE_DEFAULT
  };
})(window);

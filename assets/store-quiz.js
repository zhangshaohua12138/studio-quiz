/* 数据层适配器 · 知识竞答
 *
 * 统一接口（全部返回 Promise）：
 *   QuizStore.get(key)               读配置项
 *   QuizStore.set(key, value)        写配置项
 *   QuizStore.list(collection)       读集合
 *   QuizStore.push(collection, item) 追加一条，返回带 id 的记录
 *   QuizStore.remove(collection, id) 删除一条
 *   QuizStore.clear(collection?)     清空集合；不传则清空全部
 *
 * 后端两种：
 *   local  —— localStorage，前缀 studio-quiz-
 *   remote —— REST，基址 window.STUDIO_API || '/api'
 *             GET    /quiz/state
 *             PUT    /quiz/state
 *             GET    /quiz/items?collection=xxx
 *             POST   /quiz/items            {collection, item}
 *             DELETE /quiz/items/<id>?collection=xxx
 *             DELETE /quiz/items?collection=xxx
 *
 * 开关：window.STUDIO_STORE_MODE = 'local' | 'remote'（默认 local），
 *       也可用地址栏 ?store=remote 临时覆盖。
 * remote 任意请求失败会自动回退 local，并广播 studio-store 事件。
 */
(function(){
  "use strict";

  var TOOL = "quiz";
  var PREFIX = "studio-quiz-";
  var REQUEST_TIMEOUT = 3500;

  function clone(v){
    if (v == null) return v;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }
  function uid(){
    return "it_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }
  function readLS(key, fallback){
    try {
      var raw = localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function writeLS(key, val){
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { return false; }
  }
  function collKey(name){ return PREFIX + "items-" + String(name); }
  function readColl(name){ var v = readLS(collKey(name), []); return Array.isArray(v) ? v : []; }
  function writeColl(name, arr){ writeLS(collKey(name), arr); }

  var mode = "local";
  var degraded = false;
  var connected = false;
  var stateCache = null;

  function initMode(){
    var m = null;
    try { m = new URLSearchParams(location.search).get("store"); } catch (e) {}
    if (!m) m = typeof window.STUDIO_STORE_MODE === "string" ? window.STUDIO_STORE_MODE : "local";
    mode = String(m || "local").toLowerCase() === "remote" ? "remote" : "local";
  }
  initMode();

  function status(){
    if (mode === "local") return "local";
    if (degraded) return "fallback";
    return connected ? "remote" : "connecting";
  }
  function emit(reason){
    try {
      window.dispatchEvent(new CustomEvent("studio-store", {
        detail: { tool: TOOL, status: status(), reason: reason || "" }
      }));
    } catch (e) {}
  }

  function base(){
    return String(window.STUDIO_API || "/api").replace(/\/+$/, "") + "/" + TOOL;
  }

  function request(path, opts){
    opts = opts || {};
    var headers = { "Content-Type": "application/json" };
    if (opts.headers) { for (var k in opts.headers) headers[k] = opts.headers[k]; }
    opts.headers = headers;

    var ctrl = null;
    if (typeof AbortController !== "undefined") {
      ctrl = new AbortController();
      opts.signal = ctrl.signal;
    }
    var timer = ctrl ? setTimeout(function(){ ctrl.abort(); }, REQUEST_TIMEOUT) : null;

    return fetch(base() + path, opts).then(function(res){
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error("HTTP " + res.status);
      connected = true;
      if (res.status === 204) return null;
      var ct = res.headers.get("content-type") || "";
      return ct.indexOf("application/json") >= 0 ? res.json() : res.text();
    }, function(err){
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  /* ---------- local 实现 ---------- */
  function localGet(key){
    var st = readLS(PREFIX + "state", {});
    if (!st || typeof st !== "object" || Array.isArray(st)) return null;
    return Object.prototype.hasOwnProperty.call(st, key) ? clone(st[key]) : null;
  }
  function localSet(key, val){
    var st = readLS(PREFIX + "state", {});
    if (!st || typeof st !== "object" || Array.isArray(st)) st = {};
    st[key] = clone(val);
    writeLS(PREFIX + "state", st);
    return true;
  }
  function localList(name){ return clone(readColl(name)); }
  function localPush(name, item){
    var arr = readColl(name);
    var rec = Object.assign({}, item, {
      id: (item && item.id) || uid(),
      ts: (item && item.ts) || Date.now()
    });
    arr.push(rec);
    writeColl(name, arr);
    return clone(rec);
  }
  function localRemove(name, id){
    writeColl(name, readColl(name).filter(function(x){ return x && x.id !== id; }));
    return true;
  }
  function localClear(name){
    if (name) { writeColl(name, []); return true; }
    try {
      var kill = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) kill.push(k);
      }
      kill.forEach(function(k){ localStorage.removeItem(k); });
    } catch (e) {}
    stateCache = null;
    return true;
  }

  /* ---------- remote 实现 ---------- */
  function ensureState(){
    if (stateCache) return Promise.resolve(stateCache);
    return request("/state").then(function(map){
      stateCache = (map && typeof map === "object" && !Array.isArray(map)) ? map : {};
      writeLS(PREFIX + "state", stateCache); // 本地留一份镜像
      return stateCache;
    });
  }
  function remoteGet(key){
    return ensureState().then(function(st){
      return Object.prototype.hasOwnProperty.call(st, key) ? clone(st[key]) : null;
    });
  }
  function remoteSet(key, val){
    return ensureState().then(function(st){
      st[key] = clone(val);
      writeLS(PREFIX + "state", st);
      return request("/state", { method: "PUT", body: JSON.stringify(st) });
    }).then(function(){ return true; });
  }
  function remoteList(name){
    return request("/items?collection=" + encodeURIComponent(name)).then(function(data){
      var rows = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
      writeColl(name, rows);
      return rows;
    });
  }
  function remotePush(name, item){
    return request("/items", {
      method: "POST",
      body: JSON.stringify({ collection: name, item: item })
    }).then(function(data){
      var saved = (data && typeof data === "object") ? (data.item || data) : {};
      var rec = Object.assign({}, item, saved, { id: saved.id || (item && item.id) || uid() });
      var arr = readColl(name);
      arr.push(rec);
      writeColl(name, arr);
      return clone(rec);
    });
  }
  function remoteRemove(name, id){
    return request("/items/" + encodeURIComponent(id) + "?collection=" + encodeURIComponent(name), {
      method: "DELETE"
    }).then(function(){
      writeColl(name, readColl(name).filter(function(x){ return x && x.id !== id; }));
      return true;
    });
  }
  function remoteClear(name){
    var q = name ? ("?collection=" + encodeURIComponent(name)) : "";
    return request("/items" + q, { method: "DELETE" }).then(function(){
      if (name) writeColl(name, []);
      else localClear();
      return true;
    });
  }

  /* ---------- 路由 + 回退 ---------- */
  function run(remoteFn, localFn){
    if (mode !== "remote") {
      try { return Promise.resolve(localFn()); }
      catch (e) { return Promise.reject(e); }
    }
    return remoteFn().then(function(v){
      if (!connected) { connected = true; }
      emit("ok");
      return v;
    }).catch(function(err){
      degraded = true;
      connected = false;
      emit("remote-failed");
      if (window.console && console.warn) {
        console.warn("[QuizStore] 远程不可用，已回退本地：" + (err && err.message ? err.message : err));
      }
      return localFn();
    });
  }

  var QuizStore = {
    tool: TOOL,
    get: function(key){ return run(function(){ return remoteGet(key); }, function(){ return localGet(key); }); },
    set: function(key, val){ return run(function(){ return remoteSet(key, val); }, function(){ return localSet(key, val); }); },
    list: function(name){ return run(function(){ return remoteList(name); }, function(){ return localList(name); }); },
    push: function(name, item){ return run(function(){ return remotePush(name, item); }, function(){ return localPush(name, item); }); },
    remove: function(name, id){ return run(function(){ return remoteRemove(name, id); }, function(){ return localRemove(name, id); }); },
    clear: function(name){ return run(function(){ return remoteClear(name); }, function(){ return localClear(name); }); },
    status: status,
    isRemote: function(){ return mode === "remote" && !degraded; },
    // 调试 / 演示时切换模式，不用改文件
    setMode: function(next){
      mode = String(next).toLowerCase() === "remote" ? "remote" : "local";
      degraded = false;
      connected = false;
      stateCache = null;
      emit("mode");
      return Promise.resolve(status());
    }
  };

  window.QuizStore = QuizStore;
  emit("init");
})();

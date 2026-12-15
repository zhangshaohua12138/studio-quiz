/* store-quiz.js · 知识竞答在自己的数据层上的薄封装
 *
 * QuizStore = StudioStore.create('quiz') + 三项竞答专用能力：
 *   - deviceId：这台设备在本场次的稳定标识，抽奖去重、后台看排序都用它
 *   - getConfig / setConfig：本场次配置（title/desc/questions/rules/prizes）
 *   - getMyRecord：这台设备在本场次已有的成绩（断线续答、同设备只抽一次）
 * 不直接碰 localStorage 的业务数据，全部经 StudioStore，离线自动回退本机。
 */
(function (global) {
  'use strict';

  if (!global.StudioStore) {
    if (global.console && console.warn) global.console.warn('assets/studio-store.js 未加载，QuizStore 不可用');
    return;
  }

  var base = global.StudioStore.create('quiz');
  var DEV_LS = 'studio-quiz-device';

  function newDeviceId() {
    try { if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID(); } catch (e) {}
    return 'd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function deviceId() {
    var id = null;
    try { id = global.localStorage.getItem(DEV_LS); } catch (e) {}
    if (!id) {
      id = newDeviceId();
      try { global.localStorage.setItem(DEV_LS, id); } catch (e) {}
    }
    return id;
  }

  /* 本场次的配置：云端 value 为 null 表示还没人配过，返回 null 让调用方用内置模板 */
  function getConfig() {
    return base.get('config').then(function (v) {
      if (!v || typeof v !== 'object') return null;
      /* 兼容上一版只存 {questions, settings} 的写法，收敛成新结构 */
      if (!v.rules && v.settings) {
        v.rules = { timer: v.settings.timer !== false ? 'on' : 'off', limitSec: v.settings.limit || 15 };
      }
      return v;
    });
  }

  function setConfig(cfg) {
    return base.set('config', cfg);
  }

  /* 这台设备在本场次的成绩记录（最新的一条）；没有返回 null */
  function getMyRecord() {
    return base.list('scores').then(function (rows) {
      if (!Array.isArray(rows)) return null;
      var mine = rows.filter(function (r) { return r && r.deviceId === deviceId(); });
      if (!mine.length) return null;
      mine.sort(function (a, b) { return (b.ts || b.createdAt || 0) - (a.ts || a.createdAt || 0); });
      return mine[0];
    }).catch(function () { return null; });
  }

  /* 这台设备在本场次的中奖记录；没有返回 null */
  function getMyDraw() {
    return base.list('draws').then(function (rows) {
      if (!Array.isArray(rows)) return null;
      var mine = rows.filter(function (r) { return r && r.deviceId === deviceId(); });
      if (!mine.length) return null;
      mine.sort(function (a, b) { return (b.ts || b.createdAt || 0) - (a.ts || a.createdAt || 0); });
      return mine[0];
    }).catch(function () { return null; });
  }

  var api = {
    deviceId: deviceId,
    getConfig: getConfig,
    setConfig: setConfig,
    getMyRecord: getMyRecord,
    getMyDraw: getMyDraw
  };
  Object.keys(base).forEach(function (k) { if (api[k] === undefined) api[k] = base[k]; });
  global.QuizStore = api;
})(window);

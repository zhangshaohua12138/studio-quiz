/* quiz 的数据层：window.QuizStore
 * 统一实现在 assets/studio-store.js —— 本地优先，连得上 studio.jevious.top 就多人共享。
 * 六件套：get(key) / set(key,val) / list(collection) / push(collection,item) / remove(collection,id) / clear(collection?)
 * 全部返回 Promise；重复调用安全，业务代码不碰 localStorage。
 */
(function () {
  'use strict';
  if (!window.StudioStore) {
    if (window.console && console.warn) console.warn('assets/studio-store.js 未加载，QuizStore 不可用');
    return;
  }
  window.QuizStore = window.StudioStore.create('quiz');
})();

/* 活动配置校验器（与 docs/validate-config.mjs 同一套口径）
 * 后台表单与 JSON 导入、答题端 normalize 都走这里，规则只有一份。
 * 用法：window.QuizValidate.validateConfig(cfg) -> [错误文本...]，空数组表示通过。
 */
(function (global) {
  'use strict';

  var TYPES = ['single', 'multi', 'judge'];

  function validateQuestion(raw, i, errs) {
    var at = function (m) { errs.push('第 ' + (i + 1) + ' 题：' + m); };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { at('不是对象'); return; }
    var type = String(raw.type || 'single').toLowerCase();
    if (TYPES.indexOf(type) < 0) { at('type 只能是 single / multi / judge'); return; }
    var q = String(raw.q || '').trim();
    if (!q) at('题干 q 不能为空');
    var options;
    if (type === 'judge') {
      options = ['正确', '错误'];
    } else {
      if (!Array.isArray(raw.options)) { at('缺少 options 数组'); return; }
      options = raw.options.map(function (o) { return String(o == null ? '' : o).trim(); });
      if (options.length < 2) at('选项至少 2 个');
      if (options.some(function (o) { return !o; })) at('有选项是空的');
    }
    var ans = raw.answer;
    if (typeof ans === 'number' || typeof ans === 'string') ans = [ans];
    if (!Array.isArray(ans) || !ans.length) { at('answer 需要是下标数组，如 [0]'); return; }
    ans = ans.map(Number).filter(function (n) { return Number.isInteger(n) && n >= 0 && n < options.length; });
    if (!ans.length) at('answer 的下标超范围');
    if (type !== 'multi' && ans.length !== 1) at('单选 / 判断只能有 1 个正确答案');
    if (type === 'multi' && ans.length < 2) at('多选题至少 2 个正确答案');
  }

  function validateConfig(cfg) {
    var errs = [];
    if (!cfg || typeof cfg !== 'object') { errs.push('config 必须是对象'); return errs; }
    if (!String(cfg.title || '').trim()) errs.push('title 不能为空');
    if (!Array.isArray(cfg.questions) || !cfg.questions.length) errs.push('questions 至少要有 1 题');
    else cfg.questions.forEach(function (q, i) { validateQuestion(q, i, errs); });

    var r = cfg.rules || {};
    if (r.drawThreshold != null && (typeof r.drawThreshold !== 'number' || r.drawThreshold < 0 || r.drawThreshold > 100))
      errs.push('rules.drawThreshold 需在 0–100');
    if (r.timer != null && ['on', 'off'].indexOf(r.timer) < 0) errs.push('rules.timer 只能是 on / off');
    if (r.limitSec != null && (!Number.isInteger(r.limitSec) || r.limitSec < 5 || r.limitSec > 300))
      errs.push('rules.limitSec 需为 5–300 的整数');

    if (Array.isArray(cfg.prizes)) {
      cfg.prizes.forEach(function (p, i) {
        var at = function (m) { errs.push('第 ' + (i + 1) + ' 个奖项：' + m); };
        if (!p || typeof p !== 'object') { at('不是对象'); return; }
        if (!String(p.name || '').trim()) at('name 不能为空');
        if (!String(p.prize || '').trim()) at('prize 不能为空');
        if (!Number.isInteger(p.stock) || p.stock < 0) at('stock 需为非负整数');
        if (p.weight != null && (typeof p.weight !== 'number' || p.weight <= 0)) at('weight 需为正数');
      });
    }
    return errs;
  }

  /* 把校验过的一题整理成存储形态：判断题补固定选项、answer 去重排序、下标裁剪 */
  function normalizeQuestion(raw, i) {
    var type = String((raw && raw.type) || 'single').toLowerCase();
    var options = type === 'judge' ? ['正确', '错误']
      : (Array.isArray(raw.options) ? raw.options.map(function (o) { return String(o == null ? '' : o).trim(); }) : []);
    var ans = raw.answer;
    if (typeof ans === 'number' || typeof ans === 'string') ans = [ans];
    ans = (Array.isArray(ans) ? ans : []).map(Number)
      .filter(function (n, idx, arr) { return Number.isInteger(n) && n >= 0 && n < options.length && arr.indexOf(n) === idx; })
      .sort(function (a, b) { return a - b; });
    return {
      id: String(raw.id || ('q' + (i + 1))),
      type: type,
      q: String(raw.q || '').trim(),
      options: options,
      answer: ans,
      explain: String(raw.explain == null ? '' : raw.explain).trim()
    };
  }

  global.QuizValidate = { validateConfig: validateConfig, normalizeQuestion: normalizeQuestion };
})(window);

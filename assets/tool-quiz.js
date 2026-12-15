/* 知识竞答 · 活动配置 / 答题流程 / 交卷汇总 / 抽奖 / 成绩卡 */
(function(){
  "use strict";

  var $ = function(id){ return document.getElementById(id); };
  var store = window.QuizStore;
  var MAX_ROWS = 20;
  var LETTERS = "ABCDEFGH";

  /* ---------- 内置模板：与 docs/题库与规则模板.json 同一份内容 ---------- */
  var DEFAULT_CONFIG = {
    title: "扫黑除恶知识竞答（示例活动）",
    desc: "每人一次，80 分以上可抽奖。答题约 1 分钟。",
    questions: [
      { id:"q1", type:"single", q:"全国扫黑除恶专项斗争，是从哪一年开始的？",
        options:["2016 年","2018 年","2020 年","2022 年"], answer:[1],
        explain:"2018 年 1 月，中共中央、国务院发出《关于开展扫黑除恶专项斗争的通知》，专项斗争为期三年。" },
      { id:"q2", type:"single", q:"专项斗争里的“黑”，指的是什么？",
        options:["一般治安案件","黑社会性质组织","网络上的谣言","交通违法行为"], answer:[1],
        explain:"“黑”指黑社会性质组织，“恶”指恶势力、恶势力犯罪集团，两者打击的层次不同。" },
      { id:"q3", type:"single", q:"全国扫黑办智能化举报平台的举报电话是？",
        options:["12345","12315","12337","12369"], answer:[2],
        explain:"12337 是全国扫黑办智能化举报平台，可以电话举报，也可以在线提交线索。" },
      { id:"q4", type:"multi", q:"下面哪些做法属于“打早打小”？（多选）",
        options:["对苗头性问题提前介入","建立线索排查台账","等案件形成规模再处理","只在年底集中整治"], answer:[0,1],
        explain:"“打早打小”强调在恶势力还没做大时就介入；等成规模、只搞年底集中整治，都是反例。" },
      { id:"q5", type:"single", q:"专项斗争的工作要求，通常概括为哪一句？",
        options:["有黑扫黑、有恶除恶、有乱治乱","只扫不治、以罚代管","先发展、后治理","重打击、轻预防"], answer:[0],
        explain:"“有黑扫黑、有恶除恶、有乱治乱”是专项斗争的基本工作要求，打击与整治同步推进。" },
      { id:"q6", type:"judge", q:"判断：扫黑除恶专项斗争只打击黑社会性质组织，不涉及“保护伞”。",
        options:["正确","错误"], answer:[1],
        explain:"专项斗争明确要求“打伞破网”，深挖背后的“保护伞”和关系网，两者同步推进。" }
    ],
    rules: { drawThreshold:80, timer:"on", limitSec:15, allowRetry:false, needPhone:false, needUnit:false, startAt:0, endAt:0 },
    prizes: [
      { id:"p1", name:"一等奖", prize:"保温杯", stock:3, weight:1, redeem:"现场签到处领取" },
      { id:"p2", name:"二等奖", prize:"帆布袋", stock:10, weight:3, redeem:"现场签到处领取" },
      { id:"p3", name:"参与奖", prize:"文具套装", stock:100, weight:10, redeem:"现场签到处领取" }
    ]
  };

  var state = {
    cfg: null,          // 本场次生效配置（questions/rules/prizes/title/desc）
    questions: [],
    rules: null,
    prizes: [],
    records: []
  };
  var run = {
    i: 0, picks: [], temp: [], locked: false, startedAt: 0,
    deadline: 0, ticker: null, active: false
  };
  var current = null;   // 当前展示的成绩记录
  var myDraw = null;    // 这台设备在本场次的中奖记录
  var drawBusy = false;

  /* ---------- 规范化 ---------- */
  function normalizeQuestion(raw, idx){
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("不是对象");
    var type = String(raw.type || "single").toLowerCase();
    if (["single","multi","judge"].indexOf(type) < 0) throw new Error("type 只能是 single / multi / judge");
    var q = String(raw.q || raw.title || "").trim();
    if (!q) throw new Error("题干 q 不能为空");

    var options;
    if (type === "judge") options = ["正确","错误"];
    else {
      var src = raw.options || raw.opts;
      if (!Array.isArray(src)) throw new Error("缺少 options 数组");
      options = src.map(function(o){ return String(o == null ? "" : o).trim(); });
      if (options.length < 2) throw new Error("选项至少 2 个");
      if (options.some(function(o){ return !o; })) throw new Error("有选项是空的");
    }

    var ans = raw.answer != null ? raw.answer : raw.a;
    if (typeof ans === "number") ans = [ans];
    if (typeof ans === "string") ans = [ans];
    if (!Array.isArray(ans) || !ans.length) throw new Error("answer 需要是下标数组，如 [0]");
    ans = ans.map(Number).filter(function(n){ return Number.isInteger(n) && n >= 0 && n < options.length; })
             .sort(function(a,b){ return a - b; });
    if (!ans.length) throw new Error("answer 的下标超范围");
    if (type !== "multi" && ans.length !== 1) throw new Error("单选 / 判断只能有 1 个正确答案");
    if (type === "multi" && ans.length < 2) throw new Error("多选题至少 2 个正确答案");

    return {
      id: String(raw.id || ("q" + (idx + 1))),
      type: type,
      q: q,
      options: options,
      answer: ans,
      explain: String(raw.explain != null ? raw.explain : (raw.why || "")).trim()
    };
  }

  function normalizeList(list){
    if (!Array.isArray(list)) throw new Error("题库需要是数组");
    return list.map(function(item, i){
      try { return normalizeQuestion(item, i); }
      catch (e) { throw new Error("第 " + (i + 1) + " 题：" + e.message); }
    });
  }

  function normalizePrizes(list){
    var src = Array.isArray(list) ? list : [];
    return src.map(function(p, i){
      var name = String(p && p.name != null ? p.name : "").trim();
      var prize = String(p && p.prize != null ? p.prize : "").trim();
      if (!name) throw new Error("第 " + (i + 1) + " 个奖项：name 不能为空");
      if (!prize) throw new Error("第 " + (i + 1) + " 个奖项：prize 不能为空");
      var stock = Number(p.stock);
      if (!Number.isInteger(stock) || stock < 0) throw new Error("第 " + (i + 1) + " 个奖项：stock 需要是非负整数");
      var weight = Number(p.weight);
      if (!isFinite(weight) || weight <= 0) throw new Error("第 " + (i + 1) + " 个奖项：weight 需要是正数");
      return { id: String(p.id || ("p" + (i + 1))), name: name, prize: prize, stock: stock, weight: weight,
               redeem: String(p.redeem || "") };
    });
  }

  function normalizeRules(raw){
    var r = raw && typeof raw === "object" ? raw : {};
    var th = Number(r.drawThreshold);
    if (!isFinite(th)) th = 80;
    th = Math.max(0, Math.min(100, Math.round(th)));
    var limit = parseInt(r.limitSec, 10);
    if (!isFinite(limit)) limit = 15;
    limit = Math.max(5, Math.min(300, limit));
    var timer = r.timer !== "off" && r.timer !== false;
    return {
      drawThreshold: th,
      timer: timer ? "on" : "off",
      limitSec: limit,
      allowRetry: !!r.allowRetry,
      needPhone: !!r.needPhone,
      needUnit: !!r.needUnit,
      startAt: Number(r.startAt) || 0,
      endAt: Number(r.endAt) || 0
    };
  }

  function applyConfig(cfg){
    if (!cfg || typeof cfg !== "object") cfg = DEFAULT_CONFIG;
    var out = {
      title: String(cfg.title || DEFAULT_CONFIG.title).trim(),
      desc: String(cfg.desc || "").trim(),
      questions: DEFAULT_CONFIG.questions,
      rules: normalizeRules(cfg.rules),
      prizes: []
    };
    if (cfg.questions !== undefined) {
      try { out.questions = normalizeList(cfg.questions); }
      catch (e) { out.questions = JSON.parse(JSON.stringify(DEFAULT_CONFIG.questions)); }
    }
    try { out.prizes = normalizePrizes(cfg.prizes); } catch (e) { out.prizes = []; }
    state.cfg = out;
    state.questions = out.questions;
    state.rules = out.rules;
    state.prizes = out.prizes;
  }

  function saveConfig(){
    return store.setConfig({
      title: state.cfg.title,
      desc: state.cfg.desc,
      questions: state.questions,
      rules: state.rules,
      prizes: state.prizes
    }).catch(function(){
      toast("保存失败：存储不可用，改动只在本次会话有效", false);
    });
  }

  /* ---------- 初始化 ---------- */
  function load(){
    /* 数据没回来之前 state.cfg 是空的，先铺内置模板兜底：
       否则一旦下面 saveConfig() 落盘，就会把空题库写进云端，答题端直接变成 0 题。 */
    applyConfig(DEFAULT_CONFIG);
    return Promise.all([store.getConfig(), store.list("scores"), store.list("draws")]).then(function(res){
      var cfg = res[0];
      applyConfig(cfg || DEFAULT_CONFIG);
      state.records = normalizeRecords(res[1]);
      myDraw = pickMine(res[2]);
      // 本场次还没有人配过题目：把内置模板落下去，后台打开就有可改的一份
      if (!cfg) return saveConfig();
    }).catch(function(err){
      applyConfig(DEFAULT_CONFIG);
      state.records = [];
      current = null;
      if (window.console) console.warn("[quiz] 数据加载失败：", err);
    }).then(function(){
      current = null;
      var mine = state.records.filter(function(r){ return r.deviceId === store.deviceId(); })[0];
      if (mine) current = mine;
      if (window.console) console.info("[quiz] load done: " + state.questions.length + " 题 / 模板=" + (window.QUIZ_DEFAULT_CONFIG ? "有" : "无"));
    });
  }

  function pickMine(rows){
    var list = (Array.isArray(rows) ? rows : []).filter(function(r){ return r && r.deviceId === store.deviceId(); });
    if (!list.length) return null;
    list.sort(function(a, b){ return (b.ts || 0) - (a.ts || 0); });
    return list[0];
  }

  // 云端返回的记录可能缺字段；统一成页面用的形状
  function normalizeRecords(rows){
    return (Array.isArray(rows) ? rows : []).map(function(r){
      if (!r || typeof r !== "object") return null;
      var total = Number(r.total) || 0;
      var correct = r.correct != null ? Number(r.correct) : Number(r.right);
      if (!total || !isFinite(correct)) return null;
      return {
        id: r.id || "",
        ts: Number(r.ts) || Number(r.createdAt) || 0,
        score: isFinite(Number(r.score)) ? Number(r.score) : Math.round(correct / total * 100),
        correct: correct,
        total: total,
        used: Number(r.usedSec != null ? r.usedSec : r.used) || 0,
        usedSec: Number(r.usedSec != null ? r.usedSec : r.used) || 0,
        deviceId: r.deviceId || "",
        qids: Array.isArray(r.qids) ? r.qids : [],
        right: Array.isArray(r.right) ? r.right : [],
        answers: Array.isArray(r.answers) ? r.answers : [],
        questions: Array.isArray(r.questions) ? r.questions : [],
        picks: Array.isArray(r.picks) ? r.picks : [],
        name: r.name ? String(r.name) : "",
        unit: r.unit ? String(r.unit) : ""
      };
    }).filter(Boolean).sort(function(a, b){ return b.ts - a.ts; });
  }

  // 回顾用的题面：优先用内嵌快照（旧记录 / 离线），否则用 qids 回查当前配置
  function reviewQuestions(rec){
    if (rec.questions && rec.questions.length) return rec.questions;
    if (rec.qids && rec.qids.length) {
      var out = [];
      for (var i = 0; i < rec.qids.length; i++) {
        var q = state.questions.filter(function(x){ return x.id === rec.qids[i]; })[0];
        if (!q) return null;
        out.push(q);
      }
      return out;
    }
    return null;
  }
  function recPicks(rec){ return rec.answers && rec.answers.length ? rec.answers : (rec.picks || []); }

  function clampLimit(v){
    var n = parseInt(v, 10);
    if (!isFinite(n)) return 15;
    return Math.max(5, Math.min(300, n));
  }

  /* ---------- 活动时间窗 ---------- */
  function windowState(){
    var r = state.rules, now = Date.now();
    if (r && r.startAt && now < r.startAt) return { ok:false, msg:"活动将在 " + fmtTime(r.startAt) + " 开始" };
    if (r && r.endAt && now > r.endAt) return { ok:false, msg:"本场活动已结束，感谢参与" };
    return { ok:true };
  }

  /* ---------- 题库面板 ---------- */
  function renderBank(){
    /* state.rules 在首次 load 完成前是 null（内置模板也是异步铺的），这里一律兜底，
       否则页面初始化阶段任何一次重绘都会 TypeError 把整个脚本打断。 */
    if (!state.rules) applyConfig(DEFAULT_CONFIG);
    var list = $("bankList"), sum = $("bankSummary"), json = $("bankJson");
    if (json && document.activeElement !== json) json.value = JSON.stringify(state.questions, null, 2);

    var counts = { single:0, multi:0, judge:0 };
    state.questions.forEach(function(q){ counts[q.type]++; });
    sum.textContent = state.questions.length
      ? "共 " + state.questions.length + " 题 · 单选 " + counts.single + " · 多选 " + counts.multi + " · 判断 " + counts.judge
      : "题库是空的，先粘贴 JSON 或恢复内置题库。";

    list.innerHTML = state.questions.map(function(q, i){
      var typeName = q.type === "single" ? "单选" : q.type === "multi" ? "多选" : "判断";
      return '<div class="qz-bank-item"><div class="t"><span>NO.' + pad2(i + 1) + "</span><b>" + typeName + "</b></div>" +
             "<p>" + esc(q.q) + "</p></div>";
    }).join("");

    $("tagCount").textContent = state.questions.length;
    $("tagTimer").textContent = state.rules.timer === "on" ? state.rules.limitSec + "s" : "不限时";
    $("tagThreshold").textContent = state.rules.drawThreshold + " 分";
    $("btnStart").disabled = state.questions.length === 0;
    renderConfigMeta();
    renderStartFacts();
    syncSettingInputs();
  }

  function renderConfigMeta(){
    var el = $("cfgMeta");
    if (!el) return;
    var names = state.prizes.map(function(p){ return p.name + "（剩 " + p.stock + "）"; });
    el.innerHTML =
      "<div><span>活动名称</span><span>" + esc(state.cfg.title) + "</span></div>" +
      "<div><span>抽奖门槛</span><span>" + state.rules.drawThreshold + " 分</span></div>" +
      "<div><span>单题计时</span><span>" + (state.rules.timer === "on" ? state.rules.limitSec + " 秒" : "不限时") + "</span></div>" +
      "<div><span>奖品</span><span>" + esc(names.join(" / ") || "未配置") + "</span></div>";
  }

  function renderStartFacts(){
    var facts = $("startFacts");
    var counts = { single:0, multi:0, judge:0 };
    state.questions.forEach(function(q){ counts[q.type]++; });
    var types = [];
    if (counts.single) types.push("单选 " + counts.single);
    if (counts.multi) types.push("多选 " + counts.multi);
    if (counts.judge) types.push("判断 " + counts.judge);
    facts.innerHTML =
      '<div><span>题目数量</span><span>' + state.questions.length + " 题</span></div>" +
      '<div><span>抽奖门槛</span><span>' + state.rules.drawThreshold + " 分</span></div>" +
      '<div><span>每题限时</span><span>' + (state.rules.timer === "on" ? state.rules.limitSec + " 秒" : "不限时") + "</span></div>" +
      '<div><span>题型</span><span>' + (types.join(" / ") || "—") + "</span></div>";
    $("startTitle").textContent = state.cfg.title || "知识竞答";
    var sub = state.cfg.desc || "按顺序答题，答完自动出分。";
    $("startSub").textContent = state.questions.length
      ? sub + " 共 " + state.questions.length + " 题。"
      : "题库为空，先到右侧粘贴题目。";
  }

  /* 后台保存后本页立即跟着生效（同场次另一台设备/另一个标签页改的配置） */
  function watchConfig(){
    if (!store.subscribe) return;
    var rel = store.subscribe("config", function(col){
      if (col !== "*" && col !== "config") return;
      store.getConfig().then(function(cfg){ if (!cfg) return; applyConfig(cfg); renderBank(); });
    });
    window.addEventListener("pagehide", function(){ try { rel(); } catch (e) {} });
  }

  function setBankStatus(msg, ok){
    var el = $("bankStatus");
    el.textContent = msg || "";
    el.className = "qz-status" + (msg ? (ok ? " ok" : " bad") : "");
  }

  function applyBank(){
    var text = $("bankJson").value.trim();
    if (!text) { setBankStatus("编辑区是空的", false); return; }
    var data;
    try { data = JSON.parse(text); }
    catch (e) { setBankStatus("JSON 解析失败：" + e.message, false); return; }
    var arr = Array.isArray(data) ? data : (data && Array.isArray(data.questions) ? data.questions : null);
    if (!arr) { setBankStatus("需要一个题目数组，或 { questions: [...] } 结构", false); return; }
    if (!arr.length) { setBankStatus("数组里没有题目", false); return; }

    var parsed;
    try { parsed = normalizeList(arr); }
    catch (e) { setBankStatus(e.message, false); return; }

    state.questions = parsed;
    saveConfig();
    var c = { single:0, multi:0, judge:0 };
    parsed.forEach(function(q){ c[q.type]++; });
    setBankStatus("已应用 " + parsed.length + " 题（单选 " + c.single + " / 多选 " + c.multi + " / 判断 " + c.judge + "）", true);
    resetToStart();
    renderBank();
    refreshScorePanel();
  }

  function exportBank(){
    var text = JSON.stringify({ title:state.cfg.title, desc:state.cfg.desc, questions:state.questions,
      rules:state.rules, prizes:state.prizes }, null, 2);
    downloadText("quiz-config-" + dateStamp() + ".json", text, "application/json");
    setBankStatus("已导出本场配置（含规则与奖品）", true);
  }

  function copyBank(){
    var text = JSON.stringify(state.questions, null, 2);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function(){
        setBankStatus("题库 JSON 已复制到剪贴板", true);
      }).catch(function(){ fallbackCopy(text); });
    } else { fallbackCopy(text); }
  }

  function fallbackCopy(text){
    var ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); setBankStatus("题库 JSON 已复制", true); }
    catch (e) { setBankStatus("复制失败，请手动全选复制", false); }
    ta.remove();
  }

  /* ---------- 答题流程 ---------- */
  function screen(id){
    ["quiz-start","quiz-run","quiz-result"].forEach(function(sid){
      var el = $(sid);
      if (el) el.classList.toggle("is-on", sid === id);
    });
    var box = $("qzScreenBox");
    if (box) box.scrollTop = 0;
  }

  function resetToStart(){
    stopTimer();
    run.active = false;
    run.i = 0; run.picks = []; run.temp = []; run.locked = false;
    $("startErr").textContent = "";
    screen("quiz-start");
    renderStartFacts();
    paintMineBar();
    var win = windowState();
    $("btnStart").disabled = state.questions.length === 0 || !win.ok;
    if (!win.ok) $("startErr").textContent = win.msg;
  }

  /* 刷新或第二天再进来：这台设备已经交过卷（甚至抽过奖）时，开始屏给一个回顾入口。
     没有它的话，用户会误以为成绩丢了、忍不住再答一次（本期没有 allowRetry 时不该重答）。 */
  function paintMineBar(){
    var box = $("mineBar");
    if (!box) return;
    var mine = state.records.filter(function(r){ return r.deviceId === store.deviceId(); })[0];
    if (!mine) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    var txt = "上次成绩 " + mine.score + " 分（" + mine.correct + "/" + mine.total + "）";
    if (myDraw && myDraw.prize) txt += " · 已抽中 " + myDraw.prize;
    box.innerHTML = '<span>' + esc(txt) + '</span><button class="qz-link" type="button" id="btnReview">看上次结果</button>';
    var btn = $("btnReview");
    if (btn) btn.addEventListener("click", function(){ current = mine; showResult(mine); });
  }

  function begin(){
    if (!state.questions.length) { toast("题库为空，先添加题目", false); return; }
    var win = windowState();
    if (!win.ok) { $("startErr").textContent = win.msg; return; }
    stopTimer();
    run.i = 0;
    run.picks = new Array(state.questions.length);
    run.temp = [];
    run.locked = false;
    run.active = true;
    run.startedAt = Date.now();
    screen("quiz-run");
    renderQuestion();
  }

  function typeLabel(type){
    if (type === "multi") return "多选题 · 可选多项，确认后判定";
    if (type === "judge") return "判断题 · 选 1 项";
    return "单选题 · 选 1 项";
  }

  function paintTrack(){
    var track = $("runTrack");
    track.innerHTML = "";
    state.questions.forEach(function(_, idx){
      var el = document.createElement("i");
      if (idx < run.i) {
        var p = run.picks[idx];
        el.className = (p && p.length) ? "done" : "skip";
      } else if (idx === run.i) {
        el.className = "cur";
      }
      track.appendChild(el);
    });
  }

  function isCorrect(q, picked){
    if (!picked || !picked.length) return false;
    var a = picked.slice().sort(function(x,y){ return x-y; });
    return a.length === q.answer.length && a.every(function(v, i){ return v === q.answer[i]; });
  }

  function renderQuestion(){
    var q = state.questions[run.i];
    if (!q) return;
    var picked = run.picks[run.i];
    run.locked = false;
    run.temp = [];

    $("runIdx").textContent = run.i + 1;
    $("runTotal").textContent = state.questions.length;
    $("runQ").textContent = q.q;
    /* 题干上方这一行里嵌着 #runStats（进度），不能整段 innerHTML 覆盖掉它 */
    var statsEl = $("runStats");
    $("runType").innerHTML = '<span class="mono" id="runStats">' + (run.i + 1) + " / " + state.questions.length + "</span> · <b>" +
      esc(typeLabel(q.type).split(" · ")[0]) + "</b> · " + esc(typeLabel(q.type).split(" · ")[1] || "");
    $("runFb").className = "qz-fb";
    $("runFb").textContent = "";
    $("btnPrev").disabled = run.i === 0;
    paintTrack();
    buildOptions(q);

    if (picked) {
      lockAndMark(q, picked);
    } else {
      updateNav();
      startTimer(q);
    }
    var box = $("qzScreenBox");
    if (box) box.scrollTop = 0;
  }

  function buildOptions(q){
    var box = $("runOpts");
    box.innerHTML = "";
    q.options.forEach(function(text, idx){
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "qz-opt";
      btn.setAttribute("data-idx", String(idx));
      btn.innerHTML = '<span class="k">' + (q.type === "judge" ? (idx === 0 ? "√" : "×") : LETTERS.charAt(idx)) +
                      "</span><span>" + esc(text) + "</span>";
      btn.addEventListener("click", function(){ pick(q, idx); });
      box.appendChild(btn);
    });
  }

  function pick(q, idx){
    if (run.locked || !run.active) return;
    if (q.type === "multi") {
      var at = run.temp.indexOf(idx);
      if (at >= 0) run.temp.splice(at, 1);
      else run.temp.push(idx);
      run.temp.sort(function(a,b){ return a-b; });
      var btns = $("runOpts").children;
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle("is-pick", run.temp.indexOf(i) >= 0);
      }
      updateNav();
      return;
    }
    commit(q, [idx]);
  }

  function commit(q, picked){
    if (run.locked) return;
    run.picks[run.i] = picked.slice().sort(function(a,b){ return a-b; });
    stopTimer();
    lockAndMark(q, run.picks[run.i]);
    paintTrack();
  }

  function lockAndMark(q, picked){
    run.locked = true;
    var btns = $("runOpts").children;
    for (var i = 0; i < btns.length; i++) {
      btns[i].disabled = true;
      if (q.answer.indexOf(i) >= 0) btns[i].classList.add("is-correct");
      else if (picked.indexOf(i) >= 0) btns[i].classList.add("is-wrong");
      else btns[i].classList.add("is-dim");
    }

    var fb = $("runFb");
    var correctText = q.answer.map(function(i){ return optionLabel(q, i); }).join("、");
    var myText = picked.length ? picked.map(function(i){ return optionLabel(q, i); }).join("、") : "未作答";

    if (!picked.length) {
      fb.className = "qz-fb on bad";
      fb.innerHTML = "<b>未作答</b> · 正确答案 " + esc(correctText) +
        (q.explain ? " · " + esc(q.explain) : "");
    } else if (isCorrect(q, picked)) {
      fb.className = "qz-fb on";
      fb.innerHTML = "<b>回答正确</b>" + (q.explain ? " · " + esc(q.explain) : "");
    } else {
      fb.className = "qz-fb on bad";
      fb.innerHTML = "<b>正确答案 " + esc(correctText) + "</b>" +
        (q.explain ? " · " + esc(q.explain) : "") +
        '<br><span style="color:#7E93A8">你选了 ' + esc(myText) + "</span>";
    }
    updateNav();
  }

  function optionLabel(q, idx){
    if (q.type === "judge") return q.options[idx];
    return LETTERS.charAt(idx) + ". " + q.options[idx];
  }

  function updateNav(){
    var q = state.questions[run.i];
    var picked = run.picks[run.i];
    var last = run.i === state.questions.length - 1;
    var act = $("btnAct");
    if (picked) {
      act.hidden = false;
      act.textContent = last ? "交卷" : "下一题";
    } else if (q && q.type === "multi") {
      act.hidden = false;
      act.textContent = "确认答案";
    } else {
      // 单选/判断点选即判定，必须留一个「跳过」式的出口；
      // 这里按钮常驻，未选时禁用并提示，避免整屏只剩「跳过」而误以为是题库坏了。
      act.hidden = false;
      act.disabled = true;
      act.textContent = last ? "交卷" : "下一题";
      return;
    }
    act.disabled = false;
  }

  function onAct(){
    var q = state.questions[run.i];
    var picked = run.picks[run.i];
    var last = run.i === state.questions.length - 1;
    if (picked) {
      if (last) submit();
      else { run.i++; renderQuestion(); }
      return;
    }
    if (q && q.type === "multi") {
      if (!run.temp.length) { toast("至少选一项再确认", false); return; }
      commit(q, run.temp.slice());
    }
  }

  function prev(){
    if (run.i === 0) return;
    stopTimer();
    run.i--;
    renderQuestion();
  }

  function skip(){
    if (run.locked) return;
    stopTimer();
    run.picks[run.i] = [];
    paintTrack();
    if (run.i === state.questions.length - 1) submit();
    else { run.i++; renderQuestion(); }
  }

  /* ---------- 计时 ---------- */
  function startTimer(q){
    var box = $("runTimerBox"), label = $("runTime"), bar = $("runTimerBar");
    stopTimer();
    if (state.rules.timer !== "on") {
      box.hidden = true;
      label.textContent = "不限时";
      return;
    }
    box.hidden = false;
    var limit = state.rules.limitSec;
    run.deadline = Date.now() + limit * 1000;
    bar.style.transform = "scaleX(1)";
    label.textContent = limit + "s";
    run.ticker = setInterval(function(){
      var left = run.deadline - Date.now();
      if (left <= 0) {
        bar.style.transform = "scaleX(0)";
        label.textContent = "0s";
        stopTimer();
        commit(q, []);   // 超时锁定为「未作答」
        return;
      }
      bar.style.transform = "scaleX(" + (left / (limit * 1000)) + ")";
      label.textContent = Math.ceil(left / 1000) + "s";
    }, 100);
  }

  function stopTimer(){
    if (run.ticker) { clearInterval(run.ticker); run.ticker = null; }
  }

  /* ---------- 交卷确认弹层（微信禁用 alert/confirm） ---------- */
  var modalResolve = null;
  function askConfirm(title, body, okText){
    var modal = $("qzModal");
    $("modalTitle").textContent = title;
    $("modalBody").textContent = body;
    $("modalOk").textContent = okText || "确定";
    modal.hidden = false;
    $("modalOk").focus();
    return new Promise(function(resolve){ modalResolve = resolve; });
  }
  function closeModal(ok){
    $("qzModal").hidden = true;
    var fn = modalResolve; modalResolve = null;
    if (fn) fn(ok);
  }

  /* ---------- 交卷 ---------- */
  function submit(){
    stopTimer();
    var total = state.questions.length;
    if (!total) return;
    var missing = [];
    state.questions.forEach(function(_, idx){
      var p = run.picks[idx];
      if (!p || !p.length) missing.push(idx + 1);
    });
    var go = missing.length
      ? askConfirm("还有 " + missing.length + " 题未作答，确定交卷？",
          "未作答的题按「未作答」处理，不计正确分（第 " + missing.join("、") + " 题）。", "确定交卷")
      : Promise.resolve(true);
    go.then(function(ok){ if (ok) finish(); });
  }

  function finish(){
    var total = state.questions.length;
    var right = 0, rightFlags = [];
    state.questions.forEach(function(q, idx){
      var ok = isCorrect(q, run.picks[idx]);
      if (ok) right++;
      rightFlags.push(ok ? 1 : 0);
    });
    var used = Math.max(1, Math.round((Date.now() - run.startedAt) / 1000));
    var score = Math.round(right / total * 100);

    // 存的是 qids + answers（下标），不存题干：单条控制在 2KB 内
    var rec = {
      ts: Date.now(),
      deviceId: store.deviceId(),
      score: score,
      correct: right,
      total: total,
      usedSec: used,
      qids: state.questions.map(function(q){ return q.id; }),
      answers: state.questions.map(function(_, idx){ return (run.picks[idx] || []).slice(); }),
      right: rightFlags
    };
    // 本机先留一份带题面快照的副本，离线也能回顾
    var snapshot = JSON.parse(JSON.stringify(rec));
    snapshot.questions = state.questions.map(function(q){
      return { type:q.type, q:q.q, options:q.options.slice(), answer:q.answer.slice(), explain:q.explain };
    });
    snapshot.picks = rec.answers;

    state.records.unshift(snapshot);
    current = snapshot;
    run.active = false;
    run.locked = true;

    showResult(rec);
    refreshScorePanel();
    selectTab("score");

    store.push("scores", rec).then(function(saved){
      if (saved && saved.id) snapshot.id = saved.id;
      return store.list("scores");
    }).then(function(rows){
      var rows2 = normalizeRecords(rows);
      if (!rows2.some(function(x){ return x.id && x.id === snapshot.id; })) {
        /* 离线时服务端拿不到刚交的这条，用本机这条补齐，保证列表里有本次 */
        rows2.unshift(normalizeRecords([snapshot])[0] || snapshot);
      }
      state.records = mergeRecords(state.records, rows2);
      refreshScorePanel();
      paintStoreMode();
    }).catch(function(err){
      if (window.console) console.warn("[quiz] 成绩同步失败：", err);
      toast("网络不给力，成绩先存在本机，恢复后自动上传", false);
    });
  }

  // 按 id 合并记录：服务端有则用服务端，本机独有（离线交的）保留
  function mergeRecords(local, remote){
    var seen = {};
    var out = [];
    remote.forEach(function(r){
      var key = r.id || (r.ts + "|" + r.score);
      if (!seen[key]) { seen[key] = 1; out.push(r); }
    });
    local.forEach(function(r){
      var key = r.id || (r.ts + "|" + r.score);
      if (!seen[key]) { seen[key] = 1; out.push(r); }
    });
    return out.sort(function(a, b){ return (b.ts || 0) - (a.ts || 0); });
  }

  function titleFor(rec){
    if (rec.score === 100) return "全部答对";
    if (rec.score >= 80) return "成绩优秀";
    if (rec.score >= 60) return "及格，继续加油";
    return "再练一轮吧";
  }

  function showResult(rec){
    var ring = $("resRing");
    ring.style.setProperty("--p", rec.score);
    $("resScore").innerHTML = rec.score + "<i>分</i>";
    $("resTitle").textContent = titleFor(rec);
    var th = state.rules.drawThreshold;
    var qualified = rec.score >= th;
    $("resSub").textContent = "满分 100 · " + (qualified ? "达到抽奖门槛" : "未达到抽奖门槛（" + th + " 分）");
    $("resRight").textContent = rec.correct + " / " + rec.total;
    $("resRate").textContent = rec.score + "%";
    $("resUsed").textContent = rec.usedSec + "s";

    var btnDraw = $("btnDraw");
    var btnAgain = $("btnAgain");
    btnDraw.hidden = !qualified;
    btnAgain.hidden = !state.rules.allowRetry;
    $("resPrize").classList.remove("on");
    $("resPrize").innerHTML = "";

    if (qualified) {
      if (myDraw) {
        // 这台设备抽过了：直接显示上次结果，不再抽
        renderDrawResult(myDraw);
        btnDraw.hidden = true;
      } else {
        btnDraw.disabled = false;
        btnDraw.textContent = state.prizes.length ? "达标了，抽一次奖" : "奖品已抽完";
        btnDraw.disabled = !state.prizes.length;
      }
    }
    $("resNote").textContent = qualified
      ? "每台设备只能抽一次，抽奖结果会记到本场次，可在活动后台查看。"
      : "达到 " + th + " 分才能抽奖；成绩会记到本场次，可在活动后台查看。";
    screen("quiz-result");
  }

  function renderDrawResult(d){
    var box = $("resPrize");
    if (d && d.prize) {
      box.innerHTML = '<span>已中奖</span><b>' + esc(d.prize) + "</b>" +
        '<em>你抽到了：' + esc(d.prize) + "（" + esc(d.name || "") + "）" +
        (d.redeem ? " · 兑换：" + esc(d.redeem) : "") + "</em>";
    } else {
      box.innerHTML = '<span>抽奖结果</span><b>谢谢参与</b><em>你已抽过：本次没有抽中奖品</em>';
    }
    box.classList.add("on");
  }

  /* ---------- 抽奖 ---------- */
  function drawPrize(){
    if (drawBusy) return;
    var btn = $("btnDraw");
    var rec = current;
    if (!rec || rec.score < state.rules.drawThreshold) return;
    if (!state.prizes.length) {
      $("resPrize").innerHTML = '<span>抽奖结果</span><b>奖品已抽完</b><em>本次没有可抽的奖品（以后台名单为准）</em>';
      $("resPrize").classList.add("on");
      btn.disabled = true;
      btn.textContent = "奖品已抽完";
      return;
    }
    drawBusy = true;
    btn.disabled = true;
    btn.textContent = "正在开奖…";
    $("resPrize").innerHTML = '<span>抽奖</span><b>正在开奖…</b>';
    $("resPrize").classList.add("on");

    Promise.all([store.list("draws"), store.list("scores")]).then(function(res){
      var draws = res[0] || [], scores = res[1] || [];
      /* 同设备已有抽奖记录：显示上次结果、不再抽 */
      var mine = pickMine(draws);
      if (mine) return { mine: mine };
      /* 抽奖前再核一次成绩门槛，防止改分 */
      var myScore = scores.filter(function(s){ return s && s.deviceId === store.deviceId(); })
        .reduce(function(m, s){ return Math.max(m, Number(s.score) || 0); }, 0);
      if (myScore < state.rules.drawThreshold && rec.score < state.rules.drawThreshold) {
        return { mine: null, refuse: true };
      }
      var pick = pickPrize(draws);
      if (!pick) return { mine: null, empty: true };
      var row = {
        deviceId: store.deviceId(),
        score: rec.score,
        prizeId: pick.id,
        name: pick.name,
        prize: pick.prize,
        redeem: pick.redeem || "",
        ts: Date.now()
      };
      return store.push("draws", row).then(function(){ return { mine: row }; });
    }).then(function(out){
      drawBusy = false;
      if (out.mine) {
        myDraw = out.mine;
        renderDrawResult(out.mine);
        btn.hidden = true;
        toast("你抽到了：" + (out.mine.prize || "奖品"), true);
      } else if (out.empty) {
        $("resPrize").innerHTML = '<span>抽奖结果</span><b>奖品已抽完</b><em>奖品已抽完（以后台名单为准）</em>';
        btn.disabled = true;
        btn.textContent = "奖品已抽完";
      } else {
        btn.disabled = false;
        btn.textContent = "达标了，抽一次奖";
        $("resPrize").classList.remove("on");
        toast("未达到抽奖门槛", false);
      }
    }).catch(function(){
      drawBusy = false;
      btn.disabled = false;
      btn.textContent = "达标了，抽一次奖";
      $("resPrize").classList.remove("on");
      toast("抽奖失败，请稍后再试", false);
    });
  }

  /* 按 weight 抽一个还有余量的奖品；余量 = stock - 已中奖该奖品的条数 */
  function pickPrize(draws){
    var used = {};
    (draws || []).forEach(function(d){ if (d && d.prizeId) used[d.prizeId] = (used[d.prizeId] || 0) + 1; });
    var pool = state.prizes.filter(function(p){ return (p.stock - (used[p.id] || 0)) > 0; });
    if (!pool.length) return null;
    var total = 0;
    pool.forEach(function(p){ total += p.weight; });
    var r = Math.random() * total;
    for (var i = 0; i < pool.length; i++) {
      r -= pool[i].weight;
      if (r <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  /* ---------- 成绩面板 ---------- */
  function refreshScorePanel(){
    var wrapBody = $("scoreBody"), empty = $("scoreEmpty");
    if (!current) {
      wrapBody.hidden = true;
      empty.hidden = false;
    } else {
      wrapBody.hidden = false;
      empty.hidden = true;
      $("sumScore").innerHTML = current.score + "<small>分</small>";
      $("sumRate").innerHTML = current.score + "<small>%</small>";
      $("sumRight").textContent = current.correct + " / " + current.total;
      $("sumUsed").innerHTML = current.usedSec + "<small>s</small>";
      renderReview(current);
      drawCard(current);
    }
    renderHistory();
    var best = 0;
    state.records.forEach(function(r){ if (r.score > best) best = r.score; });
    var scope = store.mode() === "remote" ? "本场最高" : "本机最高";
    $("tabMeta").textContent = state.records.length ? scope + " " + best + " 分" : scope + " —";
  }

  function renderReview(rec){
    var qs = reviewQuestions(rec);
    var picks = recPicks(rec);
    if (!qs) {
      $("reviewList").innerHTML = '<div class="qz-empty">这条记录来自较早的场次或题目已更换，没有可对照的题面。</div>';
      $("wrongList").innerHTML = "";
      return;
    }
    var html = qs.map(function(q, idx){
      var picked = picks[idx] || [];
      var ok = isCorrect(q, picked);
      var tag = ok ? '<span class="tag ok">正确</span>' : (picked.length ? '<span class="tag no">错误</span>' : '<span class="tag na">未作答</span>');
      var my = picked.length ? picked.map(function(i){ return optionLabel(q, i); }).join("、") : "未作答";
      var right = q.answer.map(function(i){ return optionLabel(q, i); }).join("、");
      return '<div class="qz-rev"><div class="qz-rev-h"><span>NO.' + pad2(idx + 1) + "</span>" + tag + "</div>" +
             '<p class="qz-rev-q">' + esc(q.q) + "</p>" +
             '<p class="qz-rev-a">你的答案：<span class="' + (ok ? "right" : "wrong") + '">' + esc(my) + "</span>" +
             "　正确答案：<b>" + esc(right) + "</b></p>" +
             (q.explain ? '<p class="qz-rev-why">解析：' + esc(q.explain) + "</p>" : "") +
             "</div>";
    }).join("");
    $("reviewList").innerHTML = html;

    var wrong = [];
    qs.forEach(function(q, idx){
      if (isCorrect(q, picks[idx])) return;
      var picked = picks[idx] || [];
      wrong.push('<div class="qz-rev"><p class="qz-rev-q">' + esc(q.q) + "</p>" +
        '<p class="qz-rev-a">你：<span class="wrong">' +
        esc(picked.length ? picked.map(function(i){ return optionLabel(q, i); }).join("、") : "未作答") +
        "</span>　正确：<b>" + esc(q.answer.map(function(i){ return optionLabel(q, i); }).join("、")) + "</b></p></div>");
    });
    $("wrongList").innerHTML = wrong.length ? wrong.join("") :
      '<div class="qz-empty" style="margin-top:6px">这次没有错题，全部答对。</div>';
  }

  function renderHistory(){
    var wrap = $("historyWrap");
    if (!state.records.length) {
      wrap.innerHTML = '<div class="qz-empty" style="margin-top:6px">暂无记录</div>';
      return;
    }
    var rows = state.records.slice(0, MAX_ROWS).map(function(r){
      // normalizeRecords 把用时统一成 used，这里两种都认，避免出现 "undefineds"
      var used = (r.usedSec != null) ? r.usedSec : (r.used != null ? r.used : 0);
      return "<tr><td>" + fmtTime(r.ts) + "</td>" +
             '<td class="num">' + r.score + "</td>" +
             "<td>" + r.correct + " / " + r.total + "</td>" +
             "<td>" + used + "s</td>" +
             "<td>" + (current && current.ts === r.ts ? "本次" : "") + "</td></tr>";
    }).join("");
    wrap.innerHTML = '<table class="qz-table"><thead><tr><th>时间</th><th>得分</th><th>答对</th><th>用时</th><th></th></tr></thead><tbody>' +
      rows + "</tbody></table>" +
      (state.records.length > MAX_ROWS
        ? '<p class="qz-note">共 ' + state.records.length + " 条，只显示最近 " + MAX_ROWS + " 条；最高分按全部记录算。</p>"
        : "");
  }

  /* ---------- 成绩卡（canvas） ---------- */
  function drawCard(rec){
    var canvas = $("cardCanvas");
    var W = canvas.width, H = canvas.height;
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var INK = "#141413", WARM = "#FAF9F5", ACCENT = "#CC785C", MUTED = "#7C766B";

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = WARM;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, W - 48, H - 48);
    ctx.fillStyle = ACCENT;
    ctx.fillRect(24, 24, 132, 8);

    ctx.fillStyle = MUTED;
    ctx.font = '18px "Courier New", monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("S T U D I O   /   Q U I Z   R E C O R D", 56, 96);

    ctx.fillStyle = INK;
    ctx.font = '700 52px Georgia, "Songti SC", "SimSun", serif';
    ctx.fillText(titleFor(rec), 56, 172);

    ctx.fillStyle = MUTED;
    ctx.font = '19px "Courier New", monospace';
    ctx.fillText(fmtDate(rec.ts), 56, 212);

    var scoreText = String(rec.score);
    ctx.fillStyle = ACCENT;
    ctx.font = '700 220px "Courier New", monospace';
    ctx.textAlign = "center";
    ctx.fillText(scoreText, W / 2, 500);
    var wScore = ctx.measureText(scoreText).width;
    ctx.fillStyle = INK;
    ctx.font = '700 40px "Courier New", monospace';
    ctx.textAlign = "left";
    ctx.fillText("分", W / 2 + wScore / 2 + 10, 500);

    ctx.strokeStyle = "rgba(20,20,19,.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(56, 570);
    ctx.lineTo(W - 56, 570);
    ctx.stroke();

    var items = [
      ["正确率", rec.score + "%"],
      ["答对", rec.correct + " / " + rec.total],
      ["用时", rec.usedSec + " 秒"]
    ];
    var colW = (W - 112) / 3;
    items.forEach(function(it, i){
      var x = 56 + colW * i;
      ctx.textAlign = "left";
      ctx.fillStyle = MUTED;
      ctx.font = '17px "Courier New", monospace';
      ctx.fillText(it[0], x, 620);
      ctx.fillStyle = INK;
      ctx.font = '700 44px "Courier New", monospace';
      ctx.fillText(it[1], x, 676);
    });

    ctx.fillStyle = MUTED;
    ctx.font = '17px "Courier New", monospace';
    ctx.fillText("知识竞答 · 本机生成 · 仅作记录", 56, H - 92);
    ctx.textAlign = "right";
    ctx.fillText("QUIZ", W - 56, H - 92);
    ctx.textAlign = "left";

    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2;
    ctx.strokeRect(W - 148, H - 210, 84, 84);
    ctx.fillStyle = ACCENT;
    ctx.font = '700 26px "Courier New", monospace';
    ctx.textAlign = "center";
    ctx.fillText("QZ", W - 106, H - 158);
    ctx.font = '13px "Courier New", monospace';
    ctx.fillText("SCORE", W - 106, H - 138);
    ctx.textAlign = "left";
  }

  function downloadCard(){
    if (!current) { toast("先答一轮再生成成绩卡", false); return; }
    drawCard(current);
    var canvas = $("cardCanvas");
    if (canvas.toBlob) {
      canvas.toBlob(function(blob){
        if (!blob) { toast("生成图片失败", false); return; }
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = "quiz-card-" + dateStamp() + ".png";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
        toast("成绩卡已下载", true);
      }, "image/png");
    } else {
      toast("当前浏览器不支持导出 PNG", false);
    }
  }

  /* ---------- 打印成绩单 ---------- */
  function buildPrintSheet(rec){
    var qs = reviewQuestions(rec);
    var picks = recPicks(rec);
    if (!qs) {
      $("printSheet").innerHTML = "<h1>知识竞答 · 成绩单</h1>" +
        '<div class="ps-kpis"><div><span>得分</span><b>' + rec.score + "</b></div>" +
        '<div><span>答对</span><b>' + rec.correct + " / " + rec.total + "</b></div></div>" +
        "<p>该记录没有可对照的题面，只能打印总分。</p>";
      return;
    }
    var head = ["题号","题型","题目","你的答案","正确答案","判定"];
    var rows = qs.map(function(q, idx){
      var picked = picks[idx] || [];
      var ok = isCorrect(q, picked);
      var typeName = q.type === "single" ? "单选" : q.type === "multi" ? "多选" : "判断";
      return "<tr><td>" + (idx + 1) + "</td><td>" + typeName + "</td><td>" + esc(q.q) + "</td><td>" +
        esc(picked.length ? picked.map(function(i){ return optionLabel(q, i); }).join("、") : "未作答") +
        "</td><td>" + esc(q.answer.map(function(i){ return optionLabel(q, i); }).join("、")) + "</td><td>" +
        (ok ? "正确" : (picked.length ? "错误" : "未作答")) + "</td></tr>";
    }).join("");

    var wrong = [];
    qs.forEach(function(q, idx){
      if (isCorrect(q, picks[idx])) return;
      wrong.push("<li>" + esc(q.q) + " — 正确答案：" +
        esc(q.answer.map(function(i){ return optionLabel(q, i); }).join("、")) +
        (q.explain ? "（" + esc(q.explain) + "）" : "") + "</li>");
    });

    $("printSheet").innerHTML =
      "<h1>知识竞答 · 成绩单</h1>" +
      '<p class="ps-sub">生成时间 ' + fmtTime(rec.ts) + " · 题库 " + rec.total + " 题 · 满分 100</p>" +
      '<div class="ps-kpis">' +
        "<div><span>得分</span><b>" + rec.score + "</b></div>" +
        "<div><span>正确率</span><b>" + rec.score + "%</b></div>" +
        "<div><span>答对</span><b>" + rec.correct + " / " + rec.total + "</b></div>" +
        "<div><span>用时</span><b>" + rec.usedSec + " 秒</b></div>" +
      "</div>" +
      "<table><thead><tr>" + head.map(function(h){ return "<th>" + h + "</th>"; }).join("") +
      "</tr></thead><tbody>" + rows + "</tbody></table>" +
      '<div class="ps-wrong"><h2>错题清单（' + wrong.length + "）</h2>" +
      (wrong.length ? "<ul>" + wrong.join("") + "</ul>" : "<p>没有错题。</p>") + "</div>" +
      '<div class="ps-foot"><span>本机生成，仅作活动记录</span><span>Studio / Quiz</span></div>';
  }

  function printScore(){
    if (!current) { toast("还没有成绩可以打印", false); return; }
    buildPrintSheet(current);
    window.print();
  }

  /* ---------- 面板切换 ---------- */
  function selectTab(name){
    var map = { bank:"paneBank", score:"paneScore", help:"paneHelp" };
    ["bank","score","help"].forEach(function(k){
      var btn = $("tabBtn" + k.charAt(0).toUpperCase() + k.slice(1));
      var pane = $(map[k]);
      var on = k === name;
      btn.setAttribute("aria-selected", on ? "true" : "false");
      pane.hidden = !on;
    });
    if (name === "score" && current) drawCard(current);
  }

  /* ---------- 小工具 ---------- */
  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c];
    });
  }
  function pad2(n){ return n < 10 ? "0" + n : "" + n; }
  function fmtTime(ts){
    var d = new Date(ts);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function fmtDate(ts){
    var d = new Date(ts);
    return d.getFullYear() + "." + pad2(d.getMonth() + 1) + "." + pad2(d.getDate());
  }
  function dateStamp(){
    var d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }
  function downloadText(name, text, mime){
    var blob = new Blob([text], { type: (mime || "text/plain") + ";charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 1200);
  }

  var toastTimer = null;
  function toast(msg, ok){
    var el = $("qzToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "qzToast";
      el.className = "qz-toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = "qz-toast on" + (ok === false ? " bad" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ el.className = "qz-toast"; }, 2600);
  }

  /* ---------- 规则输入 ---------- */
  function syncSettingInputs(){
    if (!state.rules || !$("setTimer")) return;
    $("setTimer").value = state.rules.timer;
    $("setLimit").value = state.rules.limitSec;
    $("setLimit").disabled = state.rules.timer !== "on";
    $("setThreshold").value = state.rules.drawThreshold;
  }

  function bindSettings(){
    syncSettingInputs();
    $("setTimer").addEventListener("change", function(){
      state.rules.timer = this.value === "on" ? "on" : "off";
      saveConfig();
      $("setLimit").disabled = state.rules.timer !== "on";
      $("tagTimer").textContent = state.rules.timer === "on" ? state.rules.limitSec + "s" : "不限时";
      renderStartFacts();
      $("setStatus").textContent = "已保存：单题计时" + (state.rules.timer === "on" ? "开启，" + state.rules.limitSec + " 秒" : "关闭");
    });
    $("setLimit").addEventListener("change", function(){
      state.rules.limitSec = clampLimit(this.value);
      this.value = state.rules.limitSec;
      saveConfig();
      $("tagTimer").textContent = state.rules.timer === "on" ? state.rules.limitSec + "s" : "不限时";
      renderStartFacts();
      $("setStatus").textContent = "已保存：每题 " + state.rules.limitSec + " 秒";
    });
    $("setThreshold").addEventListener("change", function(){
      var n = parseInt(this.value, 10);
      if (!isFinite(n)) n = 80;
      n = Math.max(0, Math.min(100, Math.round(n)));
      state.rules.drawThreshold = n;
      this.value = n;
      saveConfig();
      $("tagThreshold").textContent = n + " 分";
      renderConfigMeta();
      renderStartFacts();
      $("setStatus").textContent = "已保存：抽奖门槛 " + n + " 分";
    });
  }

  /* ---------- 事件绑定 ---------- */
  function bind(){
    $("btnStart").addEventListener("click", begin);
    $("btnAct").addEventListener("click", onAct);
    $("btnPrev").addEventListener("click", prev);
    $("btnSkip").addEventListener("click", skip);
    $("btnAgain").addEventListener("click", function(){ resetToStart(); begin(); });
    $("btnDraw").addEventListener("click", drawPrize);
    $("btnCard").addEventListener("click", function(){
      selectTab("score");
      if (current) { drawCard(current); toast("成绩卡已生成，在右侧「成绩与回顾」里下载 PNG", true); }
    });
    $("btnCard2").addEventListener("click", downloadCard);
    $("btnDownload").addEventListener("click", downloadCard);
    $("btnPrint").addEventListener("click", printScore);
    $("modalOk").addEventListener("click", function(){ closeModal(true); });
    $("modalCancel").addEventListener("click", function(){ closeModal(false); });
    $("qzModal").addEventListener("click", function(e){ if (e.target === this) closeModal(false); });
    document.addEventListener("keydown", function(e){
      if (!$("qzModal").hidden) {
        if (e.key === "Escape") closeModal(false);
        return;
      }
      if (!run.active || run.locked) return;
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") prev();
    });

    $("btnClearRecords").addEventListener("click", function(){
      if (!state.records.length) return;
      askConfirm("清空成绩记录？",
        "将清空本场次 " + state.records.length + " 条成绩记录；云端模式下会同时清空服务器上的记录，不可撤销。", "清空").then(function(ok){
        if (!ok) return;
        store.clear("scores").then(function(){
          state.records = [];
          current = null;
          refreshScorePanel();
          toast("成绩记录已清空", true);
        }).catch(function(){
          toast("清空失败，请稍后再试", false);
        });
      });
    });

    $("btnApply").addEventListener("click", applyBank);
    $("btnExport").addEventListener("click", exportBank);
    $("btnCopy").addEventListener("click", copyBank);
    $("btnFormat").addEventListener("click", function(){
      $("bankJson").value = JSON.stringify(state.questions, null, 2);
      setBankStatus("已按当前题库格式化", true);
    });
    $("btnDefault").addEventListener("click", function(){
      if (!window.confirm("用内置 6 题覆盖当前题库？")) return;
      state.questions = JSON.parse(JSON.stringify(DEFAULT_CONFIG.questions));
      saveConfig();
      renderBank();
      resetToStart();
      refreshScorePanel();
      setBankStatus("已恢复内置题库", true);
    });
    $("fileImport").addEventListener("change", function(){
      var file = this.files && this.files[0];
      if (!file) return;
      var reader = new FileReader();
      var self = this;
      reader.onload = function(){
        $("bankJson").value = String(reader.result || "").replace(/^\uFEFF/, "");
        applyBank();
        self.value = "";
      };
      reader.onerror = function(){ setBankStatus("文件读取失败", false); self.value = ""; };
      reader.readAsText(file, "utf-8");
    });

    [["tabBtnBank","bank"],["tabBtnScore","score"],["tabBtnHelp","help"]].forEach(function(pair){
      $(pair[0]).addEventListener("click", function(){ selectTab(pair[1]); });
    });

    bindSettings();
  }

  /* ---------- 启动 ---------- */
  function paintStoreMode(){
    var el = $("storeMode");
    if (!el) return;
    var s = store.phase ? store.phase() : store.mode();
    var text = s === "remote" ? "已连接（云端）"
             : s === "fallback" ? "离线模式（成绩存在本机）"
             : s === "connecting" ? "检查中"
             : "离线模式（成绩存在本机）";
    el.textContent = text;
    el.className = "qz-tag" + (s === "remote" ? " is-remote" : s === "fallback" ? " is-warn" : "");
    if (s === "remote") {
      el.title = "成绩会提交到 " + (window.STUDIO_API || "/api");
      $("startFoot").textContent = "成绩会汇总到本场次，换设备也能在活动后台看到。";
    } else if (s === "fallback") {
      el.title = "离线模式（成绩存在本机），恢复后自动上传";
      $("startFoot").textContent = "离线模式（成绩存在本机），恢复后自动上传。";
    }
  }
  function refreshPanels(){
    renderBank();
    refreshScorePanel();
    resetToStart();
  }
  window.addEventListener("studio-store", paintStoreMode);

  /* 页面进入时先播一次「检查中」 */
  $("storeMode").textContent = "检查中";
  bind();
  window.__quizDebug = { state: state, run: run, load: load, refreshPanels: refreshPanels, applyConfig: applyConfig, renderStartFacts: renderStartFacts };
  load().then(function(){
    window.__quizDebug.loaded = state.questions.length;
    refreshPanels();
    setBankStatus("配置已从" + (store.isRemote() ? "云端" : "本机") + "加载。", true);
    paintStoreMode();
    store.ready().then(function(){
      paintStoreMode();
      // ready 探活成功后才知道真的在云端：重读一次配置，拿到别人已经保存过的那份
      return load().then(refreshPanels);
    }).catch(function(){});
    watchConfig();
  });

  // 离线缓存
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("sw.js").catch(function(){});
  }
})();
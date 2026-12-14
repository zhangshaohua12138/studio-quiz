/* 知识竞答 · 题库编辑 / 答题流程 / 成绩卡 / 本机记录 */
(function(){
  "use strict";

  var $ = function(id){ return document.getElementById(id); };
  var store = window.QuizStore;
  // 历史表最多显示 20 行；内存里保留服务端返回的全部记录，用来算「全员最高」
  var MAX_ROWS = 20;
  var LETTERS = "ABCDEFGH";

  /* ---------- 默认题库：覆盖单选 / 多选 / 判断 ---------- */
  var DEFAULT_QUESTIONS = [
    { type:"single", q:"全国扫黑除恶专项斗争，是从哪一年开始的？",
      options:["2016 年","2018 年","2020 年","2022 年"], answer:[1],
      explain:"2018 年 1 月，中共中央、国务院发出《关于开展扫黑除恶专项斗争的通知》，专项斗争为期三年。" },
    { type:"single", q:"专项斗争里的“黑”，指的是什么？",
      options:["一般治安案件","黑社会性质组织","网络上的谣言","交通违法行为"], answer:[1],
      explain:"“黑”指黑社会性质组织，“恶”指恶势力、恶势力犯罪集团，两者打击的层次不同。" },
    { type:"single", q:"全国扫黑办智能化举报平台的举报电话是？",
      options:["12345","12315","12337","12369"], answer:[2],
      explain:"12337 是全国扫黑办智能化举报平台，可以电话举报，也可以在线提交线索。" },
    { type:"multi", q:"下面哪些做法属于“打早打小”？（多选）",
      options:["对苗头性问题提前介入","建立线索排查台账","等案件形成规模再处理","只在年底集中整治"], answer:[0,1],
      explain:"“打早打小”强调在恶势力还没做大时就介入；等成规模、只搞年底集中整治，都是反例。" },
    { type:"single", q:"专项斗争的工作要求，通常概括为哪一句？",
      options:["有黑扫黑、有恶除恶、有乱治乱","只扫不治、以罚代管","先发展、后治理","重打击、轻预防"], answer:[0],
      explain:"“有黑扫黑、有恶除恶、有乱治乱”是专项斗争的基本工作要求，打击与整治同步推进。" },
    { type:"judge", q:"判断：扫黑除恶专项斗争只打击黑社会性质组织，不涉及“保护伞”。",
      options:["正确","错误"], answer:[1],
      explain:"专项斗争明确要求“打伞破网”，深挖背后的“保护伞”和关系网，两者同步推进。" }
  ];

  var state = {
    questions: [],
    settings: { timer: true, limit: 15 },
    records: []
  };
  var run = {
    i: 0, picks: [], temp: [], locked: false, startedAt: 0,
    deadline: 0, ticker: null, active: false
  };
  var current = null; // 最近一次交卷记录

  /* ---------- 存储：只经数据层适配器，不直接碰 localStorage ---------- */
  function saveConfig(){
    // 题库与设置合成一份 config，云端一个 PUT 就能同步整套题
    return store.set("config", {
      questions: state.questions,
      settings: state.settings
    }).catch(function(){
      toast("保存失败：存储不可用，改动只在本次会话有效", false);
    });
  }

  /* ---------- 题库规范化 ---------- */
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
      id: String(raw.id || ("q" + (idx + 1) + "-" + Math.random().toString(36).slice(2, 7))),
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

  function cloneQuestions(list){
    return JSON.parse(JSON.stringify(list));
  }

  /* ---------- 初始化数据 ---------- */
  function load(){
    return Promise.all([store.get("config"), store.list("scores")]).then(function(res){
      applyConfig(res[0]);
      state.records = normalizeRecords(res[1]);
      current = state.records[0] || null;
      // 首次访问把默认题库落库，云端模式下也能立刻在服务器上看到 config
      if (!res[0]) saveConfig();
    }).catch(function(err){
      // 数据层彻底不可用（极少数隐私模式）时退回默认题库，页面仍然能用
      state.questions = cloneQuestions(DEFAULT_QUESTIONS);
      state.records = [];
      current = null;
      if (window.console) console.warn("[quiz] 数据加载失败：", err);
    });
  }

  function applyConfig(cfg){
    state.questions = cloneQuestions(DEFAULT_QUESTIONS);
    if (cfg && cfg.questions !== undefined) {
      try { state.questions = normalizeList(cfg.questions); }
      catch (e) { state.questions = cloneQuestions(DEFAULT_QUESTIONS); }
    }
    if (cfg && cfg.settings && typeof cfg.settings === "object") {
      state.settings.timer = cfg.settings.timer !== false;
      state.settings.limit = clampLimit(cfg.settings.limit);
    }
  }

  // 云端返回的记录可能缺字段，统一补齐后再进列表
  function normalizeRecords(rows){
    return (Array.isArray(rows) ? rows : []).map(function(r){
      if (!r || typeof r !== "object") return null;
      var total = Number(r.total) || 0;
      var correct = r.correct != null ? Number(r.correct) : Number(r.right);
      if (!total || !isFinite(correct)) return null;
      return {
        id: r.id || "",
        ts: Number(r.ts) || Number(r.at) || 0,
        score: isFinite(Number(r.score)) ? Number(r.score) : Math.round(correct / total * 100),
        correct: correct,
        total: total,
        used: Number(r.used) || 0,
        questions: Array.isArray(r.questions) ? r.questions : [],
        picks: Array.isArray(r.picks) ? r.picks : []
      };
    }).filter(Boolean).sort(function(a, b){ return b.ts - a.ts; });
  }

  function clampLimit(v){
    var n = parseInt(v, 10);
    if (!isFinite(n)) return 15;
    return Math.max(5, Math.min(300, n));
  }

  function saveQuestions(){ saveConfig(); }
  function saveSettings(){ saveConfig(); }

  /* ---------- 题库面板 ---------- */
  function renderBank(){
    var list = $("bankList"), sum = $("bankSummary"), json = $("bankJson");
    if (json && document.activeElement !== json) json.value = JSON.stringify(state.questions, null, 2);

    var counts = { single:0, multi:0, judge:0 };
    state.questions.forEach(function(q){ counts[q.type]++; });
    sum.textContent = state.questions.length
      ? "共 " + state.questions.length + " 题 · 单选 " + counts.single + " · 多选 " + counts.multi + " · 判断 " + counts.judge
      : "题库是空的，先粘贴 JSON 或恢复默认题库。";

    list.innerHTML = state.questions.map(function(q, i){
      var typeName = q.type === "single" ? "单选" : q.type === "multi" ? "多选" : "判断";
      return '<div class="qz-bank-item"><div class="t"><span>NO.' + pad2(i + 1) + "</span><b>" + typeName + "</b></div>" +
             "<p>" + esc(q.q) + "</p></div>";
    }).join("");

    $("tagCount").textContent = state.questions.length;
    $("tagTimer").textContent = state.settings.timer ? state.settings.limit + "s" : "不限时";
    $("btnStart").disabled = state.questions.length === 0;
    renderStartFacts();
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
      '<div><span>题型</span><span>' + (types.join(" / ") || "—") + "</span></div>" +
      '<div><span>每题限时</span><span>' + (state.settings.timer ? state.settings.limit + " 秒" : "不限时") + "</span></div>" +
      '<div><span>满分</span><span>100 分</span></div>';
    $("startSub").textContent = state.questions.length
      ? "共 " + state.questions.length + " 题，按顺序作答，交卷后自动出分。"
      : "题库为空，先到右侧粘贴题目。";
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
    saveQuestions();
    var c = { single:0, multi:0, judge:0 };
    parsed.forEach(function(q){ c[q.type]++; });
    setBankStatus("已应用 " + parsed.length + " 题（单选 " + c.single + " / 多选 " + c.multi + " / 判断 " + c.judge + "）", true);
    resetToStart();
    renderBank();
    refreshScorePanel();
  }

  function exportBank(){
    var text = JSON.stringify(state.questions, null, 2);
    downloadText("quiz-bank-" + dateStamp() + ".json", text, "application/json");
    setBankStatus("已导出 " + state.questions.length + " 题", true);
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
    screen("quiz-start");
  }

  function begin(){
    if (!state.questions.length) { toast("题库为空，先添加题目", false); return; }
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
    $("runType").innerHTML = "<b>" + typeLabel(q.type).split(" · ")[0] + "</b> · " + typeLabel(q.type).split(" · ")[1];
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
      // 多选：切换选中，等「确认答案」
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
      act.textContent = last ? "交卷确认" : "下一题";
    } else if (q && q.type === "multi") {
      act.hidden = false;
      act.textContent = "确认答案";
    } else {
      act.hidden = true;
    }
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
    if (!state.settings.timer) {
      box.hidden = true;
      label.textContent = "不限时";
      return;
    }
    box.hidden = false;
    var limit = state.settings.limit;
    run.deadline = Date.now() + limit * 1000;
    bar.style.transform = "scaleX(1)";
    label.textContent = limit + "s";
    run.ticker = setInterval(function(){
      var left = run.deadline - Date.now();
      if (left <= 0) {
        bar.style.transform = "scaleX(0)";
        label.textContent = "0s";
        stopTimer();
        commit(q, []);
        return;
      }
      bar.style.transform = "scaleX(" + (left / (limit * 1000)) + ")";
      label.textContent = Math.ceil(left / 1000) + "s";
    }, 100);
  }

  function stopTimer(){
    if (run.ticker) { clearInterval(run.ticker); run.ticker = null; }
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
    if (missing.length && !window.confirm("还有 " + missing.length + " 题未作答（第 " + missing.join("、") + " 题），确定交卷？")) {
      return;
    }

    var right = 0;
    state.questions.forEach(function(q, idx){
      if (isCorrect(q, run.picks[idx])) right++;
    });
    var used = Math.max(1, Math.round((Date.now() - run.startedAt) / 1000));
    var score = Math.round(right / total * 100);

    var rec = {
      ts: Date.now(),
      score: score,
      correct: right,
      total: total,
      used: used,
      // 存题面快照：之后改题库，旧成绩的回顾也不会错位
      questions: state.questions.map(function(q){
        return { q:q.q, type:q.type, options:q.options.slice(), answer:q.answer.slice(), explain:q.explain };
      }),
      picks: state.questions.map(function(_, idx){
        return (run.picks[idx] || []).slice();
      })
    };

    state.records.unshift(rec);
    current = rec;
    run.active = false;
    run.locked = true;

    showResult(rec);
    refreshScorePanel();
    selectTab("score");

    // 先落库，再拉一次集合：remote 模式下这里能看到所有人的成绩
    store.push("scores", rec).then(function(saved){
      if (saved && saved.id) rec.id = saved.id;
      return store.list("scores");
    }).then(function(rows){
      var rows2 = normalizeRecords(rows);
      if (!rows2.some(function(x){ return x.id && x.id === rec.id; })) rows2.unshift(rec);
      state.records = rows2;
      refreshScorePanel(); // current 仍是本次记录，成绩页不跳
    }).catch(function(err){
      if (window.console) console.warn("[quiz] 成绩同步失败：", err);
      toast("成绩已存本机，同步到服务器失败", false);
    });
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
    $("resSub").textContent = "满分 100 · " + (rec.score >= 80 ? "达到演示红包门槛" : "未达到演示红包门槛（80 分）");
    $("resRight").textContent = rec.correct + " / " + rec.total;
    $("resRate").textContent = rec.score + "%";
    $("resUsed").textContent = rec.used + "s";

    $("resPrize").classList.remove("on");
    var draw = $("btnDraw");
    draw.disabled = rec.score < 80;
    draw.textContent = rec.score < 80 ? "答对 80% 才能抽演示红包" : "抽一次演示红包";
    $("resPrizeAmt").textContent = "¥1.00";
    screen("quiz-result");
  }

  function drawPrize(){
    var amounts = [1, 1, 1, 2, 0.5, 5];
    $("resPrizeAmt").textContent = "¥" + amounts[Math.floor(Math.random() * amounts.length)].toFixed(2);
    $("resPrize").classList.add("on");
    var btn = $("btnDraw");
    btn.disabled = true;
    btn.textContent = "已抽取（演示）";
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
      $("sumUsed").innerHTML = current.used + "<small>s</small>";
      renderReview(current);
      drawCard(current);
    }
    renderHistory();   // 没成绩时也要刷历史区，否则清空后表格还留着旧行
    var best = 0;
    state.records.forEach(function(r){ if (r.score > best) best = r.score; });
    var scope = store.mode() === "remote" ? "全员最高" : "本机最高";
    $("tabMeta").textContent = state.records.length ? scope + " " + best + " 分" : scope + " —";
  }

  function renderReview(rec){
    if (!rec.questions || !rec.questions.length) {
      $("reviewList").innerHTML = '<div class="qz-empty">这条记录没有题面快照（可能来自其他设备），只同步了分数和用时。</div>';
      $("wrongList").innerHTML = "";
      return;
    }
    var html = rec.questions.map(function(q, idx){
      var picked = rec.picks[idx] || [];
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
    rec.questions.forEach(function(q, idx){
      if (isCorrect(q, rec.picks[idx])) return;
      var picked = rec.picks[idx] || [];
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
    var rows = state.records.slice(0, MAX_ROWS).map(function(r, i){
      return "<tr><td>" + fmtTime(r.ts) + "</td>" +
             '<td class="num">' + r.score + "</td>" +
             "<td>" + r.correct + " / " + r.total + "</td>" +
             "<td>" + r.used + "s</td>" +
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

    // 外框 + 左上色块
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, W - 48, H - 48);
    ctx.fillStyle = ACCENT;
    ctx.fillRect(24, 24, 132, 8);

    // 小标签（mono 风格：手动加空格）
    ctx.fillStyle = MUTED;
    ctx.font = '18px "Courier New", monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("S T U D I O   /   Q U I Z   R E C O R D", 56, 96);

    // 称号
    ctx.fillStyle = INK;
    ctx.font = '700 52px Georgia, "Songti SC", "SimSun", serif';
    ctx.fillText(titleFor(rec), 56, 172);

    // 日期
    ctx.fillStyle = MUTED;
    ctx.font = '19px "Courier New", monospace';
    ctx.fillText(fmtDate(rec.ts), 56, 212);

    // 分数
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

    // 细分隔线
    ctx.strokeStyle = "rgba(20,20,19,.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(56, 570);
    ctx.lineTo(W - 56, 570);
    ctx.stroke();

    // 三项数据
    var items = [
      ["正确率", rec.score + "%"],
      ["答对", rec.correct + " / " + rec.total],
      ["用时", rec.used + " 秒"]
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

    // 底部信息
    ctx.fillStyle = MUTED;
    ctx.font = '17px "Courier New", monospace';
    ctx.fillText("知识竞答 · 本机生成 · 仅作记录", 56, H - 92);
    ctx.textAlign = "right";
    ctx.fillText("DEMO", W - 56, H - 92);
    ctx.textAlign = "left";

    // 右下角方章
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
    if (!rec.questions || !rec.questions.length) {
      $("printSheet").innerHTML = "<h1>知识竞答 · 成绩单</h1>" +
        '<div class="ps-kpis"><div><span>得分</span><b>' + rec.score + "</b></div>" +
        '<div><span>答对</span><b>' + rec.correct + " / " + rec.total + "</b></div></div>" +
        "<p>该记录没有题面快照，只能打印总分。</p>";
      return;
    }
    var head = ["题号","题型","题目","你的答案","正确答案","判定"];
    var rows = rec.questions.map(function(q, idx){
      var picked = rec.picks[idx] || [];
      var ok = isCorrect(q, picked);
      var typeName = q.type === "single" ? "单选" : q.type === "multi" ? "多选" : "判断";
      return "<tr><td>" + (idx + 1) + "</td><td>" + typeName + "</td><td>" + esc(q.q) + "</td><td>" +
        esc(picked.length ? picked.map(function(i){ return optionLabel(q, i); }).join("、") : "未作答") +
        "</td><td>" + esc(q.answer.map(function(i){ return optionLabel(q, i); }).join("、")) + "</td><td>" +
        (ok ? "正确" : (picked.length ? "错误" : "未作答")) + "</td></tr>";
    }).join("");

    var wrong = [];
    rec.questions.forEach(function(q, idx){
      if (isCorrect(q, rec.picks[idx])) return;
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
        "<div><span>用时</span><b>" + rec.used + " 秒</b></div>" +
      "</div>" +
      '<table><thead><tr>' + head.map(function(h){ return "<th>" + h + "</th>"; }).join("") +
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

  /* ---------- 设置 ---------- */
  function syncSettingsUI(){
    $("setTimer").value = state.settings.timer ? "on" : "off";
    $("setLimit").value = state.settings.limit;
    $("setLimit").disabled = !state.settings.timer;
  }

  function bindSettings(){
    syncSettingsUI();
    $("setTimer").addEventListener("change", function(){
      state.settings.timer = this.value === "on";
      saveSettings();
      $("setLimit").disabled = !state.settings.timer;
      $("tagTimer").textContent = state.settings.timer ? state.settings.limit + "s" : "不限时";
      renderStartFacts();
      $("setStatus").textContent = "已保存：单题计时" + (state.settings.timer ? "开启，" + state.settings.limit + " 秒" : "关闭");
    });
    $("setLimit").addEventListener("change", function(){
      state.settings.limit = clampLimit(this.value);
      this.value = state.settings.limit;
      saveSettings();
      $("tagTimer").textContent = state.settings.timer ? state.settings.limit + "s" : "不限时";
      renderStartFacts();
      $("setStatus").textContent = "已保存：每题 " + state.settings.limit + " 秒";
    });
    $("setLimit").disabled = !state.settings.timer;
  }

  /* ---------- 事件绑定 ---------- */
  function bind(){
    $("btnStart").addEventListener("click", begin);
    $("btnAct").addEventListener("click", onAct);
    $("btnPrev").addEventListener("click", prev);
    $("btnSkip").addEventListener("click", skip);
    $("btnAgain").addEventListener("click", begin);
    $("btnDraw").addEventListener("click", drawPrize);
    $("btnCard").addEventListener("click", function(){
      selectTab("score");
      if (current) { drawCard(current); toast("成绩卡已生成，在右侧「成绩与回顾」里下载 PNG", true); }
    });
    $("btnCard2").addEventListener("click", downloadCard);
    $("btnDownload").addEventListener("click", downloadCard);
    $("btnPrint").addEventListener("click", printScore);
    $("btnClearRecords").addEventListener("click", function(){
      if (!state.records.length) return;
      if (!window.confirm("清空 " + state.records.length + " 条成绩记录？云端模式下会同时清空服务器上的记录，不可撤销。")) return;
      store.clear("scores").then(function(){
        state.records = [];
        current = null;
        refreshScorePanel();
        toast("成绩记录已清空", true);
      }).catch(function(){
        toast("清空失败，请稍后再试", false);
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
      if (!window.confirm("用默认 6 题覆盖当前题库？")) return;
      state.questions = cloneQuestions(DEFAULT_QUESTIONS);
      saveQuestions();
      renderBank();
      resetToStart();
      refreshScorePanel();
      setBankStatus("已恢复默认题库", true);
    });
    $("btnClearBank").addEventListener("click", function(){
      if (!window.confirm("清空题库？清空后无法开始答题，可再点「恢复默认题库」。")) return;
      state.questions = [];
      saveQuestions();
      renderBank();
      resetToStart();
      setBankStatus("题库已清空", true);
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

    // 键盘：答题时左右方向键翻页（避开输入框）
    document.addEventListener("keydown", function(e){
      if (!run.active || run.locked) return;
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") prev();
    });

    bindSettings();
  }

  /* ---------- 启动 ---------- */
  function paintStoreMode(){
    var el = $("storeMode");
    if (!el) return;
    var s = store.phase ? store.phase() : store.mode();
    var text = s === "remote" ? "已连接 · 汇总到服务器"
             : s === "connecting" ? "正在连接…"
             : s === "fallback" ? "本地模式 · 服务器不可用"
             : "本地模式";
    el.textContent = text;
    el.className = "qz-tag" + (s === "remote" ? " is-remote" : s === "fallback" ? " is-warn" : "");
    el.title = s === "remote"
      ? "成绩会提交到 " + (window.STUDIO_API || "/api")
      : "题库和成绩只存在这台设备的浏览器里";
  }
  window.addEventListener("studio-store", paintStoreMode);

  bind();
  paintStoreMode();
  load().then(function(){
    syncSettingsUI();
    renderBank();
    refreshScorePanel();
    resetToStart();
    setBankStatus("题库已从" + (store.isRemote() ? "服务器" : "本机") + "加载；改完点「校验并应用」生效。", true);
    paintStoreMode();
  });

  // 离线缓存
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("sw.js").catch(function(){});
  }
})();

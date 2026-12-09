/* 在线体验 · 答题演示 + 大屏模拟 */
(function(){
  "use strict";

  var $ = function(id){ return document.getElementById(id); };
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var fmt = function(n){
    var s = String(Math.round(n)), out = "", c = 0;
    for (var i = s.length - 1; i >= 0; i--){ out = s.charAt(i) + out; if (++c % 3 === 0 && i > 0) out = "," + out; }
    return out;
  };
  var rnd = function(a, b){ return a + Math.random() * (b - a); };
  var pad = function(n){ return n < 10 ? "0" + n : "" + n; };

  /* ================= 答题 ================= */
  var QUIZ = [
    {
      q: "全国扫黑除恶专项斗争，是从哪一年开始的？",
      opts: ["2016 年", "2018 年", "2020 年", "2022 年"],
      a: 1,
      why: "2018 年 1 月，中共中央、国务院发出《关于开展扫黑除恶专项斗争的通知》，专项斗争为期三年。"
    },
    {
      q: "专项斗争里的“黑”，指的是什么？",
      opts: ["一般治安案件", "黑社会性质组织", "网络上的谣言", "交通违法行为"],
      a: 1,
      why: "“黑”指黑社会性质组织，“恶”指恶势力、恶势力犯罪集团，两者打击的层次不同。"
    },
    {
      q: "全国扫黑办智能化举报平台的举报电话是？",
      opts: ["12345", "12315", "12337", "12369"],
      a: 2,
      why: "12337 是全国扫黑办智能化举报平台，可以电话举报，也可以在线提交线索。"
    },
    {
      q: "下面哪一项属于“打早打小”的做法？",
      opts: ["等案件形成规模再处理", "对苗头性问题提前介入、及时处置", "只在年底集中整治", "只处理已经判决的案件"],
      a: 1,
      why: "“打早打小”强调在恶势力还没做大时就介入，避免其演变成黑社会性质组织。"
    },
    {
      q: "专项斗争的工作要求，通常概括为哪一句？",
      opts: ["有黑扫黑、有恶除恶、有乱治乱", "只扫不治、以罚代管", "先发展、后治理", "重打击、轻预防"],
      a: 0,
      why: "“有黑扫黑、有恶除恶、有乱治乱”是专项斗争的基本工作要求，打击与整治同步推进。"
    }
  ];
  var TIME_LIMIT = 15;
  var KEY = ["A", "B", "C", "D"];

  var quiz = { i: 0, right: 0, startAt: 0, locked: false, deadline: 0, timer: null, ticker: null, running: false };

  function screen(id){
    ["s-start", "s-quiz", "s-result"].forEach(function(sid){
      var el = $(sid);
      if (el) el.classList.toggle("is-on", sid === id);
    });
  }

  function buildTrack(){
    var track = $("qTrack");
    if (!track) return;
    track.innerHTML = "";
    QUIZ.forEach(function(){ track.appendChild(document.createElement("i")); });
  }

  function paintTrack(){
    var segs = $("qTrack").children;
    for (var i = 0; i < segs.length; i++){
      segs[i].className = i < quiz.i ? "done" : (i === quiz.i ? "cur" : "");
    }
  }

  function startTimer(){
    var bar = $("qTimerBar"), label = $("qTime");
    quiz.deadline = Date.now() + TIME_LIMIT * 1000;
    bar.classList.remove("run");
    void bar.offsetWidth;
    bar.classList.add("run");
    label.textContent = TIME_LIMIT + "s";
    clearInterval(quiz.ticker);
    quiz.ticker = setInterval(function(){
      var left = Math.max(0, quiz.deadline - Date.now());
      label.textContent = Math.ceil(left / 1000) + "s";
      if (left <= 0) timeout();
    }, 120);
  }

  function stopTimer(){
    clearInterval(quiz.ticker);
    $("qTimerBar").classList.remove("run");
  }

  function render(){
    var item = QUIZ[quiz.i];
    quiz.locked = false;
    $("qIdx").textContent = quiz.i + 1;
    paintTrack();
    $("qText").textContent = item.q;
    var fb = $("qFb");
    fb.className = "qs-fb";
    fb.textContent = "";
    $("qNextWrap").hidden = true;
    $("qNext").textContent = quiz.i === QUIZ.length - 1 ? "看成绩" : "下一题";

    var box = $("qOpts");
    box.innerHTML = "";
    item.opts.forEach(function(text, idx){
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "opt";
      btn.innerHTML = '<span class="k">' + KEY[idx] + '</span><span>' + text + '</span>';
      btn.addEventListener("click", function(){ choose(idx); });
      box.appendChild(btn);
    });
    startTimer();
  }

  function lockOpts(){
    quiz.locked = true;
    stopTimer();
    var btns = $("qOpts").querySelectorAll(".opt");
    for (var i = 0; i < btns.length; i++) btns[i].disabled = true;
  }

  function mark(correctIdx, chosen){
    var btns = $("qOpts").querySelectorAll(".opt");
    for (var i = 0; i < btns.length; i++){
      if (i === correctIdx) btns[i].classList.add("is-correct");
      else if (i === chosen) btns[i].classList.add("is-wrong");
      else btns[i].classList.add("is-dim");
    }
  }

  function choose(idx){
    if (quiz.locked || !quiz.running) return;
    lockOpts();
    var item = QUIZ[quiz.i], ok = idx === item.a;
    if (ok) quiz.right++;
    mark(item.a, idx);
    var fb = $("qFb");
    fb.innerHTML = (ok ? "<b>回答正确</b> · " : "<b>正确答案 " + KEY[item.a] + "</b> · ") + item.why;
    fb.className = "qs-fb on" + (ok ? "" : " bad");
    $("qNextWrap").hidden = false;
  }

  function timeout(){
    if (quiz.locked || !quiz.running) return;
    lockOpts();
    var item = QUIZ[quiz.i];
    mark(item.a, -1);
    var fb = $("qFb");
    fb.innerHTML = "<b>时间到</b> · 正确答案 " + KEY[item.a] + " · " + item.why;
    fb.className = "qs-fb on bad";
    $("qNextWrap").hidden = false;
  }

  function next(){
    quiz.i++;
    if (quiz.i >= QUIZ.length) return finish();
    render();
    var sc = $("s-quiz");
    if (sc) sc.scrollTop = 0;
  }

  function finish(){
    quiz.running = false;
    stopTimer();
    var used = Math.max(1, Math.round((Date.now() - quiz.startAt) / 1000));
    var score = quiz.right * 20;
    $("resRing").style.setProperty("--p", score);
    $("resScore").innerHTML = score + '<i>分</i>';
    $("resRight").textContent = quiz.right + " / " + QUIZ.length;
    $("resUsed").textContent = used + "s";

    var best = 0;
    try { best = parseInt(localStorage.getItem("demo-quiz-best") || "0", 10) || 0; } catch(e){}
    if (score > best){
      best = score;
      try { localStorage.setItem("demo-quiz-best", String(score)); } catch(e){}
    }

    var title = "答对 " + quiz.right + " 题", sub = "用时 " + used + " 秒 · 满分 100";
    if (quiz.right === QUIZ.length) title = "全部答对";
    else if (quiz.right >= 4) title = "过了抽奖门槛";
    else if (quiz.right === 3) title = "就差一题";
    $("resTitle").textContent = title;
    $("resSub").textContent = sub + (best > score ? " · 本机最高 " + best + " 分" : "");

    var draw = $("drawBtn");
    $("prizeBox").classList.remove("on");
    draw.disabled = quiz.right < 4;
    draw.textContent = quiz.right < 4 ? "答对 4 题才能抽奖" : "抽一次演示红包";
    screen("s-result");
    var sc = $("s-result");
    if (sc) sc.scrollTop = 0;
  }

  function begin(){
    buildTrack();
    quiz.i = 0; quiz.right = 0; quiz.running = true; quiz.startAt = Date.now();
    screen("s-quiz");
    render();
  }

  if ($("quizStart")){
    buildTrack();
    $("quizStart").addEventListener("click", begin);
    $("qNext").addEventListener("click", next);
    $("againBtn").addEventListener("click", begin);
    $("drawBtn").addEventListener("click", function(){
      var amounts = [1, 1, 1, 2, 0.5, 5];
      $("prizeAmt").textContent = "¥" + amounts[Math.floor(Math.random() * amounts.length)].toFixed(2);
      $("prizeBox").classList.add("on");
      this.disabled = true;
      this.textContent = "已抽取（演示）";
    });
  }

  /* ================= 大屏 ================= */
  var REGIONS = ["海拉尔区", "满洲里市", "牙克石市", "扎兰屯市", "阿荣旗", "鄂温克旗"];
  var BASE = [9860, 7420, 6150, 5480, 4230, 3870];
  var board = {
    people: 48213, answers: 132806, rate: 86.4, prizes: 18420,
    vals: BASE.slice(), feed: null, timer: null, clock: null,
    paused: false, visible: false, started: false
  };
  var NAMES = ["张**", "王**", "李**", "刘**", "赵**", "陈**", "杨**", "孙**", "周**", "吴**", "郑**", "徐**"];

  function buildBoard(){
    var chart = $("chart"), labels = $("chartLabels");
    if (!chart || !labels) return false;
    chart.innerHTML = ""; labels.innerHTML = "";
    REGIONS.forEach(function(name){
      var col = document.createElement("div");
      col.className = "bcol";
      col.innerHTML = '<span class="bv">0</span><span class="bar"></span>';
      chart.appendChild(col);
      var lb = document.createElement("span");
      lb.textContent = name;
      labels.appendChild(lb);
    });
    board.feed = $("feed");
    return true;
  }

  function paintBars(){
    var cols = $("chart").children;
    var max = Math.max.apply(null, board.vals);
    for (var i = 0; i < cols.length; i++){
      var v = board.vals[i];
      cols[i].querySelector(".bv").textContent = fmt(v);
      cols[i].querySelector(".bar").style.height = (v / max * 78).toFixed(1) + "%";
    }
  }

  function paintKpis(){
    $("kPeople").textContent = fmt(board.people);
    $("kAnswers").textContent = fmt(board.answers);
    $("kRate").innerHTML = board.rate.toFixed(1) + "<small>%</small>";
    $("kPrizes").textContent = fmt(board.prizes);

    var passed = Math.round(board.people * board.rate / 100);
    var passRate = board.people ? passed / board.people * 100 : 0;
    $("donut").style.setProperty("--p", passRate.toFixed(1));
    $("donutVal").textContent = passRate.toFixed(1) + "%";
    $("passNum").textContent = fmt(passed);
    $("failNum").textContent = fmt(board.people - passed) + " 人未通过";
  }

  function nowTime(){
    var d = new Date();
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }

  function pushFeed(){
    if (!board.feed) return;
    var d = new Date();
    var score = Math.random() < .68 ? 100 : (Math.random() < .6 ? 80 : 60);
    var row = document.createElement("div");
    row.className = "feed-row";
    row.innerHTML = '<span class="who"><span class="nm">' + NAMES[Math.floor(Math.random() * NAMES.length)] + '</span>' +
      '<span class="rg">' + REGIONS[Math.floor(Math.random() * REGIONS.length)] + ' · ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + '</span></span>' +
      '<span class="sc' + (score < 80 ? " low" : "") + '">' + score + ' 分</span>';
    board.feed.insertBefore(row, board.feed.firstChild);
    while (board.feed.children.length > 6) board.feed.removeChild(board.feed.lastChild);
  }

  function tick(){
    board.people += Math.round(rnd(2, 9));
    board.answers += Math.round(rnd(5, 18));
    board.prizes += Math.random() < .55 ? 1 : 0;
    board.rate = Math.min(89.2, Math.max(84.6, board.rate + rnd(-0.12, 0.12)));
    for (var i = 0; i < board.vals.length; i++){
      board.vals[i] += Math.round(rnd(0, 6));
    }
    paintKpis();
    paintBars();
    if (Math.random() < .75) pushFeed();
  }

  function startBoard(){
    if (board.paused || !board.visible) return;
    clearInterval(board.timer);
    board.timer = setInterval(tick, 2200);
  }

  function stopBoard(){ clearInterval(board.timer); board.timer = null; }

  function countUp(){
    var targets = { people: board.people, answers: board.answers, prizes: board.prizes };
    board.people = 0; board.answers = 0; board.prizes = 0; board.rate = 80;
    var t0 = performance.now(), dur = reduce ? 0 : 1400;
    function step(now){
      var p = dur ? Math.min(1, (now - t0) / dur) : 1;
      var e = 1 - Math.pow(1 - p, 3);
      board.people = Math.round(targets.people * e);
      board.answers = Math.round(targets.answers * e);
      board.prizes = Math.round(targets.prizes * e);
      board.rate = 80 + (86.4 - 80) * e;
      paintKpis();
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function initBoard(){
    if (!buildBoard()) return;
    paintBars();
    if (reduce){
      paintKpis();
    } else {
      countUp();
    }
    pushFeed(); pushFeed(); pushFeed(); pushFeed(); pushFeed();
    board.clock = setInterval(function(){ $("boardClock").textContent = nowTime(); }, 1000);
    $("boardClock").textContent = nowTime();

    if ("IntersectionObserver" in window){
      var io = new IntersectionObserver(function(entries){
        entries.forEach(function(en){
          board.visible = en.isIntersecting;
          if (en.isIntersecting){ if (!board.started){ board.started = true; } startBoard(); }
          else stopBoard();
        });
      }, {threshold: .15});
      io.observe($("boardPanel"));
    } else {
      board.visible = true; startBoard();
    }

    $("boardToggle").addEventListener("click", function(){
      board.paused = !board.paused;
      this.textContent = board.paused ? "继续演示" : "暂停演示";
      if (board.paused) stopBoard(); else startBoard();
    });
  }

  initBoard();
})();

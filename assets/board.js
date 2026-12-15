/* 知识竞答 · 现场大屏（只读）
   数据全部来自本场次的 scores / draws 与 config，不做随机跳数、不做演示数据。
   轮询 6 秒一次，符合 PRD「5–10 秒刷新」。 */
(function () {
  "use strict";

  var REFRESH_MS = 6000;
  var store = window.QuizStore;
  var timer = null;
  var lastOk = Date.now();
  var cfg = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function hhmmss(d) {
    d = d || new Date();
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }
  /* 时间显示：今天只给 HH:MM，跨天补日期 */
  function shortTime(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    if (isNaN(d.getTime())) return "";
    var now = new Date();
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    return sameDay ? pad(d.getHours()) + ":" + pad(d.getMinutes()) : (d.getMonth() + 1) + "/" + d.getDate() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  /* 榜单里不出现姓名全称：姓 + *，手机号中间打码 */
  function maskName(s) {
    s = String(s == null ? "" : s).trim();
    if (!s) return "";
    if (s.length <= 1) return s;
    return s.slice(0, 1) + "*".repeat(Math.min(2, s.length - 1));
  }
  function maskPhone(s) {
    s = String(s == null ? "" : s).trim();
    if (!s) return "";
    if (/^\d{11}$/.test(s)) return s.slice(0, 3) + "****" + s.slice(7);
    return s.length <= 4 ? "****" : s.slice(0, 2) + "****" + s.slice(-2);
  }
  function who(r) {
    if (r.name) return maskName(r.name);
    if (r.unit) return String(r.unit).slice(0, 8);
    if (r.phone) return maskPhone(r.phone);
    return "匿名参与者";
  }

  function setLive(state, text) {
    var el = $("boardLive");
    el.className = "brd-live" + (state === "on" ? " is-on" : state === "off" ? " is-off" : "");
    el.innerHTML = "<i></i>" + esc(text);
  }

  /* ---------- 指标 ---------- */
  function metrics(scores, draws) {
    var valid = scores.filter(function (r) { return r && typeof r.score !== "undefined"; });
    var n = valid.length;
    var sum = 0, best = 0;
    valid.forEach(function (r) {
      var s = Number(r.score) || 0;
      sum += s;
      if (s > best) best = s;
    });
    var avg = n ? Math.round(sum / n) : 0;
    var th = (cfg && cfg.rules && typeof cfg.rules.drawThreshold === "number") ? cfg.rules.drawThreshold : 80;
    var pass = valid.filter(function (r) { return (Number(r.score) || 0) >= th; }).length;
    var drawN = (draws || []).filter(function (d) { return d && d.prizeId; }).length;
    return { n: n, avg: avg, best: best, pass: pass, drawN: drawN, valid: valid, th: th };
  }

  function paintKpis(m) {
    $("kPeople").textContent = m.n;
    $("kAvg").textContent = m.avg;
    $("kBest").textContent = m.best;
    $("kPass").textContent = m.pass;
    $("kDraw").textContent = m.drawN;
    $("rankSub").textContent = "按得分与用时排序 · 门槛 " + m.th + " 分";
  }

  /* ---------- 排行榜 ---------- */
  function paintRank(valid) {
    var rows = valid.slice().sort(function (a, b) {
      var ds = (Number(b.score) || 0) - (Number(a.score) || 0);
      if (ds) return ds;
      var du = (Number(a.usedSec || a.used) || 0) - (Number(b.usedSec || b.used) || 0);
      if (du) return du;
      return (a.ts || 0) - (b.ts || 0);
    }).slice(0, 10);
    var box = $("rankList"), empty = $("rankEmpty");
    empty.hidden = rows.length > 0;
    box.innerHTML = rows.map(function (r, i) {
      return '<li><span><span class="brd-n">' + pad(i + 1) + '</span> ' + esc(who(r)) +
        ' <span class="brd-dim">' + esc(shortTime(r.ts)) + "</span></span>" +
        '<span class="brd-sc">' + (Number(r.score) || 0) + " 分" +
        '<span class="brd-dim"> · ' + (Number(r.usedSec || r.used) || 0) + "s</span></span></li>";
    }).join("");
  }

  /* ---------- 最新交卷 ---------- */
  function paintFeed(valid) {
    var rows = valid.slice().sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); }).slice(0, 8);
    var box = $("feedList"), empty = $("feedEmpty");
    empty.hidden = rows.length > 0;
    box.innerHTML = rows.map(function (r) {
      return '<li><span>' + esc(who(r)) + ' <span class="brd-dim">' + esc(shortTime(r.ts)) + "</span></span>" +
        '<span class="brd-sc">' + (Number(r.score) || 0) + " 分</span></li>";
    }).join("");
  }

  /* ---------- 逐题正确率 ---------- */
  function paintQstat(valid) {
    var qs = (cfg && cfg.questions) || [];
    var box = $("qStatList"), empty = $("qStatEmpty");
    if (!qs.length) { box.innerHTML = ""; empty.hidden = false; $("qstatSub").textContent = "题库尚未配置"; return; }
    var stats = qs.map(function (q, idx) {
      var right = 0, total = 0;
      valid.forEach(function (r) {
        var flags = r.right;
        if (Array.isArray(flags) && flags.length > idx) {
          total++;
          if (Number(flags[idx]) === 1) right++;
        }
      });
      return { label: "第 " + (idx + 1) + " 题", right: right, total: total,
        pct: total ? Math.round(right / total * 100) : 0 };
    });
    empty.hidden = valid.length > 0;
    $("qstatSub").textContent = "按题号顺序 · 共 " + qs.length + " 题";
    box.innerHTML = stats.map(function (s) {
      return '<li><span class="brd-n">' + esc(s.label) + '</span>' +
        '<span class="brd-bar"><i style="width:' + s.pct + '%"></i></span>' +
        '<span class="brd-sc">' + s.pct + '%<span class="brd-dim"> ' + s.right + "/" + s.total + "</span></span></li>";
    }).join("");
  }

  /* ---------- 奖品余量 ---------- */
  function paintPrizes(draws) {
    var prizes = (cfg && cfg.prizes) || [];
    var box = $("prizeList"), empty = $("prizeEmpty");
    if (!prizes.length) { box.innerHTML = ""; empty.hidden = false; return; }
    empty.hidden = true;
    var used = {};
    (draws || []).forEach(function (d) { if (d && d.prizeId) used[d.prizeId] = (used[d.prizeId] || 0) + 1; });
    box.innerHTML = prizes.map(function (p) {
      var stock = Number(p.stock) || 0;
      var left = Math.max(0, stock - (used[p.id] || 0));
      return '<li><span>' + esc(p.name || p.prize || "奖项") + ' <span class="brd-dim">' + esc(p.prize || "") + "</span></span>" +
        '<span class="brd-left">余 ' + left + "</span>" +
        '<span class="brd-dim">/ ' + stock + "</span></li>";
    }).join("");
  }

  /* ---------- 拉一次数据 ---------- */
  function refresh() {
    return store.getConfig().then(function (c) {
      cfg = c;
      $("boardTitle").textContent = (c && c.title) || "知识竞答";
      return Promise.all([store.list("scores"), store.list("draws")]);
    }).then(function (res) {
      var scores = normalize(res[0] || []);
      var draws = res[1] || [];
      var m = metrics(scores, draws);
      paintKpis(m);
      paintRank(m.valid);
      paintFeed(m.valid);
      paintQstat(m.valid);
      paintPrizes(draws);
      lastOk = Date.now();
      setLive("on", store.isRemote ? (store.isRemote() ? "实时连接" : "离线数据") : "实时连接");
      $("boardMeta").textContent = "更新于 " + hhmmss(new Date(lastOk)) + " · 本场次 " + (store.session ? store.session() : "");
      $("boardFoot").textContent = "数据每 " + (REFRESH_MS / 1000) + " 秒刷新一次，全部来自本场次真实交卷与抽奖记录";
    }).catch(function () {
      setLive("off", "连接中断，正在重试");
      $("boardMeta").textContent = "连接中断，正在重试…";
      throw new Error("refresh failed");
    });
  }

  /* 服务端返回的两条路径形状统一：remote 走 {id,created_at,data}，local 直接是 data */
  function normalize(rows) {
    if (!Array.isArray(rows)) return [];
    return rows.map(function (row) {
      var d = (row && row.data && typeof row.data === "object") ? row.data : row;
      if (!d) return null;
      if (!d.ts && row.created_at) d.ts = Date.parse(row.created_at) || 0;
      if (!d.usedSec && d.used) d.usedSec = d.used;
      return d;
    }).filter(Boolean);
  }

  function tick() {
    var d = new Date();
    $("boardClock").textContent = hhmmss(d);
  }

  function loop() {
    refresh().catch(function () {}).then(function () {
      // 断线时缩短重试间隔，恢复后回到正常节奏
      var gap = (Date.now() - lastOk > REFRESH_MS * 2) ? 3000 : REFRESH_MS;
      timer = setTimeout(loop, gap);
    });
  }

  /* ---------- 交互 ---------- */
  function toggleFull() {
    var el = document.documentElement;
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) el.requestFullscreen().catch(function () {});
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "f" || e.key === "F") { e.preventDefault(); toggleFull(); }
  });
  $("btnFull").addEventListener("click", toggleFull);
  document.addEventListener("fullscreenchange", function () {
    $("btnFull").textContent = document.fullscreenElement ? "退出全屏" : "全屏";
  });

  /* ---------- 启动 ---------- */
  if (!store) {
    setLive("off", "数据层未加载");
  } else {
    tick();
    setInterval(tick, 1000);
    loop();
  }
})();

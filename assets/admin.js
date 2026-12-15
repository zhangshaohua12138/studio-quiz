/* 知识竞答 · 活动后台（admin.html）
 * 三段：口令门 → 配置编辑 → 数据看板。
 * 口令只保存在本设备，只作为请求头 X-Studio-Key 发送；有没有权限以服务端 401/403 为准。
 */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var store = window.QuizStore;
  var V = window.QuizValidate;
  var LETTERS = "ABCDEFGH";
  var KEY_LS = "studio-quiz-admin-key";
  var LOCK_LS = "studio-quiz-admin-lock";
  var LOCK_MAX = 8;
  var LOCK_MS = 5 * 60 * 1000;
  var REFRESH_MS = 8000;

  var cfg = null;        // 当前编辑中的配置
  var dirty = false;
  var timer = null;
  var keyOk = false;
  var modalResolve = null;

  /* ---------- 小工具 ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function fmtTime(ts) {
    var d = new Date(ts);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function maskPhone(p) {
    var s = String(p || "").replace(/\s+/g, "");
    return s.length >= 7 ? s.slice(0, 3) + "****" + s.slice(-4) : s;
  }
  function maskName(n) {
    var s = String(n || "").trim();
    if (!s) return "未填";
    return s.length <= 1 ? s : s.charAt(0) + "*".repeat(Math.min(2, s.length - 1));
  }
  function toast(msg, ok) {
    var el = $("adToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "adToast";
      el.className = "qz-toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = "qz-toast on" + (ok === false ? " bad" : "");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.className = "qz-toast"; }, 2600);
  }
  function ask(title, body, okText) {
    $("adModalTitle").textContent = title;
    $("adModalBody").textContent = body;
    $("adModalOk").textContent = okText || "确定";
    $("adModal").hidden = false;
    $("adModalOk").focus();
    return new Promise(function (resolve) { modalResolve = resolve; });
  }
  function closeModal(ok) {
    $("adModal").hidden = true;
    var fn = modalResolve; modalResolve = null;
    if (fn) fn(ok);
  }

  /* ---------- 口令：本地计数，8 次错锁 5 分钟 ---------- */
  function readLock() {
    try {
      var r = JSON.parse(localStorage.getItem(LOCK_LS) || "{}");
      return { fail: Number(r.fail) || 0, until: Number(r.until) || 0 };
    } catch (e) { return { fail: 0, until: 0 }; }
  }
  function writeLock(o) {
    try { localStorage.setItem(LOCK_LS, JSON.stringify(o)); } catch (e) {}
  }
  function lockLeft() {
    var l = readLock();
    return l.until > Date.now() ? l.until - Date.now() : 0;
  }
  function paintLock() {
    var left = lockLeft();
    var btn = $("btnKey");
    var line = $("keyLock");
    if (left > 0) {
      var mm = Math.ceil(left / 1000);
      btn.disabled = true;
      line.hidden = false;
      line.textContent = "口令连续输错 " + LOCK_MAX + " 次，本机已锁定，请 " + mm + " 秒后再试（" +
        Math.floor(mm / 60) + " 分 " + (mm % 60) + " 秒）。";
    } else {
      btn.disabled = false;
      line.hidden = true;
      line.textContent = "";
    }
  }
  function getKey() {
    try { return localStorage.getItem(KEY_LS) || ""; } catch (e) { return ""; }
  }
  function setKey(k) {
    try { if (k) localStorage.setItem(KEY_LS, k); else localStorage.removeItem(KEY_LS); } catch (e) {}
  }

  /* 带口令的请求：以服务端 401/403 为准 */
  function api(method, path, body) {
    var url = (store.api || (window.STUDIO_API || "https://studio.jevious.top/api")) + "/quiz" + path;
    var headers = { "content-type": "application/json" };
    var k = getKey();
    if (k) headers["X-Studio-Key"] = k;
    return fetch(url, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
        if (res.status === 401 || res.status === 403) {
          var err = new Error("口令不对或没有权限（HTTP " + res.status + "）");
          err.status = res.status;
          throw err;
        }
        if (!res.ok) {
          var err2 = new Error((data && data.error) || ("请求失败（HTTP " + res.status + "）"));
          err2.status = res.status;
          throw err2;
        }
        return data;
      });
    });
  }

  /* 用一次写请求验口令：读请求匿名也通，验不出口令对不对。
     写入的值就是当前服务器上的同一份配置（原样读回再写回），因此验口令不会改坏配置。 */
  function verifyKey() {
    var k = $("keyInput").value.trim();
    if (!k) { setKeyStatus("请先输入口令", false); return; }
    if (lockLeft() > 0) { paintLock(); return; }
    setKeyStatus("正在验证…", null);
    $("btnKey").disabled = true;

    var sess = currentSession();
    var url = (store.api || (window.STUDIO_API || "https://studio.jevious.top/api")) + "/quiz/state?key=config&session=" +
      encodeURIComponent(sess);
    fetch(url, { headers: { "X-Studio-Key": k } })
      .then(function (res) { return res.json().catch(function () { return {}; }); })
      .then(function (body) {
        var value = body && body.value !== undefined ? body.value : null;
        return fetch(url, {
          method: "PUT",
          headers: { "content-type": "application/json", "X-Studio-Key": k },
          body: JSON.stringify({ key: "config", value: value, session: sess })
        });
      })
      .then(function (res) {
        $("btnKey").disabled = false;
        if (res.status === 401 || res.status === 403) {
          handleAuthError({ status: res.status });
          return;
        }
        if (!res.ok) { setKeyStatus("验证失败（HTTP " + res.status + "）", false); return; }
        keyOk = true;
        setKey(k);
        var o = readLock(); o.fail = 0; o.until = 0; writeLock(o);
        paintLock();
        paintKeyTags();
        setKeyStatus("口令正确，已进入。配置改动点「保存并生效」提交，答题端立即按新配置。", true);
        loadConfig(false);
      })
      .catch(function (err) {
        $("btnKey").disabled = false;
        setKeyStatus("网络不通，无法验证口令：" + err.message, false);
      });
  }

  /* ---------- 配置模型 ---------- */
  function currentSession() { return store.sessionId ? store.sessionId() : store.session(); }

  function blankCfg() {
    return {
      title: "知识竞答",
      desc: "",
      questions: [],
      rules: { drawThreshold: 80, timer: "on", limitSec: 15, allowRetry: false, needPhone: false, needUnit: false, startAt: 0, endAt: 0 },
      prizes: []
    };
  }

  function normalizeCfg(raw) {
    var base = blankCfg();
    if (!raw || typeof raw !== "object") return base;
    var out = {
      title: String(raw.title || base.title).trim() || base.title,
      desc: String(raw.desc || "").trim(),
      questions: [],
      rules: Object.assign({}, base.rules, raw.rules || {}),
      prizes: []
    };
    if (Array.isArray(raw.questions)) {
      out.questions = raw.questions.map(function (q, i) {
        try { return V.normalizeQuestion(q, i); }
        catch (e) { return null; }
      }).filter(Boolean);
    }
    if (Array.isArray(raw.prizes)) {
      out.prizes = raw.prizes.map(function (p, i) {
        return {
          id: String(p.id || ("p" + (i + 1))),
          name: String(p.name || "").trim(),
          prize: String(p.prize || "").trim(),
          stock: Math.max(0, parseInt(p.stock, 10) || 0),
          weight: Math.max(0.01, Number(p.weight) || 1),
          redeem: String(p.redeem || "")
        };
      });
    }
    return out;
  }

  /* ---------- 表单 → 模型 ---------- */
  function readQuestionRow(row, i) {
    var type = row.querySelector("[data-f=type]").value;
    var q = row.querySelector("[data-f=q]").value.trim();
    var explain = row.querySelector("[data-f=explain]").value.trim();
    var options = [];
    var answer = [];
    if (type === "judge") {
      options = ["正确", "错误"];
      var sel = row.querySelector("[data-f=judge]");
      if (sel && sel.value !== "") answer = [parseInt(sel.value, 10)];
    } else {
      var opts = row.querySelectorAll("[data-f=opt]");
      for (var k = 0; k < opts.length; k++) {
        var v = opts[k].value.trim();
        if (v) options.push(v);
      }
      /* 选项被清空时下标会错位：按「非空选项」重建映射 */
      var orig = [];
      for (var m = 0; m < opts.length; m++) orig.push(opts[m].value.trim() ? m : -1);
      var picks = row.querySelectorAll("[data-f=ans]:checked");
      for (var n = 0; n < picks.length; n++) {
        var oi = parseInt(picks[n].getAttribute("data-idx"), 10);
        var pos = orig.indexOf(oi);
        if (pos >= 0) answer.push(pos);
      }
    }
    return {
      id: row.getAttribute("data-id") || ("q" + (i + 1)),
      type: type,
      q: q,
      options: options,
      answer: answer,
      explain: explain
    };
  }

  function collectFromForm() {
    var rows = $("qEditor").querySelectorAll(".ad-q");
    var qs = [];
    for (var i = 0; i < rows.length; i++) qs.push(readQuestionRow(rows[i], i));
    var ps = [];
    var prows = $("prizeEditor").querySelectorAll(".ad-prize");
    for (var j = 0; j < prows.length; j++) {
      var pr = prows[j];
      ps.push({
        id: pr.getAttribute("data-id") || ("p" + (j + 1)),
        name: pr.querySelector("[data-p=name]").value.trim(),
        prize: pr.querySelector("[data-p=prize]").value.trim(),
        stock: parseInt(pr.querySelector("[data-p=stock]").value, 10),
        weight: Number(pr.querySelector("[data-p=weight]").value),
        redeem: pr.querySelector("[data-p=redeem]").value.trim()
      });
    }
    var rules = {
      drawThreshold: parseInt($("cfgThreshold").value, 10),
      timer: $("cfgTimer").value === "on" ? "on" : "off",
      limitSec: parseInt($("cfgLimit").value, 10),
      allowRetry: !!(cfg && cfg.rules && cfg.rules.allowRetry),
      needPhone: !!(cfg && cfg.rules && cfg.rules.needPhone),
      needUnit: !!(cfg && cfg.rules && cfg.rules.needUnit),
      startAt: $("cfgStart").value ? new Date($("cfgStart").value).getTime() : 0,
      endAt: $("cfgEnd").value ? new Date($("cfgEnd").value).getTime() : 0
    };
    cfg.questions = qs;
    cfg.prizes = ps;
    cfg.rules = rules;
    cfg.title = $("cfgTitle").value.trim();
    cfg.desc = $("cfgDesc").value.trim();
    return cfg;
  }

  /* ---------- 表单渲染 ---------- */
  function toLocalInput(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function fillTopFields() {
    $("cfgTitle").value = cfg.title || "";
    $("cfgDesc").value = cfg.desc || "";
    $("cfgTimer").value = cfg.rules.timer === "on" ? "on" : "off";
    $("cfgLimit").value = cfg.rules.limitSec;
    $("cfgLimit").disabled = cfg.rules.timer !== "on";
    $("cfgThreshold").value = cfg.rules.drawThreshold;
    $("cfgStart").value = toLocalInput(cfg.rules.startAt);
    $("cfgEnd").value = toLocalInput(cfg.rules.endAt);
  }

  function renderQuestionRow(q, i) {
    var type = q.type || "single";
    var wrap = document.createElement("div");
    wrap.className = "ad-q";
    wrap.setAttribute("data-id", q.id || ("q" + (i + 1)));

    var head = document.createElement("div");
    head.className = "ad-q-h";
    head.innerHTML = '<b class="ad-q-no">第 ' + (i + 1) + " 题</b>";
    var sel = document.createElement("select");
    sel.setAttribute("data-f", "type");
    sel.setAttribute("aria-label", "题型");
    ["single:单选", "multi:多选", "judge:判断"].forEach(function (pair) {
      var p = pair.split(":");
      var o = document.createElement("option");
      o.value = p[0]; o.textContent = p[1];
      if (p[0] === type) o.selected = true;
      sel.appendChild(o);
    });
    head.appendChild(sel);
    var del = document.createElement("button");
    del.type = "button"; del.className = "btn ghost sm ad-del"; del.textContent = "删除本题";
    head.appendChild(del);
    wrap.appendChild(head);

    // 题干
    var fq = document.createElement("label");
    fq.className = "ad-lab"; fq.textContent = "题干";
    var tq = document.createElement("textarea");
    tq.setAttribute("data-f", "q"); tq.rows = 2; tq.value = q.q || ""; tq.placeholder = "题目内容";
    wrap.appendChild(fq); wrap.appendChild(tq);

    wrap.appendChild(buildOptionsArea(q));

    var fe = document.createElement("label");
    fe.className = "ad-lab"; fe.textContent = "解析（选填）";
    var te = document.createElement("textarea");
    te.setAttribute("data-f", "explain"); te.rows = 2; te.value = q.explain || ""; te.placeholder = "答完给答题人看的解释";
    wrap.appendChild(fe); wrap.appendChild(te);

    del.addEventListener("click", function () {
      wrap.remove(); renumber(); markDirty();
    });
    sel.addEventListener("change", function () {
      var cur = readQuestionRow(wrap, i);
      cur.type = sel.value;
      if (sel.value === "judge" && (!cur.answer.length || cur.answer.some(function (x) { return x > 1; })) ) cur.answer = [];
      var old = wrap.querySelector(".ad-opt-area");
      var area = buildOptionsArea(cur);
      wrap.replaceChild(area, old);
      markDirty();
    });
    wrap.addEventListener("input", function () { markDirty(); });
    wrap.addEventListener("change", function () { markDirty(); });
    return wrap;
  }

  function buildOptionsArea(q) {
    var area = document.createElement("div");
    area.className = "ad-opt-area";
    if (q.type === "judge") {
      var lab = document.createElement("label");
      lab.className = "ad-lab"; lab.textContent = "正确答案（判断题选项固定为「正确 / 错误」）";
      var sel = document.createElement("select");
      sel.setAttribute("data-f", "judge");
      [["", "请选择"], ["0", "正确"], ["1", "错误"]].forEach(function (pair) {
        var o = document.createElement("option");
        o.value = pair[0]; o.textContent = pair[1];
        if (q.answer && q.answer.length === 1 && String(q.answer[0]) === pair[0]) o.selected = true;
        sel.appendChild(o);
      });
      area.appendChild(lab); area.appendChild(sel);
      return area;
    }

    var hint = document.createElement("p");
    hint.className = "ad-lab";
    hint.textContent = q.type === "multi" ? "选项（勾选正确答案，至少 2 个）" : "选项（勾选唯一的正确答案）";
    area.appendChild(hint);

    var list = document.createElement("div");
    list.className = "ad-opts";
    var opts = (q.options || []).slice(0, 8);
    while (opts.length < 2) opts.push("");
    opts.forEach(function (text, idx) {
      list.appendChild(buildOptionRow(q, text, idx));
    });
    area.appendChild(list);

    var add = document.createElement("button");
    add.type = "button"; add.className = "btn ghost sm"; add.textContent = "+ 加一个选项";
    add.addEventListener("click", function () {
      var n = list.children.length;
      if (n >= 8) { toast("最多 8 个选项", false); return; }
      list.appendChild(buildOptionRow(q, "", n));
      markDirty();
    });
    area.appendChild(add);

    if (q.type === "multi" || q.type === "single") {
      var note = document.createElement("p");
      note.className = "ad-tiny";
      note.textContent = "清空选项会按剩余选项重排下标，答案勾选会自动跟着对齐。";
      area.appendChild(note);
    }
    return area;
  }

  function buildOptionRow(q, text, idx) {
    var row = document.createElement("div");
    row.className = "ad-opt";
    var cb = document.createElement("input");
    cb.type = q.type === "multi" ? "checkbox" : "radio";
    cb.name = "ans-" + (q.id || "x") + "-" + Math.random().toString(36).slice(2, 6);
    cb.setAttribute("data-f", "ans");
    cb.setAttribute("data-idx", String(idx));
    cb.checked = !!(q.answer && q.answer.indexOf(idx) >= 0);
    cb.setAttribute("aria-label", (q.type === "multi" ? "正确答案" : "正确答案") + " " + LETTERS.charAt(idx));
    var k = document.createElement("span");
    k.className = "k"; k.textContent = LETTERS.charAt(idx);
    var inp = document.createElement("input");
    inp.type = "text";
    inp.setAttribute("data-f", "opt");
    inp.value = text;
    inp.placeholder = "选项内容";
    inp.setAttribute("aria-label", "选项 " + LETTERS.charAt(idx));
    row.appendChild(cb); row.appendChild(k); row.appendChild(inp);
    return row;
  }

  function renderPrizes() {
    var box = $("prizeEditor");
    box.innerHTML = "";
    (cfg.prizes || []).forEach(function (p, i) { box.appendChild(prizeRow(p, i)); });
    if (!cfg.prizes.length) {
      var e = document.createElement("div");
      e.className = "qz-empty";
      e.textContent = "还没有奖品。没有奖品时答题端达标也不会出现抽奖按钮。";
      box.appendChild(e);
    }
  }

  function prizeRow(p, i) {
    var row = document.createElement("div");
    row.className = "ad-prize";
    row.setAttribute("data-id", p.id || ("p" + (i + 1)));
    row.innerHTML =
      '<div class="field"><label>奖项名</label><input type="text" data-p="name" value="' + esc(p.name || "") + '" placeholder="一等奖"></div>' +
      '<div class="field"><label>奖品</label><input type="text" data-p="prize" value="' + esc(p.prize || "") + '" placeholder="保温杯"></div>' +
      '<div class="field"><label>余量</label><input type="number" data-p="stock" min="0" step="1" value="' + (p.stock == null ? 0 : p.stock) + '"></div>' +
      '<div class="field"><label>权重</label><input type="number" data-p="weight" min="0.01" step="0.5" value="' + (p.weight == null ? 1 : p.weight) + '"></div>' +
      '<div class="field"><label>兑换说明</label><input type="text" data-p="redeem" value="' + esc(p.redeem || "") + '" placeholder="现场签到处领取"></div>' +
      '<button type="button" class="btn ghost sm ad-del">删除</button>';
    row.querySelector(".ad-del").addEventListener("click", function () {
      row.remove(); renderPrizes(); markDirty();
    });
    row.addEventListener("input", markDirty);
    return row;
  }

  function renumber() {
    var rows = $("qEditor").querySelectorAll(".ad-q");
    for (var i = 0; i < rows.length; i++) {
      var no = rows[i].querySelector(".ad-q-no");
      if (no) no.textContent = "第 " + (i + 1) + " 题";
    }
  }

  function renderEditor() {
    fillTopFields();
    var box = $("qEditor");
    box.innerHTML = "";
    (cfg.questions || []).forEach(function (q, i) { box.appendChild(renderQuestionRow(q, i)); });
    if (!cfg.questions.length) {
      var e = document.createElement("div");
      e.className = "qz-empty";
      e.textContent = "还没有题目。点下面的「+ 加一道题」或「套用示例题库」。";
      box.appendChild(e);
    }
    renderPrizes();
    $("cfgJson").value = JSON.stringify(cfg.questions || [], null, 2);
  }

  function markDirty() {
    dirty = true;
    setSaveStatus("有改动还没保存，点「保存并生效」提交", null);
  }

  function setSaveStatus(msg, ok) {
    var el = $("saveStatus");
    el.textContent = msg || "";
    el.className = "qz-status" + (msg ? (ok === true ? " ok" : ok === false ? " bad" : "") : "");
  }
  function setKeyStatus(msg, ok) {
    var el = $("keyStatus");
    el.textContent = msg || "";
    el.className = "qz-status" + (msg ? (ok === true ? " ok" : ok === false ? " bad" : "") : "");
  }

  /* ---------- 保存 ---------- */
  function save() {
    collectFromForm();
    var errs = V.validateConfig(toStored());
    if (errs.length) {
      setSaveStatus("校验不通过：" + errs[0] + (errs.length > 1 ? "（共 " + errs.length + " 条）" : ""), false);
      return;
    }
    setSaveStatus("正在保存…", null);
    $("btnSave").disabled = true;
    var payload = toStored();
    /* 本地模式（?store=local，或云端降级）不发网络请求：直接写本机，用 store.setConfig 统一入口；
       remote 模式仍走带 X-Studio-Key 的 PUT，权限以服务端 401/403 为准。 */
    var write = (store.isRemote && store.isRemote())
      ? api("PUT", "/state", { key: "config", value: payload, session: currentSession() })
      : store.setConfig(payload);
    write.then(function () {
      dirty = false;
      $("btnSave").disabled = false;
      setSaveStatus("已生效：" + payload.questions.length + " 题 / " + payload.prizes.length + " 个奖项 / 门槛 " +
        payload.rules.drawThreshold + " 分。答题端刷新后即按新配置。", true);
      var o = readLock(); o.fail = 0; o.until = 0; writeLock(o);
      keyOk = true;
      paintKeyTags();
      showLaunch();
      toast("保存成功，配置已生效", true);
    }).catch(function (err) {
      $("btnSave").disabled = false;
      handleAuthError(err);
      setSaveStatus("保存失败：" + err.message, false);
    });
  }

  /* 存储形态：判断题补固定选项、题目下标清理、规则数值收敛 */
  function toStored() {
    return {
      title: cfg.title,
      desc: cfg.desc,
      questions: cfg.questions.map(function (q, i) {
        var out = V.normalizeQuestion(q, i);
        return out;
      }),
      rules: {
        drawThreshold: Number(cfg.rules.drawThreshold),
        timer: cfg.rules.timer,
        limitSec: Number(cfg.rules.limitSec),
        allowRetry: !!cfg.rules.allowRetry,
        needPhone: !!cfg.rules.needPhone,
        needUnit: !!cfg.rules.needUnit,
        startAt: Number(cfg.rules.startAt) || 0,
        endAt: Number(cfg.rules.endAt) || 0
      },
      prizes: cfg.prizes.map(function (p, i) {
        return {
          id: p.id || ("p" + (i + 1)),
          name: p.name,
          prize: p.prize,
          stock: Number(p.stock),
          weight: Number(p.weight),
          redeem: p.redeem || ""
        };
      })
    };
  }

  function handleAuthError(err) {
    if (err && (err.status === 401 || err.status === 403)) {
      keyOk = false;
      var o = readLock();
      o.fail = (o.fail || 0) + 1;
      if (o.fail >= LOCK_MAX) { o.until = Date.now() + LOCK_MS; o.fail = 0; }
      writeLock(o);
      paintLock();
      paintKeyTags();
      if (o.until > Date.now()) {
        setKeyStatus("口令连续输错 " + LOCK_MAX + " 次，本机已锁定 5 分钟。", false);
      } else {
        setKeyStatus("口令不对或没有权限（服务端返回 " + err.status + "），还可以试 " + (LOCK_MAX - o.fail) + " 次。", false);
      }
    }
  }

  /* ---------- 加载 / 重载 ---------- */
  function loadConfig(showMsg) {
    return store.getConfig().then(function (raw) {
      if (raw && srcHasQuestions(raw)) {
        cfg = normalizeCfg(raw);
      } else {
        cfg = normalizeCfg(window.QUIZ_DEFAULT_CONFIG || blankCfg());
      }
      renderEditor();
      if (showMsg !== false) setSaveStatus("已从" + (store.isRemote() ? "服务器" : "本机") + "读取配置。", null);
      if (raw && srcHasQuestions(raw)) showLaunch();
    }).catch(function (err) {
      setSaveStatus("读取配置失败：" + err.message, false);
    });
  }
  function srcHasQuestions(raw) { return raw && Array.isArray(raw.questions) && raw.questions.length > 0; }

  function showLaunch() {
    var box = $("launchBox");
    var base = location.origin + location.pathname.replace(/admin\.html$/, "index.html");
    var url = base + "?session=" + encodeURIComponent(currentSession());
    $("launchUrl").textContent = url;
    $("btnOpenQuiz").href = "index.html?session=" + encodeURIComponent(currentSession());
    box.hidden = false;
  }

  /* ---------- 看板 ---------- */
  function fetchData() {
    return Promise.all([store.list("scores"), store.list("draws")]).then(function (res) {
      var scores = (Array.isArray(res[0]) ? res[0] : []).filter(function (r) {
        return r && typeof r === "object" && Number(r.total) > 0 && isFinite(Number(r.correct));
      });
      var draws = (Array.isArray(res[1]) ? res[1] : []).filter(function (r) { return r && r.deviceId; });
      renderDash(scores, draws);
    }).catch(function (err) {
      $("dashMeta").textContent = "刷新失败：" + err.message + "；仍在自动重试。";
    });
  }

  function renderDash(scores, draws) {
    var n = scores.length;
    var sum = 0, best = 0, pass = 0;
    var th = cfg && cfg.rules ? cfg.rules.drawThreshold : 80;
    scores.forEach(function (r) {
      var sc = Number(r.score);
      if (!isFinite(sc)) sc = Math.round(Number(r.correct) / Number(r.total) * 100);
      sum += sc;
      if (sc > best) best = sc;
      if (sc >= th) pass++;
    });
    $("kPeople").textContent = n;
    $("kAvg").textContent = n ? (sum / n).toFixed(1) : "—";
    $("kBest").textContent = n ? best : "—";
    $("kPass").textContent = n ? pass : "—";
    $("kDraw").textContent = draws.length;

    $("dashMeta").textContent = "最近刷新 " + fmtTime(Date.now()) + " · " + (store.isRemote() ? "云端" : "本机") +
      " · 每 " + (REFRESH_MS / 1000) + " 秒自动刷新；导出 CSV 为 UTF-8 BOM，手机号中间 4 位已打码。";

    renderRank(scores);
    renderQStat(scores, th);
    renderFeed(scores);
    renderDraws(draws);
  }

  function renderRank(scores) {
    var list = scores.slice().sort(function (a, b) {
      var sa = Number(a.score) || 0, sb = Number(b.score) || 0;
      if (sb !== sa) return sb - sa;
      return (Number(a.ts) || 0) - (Number(b.ts) || 0);
    });
    if (!list.length) { $("rankWrap").innerHTML = '<div class="qz-empty">还没有成绩。</div>'; return; }
    var rows = list.slice(0, 20).map(function (r, i) {
      return "<tr><td>" + (i + 1) + "</td><td>" + esc(fmtTime(Number(r.ts) || Number(r.createdAt) || 0)) +
        "</td><td>" + esc(r.unit ? maskUnit(r.unit) : "—") + "</td><td>" + esc(maskName(r.name)) +
        "</td><td>" + esc(r.phone ? maskPhone(r.phone) : "—") + "</td><td class='num'>" + (Number(r.score) || 0) +
        "</td><td>" + (Number(r.correct) || 0) + "/" + (Number(r.total) || 0) + "</td></tr>";
    }).join("");
    $("rankWrap").innerHTML = "<table class='qz-table'><thead><tr><th>名次</th><th>时间</th><th>单位</th><th>姓名</th><th>手机</th><th>得分</th><th>答对</th></tr></thead><tbody>" +
      rows + "</tbody></table>" + (list.length > 20 ? "<p class='ad-tiny'>共 " + list.length + " 人，只列前 20。</p>" : "");
  }

  function maskUnit(u) {
    var s = String(u || "").trim();
    return s.length <= 2 ? s : s.slice(0, 2) + "**";
  }

  function renderQStat(scores, th) {
    var qs = (cfg && cfg.questions) || [];
    if (!qs.length || !scores.length) { $("qStatWrap").innerHTML = '<div class="qz-empty">还没有成绩。</div>'; return; }
    var rows = qs.map(function (q, i) {
      var ok = 0, total = 0;
      scores.forEach(function (r) {
        var right = r.right;
        if (!Array.isArray(right)) return;
        if (right[i] !== 1 && right[i] !== 0) return;
        total++;
        if (right[i] === 1) ok++;
      });
      var rate = total ? Math.round(ok / total * 100) : 0;
      return '<div class="ad-qstat"><div class="t"><span>第 ' + (i + 1) + ' 题</span><b>' + rate + "%</b></div>" +
        '<div class="bar"><i style="width:' + rate + '%"></i></div>' +
        '<p>' + esc((q.q || "").slice(0, 28)) + ((q.q || "").length > 28 ? "…" : "") + "</p></div>";
    }).join("");
    $("qStatWrap").innerHTML = '<div class="ad-qstats">' + rows + "</div>" +
      '<p class="ad-tiny">按全部交卷记录里每题 right 标记算；换过题库后的旧记录不参与。</p>';
  }

  function renderFeed(scores) {
    var list = scores.slice().sort(function (a, b) {
      return (Number(b.ts) || Number(b.createdAt) || 0) - (Number(a.ts) || Number(a.createdAt) || 0);
    });
    if (!list.length) { $("feedWrap").innerHTML = '<div class="qz-empty">还没有交卷记录。</div>'; return; }
    var rows = list.slice(0, 15).map(function (r) {
      return "<tr><td>" + esc(fmtTime(Number(r.ts) || Number(r.createdAt) || 0)) + "</td><td class='num'>" +
        (Number(r.score) || 0) + "</td><td>" + (Number(r.correct) || 0) + "/" + (Number(r.total) || 0) +
        "</td><td>" + (Number(r.usedSec) || 0) + "s</td><td>" + esc(maskName(r.name)) + "</td><td>" +
        esc(r.phone ? maskPhone(r.phone) : "—") + "</td></tr>";
    }).join("");
    $("feedWrap").innerHTML = "<table class='qz-table'><thead><tr><th>时间</th><th>得分</th><th>答对</th><th>用时</th><th>姓名</th><th>手机</th></tr></thead><tbody>" +
      rows + "</tbody></table>";
  }

  function renderDraws(draws) {
    if (!draws.length) { $("drawWrap").innerHTML = '<div class="qz-empty">还没有人中奖。</div>'; return; }
    var list = draws.slice().sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
    var rows = list.slice(0, 30).map(function (d, i) {
      return "<tr><td>" + (i + 1) + "</td><td>" + esc(fmtTime(Number(d.ts) || 0)) + "</td><td>" +
        esc(d.name || "—") + "</td><td>" + esc(d.prize || "—") + "</td><td>" + (Number(d.score) || 0) +
        "</td><td>" + esc(d.deviceId ? String(d.deviceId).slice(0, 8) : "—") + "</td></tr>";
    }).join("");
    $("drawWrap").innerHTML = "<table class='qz-table'><thead><tr><th>#</th><th>时间</th><th>奖项</th><th>奖品</th><th>得分</th><th>设备</th></tr></thead><tbody>" +
      rows + "</tbody></table><p class='ad-tiny'>名单按抽奖时间倒序；同一设备只应出现一次，重复行说明本机曾清除过设备标识。</p>";
  }

  /* ---------- CSV 导出 ---------- */
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportCsv() {
    store.list("scores").then(function (rows) {
      var list = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && Number(r.total) > 0; });
      if (!list.length) { toast("还没有成绩可导出", false); return; }
      list.sort(function (a, b) {
        return (Number(b.score) || 0) - (Number(a.score) || 0) ||
          (Number(a.ts) || 0) - (Number(b.ts) || 0);
      });
      var head = ["序号", "交卷时间", "得分", "答对", "总题数", "用时(秒)", "姓名", "单位", "手机(已打码)", "设备标识前8位"];
      var lines = [head.map(csvCell).join(",")];
      list.forEach(function (r, i) {
        lines.push([
          i + 1,
          fmtTime(Number(r.ts) || Number(r.createdAt) || 0),
          Number(r.score) || 0,
          Number(r.correct) || 0,
          Number(r.total) || 0,
          Number(r.usedSec) || 0,
          r.name || "",
          r.unit || "",
          r.phone ? maskPhone(r.phone) : "",
          r.deviceId ? String(r.deviceId).slice(0, 8) : ""
        ].map(csvCell).join(","));
      });
      var text = "\uFEFF" + lines.join("\r\n");
      var d = new Date();
      var name = "quiz-scores-" + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + ".csv";
      var blob = new Blob([text], { type: "text/csv;charset=utf-8" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1200);
      toast("已导出 " + list.length + " 条成绩（手机号已打码）", true);
    }).catch(function (err) {
      toast("导出失败：" + err.message, false);
    });
  }

  /* ---------- 清空本场数据 ---------- */
  function clearAll() {
    ask("清空本场数据？", "会删除本场次的全部成绩与中奖记录（不可撤销）；活动配置保留。", "清空").then(function (ok) {
      if (!ok) return;
      var k = getKey();
      var headers = { "content-type": "application/json" };
      if (k) headers["X-Studio-Key"] = k;
      var base = (store.api || (window.STUDIO_API || "https://studio.jevious.top/api")) + "/quiz/items?session=" +
        encodeURIComponent(currentSession());
      Promise.all([
        fetch(base + "&collection=scores", { method: "DELETE", headers: headers }),
        fetch(base + "&collection=draws", { method: "DELETE", headers: headers })
      ]).then(function (res) {
        if (res.some(function (r) { return r.status === 401 || r.status === 403; })) {
          handleAuthError({ status: 401 });
          toast("口令不对或没有权限，未清空", false);
          return;
        }
        if (res.some(function (r) { return !r.ok; })) { toast("清空失败（HTTP " + res[0].status + "）", false); return; }
        toast("本场成绩与中奖记录已清空", true);
        fetchData();
      }).catch(function (err) {
        toast("清空失败：" + err.message, false);
      });
    });
  }

  /* ---------- 事件 ---------- */
  function bind() {
    $("btnKey").addEventListener("click", verifyKey);
    $("btnForget").addEventListener("click", function () {
      setKey(""); keyOk = false; $("keyInput").value = "";
      setKeyStatus("已忘掉本设备保存的口令", true); paintKeyTags();
    });
    $("keyInput").addEventListener("keydown", function (e) { if (e.key === "Enter") verifyKey(); });

    $("btnSave").addEventListener("click", save);
    $("btnLoad").addEventListener("click", function () {
      if (dirty) {
        ask("放弃未保存的改动？", "从服务器重载会覆盖当前表单里的修改。", "重载").then(function (ok) {
          if (ok) { dirty = false; loadConfig(); }
        });
      } else loadConfig();
    });

    ["cfgTitle", "cfgDesc", "cfgThreshold", "cfgLimit"].forEach(function (id) {
      $(id).addEventListener("input", markDirty);
    });
    $("cfgTimer").addEventListener("change", function () {
      $("cfgLimit").disabled = this.value !== "on"; markDirty();
    });
    ["cfgStart", "cfgEnd"].forEach(function (id) { $(id).addEventListener("change", markDirty); });

    $("btnAddQ").addEventListener("click", function () {
      collectFromForm();
      var id = "q" + Date.now().toString(36);
      cfg.questions.push({ id: id, type: "single", q: "", options: ["", ""], answer: [], explain: "" });
      renderEditor();
      markDirty();
      var rows = $("qEditor").querySelectorAll(".ad-q");
      var last = rows[rows.length - 1];
      if (last) { var ta = last.querySelector("[data-f=q]"); if (ta) ta.focus(); }
    });
    $("btnAddPrize").addEventListener("click", function () {
      collectFromForm();
      cfg.prizes.push({ id: "p" + Date.now().toString(36), name: "", prize: "", stock: 1, weight: 1, redeem: "" });
      renderPrizes();
      markDirty();
    });

    $("btnJson").addEventListener("click", function () {
      var wrap = $("jsonWrap");
      wrap.hidden = !wrap.hidden;
      if (!wrap.hidden) { collectFromForm(); $("cfgJson").value = JSON.stringify(cfg.questions, null, 2); }
    });
    $("btnJsonSync").addEventListener("click", function () {
      collectFromForm();
      $("cfgJson").value = JSON.stringify(cfg.questions, null, 2);
      setJsonStatus("已从表单导出 " + cfg.questions.length + " 题", true);
    });
    $("btnJsonApply").addEventListener("click", function () {
      var text = $("cfgJson").value.trim();
      if (!text) { setJsonStatus("JSON 是空的", false); return; }
      var data;
      try { data = JSON.parse(text); } catch (e) { setJsonStatus("JSON 解析失败：" + e.message, false); return; }
      var arr = Array.isArray(data) ? data : (data && Array.isArray(data.questions) ? data.questions : null);
      if (!arr) { setJsonStatus("需要题目数组，或 { questions: [...] }", false); return; }
      var errs = V.validateConfig({ title: cfg.title || "x", questions: arr });
      if (errs.length) { setJsonStatus("校验不通过：" + errs.join("；"), false); return; }
      cfg.questions = arr.map(function (q, i) { return V.normalizeQuestion(q, i); });
      renderEditor();
      markDirty();
      setJsonStatus("校验通过，已回填 " + cfg.questions.length + " 题到表单", true);
    });
    $("btnTemplate").addEventListener("click", function () {
      var tpl = window.QUIZ_DEFAULT_CONFIG;
      if (!tpl) { toast("没有内置示例", false); return; }
      ask("套用示例题库？", "会覆盖当前的标题、说明、题目、规则和奖品。", "套用").then(function (ok) {
        if (!ok) return;
        cfg = normalizeCfg(JSON.parse(JSON.stringify(tpl)));
        renderEditor();
        markDirty();
        setSaveStatus("已套用示例配置，记得点「保存并生效」", null);
      });
    });

    $("btnRefresh").addEventListener("click", fetchData);
    $("btnCsv").addEventListener("click", exportCsv);
    $("btnClear").addEventListener("click", clearAll);
    $("btnCopyUrl").addEventListener("click", function () {
      var t = $("launchUrl").textContent;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(t).then(function () { toast("活动链接已复制", true); })
          .catch(function () { toast("复制失败，请手动选中复制", false); });
      } else { toast("请在地址栏复制：" + t, true); }
    });

    $("adModalOk").addEventListener("click", function () { closeModal(true); });
    $("adModalCancel").addEventListener("click", function () { closeModal(false); });
    $("adModal").addEventListener("click", function (e) { if (e.target === this) closeModal(false); });
    document.addEventListener("keydown", function (e) {
      if (!$("adModal").hidden && e.key === "Escape") closeModal(false);
    });
  }

  function setJsonStatus(msg, ok) {
    var el = $("jsonStatus");
    el.textContent = msg || "";
    el.className = "qz-status" + (msg ? (ok ? " ok" : " bad") : "");
  }

  function paintKeyTags() {
    /* 本地模式没有服务端鉴权，别把「未验证」当问题摆在台面上 */
    var remote = store.isRemote && store.isRemote();
    $("tagKey").textContent = !remote ? "本机模式" : (keyOk ? "已验证" : "未验证");
    $("tagSession").textContent = currentSession();
  }

  function paintStoreMode() {
    var el = $("storeMode");
    if (!el) return;
    var s = store.phase ? store.phase() : store.mode();
    el.textContent = s === "remote" ? "已连接（云端）" : s === "fallback" ? "离线模式（改动只存本机）" : "检查中";
    el.className = "qz-tag" + (s === "remote" ? " is-remote" : s === "fallback" ? " is-warn" : "");
  }

  /* ---------- 启动 ---------- */
  $("storeMode").textContent = "检查中";
  bind();
  paintLock();
  paintKeyTags();
  if (getKey()) { $("keyInput").value = getKey(); }

  store.ready().then(function () {
    paintStoreMode();
    if (!store.isRemote() && !keyOk) { keyOk = true; paintKeyTags(); }
    return loadConfig(false);
  }).then(function () {
    paintStoreMode();
    fetchData();
    timer = setInterval(function () { if (store.isRemote()) fetchData(); }, REFRESH_MS);
  }).catch(function () {
    paintStoreMode();
    loadConfig(false).then(fetchData);
  });

  window.addEventListener("studio-store", paintStoreMode);
  setInterval(paintLock, 1000);
})();

/* 项目案例站 · 公共脚本 */
(function(){
  "use strict";

  /* ---------- 主题 ---------- */
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem("theme"); } catch(e){}
  root.setAttribute("data-theme", saved === "dark" ? "dark" : "light");
  var themeMeta = document.querySelector('meta[name="theme-color"]');
  function paintThemeColor(){
    if (themeMeta) themeMeta.setAttribute("content", root.getAttribute("data-theme") === "dark" ? "#181715" : "#FAF9F5");
  }
  var icon = document.getElementById("themeIcon");
  function paintIcon(){
    var dark = root.getAttribute("data-theme") === "dark";
    paintThemeColor();
    if (!icon) return;
    icon.innerHTML = dark
      ? '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>'
      : '<circle cx="12" cy="12" r="4.2"/><path d="M12 2v2.4M12 19.6V22M2 12h2.4M19.6 12H22M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M19.1 4.9l-1.7 1.7M6.6 17.4l-1.7 1.7"/>';
    var btn = document.getElementById("themeBtn");
    if (btn) btn.setAttribute("aria-label", dark ? "切换到浅色" : "切换到深色");
  }
  paintIcon();
  var themeBtn = document.getElementById("themeBtn");
  if (themeBtn) themeBtn.addEventListener("click", function(){
    var dark = root.getAttribute("data-theme") === "dark";
    root.setAttribute("data-theme", dark ? "light" : "dark");
    try { localStorage.setItem("theme", dark ? "light" : "dark"); } catch(e){}
    paintIcon();
  });

  /* ---------- 滚动进度 ---------- */
  var bar = document.getElementById("progress");
  if (bar) {
    var onScroll = function(){
      var h = document.documentElement, max = h.scrollHeight - h.clientHeight;
      bar.style.width = (max > 0 ? (h.scrollTop / max) * 100 : 0) + "%";
    };
    addEventListener("scroll", onScroll, {passive:true});
    onScroll();
  }

  /* ---------- 入场 ---------- */
  var items = [].slice.call(document.querySelectorAll("[data-reveal]"));
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(en){ if (en.isIntersecting){ en.target.classList.add("is-in"); io.unobserve(en.target); } });
    }, {rootMargin:"0px 0px -8% 0px", threshold:.1});
    items.forEach(function(el){ io.observe(el); });
    // 兜底：后台标签页或 IO 不触发时，首屏内容不能一直透明
    setTimeout(function(){
      items.forEach(function(el){
        if (el.classList.contains("is-in")) return;
        var r = el.getBoundingClientRect();
        if (r.top < (window.innerHeight || 0) + 40) el.classList.add("is-in");
      });
    }, 1000);
  } else {
    items.forEach(function(el){ el.classList.add("is-in"); });
  }

  /* ---------- 分类筛选 ---------- */
  var tabs = [].slice.call(document.querySelectorAll(".tab[data-filter]"));
  if (tabs.length) {
    var cards = [].slice.call(document.querySelectorAll(".card[data-cat]"));
    var empty = document.getElementById("empty");
    var valid = tabs.map(function(t){ return t.getAttribute("data-filter"); });
    var initial = "all";
    try { initial = new URLSearchParams(location.search).get("cat") || "all"; } catch(e){}
    if (valid.indexOf(initial) < 0) initial = "all";
    function syncURL(filter){
      try {
        var u = new URL(location.href);
        if (filter === "all") u.searchParams.delete("cat"); else u.searchParams.set("cat", filter);
        history.replaceState(null, "", u);
      } catch(e){}
    }
    function apply(filter, sync){
      var shown = 0;
      cards.forEach(function(card){
        var hit = filter === "all" || card.getAttribute("data-cat") === filter;
        card.classList.toggle("is-hidden", !hit);
        if (hit) shown++;
      });
      tabs.forEach(function(t){ t.setAttribute("aria-pressed", t.getAttribute("data-filter") === filter ? "true" : "false"); });
      if (empty) empty.hidden = shown !== 0;
      var list = document.getElementById("caseList");
      if (list) list.classList.toggle("single", filter !== "all" && shown === 1);
      if (sync !== false) syncURL(filter);
    }
    tabs.forEach(function(t){
      t.addEventListener("click", function(){
        var list = document.getElementById("caseList");
        if (list){
          list.classList.remove("is-filtering");
          void list.offsetWidth;
          list.classList.add("is-filtering");
          setTimeout(function(){ list.classList.remove("is-filtering"); }, 420);
        }
        apply(t.getAttribute("data-filter"));
      });
    });
    apply(initial, false);
  }

  /* ---------- 复制微信号 ---------- */
  [].slice.call(document.querySelectorAll("[data-copy]")).forEach(function(btn){
    btn.setAttribute("aria-live", "polite");
    btn.addEventListener("click", function(){
      var text = btn.getAttribute("data-copy");
      function done(){
        var old = btn.textContent;
        btn.textContent = "已复制";
        setTimeout(function(){ btn.textContent = old; }, 1500);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function(){ fallback(); });
      } else { fallback(); }
      function fallback(){
        var ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy"); done(); } catch(e){}
        ta.remove();
      }
    });
  });

  /* ---------- 灯箱 ---------- */
  var lb = document.getElementById("lightbox");
  if (lb) {
    var lbImg = document.getElementById("lbImg"), lbCap = document.getElementById("lbCap");
    var lbClose = document.getElementById("lbClose");
    var lastFocus = null;
    lb.setAttribute("aria-hidden", "true");
    lbCap.setAttribute("aria-live", "polite");
    function openLB(src, alt, cap){
      lastFocus = document.activeElement;
      lbImg.src = src; lbImg.alt = alt || ""; lbCap.textContent = cap || "";
      lb.setAttribute("open",""); lb.setAttribute("aria-hidden","false");
      document.body.style.overflow = "hidden";
      lbClose.focus();
    }
    function closeLB(){
      lb.removeAttribute("open"); lb.setAttribute("aria-hidden","true"); lbImg.removeAttribute("src");
      document.body.style.overflow = "";
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    [].slice.call(document.querySelectorAll(".shot[data-full]")).forEach(function(shot){
      var img = shot.querySelector("img");
      shot.setAttribute("tabindex","0");
      shot.setAttribute("role","button");
      shot.setAttribute("aria-label","放大查看：" + (img ? img.alt : ""));
      function open(){
        var fig = shot.closest("figure");
        var cap = fig ? [].slice.call(fig.querySelectorAll("figcaption span")).map(function(s){return s.textContent.trim();}).filter(Boolean).join(" · ") : "";
        openLB(shot.getAttribute("data-full"), img ? img.alt : "", cap);
      }
      shot.addEventListener("click", open);
      shot.addEventListener("keydown", function(e){
        if (e.key === "Enter" || e.key === " "){ e.preventDefault(); open(); }
      });
    });
    lbClose.addEventListener("click", closeLB);
    lb.addEventListener("click", function(e){ if (e.target === lb) closeLB(); });
    lb.addEventListener("keydown", function(e){
      if (e.key !== "Tab" || !lb.hasAttribute("open")) return;
      var focusables = lb.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])');
      if (!focusables.length) return;
      var first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    });
    addEventListener("keydown", function(e){ if (e.key === "Escape" && lb.hasAttribute("open")) closeLB(); });
  }
})();

/* 小工具互通：统一打印入口 + CSV 名单导入 */
(function(){
  "use strict";
  document.addEventListener("click", function(e){
    var t = e.target;
    var btn = t && t.closest ? t.closest("[data-print]") : null;
    if (btn){ e.preventDefault(); window.print(); }
  });
  [].slice.call(document.querySelectorAll('input[type="file"][data-csv-target]')).forEach(function(input){
    input.addEventListener("change", function(){
      var file = input.files && input.files[0];
      var target = document.querySelector(input.getAttribute("data-csv-target"));
      if (!file || !target) return;
      var reader = new FileReader();
      reader.onload = function(){
        var buf = reader.result;
        var text = new TextDecoder("utf-8").decode(buf);
        if (text.indexOf("\uFFFD") !== -1){
          try { text = new TextDecoder("gbk").decode(buf); } catch (_) {}
        }
        text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
        var lines = text.split("\n");
        if (lines.length > 1 && /^(序号|姓名|名字|name|编号|电话|手机号)/i.test(lines[0].trim())) lines.shift();
        target.value = lines.join("\n").replace(/\n+$/, "");
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.dispatchEvent(new Event("change", { bubbles: true }));
        input.value = "";
      };
      reader.readAsArrayBuffer(file);
    });
  });
})();

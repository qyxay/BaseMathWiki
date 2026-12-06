/* ============================================================
   锚点跳转增强（居中 / 高亮 / 可重复触发）
   ------------------------------------------------------------
   行为约定
     · 点击本页锚点     → 接管跳转，平滑居中 + 高亮
     · 跨页带 #id 进来  → 瞬间居中 + 高亮
     · 前进 / 后退      → 只移动位置，不高亮；后退回到“点击时所在的位置”
     · 刷新（F5）       → 什么都不做，避免重复高亮

   约束
     · 高亮动画只能写在 .anchor-flash 上，不能同时写在 :target，
       否则元素常驻同名 animation，class 增删不改变计算值，动画不会重播。
     · CONFIG.flashDuration 必须与 highlight-target.css 的
       --anchor-flash-duration 保持一致。
   ============================================================ */

(function () {
  "use strict";

  /* ---------------- 配置 ---------------- */

  const CONFIG = {
    flashClass: "anchor-flash",
    flashDuration: 1600, // ms，与 CSS 变量 --anchor-flash-duration 对齐
    centerTolerance: 40, // px，偏差小于该值不滚动，避免二次跳动
    loadDelay: 50, // ms，等浏览器原生定位完成后再校正
    reflowDelay: 400, // ms，公式渲染让版面抖动后再补一次位置校正
    loadTimeout: 5000, // ms，资源卡住时的兜底时间
    navDebounce: 60, // ms，hashchange + popstate 去抖
    restoreMarginDelay: 600 // ms，居中滚动结束后还原 scroll-margin
  };

  /* ---------------- 通用工具 ---------------- */

  // 解码 hash 片段；空值、#top 视为无效
  function decodeFragment(raw) {
    if (!raw || raw === "top") return null;
    try {
      return decodeURIComponent(raw);
    } catch (e) {
      return raw; // 含非法 % 序列时原样返回
    }
  }

  // 从 href 中提取锚点 id
  function anchorIdOf(href) {
    const i = (href || "").indexOf("#");
    return i < 0 ? null : decodeFragment(href.slice(i + 1));
  }

  // 当前地址栏上的锚点 id
  function currentAnchorId() {
    return decodeFragment(location.hash.slice(1));
  }

  // 本次加载是否为刷新（F5 / Ctrl+R / 重新打开同一地址）
  function isReload() {
    try {
      const nav = performance.getEntriesByType("navigation")[0];
      if (nav) return nav.type === "reload";
      return !!(performance.navigation && performance.navigation.type === 1);
    } catch (e) {
      return false;
    }
  }

  // 是否是需要接管的普通左键点击
  function isPlainClick(ev) {
    return (
      !ev.defaultPrevented &&
      ev.button === 0 &&
      !ev.metaKey &&
      !ev.ctrlKey &&
      !ev.shiftKey &&
      !ev.altKey
    );
  }

  // 链接是否指向当前页面（只差 hash 的那种）
  function isSamePage(url) {
    return url.pathname === location.pathname && url.search === location.search;
  }

  /* ---------------- 滚动到视口中间 ---------------- */

  function centerOn(el, smooth) {
    if (!el) return;

    // 已经在中间附近就不动，杜绝“跳一次再滑一次”的观感
    const rect = el.getBoundingClientRect();
    const goalTop = (window.innerHeight - rect.height) / 2;
    if (Math.abs(rect.top - goalTop) < CONFIG.centerTolerance) return;

    // 临时清掉 CSS 的 scroll-margin，否则居中会偏
    const previousMargin = el.style.scrollMarginTop;
    el.style.scrollMarginTop = "0px";

    el.scrollIntoView({
      behavior: smooth ? "smooth" : "auto",
      block: "center"
    });

    window.setTimeout(function () {
      el.style.scrollMarginTop = previousMargin;
    }, CONFIG.restoreMarginDelay);
  }

  /* ---------------- 高亮 ---------------- */

  const flashTimers = new WeakMap();

  function flash(el) {
    if (!el) return;

    // 快速连点时先清掉上一轮的定时器，避免高亮被提前掐断
    const pending = flashTimers.get(el);
    if (pending) window.clearTimeout(pending);

    el.classList.remove(CONFIG.flashClass);

    // 先把动画彻底停掉再恢复，保证每次都是全新的一轮
    el.style.animation = "none";
    void el.offsetWidth; // 强制重排
    el.style.animation = "";

    el.classList.add(CONFIG.flashClass);

    flashTimers.set(
      el,
      window.setTimeout(function () {
        el.classList.remove(CONFIG.flashClass);
        flashTimers.delete(el);
      }, CONFIG.flashDuration)
    );
  }

  // 居中 + 高亮
  function focusAnchor(el, smooth) {
    centerOn(el, smooth);
    flash(el);
  }

  // 只闪，不滚动；目标不在视口内就跳过（闪了也看不见）

  /* ---------------- 右侧返回按钮 ---------------- */

  let backButton = null; // 懒创建，避免没跳转时白占 DOM
  let returnY = null; // 要返回的纵向位置；null 表示“回上一页”

  function createBackButton() {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "anchor-back";
    btn.setAttribute("aria-label", "返回跳转前的位置");
    btn.title = "返回跳转前的位置";
    btn.innerHTML =
      '<span class="anchor-back__icon" aria-hidden="true">\u21A9</span>' +
      '<span class="anchor-back__text">返回</span>';
    btn.addEventListener("click", onBackClick);
    document.body.appendChild(btn);
    return btn;
  }

  function backButtonEl() {
    if (!backButton) backButton = createBackButton();
    return backButton;
  }

  function showBackButton(targetY) {
    returnY = targetY;
    backButtonEl().classList.add("is-visible");
  }

  function hideBackButton() {
    returnY = null;
    if (backButton) backButton.classList.remove("is-visible");
  }

  function onBackClick() {
    const targetY = returnY;
    hideBackButton();

    // 从别的页面带着 #id 进来的：没有本页的“原位”，直接回上一页
    if (targetY === null) {
      history.back();
      return;
    }

    window.scrollTo({ top: targetY, behavior: "smooth" });

    // 地址栏顺手去掉锚点，免得刷新又跳回去
    if (location.hash) {
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  }

  /* ---------------- 事件绑定 ---------------- */

  // 点击：本页锚点全部自己接管，保证“再点一次也有反应”
  function onClick(ev) {
    if (!isPlainClick(ev)) return;

    const link = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (!link) return;

    const id = anchorIdOf(link.getAttribute("href"));
    if (!id) return;

    // 跨页链接交给浏览器，落地后由 onPageLoad 处理
    if (!isSamePage(new URL(link.href, location.href))) return;

    const el = document.getElementById(id);
    if (!el) return;

    ev.preventDefault();

    // 记下“点击时所在的位置”，写进当前这条历史记录里，
    // 这样按返回时能精确回到点击的位置（而不是页面顶部或上一个锚点）
    if (currentAnchorId() !== id) {
      const prevState =
        history.state && typeof history.state === "object" ? history.state : {};
      history.replaceState(
        Object.assign({}, prevState, { savedY: window.scrollY }),
        ""
      );
      history.pushState({ anchorId: id }, "", "#" + id);
      showBackButton(window.scrollY); // 右侧浮出“返回”按钮
    }

    focusAnchor(el, true);
  }

  // 前进 / 后退：两个事件可能先后触发，去抖后只处理一次
  let navTimer = null;

  function onHistoryNav() {
    if (navTimer) window.clearTimeout(navTimer);

    navTimer = window.setTimeout(function () {
      const state = history.state;

      // 这条历史记录是我们点击前所在的页面：回到当时的滚动位置（不闪）
      if (state && typeof state.savedY === "number") {
        window.scrollTo(0, state.savedY);
        hideBackButton(); // 已经回到原位，按钮收起来
        return;
      }

      // 这条历史记录是某个锚点：跳到它那里（同样不高亮，返回/前进都不闪）
      const id = currentAnchorId();
      const el = id ? document.getElementById(id) : null;
      if (el) {
        showBackButton(window.scrollY);
        centerOn(el, false); // 瞬间定位，不滚动动画也不高亮
      }
    }, CONFIG.navDebounce);
  }

  // 等整页资源（含 KaTeX 的 CDN 字体）都就绪再回调；
// 否则动画会在内容还没画出来时就播完，用户根本看不到。
  function onceLoaded(callback) {
    let fired = false;

    function run() {
      if (fired) return;
      fired = true;

      const fonts = document.fonts && document.fonts.ready;
      if (fonts) fonts.then(callback, callback);
      else callback();
    }

    if (document.readyState === "complete") run();
    else window.addEventListener("load", run, { once: true });

    window.setTimeout(run, CONFIG.loadTimeout); // 兜底：某些资源卡住时也别一直不闪
  }

  // 页面加载：跨页带锚点进来
  function onPageLoad() {
    if (isReload()) return; // 刷新时 hash 还在，但不该再高亮一次

    const id = currentAnchorId();
    if (!id) return;

    // 跨页来的：按“返回”应该回到上一页
    showBackButton(null);

    onceLoaded(function () {
      const el = document.getElementById(id);
      if (!el) return;

      window.setTimeout(function () {
        focusAnchor(el, false); // 瞬间校正，避免“跳一次再滑一次”

        // 公式渲染可能让版面再抖一次，稍后补一次位置校正（偏差小则不动）
        window.setTimeout(function () {
          centerOn(el, false);
        }, CONFIG.reflowDelay);
      }, CONFIG.loadDelay);
    });
  }

  // Material 有 document$ 钩子（instant navigation 也能收到），否则退回 load
  function onReady(handler) {
    if (window.document$ && typeof window.document$.subscribe === "function") {
      window.document$.subscribe(handler);
    } else if (document.readyState === "complete") {
      handler();
    } else {
      window.addEventListener("load", handler);
    }
  }

  document.addEventListener("click", onClick);
  window.addEventListener("hashchange", onHistoryNav);
  window.addEventListener("popstate", onHistoryNav);
  onReady(onPageLoad);
})();
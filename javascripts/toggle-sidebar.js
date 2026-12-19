/* ============================================================
   侧栏开关（与 OI Wiki 的 mkdocs-toggle-sidebar-plugin 同款）
   ------------------------------------------------------------
   行为
     · 一个按钮同时收起 / 展开「左侧导航 + 右侧目录」
     · 状态写进 localStorage，切页、刷新都保持
     · 窄屏（≤60em）隐藏按钮，改用 Material 自带的抽屉

   外观与定位完全照搬 OI Wiki：div.md-icon + 24×24 svg，
   无内边距、无悬停底色，margin-left:1rem / margin-right:5px，
   紧跟在站点标题之后。样式见 css/oiwiki.css 的「9. 侧栏开关」。
   ============================================================ */

(function () {
  "use strict";

  const NAV_KEY = "basemathwiki.sidebar.nav";
  const TOC_KEY = "basemathwiki.sidebar.toc";

  const root = document.documentElement;

  /* ---------------- 状态读写 ---------------- */

  function load(key) {
    try {
      return localStorage.getItem(key) !== "0"; // 默认展开
    } catch (e) {
      return true;
    }
  }

  function save(key, on) {
    try {
      localStorage.setItem(key, on ? "1" : "0");
    } catch (e) {
      /* 隐私模式下写入失败，忽略即可 */
    }
  }

  let navOn = load(NAV_KEY);
  let tocOn = load(TOC_KEY);
  let button = null;

  /* ---------------- 应用状态 ---------------- */

  function syncButton() {
    if (!button) return;
    button.setAttribute("aria-pressed", navOn && tocOn ? "true" : "false");
  }

  function apply(persist) {
    root.classList.toggle("nav-hidden", !navOn);
    root.classList.toggle("toc-hidden", !tocOn);
    if (persist) {
      save(NAV_KEY, navOn);
      save(TOC_KEY, tocOn);
    }
    syncButton();
  }

  /* ---------------- 按钮 ---------------- */
  /* 图标路径与 OI Wiki 一致 */

  const ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' +
    '<path d="M3 6h18v2H3V6m0 5h18v2H3v-2m0 5h18v2H3v-2Z"></path></svg>';

  function toggle() {
    // 只要有一侧是收起的，点一下就都展开；两侧都在则一起收起
    const next = !(navOn && tocOn);
    navOn = next;
    tocOn = next;
    apply(true);
  }

  function createButton() {
    // 用 div 而非 button，才能与 OI Wiki 的盒模型完全一致（button 自带边框/内边距）
    const el = document.createElement("div");
    el.className = "mkdocs-toggle-sidebar-button md-icon";
    el.title = "切换导航与目录";
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("aria-label", "切换导航与目录");
    el.innerHTML = ICON;

    el.addEventListener("click", toggle);
    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        toggle();
      }
    });

    return el;
  }

  function mountButton() {
    if (button) return;

    const header = document.querySelector(".md-header__inner");
    if (!header) return;

    button = createButton();
    // 紧跟站点标题之后、右侧按钮组之前（与 OI Wiki 位置一致）
    const anchor = header.querySelector(".md-header__title");
    if (anchor && anchor.parentNode === header) {
      anchor.insertAdjacentElement("afterend", button);
    } else {
      header.appendChild(button);
    }
    syncButton();
  }

  /* ---------------- 启动 ---------------- */

  // 先套用状态，避免首屏闪一下完整布局
  apply(false);

  function onPageReady() {
    mountButton();
  }

  if (window.document$ && typeof window.document$.subscribe === "function") {
    window.document$.subscribe(onPageReady);
  } else if (document.readyState !== "loading") {
    onPageReady();
  } else {
    document.addEventListener("DOMContentLoaded", onPageReady);
  }

  // 兜底：header 比脚本更晚渲染时再挂一次
  window.addEventListener("load", mountButton);
})();
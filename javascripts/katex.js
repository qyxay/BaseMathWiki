// KaTeX 自动渲染；document$ 是 Material 的“页面已加载”钩子，
// 保证用 instant navigation 切页后公式依然会被渲染。
document$.subscribe(({ body }) => {
  renderMathInElement(body, {
    delimiters: [
      { left: "$$", right: "$$", display: true },
      { left: "$", right: "$", display: false },
      { left: "\\(", right: "\\)", display: false },
      { left: "\\[", right: "\\]", display: true }
    ],
    // 出错的公式标红提示，而不是整页崩溃
    throwOnError: false,
    errorColor: "#cc0000"
  });
});

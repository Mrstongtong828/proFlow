/* =========================================================
   动态效果一 · 交换图像（鼠标行为）
   ---------------------------------------------------------
   原理：给需要切换的 <img> 加 class="js-swap"，并用 data-swap
   属性存放“滑过时要显示的另一张图”。鼠标移入(mouseenter)换成
   备用图，移出(mouseleave)恢复原图。
   —— 对应《网页设计》实验：使用 JS 创建动态网页（交换图像）
   ========================================================= */
(function () {
  // 1. 找到页面上所有需要交换的图片
  var imgs = document.querySelectorAll('img.js-swap');

  imgs.forEach(function (img) {
    var defaultSrc = img.getAttribute('src');        // 原始图
    var hoverSrc   = img.getAttribute('data-swap');  // 滑过时的图
    if (!hoverSrc) return;

    // 2. 预加载备用图，避免第一次 hover 时出现白屏闪烁
    var preload = new Image();
    preload.src = hoverSrc;

    // 3. 绑定鼠标移入 / 移出事件
    img.addEventListener('mouseenter', function () { img.src = hoverSrc; });
    img.addEventListener('mouseleave', function () { img.src = defaultSrc; });
  });
})();

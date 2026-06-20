/* =========================================================
   动态效果二 · 图片连续无缝滚动（定时器）
   ---------------------------------------------------------
   原理：把一组图片复制一份接在后面，用定时器持续向左移动；
   当滚动距离达到“原始一组”的宽度时瞬间归零，从而无缝循环。
   鼠标移入暂停、移出继续。
   —— 对应《网页设计》实验：使用 JS 创建动态网页（连续滚动）
   ========================================================= */
(function () {
  var wrap  = document.getElementById('pfScrollWrap');   // 外层可视窗口
  var track = document.getElementById('pfScrollTrack');  // 内层滚动轨道
  if (!wrap || !track) return;

  // 1. 复制一份内容，保证首尾相接、滚动时无空白
  track.innerHTML += track.innerHTML;

  var offset = 0;     // 当前已滚动距离
  var speed  = 0.6;   // 每帧移动像素（越大越快）
  var timer  = null;

  // 原始一组内容的宽度（复制后是总宽度的一半）
  function halfWidth() { return track.scrollWidth / 2; }

  function move() {
    offset += speed;
    if (offset >= halfWidth()) offset = 0;   // 滚完一组归零，实现无缝循环
    track.style.transform = 'translateX(' + (-offset) + 'px)';
  }

  function start() { if (!timer) timer = setInterval(move, 16); }  // 约 60fps
  function stop()  { clearInterval(timer); timer = null; }

  // 2. 鼠标移入暂停、移出继续
  wrap.addEventListener('mouseenter', stop);
  wrap.addEventListener('mouseleave', start);

  // 3. 页面加载后开始滚动
  start();
})();

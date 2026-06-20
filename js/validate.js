/* =========================================================
   动态效果三 · 表单验证（输入校验 + 提交拦截）
   ---------------------------------------------------------
   校验内容：
     账户资料：昵称必填、手机 11 位、邮箱格式、城市必填
     修改密码：新密码 ≥ 6 位、两次输入一致
   两种提示：字段下方红字实时提示(onblur) + 提交时整体校验并 toast。
   —— 对应《网页设计》实验：使用 JS 创建动态网页（表单验证）
   ========================================================= */
(function () {
  // 通用：设置 / 清除某字段的错误提示。无错误返回 true
  function setError(id, msg) {
    var el = document.getElementById(id + 'Err');
    var box = document.getElementById(id);
    if (el) el.innerHTML = msg || '';
    if (box) box.classList.toggle('is-invalid', !!msg);  // 红色边框
    return !msg;
  }
  function val(id) {
    var box = document.getElementById(id);
    return box ? box.value.trim() : '';
  }

  /* ---------- 账户资料：逐项校验 ---------- */
  function checkNickname() {
    var v = val('nickname');
    if (v === '') return setError('nickname', '昵称不能为空');
    if (v.length > 20) return setError('nickname', '昵称不能超过 20 个字符');
    return setError('nickname', '');
  }
  function checkPhone() {
    var v = val('phone').replace(/[\s-]/g, '');   // 允许用户输入空格或短横线
    if (v === '') return setError('phone', '手机号码不能为空');
    if (!/^1[3-9]\d{9}$/.test(v)) return setError('phone', '请输入正确的 11 位手机号码');
    return setError('phone', '');
  }
  function checkEmail() {
    var v = val('email');
    if (v === '') return setError('email', '邮箱不能为空');
    if (!/^[\w.-]+@[\w-]+(\.[\w-]+)+$/.test(v))
      return setError('email', '邮箱格式不正确，例如 name@example.com');
    return setError('email', '');
  }
  function checkCity() {
    return setError('city', val('city') === '' ? '所在城市不能为空' : '');
  }

  /* ---------- 修改密码：逐项校验 ---------- */
  function checkNewPwd() {
    var v = document.getElementById('newPwd') ? document.getElementById('newPwd').value : '';
    if (v === '') return setError('newPwd', '请输入新密码');
    if (v.length < 6) return setError('newPwd', '密码长度不能少于 6 位');
    return setError('newPwd', '');
  }
  function checkConfirmPwd() {
    var a = document.getElementById('newPwd') ? document.getElementById('newPwd').value : '';
    var b = document.getElementById('confirmPwd') ? document.getElementById('confirmPwd').value : '';
    if (b === '') return setError('confirmPwd', '请再次输入新密码');
    if (a !== b) return setError('confirmPwd', '两次输入的密码不一致');
    return setError('confirmPwd', '');
  }

  // 把单项校验绑定到对应字段的 onblur（失去焦点即提示）
  function bindBlur(id, fn) {
    var el = document.getElementById(id);
    if (el) el.addEventListener('blur', fn);
  }
  bindBlur('nickname', checkNickname);
  bindBlur('phone', checkPhone);
  bindBlur('email', checkEmail);
  bindBlur('city', checkCity);
  bindBlur('newPwd', checkNewPwd);
  bindBlur('confirmPwd', checkConfirmPwd);

  /* ---------- 提交校验（用 & 保证每项都执行并显示提示） ---------- */
  var accountForm = document.getElementById('accountForm');
  if (accountForm) {
    accountForm.addEventListener('submit', function (e) {
      e.preventDefault();   // 演示站：不真正提交
      var ok = checkNickname() & checkPhone() & checkEmail() & checkCity();
      if (typeof toast === 'function')
        toast(ok ? '账户资料已保存 ✓' : '请根据红色提示修改后再保存');
    });
  }

  var pwdForm = document.getElementById('pwdForm');
  if (pwdForm) {
    pwdForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var ok = checkNewPwd() & checkConfirmPwd();
      if (ok) { pwdForm.reset(); }
      if (typeof toast === 'function')
        toast(ok ? '密码已更新 ✓' : '密码填写有误，请检查');
    });
  }
})();

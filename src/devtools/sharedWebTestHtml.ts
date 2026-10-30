/**
 * 单 WebView 搬运原型的测试网页（开发用）：dootask://shared-web-test
 *
 * 模拟一个 SPA：壳通过 window.__shellNavigate(route, token) 切路由，渲染完成后回 ready；
 * 页面内的点击计数、输入框内容、实例 ID 用来确认搬运前后是同一个 WebView、状态未丢失；
 * 顶部按路由着色的色条和帧计数用来观察搬运瞬间是否闪旧内容、渲染是否暂停。
 */
export const SHARED_WEB_TEST_HTML = `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>
body{margin:0;font:15px -apple-system,Roboto,sans-serif;background:#fff;color:#222}
#bar{height:120px;display:flex;align-items:flex-end;padding:12px 16px;box-sizing:border-box;color:#fff;font-size:22px;font-weight:600}
.row{padding:10px 16px;border-bottom:1px solid #eee}
button{font-size:15px;padding:10px 14px;margin:6px 6px 0 0;border-radius:8px;border:1px solid #ccc;background:#f6f6f6}
input{font-size:15px;padding:8px;width:90%}
small{color:#888}
</style></head><body>
<div id="bar"></div>
<div class="row">实例 ID：<b id="iid"></b> <small>（同一个 WebView 永远不变）</small></div>
<div class="row">帧计数：<b id="frames">0</b> <small>（停止增长说明渲染暂停）</small></div>
<div class="row">点击计数：<b id="clicks">0</b> <button onclick="clicks()">+1</button></div>
<div class="row"><input placeholder="随便输入，搬运后应保留"></div>
<div class="row">层内历史：<span id="hist"></span></div>
<div class="row">
  <button onclick="post({type:'openNative'})">打开原生页（模拟聊天）</button>
  <button onclick="inner()">层内跳转（H5→H5，不新开原生页）</button>
  <button id="innerBack" onclick="innerBack()">层内返回</button>
</div>
<div class="row"><small id="log"></small></div>
<script>
var iid = Math.random().toString(36).slice(2, 8);
var history_ = ['/home'];
var n = 0, frames = 0, innerSeq = 0;
document.getElementById('iid').textContent = iid;
function post(msg) { window.SharedWebView && window.SharedWebView.postMessage(JSON.stringify(msg)); }
function color(route) {
  var h = 0; for (var i = 0; i < route.length; i++) h = (h * 31 + route.charCodeAt(i)) % 360;
  return 'hsl(' + h + ',65%,45%)';
}
function render() {
  var route = history_[history_.length - 1];
  var bar = document.getElementById('bar');
  bar.textContent = route; bar.style.background = color(route);
  document.getElementById('hist').textContent = history_.join(' → ');
  document.getElementById('innerBack').disabled = history_.length < 2;
}
function clicks() { document.getElementById('clicks').textContent = ++n; }
function inner() {
  history_.push(history_[history_.length - 1].replace(/\\/inner\\/\\d+$/, '') + '/inner/' + (++innerSeq));
  render(); post({type: 'route', history: history_});
}
function innerBack() { if (history_.length > 1) { history_.pop(); render(); post({type: 'route', history: history_}); } }
function log(t) { document.getElementById('log').textContent = new Date().toISOString().slice(11, 23) + ' ' + t; }
// 壳调用：切到某一层记录的路由历史，渲染并真正绘制后回 ready（双 rAF 保证已提交一帧）
window.__shellNavigate = function (state, token) {
  history_ = (Array.isArray(state) ? state : state.history).slice(); render(); log('navigate ' + history_[history_.length - 1]);
  requestAnimationFrame(function () { requestAnimationFrame(function () { post({type: 'ready', token: token}); }); });
};
(function tick() { frames++; document.getElementById('frames').textContent = frames; requestAnimationFrame(tick); })();
render();
post({type: 'boot', iid: iid});
</script></body></html>`;

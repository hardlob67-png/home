/* 퀴즈 다크·라이트 전환(11-30) — 고른 것은 이 기기에 저장되어 모든 퀴즈가 같이 따른다.
   쓰는 법: <html data-theme-default="dark|light"> + <head> 맨 앞에 <script src="theme.js"></script>
   각 페이지 CSS 는 html[data-theme=light] / html[data-theme=dark] 로 색 변수만 바꾼다. */
(function () {
  var K = 'mq_theme', root = document.documentElement;
  var def = root.getAttribute('data-theme-default') || 'dark';
  function cur() { try { return localStorage.getItem(K) || def; } catch (e) { return def; } }
  root.setAttribute('data-theme', cur());

  var css = document.createElement('style');
  css.textContent =
    'html[data-theme=dark]{color-scheme:dark}html[data-theme=light]{color-scheme:light}' +
    '.theme-tgl{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));right:10px;z-index:300;height:40px;padding:0 14px;' +
    'border-radius:20px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;line-height:1;cursor:pointer;' +
    'white-space:nowrap;-webkit-tap-highlight-color:transparent;transition:transform .1s;font-family:inherit}' +
    '.theme-tgl:active{transform:scale(.92)}' +
    'html[data-theme=dark] .theme-tgl{background:#1e2030;border:1px solid #33364a;color:#F0F0F5}' +
    'html[data-theme=light] .theme-tgl{background:#fff;border:1px solid #D5D9E3;color:#191F28;box-shadow:0 1px 4px rgba(0,0,0,.08)}';
  document.head.appendChild(css);

  var btn;
  function paint() {
    if (!btn) return;
    var dark = root.getAttribute('data-theme') === 'dark';
    btn.textContent = dark ? '라이트 모드' : '다크 모드';   // 누르면 바뀔 모드를 글씨로(11-30 사용자)
    btn.title = dark ? '밝은 화면으로' : '어두운 화면으로';
    btn.setAttribute('aria-label', btn.title);
  }
  function mount() {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-tgl';
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var t = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', t);
      try { localStorage.setItem(K, t); } catch (err) {}
      paint();
    });
    document.body.appendChild(btn);
    paint();
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();

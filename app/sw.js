// 성적표 앱 알림(12-26). 신호에는 종류만 있고(성적표·답장·클리닉), 글은 여기 적힌 것만 띄운다. 점수는 저장하지 않는다.
const SAY = { chat: '선생님 답장이 왔습니다.', report: '새 성적표가 올라왔습니다.' };
const mine = () => clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l.filter(c => new URL(c.url).pathname.startsWith('/app/')));
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('push', e => {
  let t = 'report'; try { t = e.data.json().t; } catch (_) {}
  if (!SAY[t]) t = 'report';
  e.waitUntil(Promise.all([registration.showNotification('이현우 영어', { body: SAY[t], icon: 'icon-192.png', tag: t, renotify: true, data: t }), mine().then(l => l.forEach(c => c.postMessage({ came: t })))]));
});
addEventListener('notificationclick', e => {
  e.notification.close(); const t = e.notification.data;
  e.waitUntil(mine().then(l => { if (!l[0]) return clients.openWindow('/app/' + (t === 'chat' ? '#chat' : '')); l[0].postMessage({ open: t }); return l[0].focus(); }));
});

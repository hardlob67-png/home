// 성적표 앱 알림(12-26). 신호에는 아무 내용이 없고, 글은 여기 적힌 것만 띄운다. 점수는 저장하지 않는다.
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('push', e => e.waitUntil(registration.showNotification('이현우 영어', { body: '새 성적표가 올라왔습니다.', icon: 'icon-192.png', tag: 'report', renotify: true })));
addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(l => { const c = l.find(c => new URL(c.url).pathname.startsWith('/app/')); return c ? c.focus() : clients.openWindow('/app/'); }));
});

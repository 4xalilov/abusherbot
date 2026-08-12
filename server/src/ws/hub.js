// Hub — ochiq WebSocket ulanishlar reyestri.
// Kim onlayn, kimga nima yuborish kerakligini shu yerdan bilamiz.

const socketsByUser = new Map(); // userId -> Set<WebSocket>

export function addSocket(userId, socket) {
  let set = socketsByUser.get(userId);
  if (!set) {
    set = new Set();
    socketsByUser.set(userId, set);
  }
  set.add(socket);
}

export function removeSocket(userId, socket) {
  const set = socketsByUser.get(userId);
  if (!set) return;
  set.delete(socket);
  if (set.size === 0) socketsByUser.delete(userId);
}

export function isOnline(userId) {
  return socketsByUser.has(userId);
}

// Bitta foydalanuvchining BARCHA qurilmalariga yuboriladi (telefon + planshet).
export function sendToUser(userId, payload) {
  const set = socketsByUser.get(userId);
  if (!set) return 0;
  const data = JSON.stringify(payload);
  let sent = 0;
  for (const socket of set) {
    if (socket.readyState === socket.OPEN) {
      socket.send(data);
      sent += 1;
    }
  }
  return sent;
}

export function onlineCount() {
  return socketsByUser.size;
}

export function closeAll() {
  for (const set of socketsByUser.values()) {
    for (const socket of set) socket.close(1001, 'server_shutdown');
  }
  socketsByUser.clear();
}

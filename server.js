const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/ws') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  } else {
    socket.destroy();
  }
});

app.use(express.static(path.join(__dirname, 'public')));

// Rooms: Map<roomName, Set<ws>>
const rooms = new Map();
// Message history: Map<roomName, Array<message>>
const history = new Map();

const MAX_HISTORY = 50;

function broadcast(room, message, exclude) {
  const clients = rooms.get(room);
  if (!clients) return;
  const data = JSON.stringify(message);
  for (const client of clients) {
    if (client !== exclude && client.readyState === 1) {
      client.send(data);
    }
  }
}

function getUsersInRoom(room) {
  const clients = rooms.get(room);
  if (!clients) return [];
  const users = [];
  for (const client of clients) {
    if (client.username) users.push(client.username);
  }
  return users;
}

function addToHistory(room, msg) {
  if (!history.has(room)) history.set(room, []);
  const list = history.get(room);
  list.push(msg);
  if (list.length > MAX_HISTORY) list.shift();
}

wss.on('connection', (ws) => {
  ws.username = null;
  ws.room = null;

  ws.on('message', (raw) => {
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    if (data.type === 'join') {
      const username = (data.username || '').trim().slice(0, 30);
      const room = (data.room || '').trim().slice(0, 50);
      if (!username || !room) return;

      // Leave previous room if any
      leaveRoom(ws);

      ws.username = username;
      ws.room = room;

      if (!rooms.has(room)) rooms.set(room, new Set());
      rooms.get(room).add(ws);

      // Send message history
      const roomHistory = history.get(room) || [];
      ws.send(JSON.stringify({ type: 'history', messages: roomHistory }));

      // Notify room
      const joinMsg = {
        type: 'join',
        username,
        timestamp: Date.now(),
      };
      broadcast(room, joinMsg);

      // Send updated user list to everyone
      const users = getUsersInRoom(room);
      const usersMsg = { type: 'users', users };
      broadcast(room, usersMsg);
      ws.send(JSON.stringify(usersMsg));
    }

    if (data.type === 'message' && ws.room && ws.username) {
      const text = (data.text || '').trim();
      if (!text) return;

      const msg = {
        type: 'message',
        username: ws.username,
        text: text.slice(0, 1000),
        timestamp: Date.now(),
      };

      addToHistory(ws.room, msg);
      broadcast(ws.room, msg, ws);
      ws.send(JSON.stringify(msg));
    }
  });

  ws.on('close', () => {
    leaveRoom(ws);
  });
});

function leaveRoom(ws) {
  if (!ws.room) return;
  const room = ws.room;
  const username = ws.username;

  const clients = rooms.get(room);
  if (clients) {
    clients.delete(ws);
    if (clients.size === 0) {
      rooms.delete(room);
    } else {
      broadcast(room, { type: 'leave', username, timestamp: Date.now() });
      broadcast(room, { type: 'users', users: getUsersInRoom(room) });
    }
  }

  ws.room = null;
  ws.username = null;
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});

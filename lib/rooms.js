// Relays recordings between two phones. Nothing is written to disk: a message
// waits here only until it is collected, or for a day at most.
import { randomBytes } from 'node:crypto';

const DAY = 86_400_000;

export function createRooms({ ttl = DAY, maxRooms = 200, maxWaiting = 10, now = Date.now } = {}) {
  const rooms = new Map();
  const other = { young: 'elder', elder: 'young' };

  function sweep() {
    for (const [id, r] of rooms) if (now() - r.used > ttl) rooms.delete(id);
  }

  return {
    create(info, wanted) {
      sweep();
      if (wanted && rooms.has(wanted)) return wanted;
      if (rooms.size >= maxRooms) return null;
      const id = wanted ?? randomBytes(9).toString('base64url');
      rooms.set(id, { info, used: now(), next: 1, waiting: { young: [], elder: [] }, live: { young: null, elder: null } });
      return id;
    },
    info: (id) => rooms.get(id)?.info ?? null,
    send(id, from, message) {
      const r = rooms.get(id);
      if (!r || !other[from]) return false;
      r.used = now();
      const to = other[from];
      const item = { id: r.next++, data: JSON.stringify(message) };
      r.waiting[to] = [...r.waiting[to], item].slice(-maxWaiting);
      r.live[to]?.write(`id: ${item.id}\ndata: ${item.data}\n\n`);
      return true;
    },
    // The browser confirms each message; until then a reconnect sends it again.
    collected(id, role, upTo) {
      const r = rooms.get(id);
      if (r?.waiting[role]) r.waiting[role] = r.waiting[role].filter((m) => m.id > upTo);
    },
    join(id, role, res) {
      const r = rooms.get(id);
      if (!r || !other[role]) return false;
      r.used = now();
      r.live[role]?.end();
      r.live[role] = res;
      const tell = () => r.live[other[role]]?.write(`event: here\ndata: ${JSON.stringify({ role, here: r.live[role] !== null })}\n\n`);
      res.write(`event: here\ndata: ${JSON.stringify({ role: other[role], here: r.live[other[role]] !== null })}\n\n`);
      for (const m of r.waiting[role]) res.write(`id: ${m.id}\ndata: ${m.data}\n\n`);
      tell();
      const beat = setInterval(() => res.write(': still here\n\n'), 20_000);
      res.on('close', () => {
        clearInterval(beat);
        if (r.live[role] === res) { r.live[role] = null; tell(); }
      });
      return true;
    },
  };
}

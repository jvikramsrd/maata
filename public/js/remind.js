// A weekly reminder to call, as a calendar file. Every phone can open one, so it
// needs no account, no notifications and no server.
const two = (n) => String(n).padStart(2, '0');
const local = (d) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}T${two(d.getHours())}${two(d.getMinutes())}00`;
const safe = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

// Lines may hold 75 bytes at most, and a Telugu letter is three.
function fold(line) {
  const out = ['']; let bytes = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (bytes + n > 74) { out.push(' '); bytes = 1; }
    out[out.length - 1] += ch; bytes += n;
  }
  return out.join('\r\n');
}

// The first reminder is a week after this call, at the same time of day.
export function weekly({ id, elder, url }, now = new Date()) {
  const start = new Date(now); start.setDate(start.getDate() + 7);
  start.setMinutes(start.getMinutes() < 30 ? 0 : 30);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Maata//EN', 'BEGIN:VEVENT',
    `UID:${id}@maata`, `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d+/g, '')}`,
    `DTSTART:${local(start)}`, 'DURATION:PT30M', 'RRULE:FREQ=WEEKLY',
    `SUMMARY:${safe(`Call ${elder}`)}`,
    `DESCRIPTION:${safe(`The words you know fade if you don't use them.\n${url}`)}`, `URL:${url}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${safe(`Call ${elder}`)}`, 'TRIGGER:PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}

export function saveFile(name, text, type) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

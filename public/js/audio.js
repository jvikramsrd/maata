// Recording, cutting and playing. Everything is turned into 16 kHz mono WAV,
// the format Saaras works best with, and which can be cut at exact times.
export const RATE = 16000;
const LIMIT = 28_000; // Saaras takes 30 seconds per request

export function encodeWav(samples) {
  const b = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const put = (at, s) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  put(0, 'RIFF'); b.setUint32(4, 36 + samples.length * 2, true); put(8, 'WAVEfmt ');
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, RATE, true); b.setUint32(28, RATE * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  put(36, 'data'); b.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    b.setInt16(44 + i * 2, s < 0 ? s * 32768 : s * 32767, true);
  }
  return new Uint8Array(b.buffer);
}

// Cuts one word out of a recording made by encodeWav.
export function cutWav(wav, start, end) {
  const from = 44 + Math.max(0, Math.floor(start * RATE)) * 2;
  const to = Math.min(wav.length, 44 + Math.ceil(end * RATE) * 2);
  if (to - from < 200) return null;
  const pcm = new Int16Array(wav.slice(from, to).buffer);
  return encodeWav(Float32Array.from(pcm, (v) => v / 32768));
}

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function toWav(blob) {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * RATE), RATE);
    const src = off.createBufferSource();
    src.buffer = decoded; src.connect(off.destination); src.start();
    return encodeWav((await off.startRendering()).getChannelData(0));
  } finally { ctx.close(); }
}

export async function record({ onlimit } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  recording = true;
  playing?.pause();
  const rec = new MediaRecorder(stream);
  const parts = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const ended = new Promise((r) => { rec.onstop = r; });
  const began = Date.now();
  rec.start();
  const timer = setTimeout(() => onlimit?.(), LIMIT);
  return {
    async stop() {
      clearTimeout(timer);
      if (rec.state !== 'inactive') rec.stop();
      await ended;
      recording = false;
      stream.getTracks().forEach((t) => t.stop());
      if (Date.now() - began < 400) return null; // a slip of the finger
      return toWav(new Blob(parts, { type: rec.mimeType }));
    },
  };
}

let playing;
let recording = false;
export function play(source) {
  playing?.pause();
  if (recording) return Promise.resolve(); // never talk over someone being recorded
  const bytes = typeof source === 'string' ? fromBase64(source) : source;
  const riff = bytes[0] === 82 && bytes[1] === 73;
  const url = URL.createObjectURL(new Blob([bytes], { type: riff ? 'audio/wav' : 'audio/mpeg' }));
  const a = new Audio(url);
  playing = a;
  return new Promise((done) => {
    const end = () => { URL.revokeObjectURL(url); done(); };
    a.onended = end; a.onerror = end; a.onpause = end;
    a.play().catch(end);
  });
}

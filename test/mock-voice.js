// A stand-in for Sarvam Voice Agents. It rings nobody. Shapes follow the published
// API reference (checked 25 Dec 2026).
import http from 'node:http';

const only = (o, keys) => Object.keys(o).filter((k) => !keys.includes(k));

export function createVoiceMock() {
  const calls = [];
  const state = { status: 'connected', ended: true, said: ['హలో, ఎవరు?', 'కన్నా, అన్నం తిన్నాను. పండక్కి ఊరికి రా.'], fail: 0, hang: false, reads: 0, app: '', pause: 0, heard: [] };

  // Plays the voice agent and her, against the app at `state.app`: she says each line,
  // the agent hands it over, and whatever comes back is what she hears.
  async function talk(key) {
    const tell = (step, body) => fetch(`${state.app}/api/phone/${step}`, { method: 'POST', body: JSON.stringify({ call: key, ...body }) }).then((r) => r.json());
    let said = [...state.said, '']; let next = 'listen';
    while (next !== 'end' && said.length) {
      await new Promise((ok) => setTimeout(ok, state.pause));
      const r = await tell('turn', { said: next === 'wait' ? '' : said.shift() });
      state.heard.push(r.say); next = r.next;
      if (next === 'listen' && said.length === 1) break; // she has nothing more to say and hangs up
    }
    state.ended = true;
    await tell('over', {});
  }

  const server = http.createServer(async (req, res) => {
    const parts = []; for await (const p of req) parts.push(p);
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.headers['x-api-key'] !== 'voice-key') return send(403, { detail: 'key' });
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST' && url.pathname === '/api/outbounds/v1/orgs/org/workspaces/ws/outbounds') {
      const b = JSON.parse(Buffer.concat(parts));
      calls.push(b);
      if (state.hang) return req.socket.destroy();
      if (state.fail) return send(state.fail, { detail: b.user_config.user_phone_number });
      const a = b.app_config;
      if (only(b, ['app_config', 'user_config', 'webhook_config']).length || only(a, ['app_id', 'app_version', 'connection_config', 'agent_variables', 'app_type', 'app_overrides']).length
        || only(a.app_overrides, ['initial_bot_message', 'initial_state_name', 'initial_language_name']).length
        || !Number.isInteger(a.app_version) || !a.connection_config.connection_id || !a.connection_config.agent_phone_number
        || !['Telugu', 'Hindi'].includes(a.app_overrides.initial_language_name)) return send(422, { detail: 'shape' });
      if (state.app) talk(a.agent_variables.call_key).catch((e) => console.error(e.message));
      return send(200, { attempt_id: `att-${calls.length}` });
    }
    if (url.pathname === '/api/analytics/v1/org/ws/agent/attempts') {
      state.reads += 1;
      const [f] = JSON.parse(url.searchParams.get('filter_conditions'));
      if (!(Date.parse(url.searchParams.get('end_datetime')) > Date.parse(url.searchParams.get('start_datetime')))) return send(422, {});
      const up = state.status === 'connected';
      return send(200, { items: state.status ? [{ attempt_id: f.value, connectivity_status: state.status, ended_by: 'USER_ENDS',
        interaction_id: up ? '20261225/abc' : null, end_datetime: up && state.ended ? '2026-12-25T05:14:31' : null, user_contact: '+919876543210' }] : [], total: 1 });
    }
    if (url.pathname === '/api/analytics/v1/org/ws/agent/transcripts/20261225%2Fabc') {
      return send(200, { interaction_id: '20261225/abc', messages: [
        { turn_id: 0, role: 'assistant', content: 'నమస్కారం', language_name: 'Telugu' },
        ...state.said.map((content, i) => ({ turn_id: i * 2 + 1, role: 'user', content, language_name: 'Telugu' })),
      ] });
    }
    return send(404, { detail: 'no such path' });
  });
  return { server, calls, state };
}

export const VOICE_ENV = {
  VOICE_KEY: 'voice-key', VOICE_ORG: 'org', VOICE_WORKSPACE: 'ws', VOICE_AGENT: 'agent', VOICE_AGENT_VERSION: '3',
  VOICE_CONNECTION: 'conn', VOICE_FROM: '+918000000000', CALL_PIN: '482913',
};

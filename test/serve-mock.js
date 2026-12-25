// Runs the whole app against the mock API: node test/serve-mock.js
import { createMock } from './mock-sarvam.js';
import { createVoiceMock, VOICE_ENV } from './mock-voice.js';
import { createApp } from '../server.js';
const mock = createMock();
mock.server.listen(4100, '127.0.0.1');
createVoiceMock().server.listen(4200, '127.0.0.1'); // rings nobody
createApp({ key: 'mock', base: 'http://127.0.0.1:4100', perMinute: 1000, backoff: 1, env: VOICE_ENV, phone: { base: 'http://127.0.0.1:4200', every: 1000 } }).listen(4000, () => console.log('http://localhost:4000 (mock voices and translations)'));

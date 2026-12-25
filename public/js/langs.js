// Adding a language means adding one entry here and having a native speaker
// read it. Everything else (hearing, speaking, translating) already covers it.
export const LANGS = {
  te: {
    name: 'Telugu', own: 'తెలుగు', code: 'te-IN', script: 'Telugu', call: 'Ammamma',
    ttsModel: 'bulbul:v4-flash', voice: 'kavitha_te_conversation',
    forms: { casual: 'నువ్వు, ఉండు, చేయి, ఉన్నావా', respectful: 'మీరు, ఉండండి, చేయండి, ఉన్నారా' },
    pet: ['కన్నా', 'కన్నమ్మ', 'బంగారం', 'చిన్నా', 'నాన్నా', 'బుజ్జి'],
    example: { said: 'బాబూ, చెరువుకి వెళ్ళి చేపలు తెచ్చాను.', gloss: { english: 'Dear boy, I went to the lake and brought fish.', links: [
      { surface: 'బాబూ', native: 'బాబు', kind: 'person', english: 'Dear boy' },
      { surface: 'చెరువుకి', native: 'చెరువు', kind: 'place', english: 'lake' },
      { surface: 'చేపలు', native: 'చేప', kind: 'food', english: 'fish' }] } },
    elder: {
      hello: 'నమస్కారం',
      from: (n) => `${n} మీతో మాట్లాడాలనుకుంటున్నారు.`,
      consent: 'మీ గొంతు రికార్డ్ అయి, వాళ్ళ ఫోన్‌లో ఉంటుంది.',
      start: 'సరే, మొదలుపెట్టండి',
      talk: 'నొక్కి మాట్లాడండి', stop: 'అయిపోయింది, పంపండి',
      sending: 'పంపుతున్నాం', sent: 'పంపాం. జవాబు కోసం ఆగండి.',
      again: 'మళ్ళీ వినండి', fail: 'పంపలేకపోయాం. మళ్ళీ చెప్పండి.',
      mic: 'మైక్ వాడటానికి అనుమతి ఇవ్వండి.',
    },
    // What an ordinary phone says to her. The first line says at once that this is a
    // machine, who is calling, and that her words are recorded and passed on.
    phone: {
      ring: (young, message) => `నమస్కారం. ఇది ${young} తరఫున వచ్చిన ఆటోమేటిక్ కాల్. నేను కంప్యూటర్ గొంతుని. మీ మాటలు రికార్డ్ అయి, అనువాదమై వెంటనే వాళ్ళకి చేరతాయి. వాళ్ళ జవాబు నేను మీకు చెప్తాను. వాళ్ళు చెప్పిన మాట: ${message}`,
      wait: 'ఒక్క నిమిషం, జవాబు వస్తోంది.',
      bye: 'ఈ కాల్ ఇక్కడితో ముగుస్తోంది. ఉంటాను, నమస్కారం.',
    },
  },
  hi: {
    name: 'Hindi', own: 'हिन्दी', code: 'hi-IN', script: 'Devanagari', call: 'Nani',
    ttsModel: 'bulbul:v4-flash', voice: 'aparna_hi_customer',
    forms: { casual: 'तुम or तू, करो, रहो, हो', respectful: 'आप, कीजिए, रहिए, हैं' },
    pet: ['लाडो', 'लाडले', 'गुड़िया'],
    example: { said: 'बच्चों, नदी से मछलियाँ लाई हूँ।', gloss: { english: 'Children, I have brought fish from the river.', links: [
      { surface: 'बच्चों', native: 'बच्चा', kind: 'person', english: 'Children' },
      { surface: 'नदी', native: 'नदी', kind: 'place', english: 'river' },
      { surface: 'मछलियाँ', native: 'मछली', kind: 'food', english: 'fish' }] } },
    elder: {
      hello: 'नमस्ते',
      from: (n) => `${n} आपसे बात करना चाहते हैं।`,
      consent: 'आपकी आवाज़ रिकॉर्ड होगी और उनके फ़ोन में रहेगी।',
      start: 'ठीक है, शुरू करें',
      talk: 'दबाकर बोलिए', stop: 'हो गया, भेज दें',
      sending: 'भेज रहे हैं', sent: 'भेज दिया। जवाब का इंतज़ार करें।',
      again: 'फिर से सुनें', fail: 'नहीं भेज पाए। फिर से बोलिए।',
      mic: 'माइक इस्तेमाल करने की अनुमति दें।',
    },
    phone: {
      ring: (young, message) => `नमस्ते। यह ${young} की ओर से एक ऑटोमैटिक कॉल है। मैं कंप्यूटर की आवाज़ हूँ। आपकी बात रिकॉर्ड होगी और अनुवाद होकर तुरंत उन तक पहुँचेगी। उनका जवाब मैं आपको बताऊँगी। उनका संदेश है: ${message}`,
      wait: 'एक मिनट, जवाब आ रहा है।',
      bye: 'यह कॉल अब ख़त्म हो रही है। नमस्ते।',
    },
  },
};

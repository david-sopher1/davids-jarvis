/* voice.js — free browser voice I/O (Web Speech API). No API key required.
   Exposes: JVoice.listen(onText, onStateChange), JVoice.speak(text), JVoice.stopSpeaking(),
            JVoice.supported */

window.JVoice = (function () {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supported = { stt: !!SR, tts: "speechSynthesis" in window };
  let recognizing = false;
  let rec = null;
  let voice = null;

  function pickVoice() {
    if (!supported.tts) return;
    const voices = speechSynthesis.getVoices();
    // prefer a crisp UK/US male-ish voice for the JARVIS vibe, else default
    voice =
      voices.find((v) => /en-GB/i.test(v.lang) && /male|daniel|george|ryan/i.test(v.name)) ||
      voices.find((v) => /en-GB/i.test(v.lang)) ||
      voices.find((v) => /en-US/i.test(v.lang) && /david|mark|guy/i.test(v.name)) ||
      voices.find((v) => /en/i.test(v.lang)) ||
      null;
  }
  if (supported.tts) {
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }

  function listen(onText, onState) {
    if (!supported.stt) return alert("Voice input isn't supported in this browser. Try Chrome or Edge.");
    if (recognizing) { rec && rec.stop(); return; }
    rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => { recognizing = true; onState && onState(true); };
    rec.onend = () => { recognizing = false; onState && onState(false); };
    rec.onerror = () => { recognizing = false; onState && onState(false); };
    rec.onresult = (e) => {
      const text = e.results[0][0].transcript;
      if (text && onText) onText(text);
    };
    rec.start();
  }

  function speak(text) {
    if (!supported.tts || !text) return;
    speechSynthesis.cancel();
    // strip markdown-ish noise for cleaner speech
    const clean = text
      .replace(/[*_#`>]/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .slice(0, 1200);
    const u = new SpeechSynthesisUtterance(clean);
    if (voice) u.voice = voice;
    u.rate = 1.04;
    u.pitch = 0.92;
    speechSynthesis.speak(u);
  }

  function stopSpeaking() {
    if (supported.tts) speechSynthesis.cancel();
  }

  return { listen, speak, stopSpeaking, supported };
})();

// Voice recording, voice-message playback and post music. No app state in here.

// Cloudinary can serve any upload as MP3, which every browser plays (a WebM recorded
// in Chrome does not play on older iPhones). Fall back to the original file.
const sources = (url) => (/res\.cloudinary\.com\/.+\.\w+$/.test(url) ? [url.replace(/\.\w+$/, ".mp3"), url] : [url]);

function play(el, url, onFail) {
  const list = sources(url); let i = 0;
  el.onerror = () => { if (++i < list.length) { el.src = list[i]; el.play().catch(() => {}); } else onFail?.(); };
  el.src = list[0];
  return el.play();
}

export const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// ---------- recorder ----------
const TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
const EXT = { "audio/mp4": ".m4a", "audio/webm": ".webm", "audio/ogg": ".ogg" };
export const MAX_SECONDS = 120;

export const recorder = {
  active: null,
  // onTick(seconds) runs while recording; it stops by itself at MAX_SECONDS.
  async start(onTick) {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("Bu tarayıcı ses kaydını desteklemiyor.");
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { throw new Error(e.name === "NotFoundError" ? "Mikrofon bulunamadı." : "Mikrofon izni verilmedi. Tarayıcı ayarlarından izin ver."); }
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
    const chunks = []; const t0 = performance.now();
    const rec = { mr, stream, dur: 0 };
    const elapsed = () => Math.min(MAX_SECONDS, (performance.now() - t0) / 1000);
    rec.done = new Promise((res) => {
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = () => {
        rec.dur ||= elapsed(); clearInterval(rec.timer); stream.getTracks().forEach((t) => t.stop());
        const type = (mr.mimeType || "audio/webm").split(";")[0];
        res({ file: new File(chunks, "ses" + (EXT[type] || ".webm"), { type }), dur: Math.max(1, Math.round(rec.dur)) });
      };
    });
    mr.start(500);
    rec.timer = setInterval(() => {
      const s = elapsed(); onTick(s);
      if (s >= MAX_SECONDS && mr.state !== "inactive") mr.stop();
    }, 200);
    this.active = rec;
  },
  async finish() {
    const rec = this.active; if (!rec) return null;
    this.active = null;
    if (rec.mr.state !== "inactive") rec.mr.stop();
    return rec.done;
  },
  cancel() { this.finish(); },
};

// ---------- voice message player ----------
// The chat list is re-rendered on every update, so playback lives outside the DOM and
// paint() re-applies its state to whatever bubble currently shows the message.
export const voice = {
  el: new Audio(), id: null,
  toggle(id, url, onFail) {
    if (this.id === id && !this.el.paused) { this.el.pause(); return; }
    if (this.id === id && this.el.currentTime > 0 && !this.el.ended) { this.el.play(); return; }
    this.id = id;
    play(this.el, url, onFail).catch(() => {});
  },
  stop() { this.el.pause(); this.id = null; this.paint(); },
  paint() {
    document.querySelectorAll("[data-voice]").forEach((b) => {
      const on = b.dataset.voice === this.id; const dur = +b.dataset.dur || (isFinite(this.el.duration) ? this.el.duration : 0);
      b.querySelector(".vp-icon").textContent = on && !this.el.paused ? "pause" : "play_arrow";
      b.querySelector(".vp-bar i").style.width = on && dur ? Math.min(100, (this.el.currentTime / dur) * 100) + "%" : "0%";
      b.querySelector(".vp-time").textContent = on && this.el.currentTime ? fmtTime(this.el.currentTime) : dur ? fmtTime(dur) : "";
    });
  },
};
["play", "pause", "timeupdate", "ended"].forEach((ev) => voice.el.addEventListener(ev, () => { if (ev === "ended") voice.id = null; voice.paint(); }));

// ---------- post music ----------
// One shared element: iPhones only let an element play once a tap has unlocked it.
export const music = {
  el: Object.assign(new Audio(), { loop: true }), url: "",
  play(url) {
    if (!url) return this.stop();
    voice.stop();
    if (this.url === url) { if (this.el.paused) this.el.play().catch(() => {}); return; }
    this.url = url; play(this.el, url).catch(() => {});
  },
  stop() { this.el.pause(); this.url = ""; },
};
const paintMusic = () => document.querySelectorAll("[data-music]").forEach((b) => {
  const on = b.dataset.music === music.url && !music.el.paused;
  b.classList.toggle("playing", on);
  const ic = b.querySelector(".mu-state"); if (ic) ic.textContent = on ? "pause" : "play_arrow";
});
["play", "pause"].forEach((ev) => music.el.addEventListener(ev, paintMusic));

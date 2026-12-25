// Swinder: Tinder-style home, Instagram-style explore / reels / profile / DMs.
import { recorder, voice, music, fmtTime, MAX_SECONDS } from "./audio.js";

const params = new URLSearchParams(location.search);
const DEMO = params.has("demo") || localStorage.getItem("swinder_demo") === "1";
if (params.has("demo")) localStorage.setItem("swinder_demo", params.get("demo") === "0" ? "0" : "1");
let api;
try {
  ({ backend: api } = DEMO && params.get("demo") !== "0" ? await import("./backend-demo.js") : await import("./backend-firebase.js"));
} catch (e) {
  console.error(e);
  document.getElementById("splash").innerHTML = `<div style="text-align:center;padding:24px;color:#8e8e93"><span class="logo">Swinder</span><p style="margin:12px 0 18px">Sunucuya bağlanılamadı. İnternet bağlantını kontrol edip tekrar dene.</p><button class="btn primary" onclick="location.reload()">Tekrar dene</button> <a class="btn" href="?demo=1">Demoyu aç</a></div>`;
  throw e;
}

// ---------------------------------------------------------------- helpers
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (typeof u === "string" && /^(https?:|data:image\/|data:video\/|data:audio\/|blob:)/i.test(u) ? u : "");
const bg = (u) => (safeUrl(u) ? `background-image:url('${esc(safeUrl(u)).replace(/\(|\)/g, (c) => encodeURIComponent(c))}')` : "");
const isVideo = (u) => /\.(mp4|webm|ogg|mov)(\?|$)/i.test(u || "") || /\/video\/upload\//.test(u || "") || /^data:video\//.test(u || "");
const thumb = (u) => (/res\.cloudinary\.com/.test(u) && isVideo(u) ? u.replace(/\.(mp4|webm|ogg|mov)(\?.*)?$/i, ".jpg") : u);
const DEFAULT_AVATAR = "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2a2a2e"/><circle cx="50" cy="38" r="18" fill="#6b6b70"/><path d="M15 92c4-20 18-30 35-30s31 10 35 30z" fill="#6b6b70"/></svg>');
const avatarOf = (u) => safeUrl(u?.avatar) || DEFAULT_AVATAR;
const fmtCount = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(".0", "") + "M" : n >= 1e4 ? (n / 1e3).toFixed(1).replace(".0", "") + "B" : String(n || 0));
const VERIFIED = `<svg class="verified" viewBox="0 0 40 40"><path fill="#d4af37" d="M19.998 3.094 14.638 0l-2.972 5.15H5.432v6.354L0 14.64 3.094 20 0 25.359l5.432 3.137v5.905h5.975L14.638 40l5.36-3.094L25.358 40l3.232-5.6h6.162v-6.01L40 25.359 36.905 20 40 14.641l-5.248-3.03v-6.46h-6.419L25.358 0l-5.36 3.094Z"/><path fill="#000" d="m17.5 27.3-6.2-6.2 2.4-2.4 3.8 3.8 8.8-8.8 2.4 2.4z"/></svg>`;
const verified = (u) => (u?.isPremium ? VERIFIED : "");

function timeAgo(t) {
  if (!t) return "";
  const s = Math.max(1, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return s + " sn";
  const m = s / 60, h = m / 60, d = h / 24, w = d / 7;
  if (m < 60) return Math.floor(m) + " dk";
  if (h < 24) return Math.floor(h) + " sa";
  if (d < 7) return Math.floor(d) + " g";
  if (w < 52) return Math.floor(w) + " h";
  return Math.floor(d / 365) + " y";
}
function age(bd) {
  if (!bd) return "";
  const b = new Date(bd); if (isNaN(b)) return "";
  const n = new Date(); let a = n.getFullYear() - b.getFullYear();
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--;
  return a > 0 && a < 120 ? a : "";
}
function distanceKm(a, b) {
  if (!a?.lat || !b?.lat) return null;
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
let toastTimer;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), Math.max(2200, msg.length * 70));
}
const busy = async (btn, label, fn) => {
  const old = btn.innerHTML; btn.disabled = true; btn.textContent = label;
  try { return await fn(); } catch (e) { console.error(e); toast(e.message || "Bir hata oluştu"); } finally { btn.disabled = false; btn.innerHTML = old; }
};

// ---------------------------------------------------------------- uploads
// Phone photos are often 5-15 MB (or HEIC, which many services reject). Re-encode
// images to JPEG at a sane size before uploading; videos are sent as-is.
async function compressImage(file, maxSide = 1600, quality = 0.85) {
  const isImg = file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name || "");
  if (!isImg || file.type === "image/gif") return file;
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch {
    src = await new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error("Bu fotoğraf biçimi açılamadı. JPEG veya PNG dene.")); img.src = URL.createObjectURL(file); });
  }
  const w = src.width, h = src.height, k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", quality));
  if (!blob) return file;
  return new File([blob], (file.name || "foto").replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
}
async function uploadFile(file, { maxSide = 1600 } = {}) {
  if (file.type.startsWith("video/") && file.size > 95 * 1024 * 1024) throw new Error("Video çok büyük (en fazla 95 MB).");
  if (file.type.startsWith("audio/") && file.size > 15 * 1024 * 1024) throw new Error("Ses dosyası çok büyük (en fazla 15 MB).");
  if (!/^(image|video|audio)\//.test(file.type) && !/\.(heic|heif)$/i.test(file.name)) throw new Error("Bu dosya türü yüklenemez.");
  const f = await compressImage(file, maxSide);
  return api.upload(f);
}

// ---------------------------------------------------------------- state
const S = {
  auth: null, me: null, users: {}, byName: {}, posts: [], stories: [], swiped: new Map(), likedMe: new Set(),
  chats: [], notifications: [], seenStories: new Set(JSON.parse(localStorage.getItem("swinder_seen_stories") || "[]")),
  deck: [], history: [], view: "home", profileUid: null, profileTab: "posts", chatId: null,
  saved: new Set(), msgs: [], storyReactions: JSON.parse(localStorage.getItem("swinder_story_rx") || "{}"),
  notiSeenAt: +localStorage.getItem("swinder_noti_seen") || 0,
};
const userByName = (n) => S.byName[n] || null;
const postOwner = (p) => S.users[p.uid] || userByName(p.username) || { displayName: p.username };
// Blocking works both ways: hide people I blocked and people who blocked me.
const isHidden = (uid) => !!uid && !!S.me && uid !== S.me.uid && ((S.me.blocked || []).includes(uid) || (S.users[uid]?.blocked || []).includes(S.me.uid));
const nameHidden = (n) => { const u = userByName(n); return u ? isHidden(u.uid) : false; };
const postHidden = (p) => isHidden(postOwner(p).uid);
const INTERESTS = ["✈️ Seyahat", "🎵 Müzik", "☕ Kahve", "📚 Kitap", "🎬 Sinema", "📷 Fotoğraf", "🏋️ Spor", "🧘 Yoga",
  "🏔️ Doğa", "🏕️ Kamp", "🌊 Deniz", "🍳 Yemek", "🍣 Sushi", "🍷 Şarap", "🎮 Oyun", "💻 Teknoloji", "🎨 Sanat", "💃 Dans",
  "🎸 Gitar", "🎉 Parti", "🐶 Hayvanlar", "⚽ Futbol", "🏀 Basketbol", "🥗 Sağlıklı yaşam"];
const commonInterests = (u) => (u.interests || []).filter((x) => (S.me.interests || []).includes(x));
const chipsHtml = (u, limit = 99) => (u.interests || []).slice(0, limit).map((x) =>
  `<span class="chip${u.uid !== S.me.uid && (S.me.interests || []).includes(x) ? " on" : ""}">${esc(x)}</span>`).join("");
const myName = () => S.me?.displayName || S.auth?.displayName || "";
// Tell someone about something I did. `key` makes repeats of the same event a no-op.
const tell = (u, type, text, link, key) => u?.uid && u.uid !== S.me.uid && !isHidden(u.uid)
  && api.notify({ id: key, to: u.displayName, toUid: u.uid, from: myName(), text, type, link });
const prefs = () => ({ ageMin: 18, ageMax: 60, showMe: "all", ...(S.me?.prefs || {}), maxDistance: S.me?.maxDistance ?? 100 });

async function loadAll() {
  const [users, posts, stories, sw, saved] = await Promise.all([
    api.getUsers().catch(() => []), api.getPosts().catch(() => []), api.getStories().catch(() => []),
    api.getSwipes().catch(() => ({ swiped: new Map(), likedMe: new Set() })),
    api.getSaved().catch(() => []),
  ]);
  S.users = {}; S.byName = {};
  users.forEach((u) => { S.users[u.uid] = u; if (u.displayName) S.byName[u.displayName] = u; });
  S.me = S.users[S.auth.uid] || { uid: S.auth.uid, displayName: S.auth.displayName, followers: [], following: [], closeFriends: [] };
  S.users[S.me.uid] = S.me;
  S.posts = posts; S.stories = stories; S.swiped = sw.swiped; S.likedMe = sw.likedMe; S.saved = new Set(saved);
}
async function refreshUsers() {
  const users = await api.getUsers();
  users.forEach((u) => { S.users[u.uid] = u; if (u.displayName) S.byName[u.displayName] = u; });
  S.me = S.users[S.auth.uid] || S.me;
}

// ---------------------------------------------------------------- router
const VIEWS = ["home", "explore", "reels", "messages", "profile"];
function parseHash() {
  const [, view = "home", arg = null] = location.hash.split("/");
  return { view: VIEWS.includes(view) ? view : "home", arg: arg ? decodeURIComponent(arg) : null };
}
function go(view, arg) { location.hash = "#/" + view + (arg ? "/" + encodeURIComponent(arg) : ""); }
function route() {
  if (!S.me) return;
  // Links from notifications and shares: #/post/<id>, #/story/<uid>, #/messages/<chatId>.
  // Swap in the plain view so going back does not reopen them.
  const deep = location.hash.match(/^#\/(post|story|messages)\/(.+)$/);
  if (deep) {
    const plain = { post: "explore", story: "home", messages: "messages" }[deep[1]];
    history.replaceState(null, "", location.pathname + location.search + "#/" + plain);
  }
  const { view, arg } = parseHash();
  S.view = view;
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
  $$("#nav button").forEach((b) => b.classList.toggle("active", b.dataset.nav === view && !(view === "profile" && arg && arg !== S.me.uid)));
  if (view !== "reels") pauseReels();
  if (view === "home") renderHome();
  if (view === "explore") renderExplore();
  if (view === "reels") renderReels();
  if (view === "messages") renderMessages();
  if (view === "profile") renderProfile(arg || S.me.uid);
  if (view !== "messages" && S.chatId) closeChat();
  if (deep) {
    const id = decodeURIComponent(deep[2]);
    if (deep[1] === "post") { if (S.posts.some((p) => p.id === id)) openPost(id); else toast("Gönderi artık mevcut değil"); }
    if (deep[1] === "story") { if (storyGroups().some((g) => g.user.uid === id)) openStories(id); else toast("Hikayenin süresi dolmuş"); }
    if (deep[1] === "messages") openChat(id);
  }
}
window.addEventListener("hashchange", route);

// ---------------------------------------------------------------- HOME (swipe)
function renderHome() { renderStories(); if (!$("#deck").children.length || !S.deck.length) buildDeck(); }

function storyGroups() {
  const groups = new Map();
  S.stories.forEach((s) => {
    const owner = S.users[s.uid] || userByName(s.username);
    if (!owner || isHidden(owner.uid)) return;
    if (s.isCloseFriends && owner.uid !== S.me.uid && !(owner.closeFriends || []).includes(S.me.uid)) return;
    if (!groups.has(owner.uid)) groups.set(owner.uid, { user: owner, items: [] });
    groups.get(owner.uid).items.push(s);
  });
  const arr = [...groups.values()];
  const unseen = (g) => g.items.some((i) => !S.seenStories.has(i.id));
  const following = new Set(S.me.following || []);
  arr.sort((a, b) => (b.user.uid === S.me.uid) - (a.user.uid === S.me.uid) || unseen(b) - unseen(a) || following.has(b.user.uid) - following.has(a.user.uid));
  return arr;
}
function renderStories() {
  const groups = storyGroups();
  const mine = groups.find((g) => g.user.uid === S.me.uid);
  let html = `<div class="story" data-action="${mine ? "open-story" : "create-story"}" data-uid="${esc(S.me.uid)}">
      <div class="ring ${mine ? "" : "none"}" style="position:relative"><div class="avatar" style="${bg(avatarOf(S.me))}"></div>${mine ? "" : '<b class="plus">+</b>'}</div><span>Hikayen</span></div>`;
  groups.filter((g) => g !== mine).forEach((g) => {
    const seen = g.items.every((i) => S.seenStories.has(i.id));
    const cf = g.items.some((i) => i.isCloseFriends);
    html += `<div class="story" data-action="open-story" data-uid="${esc(g.user.uid)}"><div class="ring ${seen ? "seen" : cf ? "cf" : ""}"><div class="avatar" style="${bg(avatarOf(g.user))}"></div></div><span>${esc(g.user.displayName)}</span></div>`;
  });
  $("#stories").innerHTML = html;
}

function candidates() {
  const p = prefs();
  return Object.values(S.users).filter((u) => {
    if (!u.displayName || u.uid === S.me.uid || S.swiped.has(u.uid) || isHidden(u.uid)) return false;
    if (u.ghostMode && !S.likedMe.has(u.uid)) return false;
    const d = distanceKm(S.me, u);
    if (d != null && d > p.maxDistance) return false;
    const a = age(u.birthdate);
    if (a && (a < p.ageMin || a > p.ageMax)) return false;
    if (p.showMe !== "all" && u.gender && u.gender !== p.showMe) return false;
    return true;
  }).map((u) => ({ u, r: Math.random() }))
    .sort((a, b) => S.likedMe.has(b.u.uid) - S.likedMe.has(a.u.uid) || commonInterests(b.u).length - commonInterests(a.u).length
      || (b.u.isPremium ? 1 : 0) - (a.u.isPremium ? 1 : 0) || a.r - b.r)
    .map((x) => x.u);
}
function photosOf(u) {
  const list = [];
  if (safeUrl(u.avatar)) list.push(u.avatar);
  (u.photos || []).forEach((x) => safeUrl(x) && list.push(x));
  S.posts.filter((p) => !p.isArchived && !postHidden(p) && (p.uid === u.uid || p.username === u.displayName)).forEach((p) => p.imageUrls.forEach((x) => !isVideo(x) && list.push(x)));
  return [...new Set(list)].slice(0, 9).concat(list.length ? [] : [DEFAULT_AVATAR]);
}
function buildDeck() {
  S.deck = candidates();
  const deck = $("#deck"); deck.innerHTML = "";
  if (!S.deck.length) {
    deck.innerHTML = `<div class="empty" style="height:100%"><div class="pulse" style="${bg(avatarOf(S.me))}"></div><b style="color:var(--text)">Yakınında kimse kalmadı</b><span>Filtrelerini genişlet ya da daha sonra tekrar bak.</span><button class="btn" data-action="prefs">Filtreleri aç</button></div>`;
    $("#deck-actions").style.visibility = "hidden";
    return;
  }
  $("#deck-actions").style.visibility = "visible";
  S.deck.slice(0, 3).reverse().forEach((u) => deck.appendChild(makeCard(u)));
  bindTopCard();
}
function makeCard(u) {
  const photos = photosOf(u);
  const d = distanceKm(S.me, u);
  const el = document.createElement("div");
  el.className = "card"; el.dataset.uid = u.uid; el.dataset.i = 0;
  el.innerHTML = `<div class="photos" style="${bg(photos[0])}"></div>
    ${photos.length > 1 ? `<div class="bars">${photos.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}</div>` : ""}
    <div class="shade"></div>
    <div class="stamp like">LIKE</div><div class="stamp nope">NOPE</div><div class="stamp super">SÜPER</div>
    <div class="info">
      <div class="name">${esc(u.displayName)}<small>${age(u.birthdate)}</small>${verified(u)}</div>
      ${S.likedMe.has(u.uid) ? `<div class="meta" style="color:var(--gold)"><span class="material-symbols-outlined filled" style="font-size:16px">favorite</span>Seni beğendi</div>` : ""}
      ${d != null ? `<div class="meta"><span class="material-symbols-outlined" style="font-size:16px">location_on</span>${Math.max(1, Math.round(d))} km uzakta</div>` : ""}
      ${u.bio ? `<div class="bio">${esc(u.bio)}</div>` : ""}
      ${(u.interests || []).length ? `<div class="chips card-chips">${chipsHtml(u, 4)}</div>` : ""}
    </div>
    <button class="info-btn" data-action="card-profile"><span class="material-symbols-outlined" style="font-size:20px">arrow_upward</span></button>`;
  el._photos = photos;
  return el;
}
function bindTopCard() {
  const card = $("#deck").lastElementChild;
  if (!card || card._bound || !card.classList.contains("card")) return;
  card._bound = true;
  let sx = 0, sy = 0, dx = 0, dy = 0, dragging = false, moved = false, t0 = 0;
  const stamps = { like: $(".stamp.like", card), nope: $(".stamp.nope", card), super: $(".stamp.super", card) };
  card.addEventListener("pointerdown", (e) => {
    if (e.target.closest("[data-action]")) return;
    dragging = true; moved = false; sx = e.clientX; sy = e.clientY; dx = dy = 0; t0 = Date.now();
    card.setPointerCapture(e.pointerId); card.style.transition = "none";
  });
  card.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    dx = e.clientX - sx; dy = e.clientY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
    stamps.like.style.opacity = Math.max(0, Math.min(1, dx / 100));
    stamps.nope.style.opacity = Math.max(0, Math.min(1, -dx / 100));
    stamps.super.style.opacity = Math.max(0, Math.min(1, (-dy - Math.abs(dx)) / 100));
  });
  const end = (e) => {
    if (!dragging) return; dragging = false;
    const v = Math.abs(dx) / Math.max(1, Date.now() - t0);
    if (!moved) { // tap: cycle photos
      const r = card.getBoundingClientRect();
      cyclePhoto(card, e.clientX - r.left > r.width / 2 ? 1 : -1);
      return;
    }
    if (-dy > 120 && Math.abs(dx) < 90) return flyOut(card, "super");
    if (dx > 110 || (dx > 40 && v > 0.6)) return flyOut(card, "right");
    if (dx < -110 || (dx < -40 && v > 0.6)) return flyOut(card, "left");
    card.style.transition = "transform .3s cubic-bezier(.2,.9,.3,1.3)"; card.style.transform = "";
    Object.values(stamps).forEach((s) => (s.style.opacity = 0));
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);
}
function cyclePhoto(card, dir) {
  const p = card._photos; if (!p || p.length < 2) return;
  let i = (+card.dataset.i + dir + p.length) % p.length; card.dataset.i = i;
  $(".photos", card).setAttribute("style", bg(p[i]));
  $$(".bars i", card).forEach((b, j) => b.classList.toggle("on", j === i));
}
function flyOut(card, dir) {
  const uid = card.dataset.uid;
  const W = window.innerWidth * 1.2;
  const [x, y, r] = dir === "right" ? [W, 40, 30] : dir === "left" ? [-W, 40, -30] : [0, -window.innerHeight, 0];
  card.style.transition = "transform .4s ease-out, opacity .4s"; card.style.transform = `translate(${x}px, ${y}px) rotate(${r}deg)`; card.style.opacity = 0;
  const stamp = { right: "like", left: "nope", super: "super" }[dir];
  $(".stamp." + stamp, card).style.opacity = 1;
  card.style.pointerEvents = "none";
  setTimeout(() => card.remove(), 400);
  S.deck = S.deck.filter((u) => u.uid !== uid);
  const next = S.deck[2];
  if (next && !$(`#deck .card[data-uid="${CSS.escape(next.uid)}"]`)) $("#deck").prepend(makeCard(next));
  setTimeout(() => { bindTopCard(); if (!S.deck.length) buildDeck(); }, 380);
  doSwipe(uid, dir);
}
async function doSwipe(uid, dir) {
  const u = S.users[uid];
  S.swiped.set(uid, dir); S.history.push(uid);
  try {
    const chatId = await api.swipe(uid, dir, myName(), u.displayName);
    if (chatId) { showMatch(u, chatId); tell(u, "match", "ile eşleştin! 🔥", "#/messages/" + chatId, "match_" + chatId); }
    else if (dir === "super") tell(u, "super", "sana süper beğeni gönderdi ⭐", "#/profile/" + S.me.uid, `super_${S.me.uid}_${uid}`);
  } catch (e) { console.error(e); toast("Kaydırma kaydedilemedi"); }
}
function swipeButton(dir) {
  const card = $("#deck").lastElementChild;
  if (card?.classList.contains("card")) flyOut(card, dir);
}
async function undo() {
  const uid = S.history.pop();
  if (!uid) return toast("Geri alınacak kaydırma yok");
  S.swiped.delete(uid);
  await api.undoSwipe(uid).catch(() => {});
  const u = S.users[uid]; S.deck.unshift(u);
  const c = makeCard(u); $("#deck").appendChild(c);
  if ($("#deck .empty")) { buildDeck(); return; }
  c.style.transform = "translateY(-30px) scale(.95)"; c.style.opacity = 0;
  requestAnimationFrame(() => { c.style.transition = "all .3s"; c.style.transform = ""; c.style.opacity = 1; });
  bindTopCard();
}
function showMatch(u, chatId) {
  $("#match-text").innerHTML = `Sen ve <b style="color:var(--text)">${esc(u.displayName)}</b> birbirinizi beğendiniz.`;
  $("#match-me").setAttribute("style", bg(avatarOf(S.me)));
  $("#match-them").setAttribute("style", bg(avatarOf(u)));
  $("#match-msg").onclick = () => { $("#match").classList.remove("open"); go("messages"); openChat(chatId); };
  $("#match").classList.add("open");
}

// ---------------------------------------------------------------- STORIES viewer
const SV = { groups: [], g: 0, i: 0, timer: null, start: 0, dur: 5000 };
function openStories(uid) {
  SV.groups = storyGroups();
  SV.g = Math.max(0, SV.groups.findIndex((g) => g.user.uid === uid));
  if (!SV.groups.length) return;
  const items = SV.groups[SV.g].items;
  SV.i = Math.max(0, items.findIndex((i) => !S.seenStories.has(i.id)));
  $("#story-view").classList.add("open");
  showStory();
}
function showStory() {
  cancelAnimationFrame(SV.timer);
  const g = SV.groups[SV.g]; const s = g?.items[SV.i];
  if (!s) return closeStories();
  const own = g.user.uid === S.me.uid;
  if (!own && !S.seenStories.has(s.id)) api.viewStory(s.id, myName()).catch(() => {});
  S.seenStories.add(s.id);
  localStorage.setItem("swinder_seen_stories", JSON.stringify([...S.seenStories].slice(-500)));
  $("#sv-progress").innerHTML = g.items.map((_, k) => `<i><b style="width:${k < SV.i ? 100 : 0}%"></b></i>`).join("");
  $("#sv-avatar").setAttribute("style", bg(avatarOf(g.user)));
  $("#sv-name").innerHTML = esc(g.user.displayName) + (s.isCloseFriends ? ' <span style="color:#2ecc71;font-size:11px">● Yakın arkadaşlar</span>' : "");
  $("#sv-time").textContent = timeAgo(s.createdAt);
  $("#sv-reply").classList.toggle("hidden", own);
  $("#sv-react").classList.toggle("hidden", own); $("#sv-views").classList.toggle("hidden", !own);
  if (own) loadStoryViewers(s.id); else paintStoryReactions(s.id);
  const url = safeUrl(s.imageUrl);
  const media = $("#sv-media");
  if (isVideo(url)) {
    media.innerHTML = `<video src="${esc(url)}" autoplay playsinline></video>`;
    const v = $("video", media);
    v.onloadedmetadata = () => { SV.dur = (v.duration || 5) * 1000; };
    SV.dur = 15000;
  } else { media.innerHTML = `<img src="${esc(url)}" alt="">`; SV.dur = 5000; }
  SV.start = performance.now();
  const bar = $$("#sv-progress b")[SV.i];
  let last = SV.start;
  const tick = (t) => {
    // Hold the story while its viewer is typing a reply or looking at the viewers list.
    const hold = $("#sv-reply-input") === document.activeElement || $("#sheet").classList.contains("open");
    const v = $("#sv-media video");
    if (v && hold !== v.paused && !v.ended) hold ? v.pause() : v.play().catch(() => {});
    if (hold) SV.start += t - last;
    last = t;
    if (hold) { SV.timer = requestAnimationFrame(tick); return; }
    const p = Math.min(1, (t - SV.start) / SV.dur);
    bar.style.width = p * 100 + "%";
    if (p >= 1) return storyStep(1);
    SV.timer = requestAnimationFrame(tick);
  };
  SV.timer = requestAnimationFrame(tick);
}
function storyStep(d) {
  const g = SV.groups[SV.g];
  SV.i += d;
  if (SV.i < 0) { SV.g--; if (SV.g < 0) { SV.g = 0; SV.i = 0; } else SV.i = SV.groups[SV.g].items.length - 1; }
  else if (SV.i >= g.items.length) { SV.g++; SV.i = 0; }
  if (SV.g >= SV.groups.length) return closeStories();
  showStory();
}
function closeStories() {
  cancelAnimationFrame(SV.timer);
  $("#story-view").classList.remove("open"); $("#sv-media").innerHTML = "";
  if (S.view === "home") renderStories();
  if (S.view === "profile") renderProfile(S.profileUid);
}
const STORY_EMOJIS = ["❤️", "🔥", "😂", "😮", "😢", "👏"];
const currentStory = () => SV.groups[SV.g]?.items[SV.i];
function paintStoryReactions(id) {
  $("#sv-react").innerHTML = STORY_EMOJIS.map((e) => `<button data-action="story-react" data-e="${e}" class="${S.storyReactions[id] === e ? "on" : ""}">${e}</button>`).join("");
}
async function reactToStory(emoji) {
  const s = currentStory(), owner = SV.groups[SV.g].user; if (!s) return;
  const next = S.storyReactions[s.id] === emoji ? null : emoji;
  const prev = S.storyReactions[s.id];
  const set = (v) => {
    if (v) S.storyReactions[s.id] = v; else delete S.storyReactions[s.id];
    localStorage.setItem("swinder_story_rx", JSON.stringify(Object.fromEntries(Object.entries(S.storyReactions).slice(-300))));
    if (currentStory()?.id === s.id) paintStoryReactions(s.id);
  };
  set(next);
  try {
    await api.reactStory(s.id, myName(), next);
    if (next) { toast(`${next} gönderildi`); tell(owner, "story", `hikayene ${next} tepkisi verdi`, "#/story/" + owner.uid, `storyrx_${s.id}_${S.me.uid}`); }
  } catch (e) { console.error(e); set(prev); toast("Tepki gönderilemedi"); }
}
async function loadStoryViewers(id) {
  const btn = $("#sv-views"); btn.innerHTML = '<span class="material-symbols-outlined">visibility</span>';
  SV.viewers = [];
  const list = await api.getStoryViewers(id).catch(() => null);
  if (currentStory()?.id !== id) return;
  SV.viewers = (list || []).filter((v) => !isHidden(v.uid));
  const rx = [...new Set(SV.viewers.map((v) => v.reaction).filter(Boolean))].slice(0, 3).join("");
  btn.innerHTML = `<span class="material-symbols-outlined">visibility</span>${list ? `${SV.viewers.length} görüntüleme ${esc(rx)}` : "Görüntüleyenler okunamadı"}`;
}
function openStoryViewers() {
  openSheet(`${sheetHead("Hikayeni görenler")}
    <div class="sheet-body" style="padding:4px 0">${SV.viewers.map((v) => userRow(S.users[v.uid] || { uid: v.uid, displayName: v.username }, `<span style="font-size:24px">${esc(v.reaction || "")}</span>`)).join("")
      || '<div class="empty"><span class="material-symbols-outlined">visibility</span>Henüz kimse görmedi.</div>'}</div>`);
}
$("#sv-reply").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#sv-reply-input"); const text = input.value.trim(); if (!text) return;
  const owner = SV.groups[SV.g].user; input.value = ""; input.blur();
  const cid = await api.getOrCreateChat(owner.uid, myName(), owner.displayName);
  await api.sendMessage(cid, `↪ Hikayene yanıt: ${text}`, `Hikayene yanıt: ${text}`);
  tell(owner, "message", `hikayene yanıt verdi: ${text}`, "#/messages/" + cid);
  toast("Gönderildi");
});

// ---------------------------------------------------------------- EXPLORE
let searchTimer;
$("#search-input").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderExplore, 150); });
function postTile(p) {
  const u = p.imageUrls[0]; const multi = p.imageUrls.length > 1; const vid = isVideo(u);
  const media = vid && !/res\.cloudinary\.com/.test(u) ? `<video src="${esc(safeUrl(u))}#t=0.5" muted playsinline preload="metadata"></video>` : "";
  return `<div class="tile" data-action="open-post" data-id="${esc(p.id)}" style="${media ? "" : bg(thumb(u))}">${media}
    ${vid ? '<span class="material-symbols-outlined corner filled">movie</span>' : multi ? '<span class="material-symbols-outlined corner filled">filter_none</span>' : ""}
    <div class="hover"><span>♥ ${fmtCount(p.likesCount)}</span></div></div>`;
}
function renderExplore() {
  const q = $("#search-input").value.trim().toLowerCase();
  const body = $("#explore-body");
  if (q) {
    const users = Object.values(S.users).filter((u) => u.displayName && u.uid !== S.me.uid && !isHidden(u.uid) && (u.displayName.toLowerCase().includes(q) || (u.interests || []).some((x) => x.toLowerCase().includes(q)) || u.displayName.toLowerCase().includes(q) || (u.bio || "").toLowerCase().includes(q)));
    const posts = S.posts.filter((p) => !p.isArchived && !postHidden(p) && [p.caption, p.location, p.musicTitle].some((x) => (x || "").toLowerCase().includes(q)));
    body.innerHTML = (users.length ? users.map(userRow).join("") : "") +
      (posts.length ? `<div class="section-title">Gönderiler</div><div class="grid">${posts.map(postTile).join("")}</div>` : "") +
      (!users.length && !posts.length ? `<div class="empty">Sonuç bulunamadı.</div>` : "");
    return;
  }
  const following = new Set(S.me.following || []);
  const suggest = Object.values(S.users).filter((u) => u.displayName && u.uid !== S.me.uid && !following.has(u.uid) && !isHidden(u.uid))
    .sort((a, b) => commonInterests(b).length - commonInterests(a).length).slice(0, 12);
  const posts = S.posts.filter((p) => !p.isArchived && !postHidden(p) && p.uid !== S.me.uid && p.username !== myName())
    .map((p) => ({ p, score: p.likesCount + (isVideo(p.imageUrls[0]) ? 15 : 0) - (Date.now() - p.createdAt) / 36e5 / 6 }))
    .sort((a, b) => b.score - a.score).map((x) => x.p);
  $("#explore-body").scrollTop = 0;
  body.innerHTML = (suggest.length ? `<div class="section-title">Senin için öneriler</div><div class="matches-strip">${suggest.map((u) =>
      `<div class="m" data-action="open-profile" data-uid="${esc(u.uid)}"><div class="avatar" style="${bg(avatarOf(u))};width:66px;height:66px;border-radius:50%;border:2px solid var(--border)"></div><span style="max-width:70px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(u.displayName)}</span></div>`).join("")}</div>` : "") +
    (posts.length ? `<div class="grid explore-grid">${posts.map(postTile).join("")}</div>` : `<div class="empty"><span class="material-symbols-outlined">photo_library</span>Henüz keşfedilecek gönderi yok.</div>`);
}
function userRow(u, extra = "") {
  const d = distanceKm(S.me, u);
  return `<div class="user-row" data-action="open-profile" data-uid="${esc(u.uid)}"><div class="avatar" style="${bg(avatarOf(u))}"></div>
    <div class="t"><b>${esc(u.displayName)}${verified(u)}</b><small>${esc(u.bio || (d != null ? Math.round(d) + " km uzakta" : "Swinder üyesi"))}</small></div>${extra}</div>`;
}

// ---------------------------------------------------------------- REELS
let reelObserver;
function renderReels() {
  const box = $("#reels");
  let list = S.posts.filter((p) => !p.isArchived && !postHidden(p) && isVideo(p.imageUrls[0]));
  if (list.length < 3) list = list.concat(S.posts.filter((p) => !p.isArchived && !postHidden(p) && !isVideo(p.imageUrls[0])));
  if (box.dataset.sig === list.map((p) => p.id).join()) { playVisibleReel(); return; }
  box.dataset.sig = list.map((p) => p.id).join();
  if (!list.length) { box.innerHTML = `<div class="empty" style="height:100%"><span class="material-symbols-outlined">movie</span>Henüz Reels yok. İlk videoyu sen paylaş!</div>`; return; }
  box.innerHTML = list.map((p) => {
    const u = postOwner(p); const url = safeUrl(p.imageUrls[0]); const liked = p.likedBy.includes(myName());
    const following = (S.me.following || []).includes(u.uid);
    return `<div class="reel" data-id="${esc(p.id)}">
      ${isVideo(url) ? `<video src="${esc(url)}" loop playsinline muted preload="metadata"></video>` : `<img src="${esc(url)}" alt="" loading="lazy">`}
      <div class="shade"></div><span class="material-symbols-outlined heart-pop">favorite</span>
      <div class="mute"><span class="material-symbols-outlined">volume_off</span></div>
      <div class="side">
        <button data-action="like" data-id="${esc(p.id)}" class="${liked ? "liked" : ""}"><span class="material-symbols-outlined">favorite</span><span class="n">${fmtCount(p.likesCount)}</span></button>
        <button data-action="comments" data-id="${esc(p.id)}"><span class="material-symbols-outlined">chat_bubble</span><span>Yorum</span></button>
        <button data-action="share" data-id="${esc(p.id)}"><span class="material-symbols-outlined">send</span><span>Gönder</span></button>
        ${saveBtn(p.id)}
        <button data-action="post-menu" data-id="${esc(p.id)}"><span class="material-symbols-outlined">more_horiz</span></button>
      </div>
      <div class="bottom">
        <div class="who"><div class="avatar" data-action="open-profile" data-uid="${esc(u.uid || "")}" style="${bg(avatarOf(u))}"></div>
          <span data-action="open-profile" data-uid="${esc(u.uid || "")}">${esc(u.displayName)}${verified(u)}</span>
          ${u.uid && u.uid !== S.me.uid && !following ? `<button class="btn" data-action="follow" data-uid="${esc(u.uid)}">Takip et</button>` : ""}</div>
        ${p.caption ? `<div class="cap">${esc(p.caption)}</div>` : ""}
        ${tagsHtml(p, false)}
      </div></div>`;
  }).join("");
  reelObserver?.disconnect();
  reelObserver = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (en.isIntersecting && S.view === "reels") playReel(en.target); else $("video", en.target)?.pause();
  }), { threshold: 0.6 });
  $$(".reel", box).forEach((r) => { reelObserver.observe(r); bindReelTaps(r); });
}
let reelsMuted = true;
// A post's own music replaces the sound of its video.
const reelMusic = (r) => safeUrl(S.posts.find((p) => p.id === r.dataset.id)?.musicUrl);
function playReel(r) {
  const v = $("video", r), url = reelMusic(r);
  if (v) { v.muted = reelsMuted || !!url; v.play().catch(() => {}); }
  if (url && !reelsMuted) music.play(url); else music.stop();
}
function bindReelTaps(r) {
  let last = 0, timer;
  r.addEventListener("click", (e) => {
    if (e.target.closest("[data-action]")) return;
    const now = Date.now();
    if (now - last < 300) { clearTimeout(timer); likeReel(r); last = 0; return; }
    last = now;
    timer = setTimeout(() => {
      if (!$("video", r) && !reelMusic(r)) return;
      reelsMuted = !reelsMuted; playReel(r);
      const m = $(".mute", r); $("span", m).textContent = reelsMuted ? "volume_off" : "volume_up";
      m.classList.add("show"); setTimeout(() => m.classList.remove("show"), 700);
    }, 300);
  });
}
function likeReel(r) {
  const h = $(".heart-pop", r); h.classList.remove("go"); void h.offsetWidth; h.classList.add("go");
  const btn = $('[data-action="like"]', r);
  if (!btn.classList.contains("liked")) toggleLike(r.dataset.id);
}
function pauseReels() { $$("#reels video").forEach((v) => v.pause()); music.stop(); }
function playVisibleReel() {
  const box = $("#reels"); const h = box.clientHeight || 1;
  const idx = Math.round(box.scrollTop / h);
  const r = $$(".reel", box)[idx]; if (r) playReel(r);
}

// ---------------------------------------------------------------- POSTS: like/comment/share/detail
async function toggleLike(id) {
  const p = S.posts.find((x) => x.id === id); if (!p) return;
  const liked = !p.likedBy.includes(myName());
  p.likedBy = p.likedBy.filter((n) => n !== myName()); if (liked) p.likedBy.push(myName());
  p.likesCount = Math.max(0, p.likesCount + (liked ? 1 : -1));
  $$(`[data-action="like"][data-id="${CSS.escape(id)}"]`).forEach((b) => {
    b.classList.toggle("liked", liked);
    const n = $(".n", b); if (n) n.textContent = fmtCount(p.likesCount);
    const ic = $(".material-symbols-outlined", b); if (ic) ic.classList.toggle("filled", liked);
  });
  $$(`[data-likes="${CSS.escape(id)}"]`).forEach((el) => (el.textContent = `${p.likesCount} beğenme`));
  try {
    await api.setLike(id, myName(), liked);
    if (liked) tell(postOwner(p), "like", "gönderini beğendi.", "#/post/" + id, `like_${id}_${S.me.uid}`);
  } catch (e) { toast("Beğeni kaydedilemedi"); }
}
const saveBtn = (id) => `<button data-action="save" data-id="${esc(id)}" title="Kaydet"><span class="material-symbols-outlined ${S.saved.has(id) ? "filled" : ""}">bookmark</span></button>`;
async function toggleSave(id) {
  const on = !S.saved.has(id);
  const set = (v) => {
    if (v) S.saved.add(id); else S.saved.delete(id);
    $$(`[data-action="save"][data-id="${CSS.escape(id)}"] .material-symbols-outlined`).forEach((i) => i.classList.toggle("filled", v));
  };
  set(on);
  try { await api.setSaved(id, on); toast(on ? "Kaydedildi" : "Kaydedilenlerden çıkarıldı"); if (S.view === "profile" && S.profileTab === "saved") renderProfile(S.profileUid); }
  catch (e) { console.error(e); set(!on); toast("Kaydedilemedi"); }
}
// Location and music line. Tapping a tag searches for it; the play button (only where the
// post is open on its own) controls the music.
function tagsHtml(p, player) {
  const url = safeUrl(p.musicUrl);
  if (!p.location && !p.musicTitle && !url) return "";
  const title = p.musicTitle || "Orijinal ses";
  return `<div class="tags">
    ${p.location ? `<button data-action="search-tag" data-q="${esc(p.location)}"><span class="material-symbols-outlined">location_on</span>${esc(p.location)}</button>` : ""}
    ${p.musicTitle || url ? `<button data-action="${player && url ? "music" : "search-tag"}" data-q="${esc(title)}" ${url ? `data-music="${esc(url)}"` : ""}><span class="material-symbols-outlined">music_note</span><span class="mu-t">${esc(title)}</span>${player && url ? '<span class="material-symbols-outlined mu-state">play_arrow</span>' : ""}</button>` : ""}
  </div>`;
}
function mediaEl(u, attrs = "") {
  const url = esc(safeUrl(u));
  return isVideo(u) ? `<video src="${url}" controls playsinline loop ${attrs}></video>` : `<img src="${url}" alt="" loading="lazy" ${attrs}>`;
}
function openPost(id) {
  const p = S.posts.find((x) => x.id === id); if (!p) return;
  const u = postOwner(p); const liked = p.likedBy.includes(myName());
  openSheet(`<div class="sheet-head"><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">arrow_back</span></button><span>Gönderi</span><span style="width:40px"></span></div>
    <div class="sheet-body post" style="padding:0">
      <div class="ph"><div class="avatar" style="${bg(avatarOf(u))}"></div><b data-action="open-profile" data-uid="${esc(u.uid || "")}">${esc(u.displayName)}${verified(u)}</b>
        <button class="icon-btn" data-action="post-menu" data-id="${esc(p.id)}"><span class="material-symbols-outlined">more_horiz</span></button></div>
      ${tagsHtml(p, true)}
      <div class="carousel" id="pd-car">${p.imageUrls.map((x) => mediaEl(x, safeUrl(p.musicUrl) && isVideo(x) ? "muted" : "")).join("")}</div>
      ${p.imageUrls.length > 1 ? `<div class="dots" id="pd-dots">${p.imageUrls.map((_, i) => `<i class="${i ? "" : "on"}"></i>`).join("")}</div>` : ""}
      <div class="pa">
        <button data-action="like" data-id="${esc(p.id)}" class="${liked ? "liked" : ""}"><span class="material-symbols-outlined ${liked ? "filled" : ""}">favorite</span></button>
        <button data-action="comments" data-id="${esc(p.id)}"><span class="material-symbols-outlined">chat_bubble</span></button>
        <button data-action="share" data-id="${esc(p.id)}"><span class="material-symbols-outlined">send</span></button>
        <span style="flex:1"></span>${saveBtn(p.id)}
      </div>
      <div class="pt"><b data-likes="${esc(p.id)}">${p.likesCount} beğenme</b><br>${p.caption ? `<b>${esc(u.displayName)}</b> ${esc(p.caption)}<br>` : ""}
        <button class="muted" data-action="comments" data-id="${esc(p.id)}" style="padding:4px 0">Yorumları gör</button><br><small class="muted">${timeAgo(p.createdAt)} önce</small></div>
    </div>`, { full: true });
  if (safeUrl(p.musicUrl)) music.play(p.musicUrl);
  const car = $("#pd-car");
  car?.addEventListener("scroll", () => { const i = Math.round(car.scrollLeft / car.clientWidth); $$("#pd-dots i").forEach((d, k) => d.classList.toggle("on", k === i)); });
  car?.addEventListener("dblclick", () => { if (!p.likedBy.includes(myName())) toggleLike(p.id); });
}
async function openComments(id) {
  const p = S.posts.find((x) => x.id === id); if (!p) return;
  const prev = $("#sheet-inner").innerHTML; const wasOpen = $("#sheet").classList.contains("open");
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Yorumlar</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" id="cm-list"><div class="spinner"></div></div>
    <form class="composer" id="cm-form"><div class="avatar" style="${bg(avatarOf(S.me))};width:34px;height:34px"></div><div class="box"><input type="text" id="cm-input" placeholder="Yorum ekle..." maxlength="500"><button class="send" type="submit">Paylaş</button></div></form>`);
  $("#sheet").dataset.back = wasOpen && /pd-car/.test(prev) ? id : "";
  const load = async () => {
    const list = await api.getComments(id).catch(() => []);
    $("#cm-list").innerHTML = (p.caption ? commentHtml({ username: p.username, text: p.caption, createdAt: p.createdAt }) + '<hr style="border:0;border-top:1px solid var(--border);margin:6px 0">' : "") +
      (list.filter((c) => !isHidden(c.uid) && !nameHidden(c.username)).length ? list.filter((c) => !isHidden(c.uid) && !nameHidden(c.username)).map(commentHtml).join("") : '<div class="empty" style="padding:20px">Henüz yorum yok. İlk yorumu sen yap.</div>');
  };
  await load();
  $("#cm-form").onsubmit = async (e) => {
    e.preventDefault(); const inp = $("#cm-input"); const text = inp.value.trim(); if (!text) return;
    inp.value = "";
    await api.addComment(id, myName(), text);
    tell(postOwner(p), "comment", `gönderine yorum yaptı: ${text.slice(0, 40)}`, "#/post/" + id);
    load();
  };
}
function commentHtml(c) {
  const u = userByName(c.username) || S.users[c.uid] || { displayName: c.username };
  return `<div class="comment"><div class="avatar" style="${bg(avatarOf(u))}" data-action="open-profile" data-uid="${esc(u.uid || "")}"></div><div><b>${esc(u.displayName)}</b> ${esc(c.text)}<br><small>${timeAgo(c.createdAt)}</small></div></div>`;
}
function sharePost(id) {
  const targets = [...S.chats.map((c) => S.users[c.users.find((x) => x !== S.me.uid)]), ...(S.me.following || []).map((u) => S.users[u])]
    .filter(Boolean).filter((u, i, a) => !isHidden(u.uid) && a.findIndex((x) => x.uid === u.uid) === i);
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Gönder</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" style="padding:6px 0">
      <button class="list-btn" data-action="copy-link" data-id="${esc(id)}"><span class="material-symbols-outlined">link</span>Bağlantıyı kopyala</button>
      ${targets.length ? targets.map((u) => userRow(u, `<button class="btn blue" data-action="send-post" data-id="${esc(id)}" data-uid="${esc(u.uid)}">Gönder</button>`)).join("") : '<div class="empty">Mesaj gönderebileceğin kimse yok.</div>'}
    </div>`);
}

function postMenu(id) {
  const p = S.posts.find((x) => x.id === id); if (!p) return;
  const mine = p.uid === S.me.uid || p.username === myName();
  openSheet(`<div class="sheet-body" style="padding:0">
    ${mine ? `<button class="list-btn" data-action="archive-post" data-id="${esc(id)}"><span class="material-symbols-outlined">inventory_2</span>${p.isArchived ? "Arşivden çıkar" : "Arşivle"}</button>
      <button class="list-btn danger" data-action="delete-post" data-id="${esc(id)}"><span class="material-symbols-outlined">delete</span>Sil</button>` :
      `<button class="list-btn" data-action="open-profile" data-uid="${esc(postOwner(p).uid || "")}"><span class="material-symbols-outlined">person</span>Profile git</button>
       <button class="list-btn danger" data-action="report" data-uid="${esc(postOwner(p).uid || "")}" data-post="${esc(id)}"><span class="material-symbols-outlined">flag</span>Şikayet et</button>`}
    <button class="list-btn" data-action="copy-link" data-id="${esc(id)}"><span class="material-symbols-outlined">link</span>Bağlantıyı kopyala</button>
    <button class="list-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span>İptal</button></div>`, { center: true });
}

// ---------------------------------------------------------------- BLOCK / REPORT
function userMenu(uid) {
  const u = S.users[uid]; if (!u || uid === S.me.uid) return;
  const iBlocked = (S.me.blocked || []).includes(uid);
  openSheet(`<div class="sheet-body" style="padding:0">
    ${isHidden(uid) ? "" : `<button class="list-btn" data-action="message" data-uid="${esc(uid)}"><span class="material-symbols-outlined">send</span>Mesaj gönder</button>`}
    <button class="list-btn" data-action="copy-user" data-uid="${esc(uid)}"><span class="material-symbols-outlined">link</span>Profil bağlantısını kopyala</button>
    <button class="list-btn danger" data-action="report" data-uid="${esc(uid)}"><span class="material-symbols-outlined">flag</span>Şikayet et</button>
    <button class="list-btn danger" data-action="${iBlocked ? "unblock" : "block"}" data-uid="${esc(uid)}"><span class="material-symbols-outlined">block</span>${iBlocked ? "Engeli kaldır" : "Engelle"}</button>
    <button class="list-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span>İptal</button></div>`, { center: true });
}
async function blockUser(uid, { silent = false } = {}) {
  const u = S.users[uid]; if (!u) return;
  if (!silent && !confirm(`${u.displayName} engellensin mi?\n\nProfilini, gönderilerini ve hikayelerini görmeyeceksin; sana mesaj atamayacak ve seni bulamayacak. Takipleriniz kaldırılır.`)) return;
  try {
    await api.setBlocked(uid, true);
    const me = S.me;
    me.blocked = [...new Set([...(me.blocked || []), uid])];
    ["following", "followers", "closeFriends"].forEach((k) => (me[k] = (me[k] || []).filter((x) => x !== uid)));
    u.followers = (u.followers || []).filter((x) => x !== me.uid); u.following = (u.following || []).filter((x) => x !== me.uid);
    closeSheet(); toast(silent ? `Şikayetin alındı, ${u.displayName} engellendi` : `${u.displayName} engellendi`);
    S.deck = S.deck.filter((x) => x.uid !== uid); $(`#deck .card[data-uid="${CSS.escape(uid)}"]`)?.remove(); bindTopCard();
    $("#reels").dataset.sig = "";
    if (S.chatId && S.chatMeta && otherOf(S.chatMeta).uid === uid) { closeChat(); }
    route();
  } catch (e) { console.error(e); toast("Engellenemedi: " + (e.code || e.message)); }
}
async function unblockUser(uid) {
  try {
    await api.setBlocked(uid, false);
    S.me.blocked = (S.me.blocked || []).filter((x) => x !== uid);
    closeSheet(); toast("Engel kaldırıldı"); $("#reels").dataset.sig = ""; route();
    if (S.chatId) openChat(S.chatId);
  } catch (e) { toast("İşlem başarısız: " + (e.code || e.message)); }
}
const REPORT_REASONS = ["Sahte profil / dolandırıcılık", "Uygunsuz fotoğraf veya içerik", "Taciz veya zorbalık", "Spam", "18 yaşından küçük olabilir", "Nefret söylemi", "Diğer"];
function reportSheet(uid, postId) {
  const u = S.users[uid]; if (!u) return;
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>${postId ? "Gönderiyi şikayet et" : "Şikayet et"}</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body">
      <p class="muted" style="font-size:13px;margin-bottom:12px">Şikayetin gizlidir; ${esc(u.displayName)} kimin şikayet ettiğini görmez.</p>
      <div class="chips" id="rp-reasons" style="margin-bottom:14px">${REPORT_REASONS.map((r) => `<button class="chip" data-r="${esc(r)}">${esc(r)}</button>`).join("")}</div>
      <textarea class="field" id="rp-details" maxlength="500" placeholder="Ek açıklama (isteğe bağlı)"></textarea>
      ${(S.me.blocked || []).includes(uid) ? "" : `<div class="row" style="justify-content:space-between;margin-bottom:16px"><div><b>Bu kişiyi engelle</b><br><small class="muted">Seni bir daha göremez ve mesaj atamaz</small></div><label class="switch"><input type="checkbox" id="rp-block" checked><span></span></label></div>`}
      <button class="btn primary block" id="rp-go">Şikayeti gönder</button>
    </div>`);
  let reason = "";
  $$("#rp-reasons .chip").forEach((c) => (c.onclick = () => { reason = c.dataset.r; $$("#rp-reasons .chip").forEach((x) => x.classList.toggle("on", x === c)); }));
  $("#rp-go").onclick = (e) => busy(e.currentTarget, "Gönderiliyor...", async () => {
    if (!reason) return toast("Bir neden seç");
    await api.report({ targetId: uid, postId, reason, details: $("#rp-details").value.trim() });
    const block = $("#rp-block")?.checked;
    if (block) return blockUser(uid, { silent: true });
    closeSheet(); toast("Şikayetin alındı, teşekkürler");
  });
}
function listBlocked() {
  const ids = S.me.blocked || [];
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Engellenen hesaplar</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" style="padding:4px 0">${ids.map((i) => S.users[i]).filter(Boolean).map((u) =>
      `<div class="user-row"><div class="avatar" style="${bg(avatarOf(u))}"></div><div class="t"><b>${esc(u.displayName)}</b></div><button class="btn" data-action="unblock" data-uid="${esc(u.uid)}">Engeli kaldır</button></div>`).join("")
      || '<div class="empty">Engellediğin kimse yok.</div>'}</div>`);
}
async function openReports() {
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Şikayetler</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" id="rp-list"><div class="spinner"></div></div>`, { full: true });
  let list;
  try { list = await api.getReports(); } catch (e) { $("#rp-list").innerHTML = `<div class="empty">Şikayetler okunamadı (${esc(e.code || e.message)}).</div>`; return; }
  const name = (id) => esc(S.users[id]?.displayName || id);
  $("#rp-list").innerHTML = list.map((r) => `<div style="padding:12px 0;border-bottom:1px solid var(--border);font-size:14px;${r.status !== "open" ? "opacity:.5" : ""}">
      <div class="row" style="justify-content:space-between"><b data-action="open-profile" data-uid="${esc(r.targetId)}" style="cursor:pointer">${name(r.targetId)}</b><small class="muted">${timeAgo(r.createdAt)}</small></div>
      <div style="color:var(--nope);margin:4px 0">${esc(r.reason)}</div>
      ${r.details ? `<div class="muted">${esc(r.details)}</div>` : ""}
      <small class="muted">Şikayet eden: ${name(r.reporterId)}${r.postId ? ` · <a data-action="open-post" data-id="${esc(r.postId)}" style="color:#0095f6;cursor:pointer">gönderiyi aç</a>` : ""}</small>
      <div class="row" style="margin-top:8px">${r.status === "open"
        ? `<button class="btn" data-action="report-status" data-id="${esc(r.id)}" data-status="resolved">Çözüldü</button><button class="btn" data-action="report-status" data-id="${esc(r.id)}" data-status="dismissed">Yoksay</button>`
        : `<small class="muted">${r.status === "resolved" ? "Çözüldü" : "Yoksayıldı"}</small>`}</div></div>`).join("")
    || '<div class="empty">Şikayet yok.</div>';
}

// ---------------------------------------------------------------- PROFILE
async function renderProfile(uid) {
  S.profileUid = uid;
  const isMe = uid === S.me.uid;
  let u = S.users[uid];
  if (!u) { u = await api.getUser(uid).catch(() => null); if (u) S.users[uid] = u; }
  if (!u) { $("#profile-body").innerHTML = '<div class="empty">Kullanıcı bulunamadı.</div>'; return; }
  $("#profile-back").classList.toggle("hidden", isMe);
  $("#profile-title").innerHTML = esc(u.displayName) + verified(u);
  $("#profile-top-actions").innerHTML = isMe
    ? `<button class="icon-btn" data-action="create"><span class="material-symbols-outlined">add_box</span></button><button class="icon-btn" data-action="settings"><span class="material-symbols-outlined">menu</span></button>`
    : `<button class="icon-btn" data-action="user-menu" data-uid="${esc(uid)}"><span class="material-symbols-outlined">more_horiz</span></button>`;
  if (!isMe && isHidden(uid)) {
    const iBlocked = (S.me.blocked || []).includes(uid);
    $("#profile-body").innerHTML = `<div class="empty"><span class="material-symbols-outlined">block</span>
      <b style="color:var(--text)">${iBlocked ? "Bu hesabı engelledin" : "Bu profil kullanılamıyor"}</b>
      ${iBlocked ? `<span>Gönderilerini, hikayelerini ve mesajlarını görmüyorsun.</span><button class="btn" data-action="unblock" data-uid="${esc(uid)}">Engeli kaldır</button>` : ""}</div>`;
    return;
  }
  const posts = S.posts.filter((p) => p.uid === uid || (!p.uid && p.username === u.displayName));
  const visible = posts.filter((p) => !p.isArchived);
  const hasStory = storyGroups().some((g) => g.user.uid === uid);
  const following = (S.me.following || []).includes(uid);
  const followsMe = (S.me.followers || []).includes(uid);
  const isCF = (S.me.closeFriends || []).includes(uid);
  const d = distanceKm(S.me, u); const a = age(u.birthdate);
  let tab = S.profileTab;
  if ((tab === "archive" || tab === "saved") && !isMe) tab = "posts";
  const open = (p) => !postHidden(p) && (!p.isArchived || postOwner(p).uid === S.me.uid);
  const tabPosts = tab === "reels" ? visible.filter((p) => isVideo(p.imageUrls[0])) : tab === "archive" ? posts.filter((p) => p.isArchived)
    : tab === "saved" ? S.posts.filter((p) => open(p) && (S.savedLikes ? p.likedBy.includes(myName()) : S.saved.has(p.id))) : visible;
  $("#profile-body").innerHTML = `
    <div class="p-head">
      <div class="ringwrap ${hasStory ? "has" : ""}" ${hasStory ? `data-action="open-story" data-uid="${esc(uid)}"` : ""}><div class="avatar" style="${bg(avatarOf(u))}"></div></div>
      <div class="p-stats">
        <div><b>${visible.length}</b><small>gönderi</small></div>
        <div data-action="list-follow" data-uid="${esc(uid)}" data-kind="followers"><b>${fmtCount((u.followers || []).length)}</b><small>takipçi</small></div>
        <div data-action="list-follow" data-uid="${esc(uid)}" data-kind="following"><b>${fmtCount((u.following || []).length)}</b><small>takip</small></div>
      </div>
    </div>
    <div class="p-bio"><b>${esc(u.displayName)}</b>${a ? `<span class="muted"> · ${a}</span>` : ""}${!isMe && d != null ? `<span class="muted"> · ${Math.max(1, Math.round(d))} km</span>` : ""}
      ${u.bio ? "\n" + esc(u.bio) : ""}${!isMe && followsMe ? '\n<small class="muted">Seni takip ediyor</small>' : ""}</div>
    ${(u.interests || []).length ? `<div class="chips p-chips">${chipsHtml(u)}</div>` : ""}
    ${(u.photos || []).filter(safeUrl).length ? `<div class="p-photos">${u.photos.filter(safeUrl).map((x) => `<div class="tile" data-action="view-photo" data-url="${esc(x)}" style="${bg(x)}"></div>`).join("")}</div>` : ""}
    <div class="p-actions">
      ${isMe ? `<button class="btn" data-action="edit-profile">Profili düzenle</button><button class="btn" data-action="copy-profile">Profili paylaş</button>`
        : `<button class="btn ${following ? "" : "blue"}" data-action="follow" data-uid="${esc(uid)}">${following ? "Takip ediliyor" : followsMe ? "Sen de takip et" : "Takip et"}</button>
           <button class="btn" data-action="message" data-uid="${esc(uid)}">Mesaj</button>
           <button class="btn" style="flex:0 0 44px;${isCF ? "color:#2ecc71" : ""}" data-action="close-friend" data-uid="${esc(uid)}" title="Yakın arkadaş"><span class="material-symbols-outlined ${isCF ? "filled" : ""}" style="font-size:20px">stars</span></button>`}
    </div>
    <div class="tabs">
      <button data-action="ptab" data-tab="posts" class="${tab === "posts" ? "on" : ""}"><span class="material-symbols-outlined">grid_on</span></button>
      <button data-action="ptab" data-tab="reels" class="${tab === "reels" ? "on" : ""}"><span class="material-symbols-outlined">movie</span></button>
      ${isMe ? `<button data-action="ptab" data-tab="archive" class="${tab === "archive" ? "on" : ""}"><span class="material-symbols-outlined">inventory_2</span></button>
      <button data-action="ptab" data-tab="saved" title="Kaydedilenler" class="${tab === "saved" ? "on" : ""}"><span class="material-symbols-outlined">bookmark</span></button>` : ""}
    </div>
    ${tab === "saved" ? `<div class="chips" style="padding:10px 16px"><button class="chip ${S.savedLikes ? "" : "on"}" data-action="saved-kind">Kaydedilenler</button><button class="chip ${S.savedLikes ? "on" : ""}" data-action="saved-kind" data-likes="1">Beğendiklerim</button></div>` : ""}
    ${tabPosts.length ? `<div class="grid">${tabPosts.map(postTile).join("")}</div>`
      : `<div class="empty"><span class="material-symbols-outlined">${{ reels: "movie", saved: "bookmark" }[tab] || "photo_camera"}</span>${isMe && tab === "posts" ? '<b style="color:var(--text)">İlk gönderini paylaş</b><button class="btn primary" data-action="create-post">Paylaş</button>' : tab === "saved" ? (S.savedLikes ? "Henüz bir gönderi beğenmedin." : "Bir gönderideki yer imine dokun, burada toplansın. Bunu yalnızca sen görürsün.") : "Henüz gönderi yok"}</div>`}`;
}
async function toggleFollow(uid, btn) {
  const on = !(S.me.following || []).includes(uid);
  S.me.following = (S.me.following || []).filter((x) => x !== uid); if (on) S.me.following.push(uid);
  const t = S.users[uid]; t.followers = (t.followers || []).filter((x) => x !== S.me.uid); if (on) t.followers.push(S.me.uid);
  if (btn && btn.closest(".reel")) btn.remove();
  if (S.view === "profile") renderProfile(S.profileUid);
  try { await api.setFollow(uid, on); if (on) tell(t, "follow", "seni takip etmeye başladı.", "#/profile/" + S.me.uid, `follow_${uid}_${S.me.uid}`); }
  catch (e) { toast("İşlem başarısız"); }
}
function listFollow(uid, kind) {
  const u = S.users[uid];
  const ids = u?.[kind] || [];
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>${kind === "followers" ? "Takipçiler" : "Takip edilenler"}</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" style="padding:4px 0">${ids.map((i) => S.users[i]).filter(Boolean).map((x) => userRow(x)).join("") || '<div class="empty">Kimse yok.</div>'}</div>`);
}

// ---------------------------------------------------------------- MESSAGES
let unsubChats, unsubMsgs, unsubChat, unsubNoti;
const otherOf = (c) => {
  const i = c.users.findIndex((x) => x !== S.me.uid);
  return S.users[c.users[i]] || { uid: c.users[i], displayName: c.userNames?.[i] || "Kullanıcı" };
};
const unread = (c) => c.lastSenderId && c.lastSenderId !== S.me.uid && !(c.seenBy || []).includes(S.me.uid);
function watchChats() {
  unsubChats?.();
  unsubChats = api.watchChats((chats) => {
    S.chats = chats;
    $("#msg-dot").classList.toggle("hidden", !chats.some((c) => unread(c) && !isHidden(otherOf(c).uid)));
    if (S.view === "messages") renderMessages();
  });
}
async function renderMessages() {
  $("#msg-title").innerHTML = esc(myName());
  const body = $("#messages-body");
  const chats = S.chats.filter((c) => !isHidden(otherOf(c).uid));
  const newMatches = chats.filter((c) => c.isMatch && !c.lastSenderId);
  const convos = chats.filter((c) => !(c.isMatch && !c.lastSenderId));
  const likedMeCount = [...S.likedMe].filter((x) => !S.swiped.has(x) && !isHidden(x)).length;
  body.innerHTML = `<div class="notes" id="notes"><div class="note" data-action="add-note"><div class="bubble muted">+ Not</div><div class="avatar" style="${bg(avatarOf(S.me))}"></div><span>Notun</span></div></div>
    <div class="section-title">Yeni eşleşmeler</div>
    <div class="matches-strip">
      ${likedMeCount ? `<div class="m" data-nav-go="home"><div class="avatar" style="background:linear-gradient(135deg,#d4af37,#aa8529);display:grid;place-items:center;color:#000;font-weight:800;font-size:22px;filter:none">${likedMeCount}</div><span>Beğenenler</span></div>` : ""}
      ${newMatches.map((c) => { const o = otherOf(c); return `<div class="m" data-action="open-chat" data-id="${esc(c.id)}"><div class="avatar" style="${bg(avatarOf(o))}"></div><span style="max-width:70px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(o.displayName)}</span></div>`; }).join("")}
      ${!likedMeCount && !newMatches.length ? '<span class="muted" style="font-size:13px;padding:10px 0">Ana sayfada kaydırarak eşleşmeye başla 🔥</span>' : ""}
    </div>
    <div class="section-title">Mesajlar</div>
    ${convos.map((c) => { const o = otherOf(c); const n = unread(c);
      const typing = c.typing && Date.now() - (c.typing[o.uid] || 0) < 4000;
      return `<div class="user-row chat-row ${n ? "new" : ""}" data-action="open-chat" data-id="${esc(c.id)}"><div class="avatar" style="${bg(avatarOf(o))}"></div>
        <div class="t"><b>${esc(o.displayName)}${verified(o)}</b><small>${typing ? "yazıyor..." : esc((c.lastSenderId === S.me.uid ? "Sen: " : "") + previewText(c.lastMessage || ""))} · ${timeAgo(c.updatedAt)}</small></div>
        ${n ? '<i class="unread"></i>' : ""}</div>`; }).join("") || '<div class="empty" style="padding:20px">Henüz mesaj yok.</div>'}`;
  const notes = await api.getNotes().catch(() => []);
  const seen = new Set(); const box = $("#notes"); if (!box) return;
  const mine = notes.find((n) => n.uid === S.me.uid);
  if (mine) $(".bubble", box.firstElementChild).textContent = mine.text;
  notes.forEach((n) => {
    if (n.uid === S.me.uid || seen.has(n.uid) || isHidden(n.uid)) return; seen.add(n.uid);
    const u = S.users[n.uid] || userByName(n.username); if (!u) return;
    box.insertAdjacentHTML("beforeend", `<div class="note" data-action="open-profile" data-uid="${esc(u.uid)}"><div class="bubble">${esc(n.text)}</div><div class="avatar" style="${bg(avatarOf(u))}"></div><span>${esc(u.displayName)}</span></div>`);
  });
}
function previewText(t) {
  if (t.startsWith("[PAYLAŞIM]")) return "📷 Medya";
  if (t.startsWith("[SES]")) return "🎤 Sesli mesaj";
  if (t.startsWith("[GONDERI]")) return "📎 Gönderi paylaştı";
  return t;
}
async function openChat(chatId) {
  if (S.view !== "messages") go("messages");
  S.chatId = chatId;
  let c = S.chats.find((x) => x.id === chatId);
  const paint = (cc) => {
    const o = otherOf(cc);
    $("#chat-avatar").setAttribute("style", bg(avatarOf(o)) + ";width:34px;height:34px");
    $("#chat-name").innerHTML = esc(o.displayName) + verified(o);
    $("#chat-who").dataset.uid = o.uid; $("#chat-more").dataset.uid = o.uid;
    const blocked = isHidden(o.uid);
    $("#composer").classList.toggle("hidden", blocked);
    $("#chat-blocked").classList.toggle("hidden", !blocked);
    if (blocked) $("#chat-blocked").innerHTML = (S.me.blocked || []).includes(o.uid)
      ? `Bu hesabı engelledin. <button class="btn" data-action="unblock" data-uid="${esc(o.uid)}">Engeli kaldır</button>`
      : "Bu kişiye artık mesaj gönderemezsin.";
    const typing = cc.typing && Date.now() - (cc.typing[o.uid] || 0) < 4000;
    $("#chat-sub").textContent = typing ? "yazıyor..." : cc.isMatch ? "Swinder'da eşleştiniz ✨" : "Swinder";
    S.chatMeta = cc;
    paintSeen();
  };
  if (c) paint(c);
  $("#msgs").innerHTML = '<div class="spinner"></div>';
  $("#chat").classList.add("open");
  unsubChat?.(); unsubMsgs?.();
  unsubChat = api.watchChat(chatId, (cc) => { paint(cc); if (unread(cc)) api.markSeen(chatId); });
  unsubMsgs = api.watchMessages(chatId, renderMsgs);
  api.markSeen(chatId);
}
function renderMsgs(msgs) {
  S.msgs = msgs;
  const box = $("#msgs");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const o = S.chatMeta ? otherOf(S.chatMeta) : null;
  if (!msgs.length) {
    box.innerHTML = `<div class="chat-empty">${o ? `<div class="avatar" style="${bg(avatarOf(o))}"></div><b>${esc(o.displayName)}</b>` : ""}<span class="muted">${S.chatMeta?.isMatch ? "Eşleştiniz! İlk mesajı sen gönder 👋" : "Bir mesajla sohbeti başlat."}</span></div>`;
    return;
  }
  let html = "", lastT = 0;
  msgs.forEach((m) => {
    if (m.timestamp - lastT > 30 * 60 * 1000) html += `<div class="msg-time">${new Date(m.timestamp).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>`;
    lastT = m.timestamp;
    const mine = m.senderId === S.me.uid;
    const rx = Object.values(m.reactions || {});
    html += `<div class="mrow${mine ? " me" : ""}" data-mid="${esc(m.id)}">${msgHtml(m, mine)}${rx.length ? `<span class="rx">${esc([...new Set(rx)].join(""))}${rx.length > 1 ? ` ${rx.length}` : ""}</span>` : ""}</div>`;
  });
  html += '<div id="seen-slot"></div>';
  box.innerHTML = html;
  voice.paint();
  S.lastMsgMine = msgs[msgs.length - 1].senderId === S.me.uid;
  paintSeen();
  if (atBottom || box.dataset.chat !== S.chatId) box.scrollTop = box.scrollHeight;
  box.dataset.chat = S.chatId;
}
function paintSeen() {
  const slot = $("#seen-slot"); if (!slot || !S.chatMeta) return;
  const o = otherOf(S.chatMeta);
  const typing = S.chatMeta.typing && Date.now() - (S.chatMeta.typing[o.uid] || 0) < 4000;
  slot.innerHTML = typing ? '<div class="typing">yazıyor...</div>' : S.lastMsgMine && (S.chatMeta.seenBy || []).includes(o.uid) ? '<div class="seen" style="text-align:right">Görüldü</div>' : "";
}
function msgHtml(m, mine) {
  const t = m.text || "";
  const cls = "msg" + (mine ? " me" : "");
  if (t.startsWith("[PAYLAŞIM] ")) return `<div class="${cls} media">${mediaEl(t.slice(11))}</div>`;
  if (t.startsWith("[SES] ")) return `<button class="${cls} vp" data-action="voice" data-voice="${esc(m.id)}" data-src="${esc(safeUrl(t.slice(6)))}" data-dur="${+m.dur || 0}"><span class="material-symbols-outlined filled vp-icon">play_arrow</span><span class="vp-bar"><i></i></span><span class="vp-time"></span></button>`;
  if (t.startsWith("[GONDERI] ")) {
    const p = S.posts.find((x) => x.id === t.slice(10).trim());
    if (!p) return `<div class="${cls}"><i>Gönderi artık mevcut değil</i></div>`;
    const u = postOwner(p);
    return `<div class="${cls} media" data-action="open-post" data-id="${esc(p.id)}" style="background:var(--surface-2);cursor:pointer;width:220px">
      <div class="row" style="padding:8px 10px;font-size:13px;font-weight:600"><div class="avatar" style="${bg(avatarOf(u))};width:24px;height:24px"></div>${esc(u.displayName)}</div>
      ${isVideo(p.imageUrls[0]) ? `<video src="${esc(safeUrl(p.imageUrls[0]))}#t=0.5" muted playsinline preload="metadata" style="width:220px;aspect-ratio:1;object-fit:cover;border-radius:0"></video>` : `<img src="${esc(safeUrl(p.imageUrls[0]))}" style="width:220px;aspect-ratio:1;object-fit:cover;border-radius:0">`}
      ${p.caption ? `<div style="padding:8px 10px;font-size:13px">${esc(p.caption.slice(0, 80))}</div>` : ""}</div>`;
  }
  return `<div class="${cls}">${esc(t)}</div>`;
}
function closeChat() {
  stopRecording(); voice.stop(); S.msgs = [];
  unsubMsgs?.(); unsubChat?.(); unsubMsgs = unsubChat = null;
  S.chatId = null; S.chatMeta = null; $("#chat").classList.remove("open"); $("#msgs").dataset.chat = "";
}
let typingSent = 0;
$("#chat-input").addEventListener("input", (e) => {
  const has = !!e.target.value.trim();
  $("#chat-send").classList.toggle("hidden", !has); $("#chat-heart").classList.toggle("hidden", has); $("#chat-mic").classList.toggle("hidden", has);
  if (has && Date.now() - typingSent > 2500 && S.chatId) { typingSent = Date.now(); api.setTyping(S.chatId); }
});
$("#composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const inp = $("#chat-input"); const text = inp.value.trim(); if (!text || !S.chatId) return;
  inp.value = ""; inp.dispatchEvent(new Event("input"));
  await sendToChat(S.chatId, text, text);
});
$("#chat-heart").addEventListener("click", () => S.chatId && sendToChat(S.chatId, "❤️", "❤️"));
$("#chat-file").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f || !S.chatId) return;
  toast("Gönderiliyor...");
  try { const url = await uploadFile(f); await sendToChat(S.chatId, "[PAYLAŞIM] " + url, isVideo(url) ? "🎥 Video" : "📷 Fotoğraf"); }
  catch (err) { toast(err.message || "Yüklenemedi"); }
});
// ---- voice messages
function paintRecording(on) { $("#rec").classList.toggle("hidden", !on); $("#composer .box:not(.rec)").classList.toggle("hidden", on); }
function stopRecording() { if (recorder.active) recorder.cancel(); paintRecording(false); }
$("#chat-mic").addEventListener("click", async () => {
  const chatId = S.chatId; if (!chatId || recorder.active) return;
  voice.stop();
  $("#rec-time").textContent = "0:00"; $("#rec-label").textContent = "Kaydediliyor...";
  try {
    await recorder.start((s) => { $("#rec-time").textContent = fmtTime(s); if (s >= MAX_SECONDS) $("#rec-label").textContent = "Süre doldu"; });
    if (S.chatId !== chatId) return stopRecording(); // left the chat while the permission prompt was up
    paintRecording(true);
  } catch (e) { toast(e.message); }
});
async function sendRecording() {
  const chatId = S.chatId; const rec = await recorder.finish(); paintRecording(false);
  if (!rec || !chatId) return;
  toast("Sesli mesaj gönderiliyor...");
  try { await sendToChat(chatId, "[SES] " + await uploadFile(rec.file), "🎤 Sesli mesaj", { dur: rec.dur }); }
  catch (e) { toast(e.message || "Gönderilemedi"); }
}

// ---- reactions and unsend: hold (or right-click) a message for the menu, double tap for a heart
const MSG_EMOJIS = ["❤️", "😂", "😮", "😢", "🔥", "👍"];
function msgMenu(id) {
  const m = S.msgs.find((x) => x.id === id); if (!m) return;
  const mine = m.senderId === S.me.uid, plain = !/^\[(SES|PAYLAŞIM|GONDERI)\] /.test(m.text || "");
  openSheet(`<div class="sheet-body" style="padding:0">
    ${S.chatMeta && isHidden(otherOf(S.chatMeta).uid) ? "" : `<div class="rx-row">${MSG_EMOJIS.map((e) => `<button data-action="msg-react" data-id="${esc(id)}" data-e="${e}" class="${m.reactions?.[S.me.uid] === e ? "on" : ""}">${e}</button>`).join("")}</div>`}
    ${plain ? `<button class="list-btn" data-action="msg-copy" data-id="${esc(id)}"><span class="material-symbols-outlined">content_copy</span>Kopyala</button>` : ""}
    ${mine ? `<button class="list-btn danger" data-action="msg-unsend" data-id="${esc(id)}"><span class="material-symbols-outlined">undo</span>Mesajı geri al</button>` : ""}
    <button class="list-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span>İptal</button></div>`, { center: true });
}
async function reactToMsg(id, emoji) {
  const m = S.msgs.find((x) => x.id === id), chatId = S.chatId, o = S.chatMeta && otherOf(S.chatMeta); if (!m || !o || isHidden(o.uid)) return;
  const next = m.reactions?.[S.me.uid] === emoji ? null : emoji;
  try {
    await api.reactMessage(chatId, id, next);
    if (next && m.senderId === o.uid) tell(o, "message", `mesajına ${next} tepkisi verdi`, "#/messages/" + chatId, `msgrx_${id}_${S.me.uid}`);
  } catch (e) { console.error(e); toast("Tepki eklenemedi"); }
}
async function unsendMsg(id) {
  const chatId = S.chatId, left = S.msgs.filter((x) => x.id !== id), prev = left.at(-1);
  if (!confirm("Mesaj geri alınsın mı? Karşı taraf da artık göremez.")) return;
  closeSheet();
  if (voice.id === id) voice.stop();
  // Removing the newest message: the chat list goes back to showing the one before it.
  const last = S.msgs.at(-1)?.id !== id ? null : prev
    ? { lastMessage: previewText(prev.text || "").slice(0, 80), lastSenderId: prev.senderId }
    : { lastMessage: S.chatMeta?.isMatch ? "Yeni Eşleşme!" : "", lastSenderId: "" };
  try { await api.deleteMessage(chatId, id, last); toast("Mesaj geri alındı"); }
  catch (e) { console.error(e); toast("Mesaj geri alınamadı"); }
}
{
  const box = $("#msgs"); let timer, held = false, x = 0, y = 0, tap = { id: null, t: 0 };
  const rowId = (e) => e.target.closest("[data-mid]")?.dataset.mid;
  box.addEventListener("pointerdown", (e) => {
    const id = rowId(e); held = false; x = e.clientX; y = e.clientY; clearTimeout(timer);
    if (id && e.button === 0) timer = setTimeout(() => { held = true; msgMenu(id); }, 450);
  });
  box.addEventListener("pointermove", (e) => { if (Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 10) clearTimeout(timer); });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => box.addEventListener(ev, () => clearTimeout(timer)));
  box.addEventListener("contextmenu", (e) => { const id = rowId(e); if (!id) return; e.preventDefault(); clearTimeout(timer); if (!held) msgMenu(id); });
  box.addEventListener("click", (e) => {
    if (held) { held = false; e.stopPropagation(); e.preventDefault(); return; } // the release after a hold is not a tap
    const id = rowId(e); if (!id || e.target.closest("[data-action], video")) return;
    if (tap.id === id && Date.now() - tap.t < 300) { tap.id = null; reactToMsg(id, "❤️"); } else tap = { id, t: Date.now() };
  });
}
async function sendToChat(chatId, text, preview, extra) {
  try {
    const id = await api.sendMessage(chatId, text, preview.slice(0, 80), extra);
    const c = S.chats.find((x) => x.id === chatId); const o = c && otherOf(c);
    // Same id as the message, so unsending can take the notification back too.
    tell(o, "message", `sana bir mesaj gönderdi: ${preview.slice(0, 60)}`, "#/messages/" + chatId, id);
  } catch (e) { toast("Mesaj gönderilemedi"); }
}
async function messageUser(uid) {
  const u = S.users[uid];
  const cid = await api.getOrCreateChat(uid, myName(), u.displayName);
  closeSheet(); go("messages"); openChat(cid);
}
function newMessageSheet() {
  const people = Object.values(S.users).filter((u) => u.displayName && u.uid !== S.me.uid && !isHidden(u.uid));
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Yeni mesaj</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div style="padding:10px 14px"><label class="search"><span class="material-symbols-outlined muted" style="font-size:20px">search</span><input id="nm-q" placeholder="Kişi ara"></label></div>
    <div class="sheet-body" style="padding:0" id="nm-list"></div>`);
  const paint = () => {
    const q = $("#nm-q").value.trim().toLowerCase();
    $("#nm-list").innerHTML = people.filter((u) => u.displayName.toLowerCase().includes(q)).map((u) => userRow(u).replace('data-action="open-profile"', 'data-action="message"')).join("") || '<div class="empty">Kimse bulunamadı.</div>';
  };
  $("#nm-q").addEventListener("input", paint); paint();
}

// ---------------------------------------------------------------- NOTIFICATIONS
function watchNotifications() {
  unsubNoti?.();
  let known = null;
  unsubNoti = api.watchNotifications(myName(), (list) => {
    // Works without the push server too, as long as the app is open in the background.
    if (known && document.hidden && pushWanted()) list.filter((n) => !known.has(n.id) && !nameHidden(n.from)).forEach(showLocal);
    known = new Set(list.map((n) => n.id));
    S.notifications = list;
    $("#noti-dot").classList.toggle("hidden", !list.some((n) => n.createdAt > S.notiSeenAt));
  });
}
const pushWanted = () => localStorage.getItem("swinder_push") === "1" && "Notification" in window && Notification.permission === "granted";
// `ready` waits until the worker is active, but never settles when none is registered.
const swReg = async () => (await navigator.serviceWorker?.getRegistration() ? navigator.serviceWorker.ready : null);
async function showLocal(n) {
  (await swReg())?.active.postMessage({ type: "notify", d: { id: n.id, title: n.from, body: n.text, link: n.link } });
}
// This device's push token can change, so refresh it on every start.
async function syncPush() {
  if (!pushWanted() || !api.registerPush) return;
  const reg = await swReg();
  if (!reg) throw new Error("Bildirimler için site https üzerinden açılmalı.");
  await api.registerPush(reg);
}
async function setPush(on) {
  if (!on) { localStorage.setItem("swinder_push", "0"); await api.unregisterPush?.(); return toast("Bildirimler kapatıldı"); }
  if (await Notification.requestPermission() !== "granted") throw new Error("Bildirim izni verilmedi. Tarayıcı ayarlarından bu siteye izin ver.");
  localStorage.setItem("swinder_push", "1");
  try { await syncPush(); toast("Bildirimler açık"); }
  catch (e) { console.error(e); toast("Bu cihaz kaydedilemedi, bildirimler yalnızca uygulama arka planda açıkken gelir. (" + (e.code || e.message) + ")"); }
}
function pushSettings() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const ok = "Notification" in window && "serviceWorker" in navigator;
  openSheet(`${sheetHead("Telefon bildirimleri")}<div class="sheet-body">
    ${ok ? `<div class="row" style="justify-content:space-between"><div><b>Bildirimleri aç</b><br><small class="muted">Yeni mesaj, eşleşme, beğeni, yorum, takip ve hikaye tepkileri</small></div><label class="switch"><input type="checkbox" id="ps-on" ${pushWanted() ? "checked" : ""}><span></span></label></div>`
      : `<div class="empty" style="padding:10px"><span class="material-symbols-outlined">notifications_off</span>${ios && !standalone ? "iPhone'da bildirim almak için önce uygulamayı ana ekrana ekle: Safari'de Paylaş düğmesi, ardından “Ana Ekrana Ekle”. Sonra Swinder'ı oradan aç." : "Bu tarayıcı bildirimleri desteklemiyor."}</div>`}</div>`);
  if (ok) $("#ps-on").onchange = async (e) => {
    const el = e.target; el.disabled = true;
    try { await setPush(el.checked); } catch (err) { toast(err.message); }
    el.checked = pushWanted(); el.disabled = false;
  };
}
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (e.data?.type !== "open" || !/^#\//.test(e.data.link)) return;
  closeStoriesIfOpen(); $("#sheet").dataset.back = ""; closeSheet();
  if (location.hash === e.data.link) route(); else location.hash = e.data.link;
});
function openNotifications() {
  S.notiSeenAt = Date.now(); localStorage.setItem("swinder_noti_seen", S.notiSeenAt); $("#noti-dot").classList.add("hidden");
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Bildirimler</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" style="padding:4px 0">${pushWanted() ? "" : `<button class="list-btn" data-action="push-settings"><span class="material-symbols-outlined" style="color:var(--gold)">notifications_active</span>Telefonuna da bildirim gelsin</button>`}${S.notifications.filter((n) => !nameHidden(n.from)).slice(0, 60).map((n) => {
      const u = userByName(n.from) || { displayName: n.from };
      return `<div class="user-row" data-action="${n.link ? "open-link" : "open-profile"}" data-link="${esc(n.link || "")}" data-uid="${esc(u.uid || "")}"><div class="avatar" style="${bg(avatarOf(u))}"></div><div class="t" style="font-size:14px"><b style="display:inline">${esc(n.from)}</b> ${esc(n.text)} <span class="muted">${timeAgo(n.createdAt)}</span></div></div>`;
    }).join("") || '<div class="empty"><span class="material-symbols-outlined">notifications</span>Henüz bildirim yok.</div>'}</div>`);
}

// ---------------------------------------------------------------- CREATE (post / story / note)
const CITIES = ["İstanbul", "Ankara", "İzmir", "Antalya", "Bursa", "Adana", "Eskişehir", "Muğla", "Trabzon", "Gaziantep", "Konya", "Mersin", "Kapadokya, Nevşehir", "Bodrum, Muğla", "Çeşme, İzmir"];
function openCreate(mode = "post") {
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Oluştur</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body">
      <div class="seg"><button data-mode="post">Gönderi / Reels</button><button data-mode="story">Hikaye</button><button data-mode="note">Not</button></div>
      <div id="cr-body"></div>
    </div>`);
  const setMode = (m) => {
    $$(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
    const body = $("#cr-body");
    if (m === "note") {
      body.innerHTML = `<p class="muted" style="font-size:13px;margin-bottom:10px">Notlar mesaj kutusunun üstünde 24 saat görünür.</p>
        <input class="field" id="cr-note" maxlength="60" placeholder="Aklından ne geçiyor?"><button class="btn primary block" id="cr-go">Paylaş</button>`;
      $("#cr-go").onclick = (e) => busy(e.currentTarget, "Paylaşılıyor...", async () => {
        const t = $("#cr-note").value.trim(); if (!t) return toast("Bir şeyler yaz");
        await api.addNote(t, myName()); closeSheet(); toast("Not paylaşıldı"); if (S.view === "messages") renderMessages();
      });
      return;
    }
    const multi = m === "post";
    body.innerHTML = `<label class="picker"><span class="material-symbols-outlined" style="font-size:42px">add_photo_alternate</span>${multi ? "Fotoğraf veya video seç (birden fazla olabilir)" : "Fotoğraf veya video seç"}<input type="file" id="cr-files" accept="image/*,video/*" ${multi ? "multiple" : ""} hidden></label>
      <div class="upload-preview" id="cr-prev"></div>
      ${multi ? `<textarea class="field" id="cr-cap" maxlength="2200" placeholder="Açıklama yaz..."></textarea>
        <div class="tag-field"><span class="material-symbols-outlined">location_on</span><input class="field" id="cr-loc" maxlength="60" list="cr-locs" placeholder="Konum ekle"></div>
        <datalist id="cr-locs">${[...new Set(S.posts.map((p) => p.location).filter(Boolean).concat(CITIES))].slice(0, 60).map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        <div class="tag-field"><span class="material-symbols-outlined">music_note</span><input class="field" id="cr-mus" maxlength="80" placeholder="Müzik: şarkı adı - sanatçı">
          <label class="btn" id="cr-mus-l"><span id="cr-mus-s">Ses ekle</span><input type="file" id="cr-mus-f" accept="audio/*,.mp3,.m4a" hidden></label></div>` :
        `<div class="row" style="justify-content:space-between;margin-bottom:14px"><div><b style="color:#2ecc71">Yakın arkadaşlar</b><br><small class="muted">Sadece yakın arkadaşların görsün</small></div><label class="switch"><input type="checkbox" id="cr-cf"><span></span></label></div>`}
      <button class="btn primary block" id="cr-go">Paylaş</button>`;
    let files = [], song = null;
    if (multi) $("#cr-mus-f").onchange = (e) => {
      song = e.target.files[0] || null;
      $("#cr-mus-s").textContent = song ? "✓ Eklendi" : "Ses ekle";
      if (song && !$("#cr-mus").value.trim()) $("#cr-mus").value = song.name.replace(/\.\w+$/, "").slice(0, 80);
    };
    $("#cr-files").onchange = (e) => {
      files = [...e.target.files].slice(0, multi ? 10 : 1);
      $("#cr-prev").innerHTML = files.map((f) => { const u = URL.createObjectURL(f); return f.type.startsWith("video") ? `<video src="${u}" muted></video>` : `<img src="${u}">`; }).join("");
    };
    $("#cr-go").onclick = (e) => busy(e.currentTarget, "Yükleniyor...", async () => {
      if (!files.length) return toast("Önce bir dosya seç");
      const urls = [];
      for (const f of files) urls.push(await uploadFile(f));
      if (multi) await api.createPost({
        urls, caption: $("#cr-cap").value.trim(), username: myName(), location: $("#cr-loc").value.trim(),
        musicTitle: $("#cr-mus").value.trim(), musicUrl: song ? await uploadFile(song) : "",
      });
      else await api.addStory(urls[0], myName(), $("#cr-cf").checked);
      closeSheet(); toast(multi ? "Gönderi paylaşıldı" : "Hikaye paylaşıldı");
      await reloadContent();
      if (multi) { S.profileTab = isVideo(urls[0]) ? "reels" : "posts"; go("profile"); }
    });
  };
  $$(".seg button").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  setMode(mode);
}
async function reloadContent() {
  [S.posts, S.stories] = await Promise.all([api.getPosts(), api.getStories()]);
  $("#reels").dataset.sig = "";
  route();
}

// ---------------------------------------------------------------- SETTINGS / EDIT / PREFS
function openSettings() {
  openSheet(`<div class="sheet-body" style="padding:0">
    <button class="list-btn" data-action="edit-profile"><span class="material-symbols-outlined">edit</span>Profili düzenle</button>
    <button class="list-btn" data-action="prefs"><span class="material-symbols-outlined">tune</span>Keşif tercihleri</button>
    <button class="list-btn" data-action="push-settings"><span class="material-symbols-outlined">notifications</span>Telefon bildirimleri</button>
    <button class="list-btn" data-action="list-blocked"><span class="material-symbols-outlined">block</span>Engellenen hesaplar</button>
    ${S.auth?.isAdmin ? '<button class="list-btn" data-action="reports"><span class="material-symbols-outlined" style="color:var(--gold)">shield_person</span>Şikayetler (yönetici)</button>' : ""}
    <button class="list-btn" data-action="list-close-friends"><span class="material-symbols-outlined" style="color:#2ecc71">stars</span>Yakın arkadaşlar</button>
    ${api.reset ? '<button class="list-btn" data-action="demo-reset"><span class="material-symbols-outlined">restart_alt</span>Demo verilerini sıfırla</button><button class="list-btn" data-action="demo-exit"><span class="material-symbols-outlined">cloud</span>Gerçek hesaba geç</button>' : ""}
    <button class="list-btn danger" data-action="logout"><span class="material-symbols-outlined">logout</span>Çıkış yap</button>
    <button class="list-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span>Kapat</button></div>`);
}
function editProfile() {
  const m = S.me;
  openSheet(`<div class="sheet-head"><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button><span>Profili düzenle</span><button class="send" id="ep-save" style="color:#0095f6;font-weight:700;padding:0 8px">Bitti</button></div>
    <div class="sheet-body">
      <label style="display:flex;flex-direction:column;align-items:center;gap:8px;margin-bottom:16px;cursor:pointer">
        <div class="avatar" id="ep-av" style="${bg(avatarOf(m))};width:90px;height:90px"></div><span style="color:#0095f6;font-weight:600;font-size:14px">Fotoğrafı değiştir</span>
        <input type="file" id="ep-file" accept="image/*" hidden></label>
      <div class="row" style="justify-content:space-between"><label class="lbl">Fotoğraflar (kartında görünür)</label><small class="muted" id="ep-ph-count"></small></div>
      <div class="ep-photos" id="ep-photos"></div>
      <label class="lbl">Kullanıcı adı</label><input class="field" id="ep-name" maxlength="30" value="${esc(m.displayName)}">
      <label class="lbl">Biyografi</label><textarea class="field" id="ep-bio" maxlength="150">${esc(m.bio || "")}</textarea>
      <label class="lbl">Doğum tarihi</label><input class="field" id="ep-birth" type="date" value="${esc(m.birthdate || "")}">
      <label class="lbl">Cinsiyet</label>
      <div class="chips" id="ep-gender" style="margin-bottom:14px">${[["female", "Kadın"], ["male", "Erkek"], ["other", "Diğer"]].map(([v, l]) => `<button class="chip ${m.gender === v ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>
      <div class="row" style="justify-content:space-between"><label class="lbl">İlgi alanları</label><small class="muted" id="ep-int-count">${(m.interests || []).length}/8</small></div>
      <div class="chips" id="ep-interests" style="margin-bottom:16px">${INTERESTS.concat((m.interests || []).filter((x) => !INTERESTS.includes(x))).map((x) =>
        `<button class="chip ${(m.interests || []).includes(x) ? "on" : ""}" data-action="toggle-interest" data-v="${esc(x)}">${esc(x)}</button>`).join("")}</div>
      <button class="btn block" id="ep-loc"><span class="material-symbols-outlined" style="font-size:18px;vertical-align:middle">my_location</span> ${m.lat ? "Konumu güncelle" : "Konumumu ekle"}</button>
    </div>`, { full: true });
  let file = null, gender = m.gender || "";
  const MAX_PHOTOS = 6;
  let photos = (m.photos || []).filter(safeUrl).map((url) => ({ url }));
  const paintPhotos = () => {
    $("#ep-photos").innerHTML = Array.from({ length: MAX_PHOTOS }, (_, i) => {
      const ph = photos[i];
      if (ph) return `<div class="slot" style="${bg(ph.url || ph.preview)}"><button type="button" class="x" data-i="${i}" title="Kaldır">×</button></div>`;
      return `<label class="slot empty"><span class="material-symbols-outlined">add</span><input type="file" accept="image/*" multiple hidden></label>`;
    }).join("");
    $("#ep-ph-count").textContent = `${photos.length}/${MAX_PHOTOS}`;
    $$("#ep-photos .x").forEach((b) => (b.onclick = (e) => { e.preventDefault(); photos.splice(+b.dataset.i, 1); paintPhotos(); }));
    $$("#ep-photos input").forEach((inp) => (inp.onchange = () => {
      [...inp.files].slice(0, MAX_PHOTOS - photos.length).forEach((f) => photos.push({ file: f, preview: URL.createObjectURL(f) }));
      paintPhotos();
    }));
  };
  paintPhotos();
  $("#ep-file").onchange = (e) => { file = e.target.files[0]; if (file) $("#ep-av").setAttribute("style", `background-image:url('${URL.createObjectURL(file)}');width:90px;height:90px`); };
  $$("#ep-gender .chip").forEach((c) => (c.onclick = () => { gender = c.dataset.v; $$("#ep-gender .chip").forEach((x) => x.classList.toggle("on", x === c)); }));
  $("#ep-loc").onclick = (e) => busy(e.currentTarget, "Konum alınıyor...", () => new Promise((res) => {
    if (!navigator.geolocation) { toast("Konum desteklenmiyor"); return res(); }
    navigator.geolocation.getCurrentPosition(async (pos) => {
      await api.updateMe({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      Object.assign(S.me, { lat: pos.coords.latitude, lng: pos.coords.longitude }); toast("Konum güncellendi"); res();
    }, () => { toast("Konum izni verilmedi"); res(); }, { timeout: 10000 });
  }));
  $("#ep-save").onclick = (e) => busy(e.currentTarget, "...", async () => {
    const name = $("#ep-name").value.trim();
    if (!name) return toast("Kullanıcı adı boş olamaz");
    if (name !== m.displayName && S.byName[name]) return toast("Bu kullanıcı adı alınmış");
    const interests = $$("#ep-interests .chip.on").map((c) => c.dataset.v).slice(0, 8);
    const fields = { displayName: name, bio: $("#ep-bio").value.trim(), birthdate: $("#ep-birth").value, gender, interests };
    if (file) fields.avatar = await uploadFile(file, { maxSide: 800 });
    const urls = [];
    for (const ph of photos) urls.push(ph.url || await uploadFile(ph.file, { maxSide: 1200 }));
    fields.photos = urls;
    await api.updateMe(fields);
    delete S.byName[m.displayName]; Object.assign(S.me, fields); S.byName[name] = S.me;
    paintNavAvatar(); closeSheet(); toast("Profil güncellendi"); route();
  });
}
function openPrefs() {
  const p = prefs();
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Keşif tercihleri</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body">
      <label class="lbl">Bana göster</label>
      <div class="chips" id="pf-show" style="margin-bottom:18px">${[["all", "Herkes"], ["female", "Kadınlar"], ["male", "Erkekler"]].map(([v, l]) => `<button class="chip ${p.showMe === v ? "on" : ""}" data-v="${v}">${l}</button>`).join("")}</div>
      <div class="row" style="justify-content:space-between"><label class="lbl">Maksimum mesafe</label><b id="pf-dv" style="color:var(--gold)">${p.maxDistance} km</b></div>
      <input type="range" id="pf-dist" min="1" max="500" value="${p.maxDistance}" style="width:100%;accent-color:var(--gold);margin-bottom:18px">
      <div class="row" style="justify-content:space-between"><label class="lbl">Yaş aralığı</label><b id="pf-av" style="color:var(--gold)">${p.ageMin} - ${p.ageMax}</b></div>
      <input type="range" id="pf-amin" min="18" max="80" value="${p.ageMin}" style="width:100%;accent-color:var(--gold)">
      <input type="range" id="pf-amax" min="18" max="80" value="${p.ageMax}" style="width:100%;accent-color:var(--gold);margin-bottom:18px">
      <div class="row" style="justify-content:space-between;margin-bottom:20px"><div><b>Hayalet modu</b><br><small class="muted">Sadece seni beğenenler kartını görür</small></div><label class="switch"><input type="checkbox" id="pf-ghost" ${S.me.ghostMode ? "checked" : ""}><span></span></label></div>
      <button class="btn primary block" id="pf-save">Kaydet</button>
    </div>`);
  let show = p.showMe;
  $$("#pf-show .chip").forEach((c) => (c.onclick = () => { show = c.dataset.v; $$("#pf-show .chip").forEach((x) => x.classList.toggle("on", x === c)); }));
  const upd = () => {
    let a = +$("#pf-amin").value, b = +$("#pf-amax").value; if (a > b) [a, b] = [b, a];
    $("#pf-av").textContent = `${a} - ${b}`; $("#pf-dv").textContent = $("#pf-dist").value + " km"; return [a, b];
  };
  ["#pf-amin", "#pf-amax", "#pf-dist"].forEach((s) => $(s).addEventListener("input", upd));
  $("#pf-save").onclick = (e) => busy(e.currentTarget, "Kaydediliyor...", async () => {
    const [ageMin, ageMax] = upd();
    const fields = { maxDistance: +$("#pf-dist").value, ghostMode: $("#pf-ghost").checked, prefs: { showMe: show, ageMin, ageMax } };
    await api.updateMe(fields); Object.assign(S.me, fields);
    closeSheet(); buildDeck(); go("home"); toast("Tercihler kaydedildi");
  });
}

// ---------------------------------------------------------------- sheet
const sheetHead = (title) => `<div class="sheet-head"><span style="width:40px"></span><span>${title}</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>`;
function openSheet(html, { full = false, center = false } = {}) {
  if (S.view !== "reels") music.stop();
  $("#sheet-inner").innerHTML = html;
  const o = $("#sheet"); o.className = "overlay open" + (full ? " full" : "") + (center ? " center" : "");
  o.dataset.back = "";
}
function closeSheet() {
  const o = $("#sheet");
  $$("video", o).forEach((v) => v.pause());
  if (S.view !== "reels") music.stop();
  const back = o.dataset.back;
  if (back) { o.dataset.back = ""; return openPost(back); }
  o.className = "overlay"; $("#sheet-inner").innerHTML = "";
}
$("#sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });

// ---------------------------------------------------------------- global click delegation
const ACTIONS = {
  create: () => openCreate("post"), "create-post": () => openCreate("post"), "create-story": () => openCreate("story"), "add-note": () => openCreate("note"),
  notifications: openNotifications, prefs: openPrefs, settings: openSettings, "edit-profile": editProfile,
  undo, "card-profile": () => { const c = $("#deck").lastElementChild; if (c?.dataset.uid) go("profile", c.dataset.uid); },
  "open-story": (el) => openStories(el.dataset.uid), "close-story": closeStories, "story-prev": () => storyStep(-1), "story-next": () => storyStep(1),
  "story-react": (el) => reactToStory(el.dataset.e), "story-viewers": openStoryViewers,
  save: (el) => toggleSave(el.dataset.id), "saved-kind": (el) => { S.savedLikes = !!el.dataset.likes; renderProfile(S.profileUid); },
  music: (el) => (el.classList.contains("playing") ? music.stop() : music.play(el.dataset.music)),
  "search-tag": (el) => { const q = el.dataset.q; $("#sheet").dataset.back = ""; closeSheet(); $("#search-input").value = q; if (S.view === "explore") renderExplore(); else go("explore"); },
  voice: (el) => { music.stop(); voice.toggle(el.dataset.voice, el.dataset.src, () => toast("Ses oynatılamadı")); },
  "rec-cancel": stopRecording, "rec-send": sendRecording,
  "msg-react": (el) => { closeSheet(); reactToMsg(el.dataset.id, el.dataset.e); }, "msg-unsend": (el) => unsendMsg(el.dataset.id),
  "msg-copy": (el) => { navigator.clipboard?.writeText(S.msgs.find((m) => m.id === el.dataset.id)?.text || ""); closeSheet(); toast("Kopyalandı"); },
  "push-settings": pushSettings, "open-link": (el) => { closeSheet(); if (location.hash === el.dataset.link) route(); else location.hash = el.dataset.link; },
  "close-match": () => $("#match").classList.remove("open"),
  "open-post": (el) => openPost(el.dataset.id), like: (el) => toggleLike(el.dataset.id), comments: (el) => openComments(el.dataset.id),
  share: (el) => sharePost(el.dataset.id), "post-menu": (el) => postMenu(el.dataset.id),
  "send-post": async (el) => {
    el.disabled = true; el.textContent = "Gönderildi";
    const u = S.users[el.dataset.uid]; const cid = await api.getOrCreateChat(u.uid, myName(), u.displayName);
    await sendToChat(cid, "[GONDERI] " + el.dataset.id, "📎 Gönderi paylaştı");
  },
  "copy-link": (el) => { navigator.clipboard?.writeText(location.origin + location.pathname + "#/post/" + el.dataset.id); toast("Bağlantı kopyalandı"); closeSheet(); },
  "copy-profile": () => { navigator.clipboard?.writeText(location.origin + location.pathname + "#/profile/" + S.me.uid); toast("Profil bağlantısı kopyalandı"); },
  "archive-post": async (el) => { const p = S.posts.find((x) => x.id === el.dataset.id); await api.setArchived(p.id, !p.isArchived); p.isArchived = !p.isArchived; $("#sheet").dataset.back = ""; closeSheet(); toast(p.isArchived ? "Arşivlendi" : "Profile geri eklendi"); route(); },
  "delete-post": async (el) => { if (!confirm("Bu gönderi silinsin mi?")) return; await api.deletePost(el.dataset.id); S.posts = S.posts.filter((x) => x.id !== el.dataset.id); $("#sheet").dataset.back = ""; closeSheet(); toast("Silindi"); $("#reels").dataset.sig = ""; route(); },
  "open-profile": (el) => { if (!el.dataset.uid) return; $("#sheet").dataset.back = ""; closeSheet(); closeStoriesIfOpen(); go("profile", el.dataset.uid); },
  back: () => history.length > 1 ? history.back() : go("home"),
  follow: (el) => toggleFollow(el.dataset.uid, el), message: (el) => messageUser(el.dataset.uid),
  "close-friend": async (el) => { const on = !(S.me.closeFriends || []).includes(el.dataset.uid); S.me.closeFriends = (S.me.closeFriends || []).filter((x) => x !== el.dataset.uid); if (on) S.me.closeFriends.push(el.dataset.uid); await api.setCloseFriend(el.dataset.uid, on); toast(on ? "Yakın arkadaşlara eklendi" : "Yakın arkadaşlardan çıkarıldı"); renderProfile(S.profileUid); },
  "user-menu": (el) => userMenu(el.dataset.uid),
  "copy-user": (el) => { navigator.clipboard?.writeText(location.origin + location.pathname + "#/profile/" + el.dataset.uid); toast("Kopyalandı"); closeSheet(); },
  "list-follow": (el) => listFollow(el.dataset.uid, el.dataset.kind),
  block: (el) => blockUser(el.dataset.uid), unblock: (el) => unblockUser(el.dataset.uid),
  report: (el) => reportSheet(el.dataset.uid, el.dataset.post || null),
  "list-blocked": listBlocked, reports: openReports,
  "report-status": async (el) => { await api.setReportStatus(el.dataset.id, el.dataset.status); toast("Güncellendi"); openReports(); },
  "view-photo": (el) => openSheet(`<div class="sheet-head"><span style="width:40px"></span><span></span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div><div class="sheet-body" style="padding:0;display:flex;align-items:center;justify-content:center;background:#000"><img src="${esc(safeUrl(el.dataset.url))}" style="max-width:100%;max-height:85dvh"></div>`, { full: true }),
  "toggle-interest": (el) => { el.classList.toggle("on"); const n = $$("#ep-interests .chip.on").length; if (n > 8) { el.classList.remove("on"); toast("En fazla 8 ilgi alanı seçebilirsin"); } $("#ep-int-count").textContent = Math.min(n, 8) + "/8"; },
  "list-close-friends": () => { S.me.closeFriends = S.me.closeFriends || []; listFollow(S.me.uid, "closeFriends"); $(".sheet-head span:nth-child(2)").textContent = "Yakın arkadaşlar"; },
  ptab: (el) => { S.profileTab = el.dataset.tab; renderProfile(S.profileUid); },
  "open-chat": (el) => openChat(el.dataset.id), "close-chat": () => { closeChat(); renderMessages(); },
  "new-message": newMessageSheet, "close-sheet": closeSheet,
  logout: async () => { closeSheet(); await api.logout(); if (!DEMO) location.reload(); },
  "demo-reset": () => api.reset(), "demo-exit": () => { localStorage.setItem("swinder_demo", "0"); location.href = location.pathname; },
};
function closeStoriesIfOpen() { if ($("#story-view").classList.contains("open")) closeStories(); }
document.addEventListener("click", (e) => {
  const nav = e.target.closest("[data-nav]");
  if (nav) { const v = nav.dataset.nav; if (S.view === v && v === "profile" && !parseHash().arg) return; go(v); if (v === "messages" && S.chatId) closeChat(); return; }
  const navGo = e.target.closest("[data-nav-go]"); if (navGo) { go(navGo.dataset.navGo); return; }
  const sw = e.target.closest("[data-swipe]"); if (sw) return swipeButton(sw.dataset.swipe);
  const a = e.target.closest("[data-action]");
  if (a && ACTIONS[a.dataset.action]) { e.preventDefault(); ACTIONS[a.dataset.action](a); }
});
$("#chat-who").addEventListener("click", () => { const uid = $("#chat-who").dataset.uid; if (uid) { closeChat(); go("profile", uid); } });
document.addEventListener("keydown", (e) => {
  if ($("#story-view").classList.contains("open")) {
    if ($("#sheet").classList.contains("open")) { if (e.key === "Escape") closeSheet(); return; }
    if (e.target.matches("input") && e.key !== "Escape") return;
    if (e.key === "Escape") closeStories(); if (e.key === "ArrowRight") storyStep(1); if (e.key === "ArrowLeft") storyStep(-1); return;
  }
  if (e.key === "Escape") { if ($("#sheet").classList.contains("open")) closeSheet(); else if (S.chatId) { closeChat(); renderMessages(); } $("#match").classList.remove("open"); return; }
  if (e.target.matches("input, textarea")) return;
  if (S.view === "home" && !$("#sheet").classList.contains("open")) {
    if (e.key === "ArrowLeft") swipeButton("left"); if (e.key === "ArrowRight") swipeButton("right"); if (e.key === "ArrowUp") swipeButton("super");
  }
});

// ---------------------------------------------------------------- AUTH + boot
let registering = false, pendingRegister = null;
$("#auth-toggle").onclick = () => {
  registering = !registering;
  $("#auth-name").classList.toggle("hidden", !registering); $("#auth-birth").classList.toggle("hidden", !registering);
  $("#auth-submit").textContent = registering ? "Kayıt ol" : "Giriş yap";
  $("#auth-q").textContent = registering ? "Zaten hesabın var mı?" : "Hesabın yok mu?";
  $("#auth-toggle").textContent = registering ? "Giriş yap" : "Kayıt ol";
};
$("#auth-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const email = $("#auth-email").value.trim(), pass = $("#auth-pass").value;
  busy($("#auth-submit"), "Bekleyin...", async () => {
    try {
      if (registering) {
        const name = $("#auth-name").value.trim();
        if (!/^[\wçğıöşüÇĞİÖŞÜ.]{3,30}$/.test(name)) throw new Error("Kullanıcı adı 3-30 karakter olmalı (harf, rakam, . _)");
        pendingRegister = api.register(name, email, pass, { birthdate: $("#auth-birth").value || "" });
        await pendingRegister;
      } else await api.login(email, pass);
    } catch (err) {
      const map = { "auth/invalid-credential": "E-posta veya şifre hatalı.", "auth/email-already-in-use": "Bu e-posta zaten kayıtlı.", "auth/weak-password": "Şifre en az 6 karakter olmalı.", "auth/invalid-email": "Geçersiz e-posta." };
      throw new Error(map[err.code] || err.message);
    }
  });
});
function paintNavAvatar() { $("#nav-avatar").setAttribute("style", bg(avatarOf(S.me))); }
function hideSplash() { const s = $("#splash"); if (!s) return; s.style.opacity = 0; setTimeout(() => s.remove(), 400); }

if (api.name === "demo") document.body.insertAdjacentHTML("beforeend", '<div class="demo-banner">DEMO MODU</div>');
let booted = false;
api.onAuth(async (user) => {
  if (!user) {
    S.auth = S.me = null; unsubChats?.(); unsubNoti?.();
    $("#auth").classList.add("open"); hideSplash();
    if (api.name === "demo") $("#auth-email").value ||= "demo@swinder.app", $("#auth-pass").value ||= "demo123";
    return;
  }
  S.auth = user;
  await pendingRegister?.catch(() => {});
  await loadAll();
  if (!S.users[user.uid]?.displayName) {
    // Account exists in Auth but has no profile doc yet (older sign-ups): create it.
    await api.updateMe({ displayName: user.displayName || user.email?.split("@")[0] || "kullanici" }).catch(() => {});
    await refreshUsers().catch(() => {});
  }
  if (S.me.email && api.name === "firebase") { api.scrubEmail(); delete S.me.email; } // older sign-ups stored it publicly
  $("#auth").classList.remove("open");
  paintNavAvatar(); watchChats(); watchNotifications(); syncPush().catch((e) => console.warn("Bildirim kaydı yenilenemedi:", e));
  if (!booted) { booted = true; hideSplash(); }
  const action = params.get("action");
  if (action === "new_post") { history.replaceState(null, "", location.pathname + "#/home"); openCreate("post"); }
  else if (action === "messages") location.hash = "#/messages";
  route();
});

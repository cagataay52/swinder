// Swinder: Tinder-style home, Instagram-style explore / reels / profile / DMs.
import { recorder, voice, music, fmtTime, MAX_SECONDS } from "./audio.js";
import { fold, tokens, mentionsIn, tagsIn, searchWords, nameKey, NAME_RULE } from "./text.js";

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
  auth: null, me: null, users: {}, byName: {}, posts: new Map(), stories: [], swiped: new Map(), likedMe: new Set(),
  chats: [], notifications: [], seenStories: new Set(JSON.parse(localStorage.getItem("swinder_seen_stories") || "[]")),
  deck: [], history: [], view: "home", profileUid: null, profileTab: "posts", chatId: null,
  saved: new Set(), msgs: [], storyReactions: JSON.parse(localStorage.getItem("swinder_story_rx") || "{}"),
  notiSeenAt: +localStorage.getItem("swinder_noti_seen") || 0,
};
const DELETED = "Silinmiş kullanıcı";
// Whoever is behind an account id. The name stored next to it is only used until the
// profile is loaded, or for records so old that they have no id.
const person = (uid, name) => S.users[uid] || (!uid ? S.byName[name] || { displayName: name || DELETED }
  : S.gone.has(uid) ? { uid, displayName: DELETED, gone: true } : { uid, displayName: name || "Kullanıcı" });
const post = (id) => S.posts.get(id);
const postOwner = (p) => person(p.uid, p.username);
const iLike = (p) => p.likedBy.includes(S.me.uid) || p.likedBy.includes(myName());
// Blocking works both ways: hide people I blocked and people who blocked me.
const isHidden = (uid) => !!uid && !!S.me && uid !== S.me.uid && ((S.me.blocked || []).includes(uid) || (S.users[uid]?.blocked || []).includes(S.me.uid));
const postHidden = (p) => isHidden(postOwner(p).uid);
const INTERESTS = ["✈️ Seyahat", "🎵 Müzik", "☕ Kahve", "📚 Kitap", "🎬 Sinema", "📷 Fotoğraf", "🏋️ Spor", "🧘 Yoga",
  "🏔️ Doğa", "🏕️ Kamp", "🌊 Deniz", "🍳 Yemek", "🍣 Sushi", "🍷 Şarap", "🎮 Oyun", "💻 Teknoloji", "🎨 Sanat", "💃 Dans",
  "🎸 Gitar", "🎉 Parti", "🐶 Hayvanlar", "⚽ Futbol", "🏀 Basketbol", "🥗 Sağlıklı yaşam"];
const commonInterests = (u) => (u.interests || []).filter((x) => (S.me.interests || []).includes(x));
const chipsHtml = (u, limit = 99) => (u.interests || []).slice(0, limit).map((x) =>
  `<span class="chip${u.uid !== S.me.uid && (S.me.interests || []).includes(x) ? " on" : ""}">${esc(x)}</span>`).join("");
const myName = () => S.me?.displayName || S.auth?.displayName || "";
// Tell someone about something I did. `key` makes repeats of the same event a no-op.
const tell = (u, type, text, link, key) => u?.uid && !u.gone && u.uid !== S.me.uid && !isHidden(u.uid)
  && api.notify({ id: key, to: u.displayName, toUid: u.uid, from: myName(), text, type, link });
const prefs = () => ({ ageMin: 18, ageMax: 60, showMe: "all", ...(S.me?.prefs || {}), maxDistance: S.me?.maxDistance ?? 100 });

// ---------------------------------------------------------------- loading
// Nothing is downloaded in bulk: people and posts are fetched when a screen needs them and
// kept in S.users / S.posts for the rest of the visit.
const newFeed = () => ({ ids: [], after: null, done: false, at: 0, busy: null });
function putUser(u) {
  if (u.uid === S.me?.uid) return S.me;
  const old = S.users[u.uid];
  if (old && S.byName[old.displayName] === old) delete S.byName[old.displayName];
  S.users[u.uid] = u; if (u.displayName) S.byName[u.displayName] = u;
  return u;
}
const once = new Map(); // running requests, so two screens never fetch the same thing twice
const share = (key, fn) => { if (!once.has(key)) once.set(key, fn().finally(() => once.delete(key))); return once.get(key); };
const needUsers = (ids) => Promise.all([...new Set(ids)].filter((id) => id && !S.users[id] && !S.gone.has(id)).map((id) =>
  share("u" + id, () => api.getUser(id).then((u) => { if (u) putUser(u); else S.gone.add(id); }).catch((e) => console.warn("Kullanıcı yüklenemedi:", e)))));
async function findByName(name) {
  if (nameKey(name) === nameKey(myName())) return S.me;
  if (S.byName[name]) return S.byName[name];
  const u = await share("n" + name, () => api.findUser(name)).catch(() => null);
  return u ? putUser(u) : null;
}
async function putPosts(list) {
  await Promise.all([needUsers(list.map((p) => p.uid)), ...[...new Set(list.filter((p) => !p.uid).map((p) => p.username))].map(findByName)]);
  list.forEach((p) => { p.uid ||= p.username === myName() ? S.me.uid : S.byName[p.username]?.uid; S.posts.set(p.id, p); });
  return list;
}
const needPosts = (ids) => Promise.all([...new Set(ids)].filter((id) => id && !S.posts.has(id) && !S.noPost.has(id)).map((id) =>
  share("p" + id, async () => {
    try { const p = await api.getPost(id); if (p) await putPosts([p]); else S.noPost.add(id); }
    catch (e) { console.warn("Gönderi yüklenemedi:", e); S.noPost.add(id); setTimeout(() => S.noPost.delete(id), 30e3); }
  })));
// Next page of the newest posts, liked ones and videos first within the page. Explore and Reels share it.
function moreFeed() {
  const f = S.feed;
  return (f.busy ||= (async () => {
    try {
      const page = await api.getFeed(f.after); await putPosts(page.posts);
      f.after = page.after; f.done = page.done; f.at ||= Date.now();
      const score = (p) => p.likesCount + (isVideo(p.imageUrls[0]) ? 15 : 0) - (Date.now() - p.createdAt) / 36e5 / 6;
      const ids = page.posts.filter((p) => !f.ids.includes(p.id)).sort((a, b) => score(b) - score(a)).map((p) => p.id);
      f.ids.push(...ids);
      return ids;
    } finally { f.busy = null; }
  })());
}
function morePeople() {
  const p = S.people;
  return (p.busy ||= api.discoverUsers(p.cur).then((r) => { r.users.forEach(putUser); p.cur = r.cur; p.done = r.done; }).finally(() => { p.busy = null; }));
}
// Calls append(end) whenever the end of a scrolling box comes near, until it returns false.
function endless(box, append) {
  const end = document.createElement("div"); end.className = "endless"; end.innerHTML = '<div class="spinner"></div>'; box.append(end);
  let busy = false;
  const io = new IntersectionObserver(async (entries) => {
    if (busy || !entries.at(-1).isIntersecting) return;
    busy = true;
    let more = false, failed = false;
    try { more = await append(end); } catch (e) { console.error(e); failed = true; }
    busy = false;
    if (failed) { end.innerHTML = '<button class="btn">Yüklenemedi, tekrar dene</button>'; io.disconnect(); end.firstChild.onclick = () => { end.innerHTML = '<div class="spinner"></div>'; io.observe(end); }; return; }
    io.unobserve(end);
    if (more && end.isConnected) io.observe(end); else end.remove();
  }, { root: box, rootMargin: "600px 0px" });
  io.observe(end);
}

// My own swipes only decide who not to show again, so a week-old copy on this device will do.
const swipesKey = () => "swinder_swipes_" + S.me.uid;
function keepSwipes() {
  if (api.name === "demo" || !S.swipesAt) return;
  try { localStorage.setItem(swipesKey(), JSON.stringify({ at: S.swipesAt, list: [...S.swiped] })); } catch { /* storage full: load them next time */ }
}
async function loadSwipes() {
  const kept = api.name === "demo" ? null : JSON.parse(localStorage.getItem(swipesKey()) || "null");
  if (kept && Date.now() - kept.at < 7 * 864e5) { S.swipesAt = kept.at; S.swiped = new Map(kept.list); return; }
  try { S.swiped = await api.getMySwipes(); S.swipesAt = Date.now(); keepSwipes(); }
  catch (e) { console.warn("Kaydırmalar yüklenemedi:", e); S.swiped = new Map(); S.swipesAt = 0; }
}
async function loadStories() {
  S.stories = await api.getStories().catch(() => []); S.storiesAt = Date.now();
  await needUsers(S.stories.map((s) => s.uid));
}
async function loadAll() {
  $("#deck").innerHTML = ""; $("#reels").dataset.sig = "";
  Object.assign(S, { users: {}, byName: {}, gone: new Set(), posts: new Map(), noPost: new Set(), feed: newFeed(), people: { cur: null, done: false, busy: null }, fresh: {}, deck: [], history: [] });
  const [me, likedMe, saved] = await Promise.all([api.getUser(S.auth.uid), api.getLikedMe().catch(() => []), api.getSaved().catch(() => [])]);
  S.me = me || { uid: S.auth.uid, displayName: "", followers: [], following: [], closeFriends: [] };
  S.users[S.me.uid] = S.me; if (S.me.displayName) S.byName[S.me.displayName] = S.me;
  S.likedMe = new Set(likedMe); S.saved = new Set(saved);
  await Promise.all([loadStories(), loadSwipes()]);
  await needUsers(likedMe.filter((id) => !S.swiped.has(id)).slice(0, 30)); // they lead the deck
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
    if (deep[1] === "post") openPost(id);
    if (deep[1] === "story") {
      const there = () => storyGroups().some((g) => g.user.uid === id);
      (there() ? Promise.resolve() : loadStories()).then(() => (there() ? openStories(id) : toast("Hikayenin süresi dolmuş")));
    }
    if (deep[1] === "messages") openChat(id);
  }
}
window.addEventListener("hashchange", route);

// ---------------------------------------------------------------- HOME (swipe)
function renderHome() {
  renderStories();
  if (Date.now() - S.storiesAt > 5 * 60e3) loadStories().then(renderStories);
  if (!$("#deck").children.length || !S.deck.length) buildDeck();
}

function storyGroups() {
  const groups = new Map();
  S.stories.forEach((s) => {
    const owner = S.users[s.uid];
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
  [...S.posts.values()].filter((p) => !p.isArchived && p.uid === u.uid).forEach((p) => p.imageUrls.forEach((x) => !isVideo(x) && list.push(x)));
  return [...new Set(list)].slice(0, 9).concat(list.length ? [] : [DEFAULT_AVATAR]);
}
// People without extra profile photos show pictures from their posts on the card.
async function needPhotos(u) {
  if ((u.photos || []).length || u.photosAsked) return;
  u.photosAsked = true;
  await api.getPostsBy(u, 6).then(putPosts).catch(() => {});
}
async function fillDeck() {
  for (let n = 0; S.deck.length < 6 && !S.people.done && n < 8; n++) {
    await morePeople();
    S.deck.push(...candidates().filter((u) => !S.deck.some((x) => x.uid === u.uid)));
  }
  await Promise.all(S.deck.slice(0, 4).map(needPhotos));
}
let deckRun = 0;
async function buildDeck() {
  const run = ++deckRun, deck = $("#deck");
  const say = (title, text, btn = "") => {
    deck.innerHTML = `<div class="empty" style="height:100%"><div class="pulse" style="${bg(avatarOf(S.me))}"></div><b style="color:var(--text)">${title}</b><span>${text}</span>${btn}</div>`;
    $("#deck-actions").style.visibility = "hidden";
  };
  S.deck = candidates();
  if (!S.deck.length) say("Yakınındakiler aranıyor", "");
  try { await fillDeck(); }
  catch (e) { console.error(e); if (run === deckRun && !S.deck.length) say("Kartlar yüklenemedi", "İnternet bağlantını kontrol et.", '<button class="btn" data-action="deck-more">Tekrar dene</button>'); }
  if (run !== deckRun || !S.me) return;
  if (!S.deck.length) {
    if (S.people.done) say("Yakınında kimse kalmadı", "Filtrelerini genişlet ya da daha sonra tekrar bak.", '<button class="btn" data-action="prefs">Filtreleri aç</button>');
    else if (!$('[data-action="deck-more"]', deck)) say("Henüz uygun biri çıkmadı", "Filtrelerine uyanları aramaya devam edebiliriz.", '<button class="btn primary" data-action="deck-more">Aramaya devam et</button><button class="btn" data-action="prefs">Filtreleri aç</button>');
    return;
  }
  deck.innerHTML = ""; $("#deck-actions").style.visibility = "visible";
  topUpDeck();
}
// Keeps three cards on the table; new ones slide in underneath.
function topUpDeck() {
  S.deck.slice(0, 3).forEach((u) => { if (!$(`#deck .card[data-uid="${CSS.escape(u.uid)}"]`)) $("#deck").prepend(makeCard(u)); });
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
  topUpDeck();
  const more = S.deck.length ? fillDeck().then(topUpDeck).catch((e) => console.warn(e)) : null;
  setTimeout(() => { bindTopCard(); if (!more) buildDeck(); }, 380);
  doSwipe(uid, dir);
}
async function doSwipe(uid, dir) {
  const u = S.users[uid];
  S.swiped.set(uid, dir); S.history.push(uid); keepSwipes();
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
  S.swiped.delete(uid); keepSwipes();
  await api.undoSwipe(uid).catch(() => {});
  const u = S.users[uid];
  if ($("#deck .empty")) { buildDeck(); return; }
  S.deck.unshift(u);
  const c = makeCard(u); $("#deck").appendChild(c);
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
  await needUsers((list || []).map((v) => v.uid));
  if (currentStory()?.id !== id) return;
  SV.viewers = (list || []).filter((v) => !isHidden(v.uid));
  const rx = [...new Set(SV.viewers.map((v) => v.reaction).filter(Boolean))].slice(0, 3).join("");
  btn.innerHTML = `<span class="material-symbols-outlined">visibility</span>${list ? `${SV.viewers.length} görüntüleme ${esc(rx)}` : "Görüntüleyenler okunamadı"}`;
}
function openStoryViewers() {
  openSheet(`${sheetHead("Hikayeni görenler")}
    <div class="sheet-body" style="padding:4px 0">${SV.viewers.map((v) => userRow(person(v.uid, v.username), `<span style="font-size:24px">${esc(v.reaction || "")}</span>`)).join("")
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
$("#search-input").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderExplore, 300); });
function postTile(p) {
  const u = p.imageUrls[0]; const multi = p.imageUrls.length > 1; const vid = isVideo(u);
  const media = vid && !/res\.cloudinary\.com/.test(u) ? `<video src="${esc(safeUrl(u))}#t=0.5" muted playsinline preload="metadata"></video>` : "";
  return `<div class="tile" data-action="open-post" data-id="${esc(p.id)}" style="${media ? "" : bg(thumb(u))}">${media}
    ${vid ? '<span class="material-symbols-outlined corner filled">movie</span>' : multi ? '<span class="material-symbols-outlined corner filled">filter_none</span>' : ""}
    <div class="hover"><span>♥ ${fmtCount(p.likesCount)}</span></div></div>`;
}
let exploreRun = 0;
const canSee = (p) => !!p && !p.isArchived && !postHidden(p);
async function renderExplore() {
  const run = ++exploreRun, q = $("#search-input").value.trim(), body = $("#explore-body");
  if (q) return searchExplore(q, run);
  if (S.feed.at && Date.now() - S.feed.at > 5 * 60e3) S.feed = newFeed();
  const f = S.feed, tiles = (ids) => ids.map(post).filter((p) => canSee(p) && p.uid !== S.me.uid).map(postTile).join("");
  if (!f.ids.length && !f.done) {
    body.innerHTML = '<div class="spinner"></div>';
    try { await Promise.all([moreFeed(), S.people.cur == null && !S.people.done ? morePeople().catch(() => {}) : null]); }
    catch (e) { console.error(e); if (run === exploreRun) body.innerHTML = '<div class="empty">Gönderiler yüklenemedi.<button class="btn" data-action="explore-again">Tekrar dene</button></div>'; return; }
    if (run !== exploreRun) return;
  }
  const following = new Set(S.me.following || []);
  const suggest = Object.values(S.users).filter((u) => u.displayName && u.uid !== S.me.uid && !following.has(u.uid) && !isHidden(u.uid))
    .sort((a, b) => commonInterests(b).length - commonInterests(a).length).slice(0, 12);
  body.innerHTML = (suggest.length ? `<div class="section-title">Senin için öneriler</div><div class="matches-strip">${suggest.map((u) =>
      `<div class="m" data-action="open-profile" data-uid="${esc(u.uid)}"><div class="avatar" style="${bg(avatarOf(u))};width:66px;height:66px;border-radius:50%;border:2px solid var(--border)"></div><span style="max-width:70px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(u.displayName)}</span></div>`).join("")}</div>` : "")
    + `<div class="grid explore-grid">${tiles(f.ids)}</div>`;
  body.scrollTop = 0;
  const grid = $(".explore-grid", body);
  const nothing = () => { if (f.done && !grid.children.length && grid.isConnected) grid.outerHTML = '<div class="empty"><span class="material-symbols-outlined">photo_library</span>Henüz keşfedilecek gönderi yok.</div>'; };
  if (f.done) return nothing();
  endless(body, async () => {
    const ids = await moreFeed(); if (!grid.isConnected || S.feed !== f) return false;
    grid.insertAdjacentHTML("beforeend", tiles(ids)); nothing();
    return !f.done;
  });
}
async function searchExplore(raw, run) {
  const tag = raw.startsWith("#") ? fold(raw.slice(1)) : "", text = raw.replace(/^@/, ""), q = fold(text), wanted = searchWords(text);
  const interest = q.length > 2 && INTERESTS.find((x) => fold(x).includes(q));
  const draw = (busy) => {
    const users = tag ? [] : Object.values(S.users).filter((u) => u.displayName && u.uid !== S.me.uid && !isHidden(u.uid) && [u.displayName, u.bio, ...(u.interests || [])].some((x) => fold(x).includes(q)));
    const posts = raw.startsWith("@") ? [] : [...S.posts.values()].filter((p) => canSee(p) && (tag ? tagsIn(p.caption).includes(tag)
      : [p.caption, p.location, p.musicTitle].some((x) => fold(x).includes(q)) || (wanted.length > 1 && wanted.every((w) => (p.ara || []).includes(w))))).sort((a, b) => b.createdAt - a.createdAt);
    $("#explore-body").innerHTML = users.map((u) => userRow(u)).join("")
      + (posts.length ? `<div class="section-title">${tag ? esc(raw) : "Gönderiler"}</div><div class="grid">${posts.map(postTile).join("")}</div>` : "")
      + (busy ? '<div class="spinner"></div>' : !users.length && !posts.length ? '<div class="empty">Sonuç bulunamadı.</div>' : "");
  };
  draw(true);
  const word = [...wanted].sort((a, b) => b.length - a.length)[0];
  await Promise.all([
    tag ? null : api.searchUsers(text, interest).then((list) => list.forEach(putUser)),
    tag ? api.searchPosts("tags", tag).then(putPosts) : word && !raw.startsWith("@") ? api.searchPosts("ara", word).then(putPosts) : null,
  ].map((x) => x?.catch((e) => console.warn("Arama:", e))));
  if (run === exploreRun) draw(false);
}
function userRow(u, extra = "") {
  const d = distanceKm(S.me, u);
  return `<div class="user-row" data-action="open-profile" data-uid="${esc(u.uid)}"><div class="avatar" style="${bg(avatarOf(u))}"></div>
    <div class="t"><b>${esc(u.displayName)}${verified(u)}</b><small>${esc(u.bio || (d != null ? Math.round(d) + " km uzakta" : "Swinder üyesi"))}</small></div>${extra}</div>`;
}

// ---------------------------------------------------------------- REELS
let reelObserver;
let reelRun = 0, reelBusy = null;
async function renderReels() {
  const box = $("#reels");
  if (box.dataset.sig === "ok") return playVisibleReel();
  await reelBusy;
  const run = ++reelRun;
  box.dataset.sig = "ok"; box.innerHTML = '<div class="spinner"></div>'; box.scrollTop = 0;
  reelObserver?.disconnect();
  reelObserver = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (!en.isIntersecting || S.view !== "reels") return $("video", en.target)?.pause();
    playReel(en.target);
    if ($$(".reel", box).indexOf(en.target) >= $$(".reel", box).length - 3) fillReels();
  }), { threshold: 0.6 });
  await fillReels();
  if (run !== reelRun) return;
  $(".spinner", box)?.remove();
  if (!box.children.length) {
    box.dataset.sig = ""; // look again next time
    box.innerHTML = `<div class="empty" style="height:100%"><span class="material-symbols-outlined">movie</span>${S.feed.done ? "Henüz Reels yok. İlk videoyu sen paylaş!" : "Reels yüklenemedi."}</div>`;
  }
}
// Adds the next videos from the feed; photos only when there are hardly any videos.
function fillReels() {
  return (reelBusy ||= (async () => {
    const box = $("#reels"), shown = new Set($$(".reel", box).map((x) => x.dataset.id));
    const next = (video) => S.feed.ids.map(post).filter((p) => canSee(p) && !shown.has(p.id) && isVideo(p.imageUrls[0]) === video);
    for (let n = 0; n < 6 && next(true).length < 3 && !S.feed.done; n++) await moreFeed();
    let add = next(true); if (S.feed.done && shown.size + add.length < 3) add = add.concat(next(false));
    const from = $$(".reel", box).length;
    box.insertAdjacentHTML("beforeend", add.map(reelHtml).join(""));
    $$(".reel", box).slice(from).forEach((x) => { reelObserver.observe(x); bindReelTaps(x); });
  })().catch((e) => console.warn("Reels:", e)).finally(() => { reelBusy = null; }));
}
function reelHtml(p) {
  const u = postOwner(p); const url = safeUrl(p.imageUrls[0]); const liked = iLike(p);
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
        ${p.caption ? `<div class="cap">${rich(p.caption)}</div>` : ""}
        ${tagsHtml(p, false)}
      </div></div>`;
}
let reelsMuted = true;
// A post's own music replaces the sound of its video.
const reelMusic = (r) => safeUrl(post(r.dataset.id)?.musicUrl);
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
  const p = post(id); if (!p) return;
  const liked = !iLike(p);
  p.likedBy = p.likedBy.filter((n) => n !== S.me.uid && n !== myName()); if (liked) p.likedBy.push(S.me.uid);
  p.likesCount = Math.max(0, p.likesCount + (liked ? 1 : -1));
  $$(`[data-action="like"][data-id="${CSS.escape(id)}"]`).forEach((b) => {
    b.classList.toggle("liked", liked);
    const n = $(".n", b); if (n) n.textContent = fmtCount(p.likesCount);
    const ic = $(".material-symbols-outlined", b); if (ic) ic.classList.toggle("filled", liked);
  });
  $$(`[data-likes="${CSS.escape(id)}"]`).forEach((el) => (el.textContent = `${p.likesCount} beğenme`));
  try {
    await api.setLike(id, liked, myName());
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
// Text people wrote, with #tags and @names you can tap.
const rich = (text) => tokens(text).map((t) => (typeof t === "string" ? esc(t)
  : `<a class="tag" data-action="${t.sign === "#" ? "search-tag" : "mention"}" data-q="${esc(t.sign + t.word)}">${t.sign}${esc(t.word)}</a>`)).join("");
// Tells everyone named in a caption or comment. `skip` already got a notification for it.
async function tellMentioned(text, where, link, key, skip) {
  const people = (await Promise.all(mentionsIn(text).map(findByName))).filter((u) => u && u.uid !== skip);
  new Set(people).forEach((u) => tell(u, "mention", `${where} senden bahsetti: ${text.slice(0, 60)}`, link, `mention_${key}_${u.uid}`));
}
// Suggests usernames while typing "@el..." in a field.
function mentionHelp(input, anchor, where) {
  const box = document.createElement("div"); box.className = "mention-box hidden"; anchor.insertAdjacentElement(where, box);
  const typed = () => /(?:^|\s)@([\p{L}\p{N}_.]{1,30})$/u.exec(input.value.slice(0, input.selectionStart))?.[1] || "";
  const draw = () => {
    const q = fold(typed()), following = new Set(S.me.following || []);
    const list = !q ? [] : Object.values(S.users).filter((u) => u.displayName && !/\s/.test(u.displayName) && u.uid !== S.me.uid && !isHidden(u.uid) && fold(u.displayName).startsWith(q))
      .sort((a, b) => following.has(b.uid) - following.has(a.uid)).slice(0, 5);
    box.classList.toggle("hidden", !list.length);
    box.innerHTML = list.map((u) => `<button type="button" data-name="${esc(u.displayName)}"><span class="avatar" style="${bg(avatarOf(u))}"></span>${esc(u.displayName)}</button>`).join("");
  };
  let timer;
  input.addEventListener("input", () => {
    draw(); clearTimeout(timer); const q = typed();
    if (q) timer = setTimeout(async () => { (await api.searchUsers(q).catch(() => [])).forEach(putUser); draw(); }, 250);
  });
  box.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the keyboard open
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-name]"); if (!b) return;
    const at = input.selectionStart, before = input.value.slice(0, at).replace(/@[^@\s]*$/, "@" + b.dataset.name + " ");
    input.value = before + input.value.slice(at); input.focus(); input.setSelectionRange(before.length, before.length); draw();
  });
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
async function openPost(id) {
  await needPosts([id]);
  const p = post(id);
  if (!p || postHidden(p) || (p.isArchived && p.uid !== S.me.uid)) return toast("Gönderi artık mevcut değil");
  const u = postOwner(p); const liked = iLike(p);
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
      <div class="pt"><b data-likes="${esc(p.id)}">${p.likesCount} beğenme</b><br>${p.caption ? `<b>${esc(u.displayName)}</b> ${rich(p.caption)}<br>` : ""}
        <button class="muted" data-action="comments" data-id="${esc(p.id)}" style="padding:4px 0">Yorumları gör</button><br><small class="muted">${timeAgo(p.createdAt)} önce</small></div>
    </div>`, { full: true });
  if (safeUrl(p.musicUrl)) music.play(p.musicUrl);
  const car = $("#pd-car");
  car?.addEventListener("scroll", () => { const i = Math.round(car.scrollLeft / car.clientWidth); $$("#pd-dots i").forEach((d, k) => d.classList.toggle("on", k === i)); });
  car?.addEventListener("dblclick", () => { if (!iLike(p)) toggleLike(p.id); });
}
async function openComments(id) {
  const p = post(id); if (!p) return;
  const prev = $("#sheet-inner").innerHTML; const wasOpen = $("#sheet").classList.contains("open");
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Yorumlar</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" id="cm-list"><div class="spinner"></div></div>
    <form class="composer" id="cm-form"><div class="avatar" style="${bg(avatarOf(S.me))};width:34px;height:34px"></div><div class="box"><input type="text" id="cm-input" placeholder="Yorum ekle..." maxlength="500"><button class="send" type="submit">Paylaş</button></div></form>`);
  $("#sheet").dataset.back = wasOpen && /pd-car/.test(prev) ? id : "";
  const load = async () => {
    const all = await api.getComments(id).catch(() => []);
    await Promise.all([needUsers(all.map((c) => c.uid)), ...[...new Set(all.filter((c) => !c.uid).map((c) => c.username))].map(findByName)]);
    const list = all.filter((c) => !isHidden(c.uid || S.byName[c.username]?.uid)), box = $("#cm-list"); if (!box) return;
    box.innerHTML = (p.caption ? commentHtml({ uid: p.uid, username: p.username, text: p.caption, createdAt: p.createdAt }) + '<hr style="border:0;border-top:1px solid var(--border);margin:6px 0">' : "") +
      (list.map(commentHtml).join("") || '<div class="empty" style="padding:20px">Henüz yorum yok. İlk yorumu sen yap.</div>');
  };
  mentionHelp($("#cm-input"), $("#cm-form"), "beforebegin");
  await load();
  $("#cm-form").onsubmit = async (e) => {
    e.preventDefault(); const inp = $("#cm-input"); const text = inp.value.trim(); if (!text) return;
    inp.value = "";
    const cid = await api.addComment(id, myName(), text);
    tell(postOwner(p), "comment", `gönderine yorum yaptı: ${text.slice(0, 40)}`, "#/post/" + id);
    tellMentioned(text, "bir yorumda", "#/post/" + id, cid, p.uid);
    load();
  };
}
function commentHtml(c) {
  const u = person(c.uid, c.username);
  return `<div class="comment"><div class="avatar" style="${bg(avatarOf(u))}" data-action="open-profile" data-uid="${esc(u.uid || "")}"></div><div><b>${esc(u.displayName)}</b> ${rich(c.text)}<br><small>${timeAgo(c.createdAt)}</small></div></div>`;
}
async function sharePost(id) {
  await needUsers([...S.chats.slice(0, 40).map((c) => c.users.find((x) => x !== S.me.uid)), ...(S.me.following || []).slice(-60)]);
  const targets = [...S.chats.map((c) => S.users[c.users.find((x) => x !== S.me.uid)]), ...(S.me.following || []).map((u) => S.users[u])]
    .filter(Boolean).filter((u, i, a) => !isHidden(u.uid) && a.findIndex((x) => x.uid === u.uid) === i);
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Gönder</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" style="padding:6px 0">
      <button class="list-btn" data-action="copy-link" data-id="${esc(id)}"><span class="material-symbols-outlined">link</span>Bağlantıyı kopyala</button>
      ${targets.length ? targets.map((u) => userRow(u, `<button class="btn blue" data-action="send-post" data-id="${esc(id)}" data-uid="${esc(u.uid)}">Gönder</button>`)).join("") : '<div class="empty">Mesaj gönderebileceğin kimse yok.</div>'}
    </div>`);
}

function postMenu(id) {
  const p = post(id); if (!p) return;
  const mine = p.uid === S.me.uid;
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
// A sheet with people, loaded forty at a time.
function peopleSheet(title, ids, empty, row = (u) => userRow(u)) {
  openSheet(`${sheetHead(title)}<div class="sheet-body" style="padding:4px 0" id="pp-list">${ids.length ? "" : `<div class="empty">${empty}</div>`}</div>`);
  let at = 0;
  if (ids.length) endless($("#pp-list"), async (end) => {
    const part = ids.slice(at, at + 40); at += 40;
    await needUsers(part);
    end.insertAdjacentHTML("beforebegin", part.map((i) => S.users[i]).filter(Boolean).map(row).join(""));
    return at < ids.length;
  });
}
const listBlocked = () => peopleSheet("Engellenen hesaplar", S.me.blocked || [], "Engellediğin kimse yok.", (u) =>
  `<div class="user-row"><div class="avatar" style="${bg(avatarOf(u))}"></div><div class="t"><b>${esc(u.displayName)}</b></div><button class="btn" data-action="unblock" data-uid="${esc(u.uid)}">Engeli kaldır</button></div>`);
async function openReports() {
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Şikayetler</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" id="rp-list"><div class="spinner"></div></div>`, { full: true });
  let list;
  try { list = await api.getReports(); } catch (e) { $("#rp-list").innerHTML = `<div class="empty">Şikayetler okunamadı (${esc(e.code || e.message)}).</div>`; return; }
  await needUsers(list.flatMap((x) => [x.targetId, x.reporterId]));
  const name = (id) => esc(person(id).displayName);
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
let profileRun = 0;
async function renderProfile(uid) {
  S.profileUid = uid;
  const run = ++profileRun;
  if (!(S.fresh[uid] > Date.now() - 60e3)) {
    // Show what we have at once, then bring it up to date.
    if (S.users[uid] && S.fresh[uid]) paintProfile(uid); else $("#profile-body").innerHTML = '<div class="spinner"></div>';
    try {
      const u = uid === S.me.uid ? S.me : await api.getUser(uid);
      if (u) {
        putUser(u);
        const mine = await api.getPostsBy(u), ids = new Set(mine.map((p) => p.id));
        S.posts.forEach((p) => p.uid === uid && !ids.has(p.id) && S.posts.delete(p.id));
        await putPosts(mine);
      } else { S.gone.add(uid); delete S.users[uid]; }
      S.fresh[uid] = Date.now();
    } catch (e) { console.error(e); toast("Profil yüklenemedi"); }
    if (run !== profileRun || !S.me) return;
  }
  paintProfile(uid);
}
function paintProfile(uid) {
  const isMe = uid === S.me.uid, u = S.users[uid];
  if (!u) { $("#profile-title").textContent = ""; $("#profile-top-actions").innerHTML = ""; $("#profile-back").classList.remove("hidden"); $("#profile-body").innerHTML = '<div class="empty">Kullanıcı bulunamadı.</div>'; return; }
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
  const posts = [...S.posts.values()].filter((p) => p.uid === uid).sort((a, b) => b.createdAt - a.createdAt);
  const visible = posts.filter((p) => !p.isArchived);
  const hasStory = storyGroups().some((g) => g.user.uid === uid);
  const following = (S.me.following || []).includes(uid);
  const followsMe = (S.me.followers || []).includes(uid);
  const isCF = (S.me.closeFriends || []).includes(uid);
  const d = distanceKm(S.me, u); const a = age(u.birthdate);
  let tab = S.profileTab;
  if ((tab === "archive" || tab === "saved") && !isMe) tab = "posts";
  const tabPosts = tab === "reels" ? visible.filter((p) => isVideo(p.imageUrls[0])) : tab === "archive" ? posts.filter((p) => p.isArchived) : visible;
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
      ${u.bio ? "\n" + rich(u.bio) : ""}${!isMe && followsMe ? '\n<small class="muted">Seni takip ediyor</small>' : ""}</div>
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
    ${tab === "saved" ? '<div class="grid" id="saved-grid"></div>' : tabPosts.length ? `<div class="grid">${tabPosts.map(postTile).join("")}</div>`
      : `<div class="empty"><span class="material-symbols-outlined">${tab === "reels" ? "movie" : "photo_camera"}</span>${isMe && tab === "posts" ? '<b style="color:var(--text)">İlk gönderini paylaş</b><button class="btn primary" data-action="create-post">Paylaş</button>' : "Henüz gönderi yok"}</div>`}`;
  if (tab === "saved") fillSaved();
}
function fillSaved() {
  const grid = $("#saved-grid"), ids = [...S.saved].reverse(); let at = 0, after = null;
  const next = async () => {
    if (S.savedLikes) { const page = await api.getLikedPosts(after); after = page.after; await putPosts(page.posts); return [page.posts, !page.done]; }
    const part = ids.slice(at, at + 30); at += 30; await needPosts(part); return [part.map(post).filter(Boolean), at < ids.length];
  };
  endless($("#profile-body"), async () => {
    const [list, more] = await next(); if (!grid.isConnected) return false;
    grid.insertAdjacentHTML("beforeend", list.filter((p) => !postHidden(p) && (!p.isArchived || p.uid === S.me.uid)).map(postTile).join(""));
    if (!more && !grid.children.length) grid.outerHTML = `<div class="empty"><span class="material-symbols-outlined">bookmark</span>${S.savedLikes ? "Henüz bir gönderi beğenmedin." : "Bir gönderideki yer imine dokun, burada toplansın. Bunu yalnızca sen görürsün."}</div>`;
    return more;
  });
}
async function toggleFollow(uid, btn) {
  const on = !(S.me.following || []).includes(uid);
  S.me.following = (S.me.following || []).filter((x) => x !== uid); if (on) S.me.following.push(uid);
  await needUsers([uid]);
  const t = S.users[uid]; if (!t) return; t.followers = (t.followers || []).filter((x) => x !== S.me.uid); if (on) t.followers.push(S.me.uid);
  if (btn && btn.closest(".reel")) btn.remove();
  if (S.view === "profile") renderProfile(S.profileUid);
  try { await api.setFollow(uid, on); if (on) tell(t, "follow", "seni takip etmeye başladı.", "#/profile/" + S.me.uid, `follow_${uid}_${S.me.uid}`); }
  catch (e) { toast("İşlem başarısız"); }
}
const listFollow = (uid, kind) => peopleSheet(kind === "followers" ? "Takipçiler" : "Takip edilenler", S.users[uid]?.[kind] || [], "Kimse yok.");

// ---------------------------------------------------------------- MESSAGES
let unsubChats, unsubMsgs, unsubChat, unsubNoti;
const otherOf = (c) => {
  const i = c.users.findIndex((x) => x !== S.me.uid);
  return person(c.users[i], c.userNames?.[i]);
};
const unread = (c) => c.lastSenderId && c.lastSenderId !== S.me.uid && !(c.seenBy || []).includes(S.me.uid);
function watchChats() {
  unsubChats?.();
  unsubChats = api.watchChats(async (chats) => {
    S.chats = chats;
    await needUsers(chats.slice(0, 60).map((c) => c.users.find((x) => x !== S.me.uid)));
    if (S.chats !== chats || !S.me) return; // a newer list arrived meanwhile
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
  const box = $("#notes");
  const notes = await api.getNotes().catch(() => []);
  await needUsers(notes.map((n) => n.uid));
  const seen = new Set(); if (!box.isConnected || !S.me) return;
  const mine = notes.find((n) => n.uid === S.me.uid);
  if (mine) $(".bubble", box.firstElementChild).textContent = mine.text;
  notes.forEach((n) => {
    if (n.uid === S.me.uid || seen.has(n.uid) || isHidden(n.uid)) return; seen.add(n.uid);
    const u = S.users[n.uid]; if (!u) return;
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
    const blocked = isHidden(o.uid) || !!o.gone;
    $("#composer").classList.toggle("hidden", blocked);
    $("#chat-blocked").classList.toggle("hidden", !blocked);
    if (blocked) $("#chat-blocked").innerHTML = o.gone ? "Bu hesap silinmiş." : (S.me.blocked || []).includes(o.uid)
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
  unsubChat = api.watchChat(chatId, async (cc) => { await needUsers(cc.users); if (S.chatId !== chatId) return; paint(cc); if (unread(cc)) api.markSeen(chatId); });
  S.msgCount = 40;
  unsubMsgs = api.watchMessages(chatId, S.msgCount, renderMsgs);
  api.markSeen(chatId);
}
// Scrolling to the top brings the forty messages before.
$("#msgs").addEventListener("scroll", (e) => {
  if (!S.chatId || e.target.scrollTop > 120 || S.msgs.length < S.msgCount) return;
  S.msgCount = S.msgs.length + 40;
  const stop = unsubMsgs; unsubMsgs = api.watchMessages(S.chatId, S.msgCount, renderMsgs); stop?.();
});
const sharedPost = (m) => ((m.text || "").startsWith("[GONDERI] ") ? m.text.slice(10).trim() : "");
function renderMsgs(msgs) {
  const older = S.msgs.length && msgs.length && msgs[0].id !== S.msgs[0].id;
  S.msgs = msgs;
  const box = $("#msgs"), fromEnd = box.scrollHeight - box.scrollTop;
  const shared = msgs.map(sharedPost).filter((id) => id && !S.posts.has(id) && !S.noPost.has(id));
  if (shared.length) needPosts(shared).then(() => { if (S.msgs === msgs) renderMsgs(msgs); });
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
  else if (older) box.scrollTop = box.scrollHeight - fromEnd; // stay where the reader was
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
    const id = sharedPost(m), p = post(id);
    if (!p) return `<div class="${cls}"><i>${S.noPost.has(id) ? "Gönderi artık mevcut değil" : "Gönderi yükleniyor..."}</i></div>`;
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
  await needUsers([uid]);
  const u = S.users[uid]; if (!u) return toast("Kullanıcı bulunamadı");
  const cid = await api.getOrCreateChat(uid, myName(), u.displayName);
  closeSheet(); go("messages"); openChat(cid);
}
function newMessageSheet() {
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Yeni mesaj</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div style="padding:10px 14px"><label class="search"><span class="material-symbols-outlined muted" style="font-size:20px">search</span><input id="nm-q" placeholder="Kişi ara"></label></div>
    <div class="sheet-body" style="padding:0" id="nm-list"></div>`);
  const paint = () => {
    if (!$("#nm-q")) return;
    const q = fold($("#nm-q").value.trim()), known = new Set([...(S.me.following || []), ...S.chats.flatMap((c) => c.users)]);
    $("#nm-list").innerHTML = Object.values(S.users).filter((u) => u.displayName && u.uid !== S.me.uid && !isHidden(u.uid) && (q ? fold(u.displayName).includes(q) : known.has(u.uid))).map((u) => userRow(u).replace('data-action="open-profile"', 'data-action="message"')).join("") || `<div class="empty">${q ? "Kimse bulunamadı." : "Mesaj atmak istediğin kişinin adını yaz."}</div>`;
  };
  let timer;
  $("#nm-q").addEventListener("input", () => {
    paint(); clearTimeout(timer); const q = $("#nm-q").value.trim();
    if (q) timer = setTimeout(async () => { (await api.searchUsers(q).catch(() => [])).forEach(putUser); paint(); }, 300);
  });
  paint(); needUsers((S.me.following || []).slice(-60)).then(paint);
}

// ---------------------------------------------------------------- NOTIFICATIONS
function watchNotifications() {
  unsubNoti?.();
  let known = null;
  unsubNoti = api.watchNotifications(myName(), (list) => {
    // Works without the push server too, as long as the app is open in the background.
    if (known && document.hidden && pushWanted()) list.filter((n) => !known.has(n.id) && !isHidden(n.fromUid)).forEach(showLocal);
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
    ${ok ? `<div class="row" style="justify-content:space-between"><div><b>Bildirimleri aç</b><br><small class="muted">Yeni mesaj, eşleşme, beğeni, yorum, etiketleme, takip ve hikaye tepkileri</small></div><label class="switch"><input type="checkbox" id="ps-on" ${pushWanted() ? "checked" : ""}><span></span></label></div>`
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
async function openNotifications() {
  const list = S.notifications.filter((n) => !isHidden(n.fromUid)).slice(0, 60);
  await needUsers(list.map((n) => n.fromUid));
  S.notiSeenAt = Date.now(); localStorage.setItem("swinder_noti_seen", S.notiSeenAt); $("#noti-dot").classList.add("hidden");
  openSheet(`<div class="sheet-head"><span style="width:40px"></span><span>Bildirimler</span><button class="icon-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span></button></div>
    <div class="sheet-body" style="padding:4px 0">${pushWanted() ? "" : `<button class="list-btn" data-action="push-settings"><span class="material-symbols-outlined" style="color:var(--gold)">notifications_active</span>Telefonuna da bildirim gelsin</button>`}${list.map((n) => {
      const u = person(n.fromUid, n.from);
      return `<div class="user-row" data-action="${n.link ? "open-link" : "open-profile"}" data-link="${esc(n.link || "")}" data-uid="${esc(u.uid || "")}"><div class="avatar" style="${bg(avatarOf(u))}"></div><div class="t" style="font-size:14px"><b style="display:inline">${esc(u.displayName)}</b> ${esc(n.text)} <span class="muted">${timeAgo(n.createdAt)}</span></div></div>`;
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
      ${multi ? `<textarea class="field" id="cr-cap" maxlength="2200" placeholder="Açıklama yaz... #konu ve @kişi ekleyebilirsin"></textarea>
        <div class="tag-field"><span class="material-symbols-outlined">location_on</span><input class="field" id="cr-loc" maxlength="60" list="cr-locs" placeholder="Konum ekle"></div>
        <datalist id="cr-locs">${[...new Set([...S.posts.values()].map((p) => p.location).filter(Boolean).concat(CITIES))].slice(0, 60).map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        <div class="tag-field"><span class="material-symbols-outlined">music_note</span><input class="field" id="cr-mus" maxlength="80" placeholder="Müzik: şarkı adı - sanatçı">
          <label class="btn" id="cr-mus-l"><span id="cr-mus-s">Ses ekle</span><input type="file" id="cr-mus-f" accept="audio/*,.mp3,.m4a" hidden></label></div>` :
        `<div class="row" style="justify-content:space-between;margin-bottom:14px"><div><b style="color:#2ecc71">Yakın arkadaşlar</b><br><small class="muted">Sadece yakın arkadaşların görsün</small></div><label class="switch"><input type="checkbox" id="cr-cf"><span></span></label></div>`}
      <button class="btn primary block" id="cr-go">Paylaş</button>`;
    let files = [], song = null;
    if (multi) mentionHelp($("#cr-cap"), $("#cr-cap"), "afterend");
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
      const caption = $("#cr-cap")?.value.trim() || ""; let id;
      if (multi) id = await api.createPost({
        urls, caption, username: myName(), location: $("#cr-loc").value.trim(),
        musicTitle: $("#cr-mus").value.trim(), musicUrl: song ? await uploadFile(song) : "",
      });
      else await api.addStory(urls[0], myName(), $("#cr-cf").checked);
      closeSheet(); toast(multi ? "Gönderi paylaşıldı" : "Hikaye paylaşıldı");
      if (multi) {
        await needPosts([id]); S.feed.ids.unshift(id); $("#reels").dataset.sig = "";
        tellMentioned(caption, "bir gönderide", "#/post/" + id, id);
      } else await loadStories();
      route();
      if (multi) { S.profileTab = isVideo(urls[0]) ? "reels" : "posts"; go("profile"); }
    });
  };
  $$(".seg button").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  setMode(mode);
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
    ${S.auth?.isAdmin ? '<button class="list-btn" data-action="migrate"><span class="material-symbols-outlined" style="color:var(--gold)">sync</span>Eski kayıtları güncelle (yönetici)</button>' : ""}
    <button class="list-btn danger" data-action="delete-account"><span class="material-symbols-outlined">delete_forever</span>Hesabımı sil</button>
    <button class="list-btn danger" data-action="logout"><span class="material-symbols-outlined">logout</span>Çıkış yap</button>
    <button class="list-btn" data-action="close-sheet"><span class="material-symbols-outlined">close</span>Kapat</button></div>`);
}
function deleteAccountSheet() {
  openSheet(`${sheetHead("Hesabımı sil")}<div class="sheet-body">
    <p style="margin-bottom:10px"><b>Bu işlem geri alınamaz.</b></p>
    <p class="muted" style="font-size:14px;margin-bottom:14px">Profilin, gönderilerin, hikayelerin, yorumların, beğenilerin, eşleşmelerin ve gönderdiğin mesajlar silinir. Karşı taraf sohbette "${DELETED}" görür.</p>
    <form id="da-form"><input class="field" id="da-pass" type="password" placeholder="Onaylamak için şifreni yaz" autocomplete="current-password" required>
      <button class="btn block" id="da-go" type="submit" style="background:var(--nope);color:#fff">Hesabımı kalıcı olarak sil</button></form></div>`);
  $("#da-form").onsubmit = (e) => {
    e.preventDefault();
    const btn = $("#da-go"), pass = $("#da-pass").value;
    if (!confirm("Hesabın ve bütün içeriğin silinsin mi?")) return;
    busy(btn, "Siliniyor...", async () => {
      try { await api.deleteAccount(pass, (step) => { btn.textContent = step; }); }
      catch (err) { throw new Error({ "auth/invalid-credential": "Şifre hatalı.", "auth/wrong-password": "Şifre hatalı.", "auth/too-many-requests": "Çok fazla deneme yapıldı. Biraz sonra tekrar dene." }[err.code] || `Hesap silinemedi, tekrar dene. (${err.code || err.message})`); }
      Object.keys(localStorage).filter((k) => /^swinder_(?!demo)/.test(k)).forEach((k) => localStorage.removeItem(k));
      sessionStorage.setItem("swinder_msg", "Hesabın silindi."); location.hash = ""; location.reload();
    });
  };
}
function migrateSheet() {
  openSheet(`${sheetHead("Eski kayıtları güncelle")}<div class="sheet-body">
    <p class="muted" style="font-size:14px;margin-bottom:14px">Eski gönderi, yorum ve beğenileri kullanıcı adı yerine hesaba bağlar, herkesin kullanıcı adını kendisine ayırır. Aynı adı kullanan hesaplardan yeni olanın adının sonuna sayı eklenir. Bir kez yeterli; tekrar çalıştırmak zarar vermez.</p>
    <button class="btn primary block" id="mg-go">Başlat</button><div id="mg-out" style="margin-top:14px;font-size:14px"></div></div>`);
  $("#mg-go").onclick = (e) => { const btn = e.currentTarget; busy(btn, "Başlıyor...", async () => {
    const out = $("#mg-out"), x = await api.migrateAll((step) => { btn.textContent = step; });
    out.innerHTML = `<b>Tamamlandı.</b><br>${x.names} kullanıcı adı, ${x.posts} gönderi, ${x.comments} yorum güncellendi.${x.renamed.length ? `<br><br>Adı değişen hesaplar:<br>${x.renamed.map(([a, b]) => `${esc(a)} → ${esc(b)}`).join("<br>")}` : ""}`;
  }); };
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
    const typed = $("#ep-name").value.trim(), name = typed === m.displayName ? typed : nameKey(typed);
    if (name !== m.displayName) {
      if (!NAME_RULE.test(name)) return toast(NAME_HELP);
      const u = await api.findUser(name); if (u && u.uid !== m.uid) return toast("Bu kullanıcı adı alınmış");
    }
    const interests = $$("#ep-interests .chip.on").map((c) => c.dataset.v).slice(0, 8);
    const fields = { displayName: name, bio: $("#ep-bio").value.trim(), birthdate: $("#ep-birth").value, gender, interests };
    if (file) fields.avatar = await uploadFile(file, { maxSide: 800 });
    const urls = [];
    for (const ph of photos) urls.push(ph.url || await uploadFile(ph.file, { maxSide: 1200 }));
    fields.photos = urls;
    await api.updateMe(fields, m.displayName);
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

const NAME_HELP = "Kullanıcı adı 3-30 karakter olmalı (küçük harf, rakam, nokta, alt çizgi)";
// Once per device: reserve my username and link what I shared before accounts had one.
async function linkAccount() {
  const key = "swinder_linked_" + S.me.uid;
  if (localStorage.getItem(key) === myName()) return;
  const res = await api.adoptMine(myName());
  if (res === "ok") localStorage.setItem(key, myName());
  if (res === "taken") { editProfile(); toast("Kullanıcı adın başka bir hesaba ayrılmış. Lütfen yeni bir ad seç."); $("#ep-name").select(); }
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
  "deck-more": buildDeck, "explore-again": renderExplore,
  mention: async (el) => { const u = await findByName(el.dataset.q.slice(1)); if (u) ACTIONS["open-profile"]({ dataset: { uid: u.uid } }); else toast("Bu kullanıcı bulunamadı"); },
  "delete-account": deleteAccountSheet, migrate: migrateSheet,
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
    const u = person(el.dataset.uid); const cid = await api.getOrCreateChat(u.uid, myName(), u.displayName);
    await sendToChat(cid, "[GONDERI] " + el.dataset.id, "📎 Gönderi paylaştı");
  },
  "copy-link": (el) => { navigator.clipboard?.writeText(location.origin + location.pathname + "#/post/" + el.dataset.id); toast("Bağlantı kopyalandı"); closeSheet(); },
  "copy-profile": () => { navigator.clipboard?.writeText(location.origin + location.pathname + "#/profile/" + S.me.uid); toast("Profil bağlantısı kopyalandı"); },
  "archive-post": async (el) => { const p = post(el.dataset.id); await api.setArchived(p.id, !p.isArchived); p.isArchived = !p.isArchived; $("#sheet").dataset.back = ""; closeSheet(); toast(p.isArchived ? "Arşivlendi" : "Profile geri eklendi"); route(); },
  "delete-post": async (el) => { if (!confirm("Bu gönderi silinsin mi?")) return; await api.deletePost(el.dataset.id); S.posts.delete(el.dataset.id); S.feed.ids = S.feed.ids.filter((x) => x !== el.dataset.id); $("#sheet").dataset.back = ""; closeSheet(); toast("Silindi"); $("#reels").dataset.sig = ""; route(); },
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
  "list-close-friends": () => peopleSheet("Yakın arkadaşlar", S.me.closeFriends || [], "Kimse yok."),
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
  $("#auth-forgot").classList.toggle("hidden", registering);
};
$("#auth-forgot").onclick = (e) => busy(e.currentTarget, "Gönderiliyor...", async () => {
  const email = $("#auth-email").value.trim();
  if (!email) { $("#auth-email").focus(); return toast("Önce e-posta adresini yaz"); }
  try { await api.resetPassword(email); }
  catch (err) { throw new Error({ "auth/invalid-email": "Geçersiz e-posta.", "auth/too-many-requests": "Çok fazla deneme yapıldı. Biraz sonra tekrar dene." }[err.code] || err.message); }
  toast("Bu adresle bir hesap varsa şifre yenileme bağlantısı gönderildi. Gelen kutunu ve spam klasörünü kontrol et.");
});
$("#auth-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const email = $("#auth-email").value.trim(), pass = $("#auth-pass").value;
  busy($("#auth-submit"), "Bekleyin...", async () => {
    try {
      if (registering) {
        const name = nameKey($("#auth-name").value.trim());
        if (!NAME_RULE.test(name)) throw new Error(NAME_HELP);
        pendingRegister = api.register(name, email, pass, { birthdate: $("#auth-birth").value || "" });
        try { await pendingRegister; } finally { pendingRegister = null; }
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
// Account exists in Auth but has no profile yet (older sign-ups): make one under a free name.
async function createProfile(user) {
  const base = nameKey(user.displayName || user.email?.split("@")[0]).replace(/[^a-z0-9._çğıöşü]/g, "").slice(0, 24).padEnd(3, "_");
  for (let n = 0; ; n++) {
    const displayName = n ? base + Math.floor(Math.random() * 1e4) : base;
    try { await api.updateMe({ displayName }, ""); S.me.displayName = displayName; S.byName[displayName] = S.me; return; }
    catch (e) { if (n >= 5) throw e; }
  }
}
if (sessionStorage.getItem("swinder_msg")) { setTimeout(toast, 600, sessionStorage.getItem("swinder_msg")); sessionStorage.removeItem("swinder_msg"); }
// Says what really went wrong; it is often the database refusing, not the connection.
function startupFailed(e) {
  console.error(e);
  const why = {
    "permission-denied": "Veritabanı erişime izin vermedi. Sitenin yöneticisi Firestore güvenlik kurallarını yayınlamalı.",
    "resource-exhausted": "Veritabanının günlük ücretsiz kullanım sınırı doldu. Yarın tekrar dene.",
    unavailable: "Sunucuya ulaşılamadı. İnternet bağlantını kontrol edip tekrar dene.",
  }[e.code] || "Beklenmeyen bir hata oluştu.";
  $("#splash")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div class="splash" id="splash"><div style="text-align:center;padding:24px;color:#8e8e93"><span class="logo">Swinder</span>
    <p style="margin:12px 0 6px">Hesabın yüklenemedi. ${why}</p><p style="margin:0 0 18px;font-size:12px">${esc(e.code || e.message || e)}</p>
    <button class="btn primary" id="st-retry">Tekrar dene</button> <button class="btn" id="st-out">Çıkış yap</button></div></div>`);
  $("#st-retry").onclick = () => location.reload();
  $("#st-out").onclick = () => api.logout().catch(() => {}).finally(() => location.reload());
}
let booted = false;
api.onAuth(async (user) => {
  if (!user) {
    S.auth = S.me = null; unsubChats?.(); unsubNoti?.();
    $("#auth").classList.add("open"); hideSplash();
    if (api.name === "demo") $("#auth-email").value ||= "demo@swinder.app", $("#auth-pass").value ||= "demo123";
    return;
  }
  S.auth = user;
  // A sign-up that fails (username taken) removes its account again; wait for the outcome.
  if (pendingRegister && !(await pendingRegister.then(() => true, () => false))) return;
  try {
    await loadAll();
    if (!S.me.displayName) await createProfile(user);
  } catch (e) {
    return startupFailed(e);
  }
  if (S.me.email && api.name === "firebase") { api.scrubEmail(); delete S.me.email; } // older sign-ups stored it publicly
  $("#auth").classList.remove("open");
  paintNavAvatar(); watchChats(); watchNotifications(); syncPush().catch((e) => console.warn("Bildirim kaydı yenilenemedi:", e));
  if (!booted) { booted = true; hideSplash(); }
  linkAccount().catch((e) => console.warn("Hesap bağlanamadı:", e));
  const action = params.get("action");
  if (action === "new_post") { history.replaceState(null, "", location.pathname + "#/home"); openCreate("post"); }
  else if (action === "messages") location.hash = "#/messages";
  route();
});

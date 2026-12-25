// In-browser demo backend (open the site with ?demo=1). Same interface as
// backend-firebase.js; data lives in localStorage so nothing touches Firebase.
import { nameKey, postIndex, fold } from "./text.js";
const KEY = "swinder_demo_v4";
const U = (id, w = 800) => `https://images.unsplash.com/${id}?w=${w}&q=70&auto=format&fit=crop`;
const VID = [
  "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
  "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
];

const DEMO_INTERESTS = [
  ["☕ Kahve", "📚 Kitap", "✈️ Seyahat", "📷 Fotoğraf"], ["🏔️ Doğa", "📷 Fotoğraf", "🏕️ Kamp", "🎵 Müzik"],
  ["💃 Dans", "🎵 Müzik", "🎉 Parti", "🧘 Yoga"], ["💻 Teknoloji", "🎸 Gitar", "🎮 Oyun", "☕ Kahve"],
  ["✈️ Seyahat", "🍷 Şarap", "📷 Fotoğraf", "🌊 Deniz"], ["🏀 Basketbol", "🍣 Sushi", "🎮 Oyun", "🏋️ Spor"],
  ["🎨 Sanat", "🎵 Müzik", "🌊 Deniz", "📚 Kitap"], ["🧘 Yoga", "🥗 Sağlıklı yaşam", "☕ Kahve", "✈️ Seyahat"],
];
const EXTRA = ["photo-1517365830460-955ce3ccd263", "photo-1488426862026-3ee34a7d66df", "photo-1531746020798-e6953c6e8e04",
  "photo-1508214751196-bcfd4ca60f91", "photo-1492562080023-ab3db95bfbce", "photo-1519085360753-af0119f7cbe7"];

function seed() {
  const people = [
    ["u1", "elif.yilmaz", "1999-04-12", "Kahve, kitap ve gün batımı ☕️📚", "photo-1494790108377-be9c29b29330", true, [41.04, 29.0]],
    ["u2", "mert_kaya", "1996-08-03", "Dağcı 🏔️ | Fotoğrafçı", "photo-1500648767791-00dcc994a43e", false, [41.01, 28.97]],
    ["u3", "zeynep.ar", "2000-01-22", "Dans etmeden duramam 💃", "photo-1534528741775-53994a69daeb", true, [41.08, 29.02]],
    ["u4", "can.demir", "1995-11-30", "Yazılımcı, gitarist 🎸", "photo-1506794778202-cad84cf45f1d", false, [40.99, 29.03]],
    ["u5", "selin_ozt", "1998-06-15", "Seyahat tutkunu ✈️ 32 ülke", "photo-1517841905240-472988babdf9", false, [41.05, 28.99]],
    ["u6", "burak.sen", "1997-02-09", "Basketbol & sushi 🏀🍣", "photo-1507003211169-0a1dd7228f2d", false, [41.0, 29.1]],
    ["u7", "deniz.k", "2001-09-01", "Sanat, müzik, deniz 🌊", "photo-1524504388940-b1c1722653e1", true, [41.1, 29.05]],
    ["u8", "aylin.cel", "1999-12-24", "Yoga eğitmeni 🧘‍♀️", "photo-1529626455594-4ff0802cfb7e", false, [41.02, 28.95]],
  ];
  const users = {};
  people.forEach(([uid, name, bd, bio, img, prem, [lat, lng]], i) => {
    users[uid] = {
      uid, displayName: name, birthdate: bd, bio, avatar: U(img, 600), isPremium: prem, lat, lng,
      followers: people.filter((_, j) => j !== i && (i + j) % 3 === 0).map((p) => p[0]),
      following: people.filter((_, j) => j !== i && (i + j) % 2 === 0).map((p) => p[0]),
      closeFriends: [], blocked: [],
      interests: DEMO_INTERESTS[i],
      photos: [U(EXTRA[(i * 2) % EXTRA.length], 600), U(EXTRA[(i * 2 + 1) % EXTRA.length], 600)],
    };
  });
  const pics = [
    "photo-1507525428034-b723cf961d3e", "photo-1501785888041-af3ef285b470", "photo-1470770841072-f978cf4d019e",
    "photo-1519681393784-d120267933ba", "photo-1504674900247-0877df9cc836", "photo-1493246507139-91e8fad9978e",
    "photo-1500530855697-b586d89ba3ee", "photo-1469474968028-56623f02e42e", "photo-1441974231531-c6227db76b6e",
    "photo-1517248135467-4c7edcad34c4", "photo-1476514525535-07fb3b4ae5f1", "photo-1490750967868-88aa4486c946",
    "photo-1482049016688-2d3e1b311543", "photo-1506905925346-21bda4d32df4", "photo-1518791841217-8f162f1e1131",
  ];
  const caps = ["Bugün harikaydı ✨ #mutluluk", "Hafta sonu kaçamağı 🌿 #doğa #seyahat @mert_kaya ile", "Manzaraya bak 😍", "Yeni favori mekan", "Pazar modu", "Anı biriktir, eşya değil", "Güneş, deniz, huzur"];
  const posts = [];
  let t = Date.now();
  pics.forEach((p, i) => {
    const owner = people[i % people.length];
    t -= 3600 * 1000 * (3 + i * 2);
    const urls = i % 4 === 0 ? [U(p), U(pics[(i + 3) % pics.length])] : [U(p)];
    posts.push({ id: "p" + i, username: owner[1], uid: owner[0], imageUrls: urls, caption: caps[i % caps.length], likedBy: people.slice(0, i % 5).map((x) => x[0]), likesCount: i % 5 + 3 * i, isArchived: false, createdAt: t,
      location: ["Kadıköy, İstanbul", "", "Kaş, Antalya", ""][i % 4], musicTitle: i % 3 === 0 ? "Gün Batımı - Demo Grup" : "" });
  });
  VID.forEach((v, i) => {
    const owner = people[(i * 3 + 1) % people.length];
    posts.push({ id: "v" + i, username: owner[1], uid: owner[0], imageUrls: [v], caption: ["Akşam sürüşü 🚗", "Yolculuk başlasın 🎬", "Kaçış planı 🌄"][i], likedBy: [], likesCount: 40 + i * 17, isArchived: false, createdAt: Date.now() - (i + 1) * 5400 * 1000 });
  });
  posts.sort((a, b) => b.createdAt - a.createdAt).forEach((p) => Object.assign(p, postIndex(p)));
  const stories = [
    { id: "s1", uid: "u1", username: "elif.yilmaz", imageUrl: U("photo-1506905925346-21bda4d32df4"), createdAt: Date.now() - 3600e3 },
    { id: "s2", uid: "u1", username: "elif.yilmaz", imageUrl: U("photo-1470770841072-f978cf4d019e"), createdAt: Date.now() - 1800e3 },
    { id: "s3", uid: "u3", username: "zeynep.ar", imageUrl: U("photo-1493246507139-91e8fad9978e"), createdAt: Date.now() - 7200e3 },
    { id: "s4", uid: "u5", username: "selin_ozt", imageUrl: U("photo-1476514525535-07fb3b4ae5f1"), createdAt: Date.now() - 600e3 },
    { id: "s5", uid: "u4", username: "can.demir", imageUrl: U("photo-1501785888041-af3ef285b470"), createdAt: Date.now() - 9600e3 },
  ];
  // u1, u3, u7 already liked "me": swiping right on them makes a match.
  const swipes = ["u1", "u3", "u7"].map((id) => ({ swiperId: id, swipedId: "me", action: "right" }));
  const chats = [{ id: "c1", users: ["me", "u2"], userNames: ["sen", "mert_kaya"], isMatch: false, lastMessage: "Hafta sonu kamp var, gelir misin?", lastSenderId: "u2", seenBy: ["u2"], updatedAt: Date.now() - 1200e3, typing: {} }];
  const messages = { c1: [
    { id: "m1", senderId: "me", text: "Selam! Fotoğrafların çok iyi 📸", reactions: { u2: "❤️" }, timestamp: Date.now() - 3000e3 },
    { id: "m2", senderId: "u2", text: "Çok teşekkürler 🙏", timestamp: Date.now() - 2400e3 },
    { id: "m3", senderId: "u2", text: "Hafta sonu kamp var, gelir misin?", timestamp: Date.now() - 1200e3 },
  ] };
  const notes = [
    { id: "n1", uid: "u3", username: "zeynep.ar", text: "Konsere kim geliyor? 🎶", createdAt: Date.now() - 3600e3 },
    { id: "n2", uid: "u6", username: "burak.sen", text: "Maç akşamı 🏀", createdAt: Date.now() - 7200e3 },
  ];
  const notifications = [
    { id: "x1", toUid: "me", fromUid: "u1", from: "elif.yilmaz", text: "seni takip etmeye başladı.", createdAt: Date.now() - 5000e3 },
    { id: "x2", toUid: "me", fromUid: "u4", from: "can.demir", text: "gönderini beğendi.", createdAt: Date.now() - 9000e3 },
  ];
  return { users, posts, stories, swipes, chats, messages, notes, notifications, comments: {}, me: null };
}

let S = JSON.parse(localStorage.getItem(KEY) || "null") || seed();
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch { console.warn("Demo verisi tarayıcı depolama sınırını aştı; değişiklikler bu oturumla sınırlı."); }
};
const subs = new Set();
const emit = () => { save(); subs.forEach((f) => f()); };
const watch = (fn) => { subs.add(fn); fn(); return () => subs.delete(fn); };
const wait = (x) => new Promise((r) => setTimeout(() => r(x), 120));
const copy = (p) => ({ ...p, likedBy: [...p.likedBy] });
const newest = (list) => [...list].sort((a, b) => b.createdAt - a.createdAt).map(copy);
const nameUsed = (name) => Object.values(S.users).some((u) => u.uid !== "me" && nameKey(u.displayName) === nameKey(name));
const id = () => Math.random().toString(36).slice(2, 10);
const meName = () => S.users.me?.displayName;
let authCb = null;

const REPLIES = ["Haha 😄", "Kesinlikle!", "Ne zaman buluşalım?", "Bunu sevdim 😍", "Gerçekten mi? 😮", "Bence de 🙌"];

export const backend = {
  name: "demo",
  onAuth(cb) { authCb = cb; setTimeout(() => cb(S.me ? { uid: "me", displayName: meName(), isAdmin: true } : null), 50); return () => {}; },
  async login(email) {
    if (!S.users.me) return this.register(email.split("@")[0].replace(/[^\w.]/g, "") || "misafir", email);
    S.me = "me"; emit(); authCb?.({ uid: "me", displayName: meName(), isAdmin: true });
  },
  async register(name, email, _pass, extra = {}) {
    if (nameUsed(name)) throw new Error("Bu kullanıcı adı alınmış.");
    S.users.me = { uid: "me", displayName: name, email, bio: "", avatar: "", followers: ["u1", "u3"], following: ["u1", "u2", "u4"], closeFriends: [], blocked: [], interests: ["✈️ Seyahat", "🎵 Müzik", "☕ Kahve"], lat: 41.03, lng: 29.0, isPremium: false, ...extra };
    S.chats.forEach((c) => (c.userNames[0] = name));
    S.me = "me"; emit(); authCb?.({ uid: "me", displayName: name, isAdmin: true });
  },
  async resetPassword() { throw new Error("Demo modunda e-posta gönderilmez."); },
  async deleteAccount() {
    S.posts = S.posts.filter((p) => p.uid !== "me"); S.stories = S.stories.filter((x) => x.uid !== "me"); S.notes = S.notes.filter((x) => x.uid !== "me");
    S.posts.forEach((p) => { if (p.likedBy.includes("me")) { p.likedBy = p.likedBy.filter((x) => x !== "me"); p.likesCount--; } });
    Object.keys(S.comments).forEach((k) => (S.comments[k] = S.comments[k].filter((c) => c.uid !== "me")));
    S.chats = []; S.messages = {}; S.saved = []; S.notifications = []; S.swipes = S.swipes.filter((x) => x.swiperId !== "me");
    delete S.users.me; S.me = null; emit(); authCb?.(null);
  },
  async logout() { S.me = null; emit(); authCb?.(null); },

  async getUser(uid) { return wait(S.users[uid] ? { ...S.users[uid] } : null); },
  async findUser(name) { const u = Object.values(S.users).find((x) => nameKey(x.displayName) === nameKey(name)); return wait(u ? { ...u } : null); },
  async searchUsers(q, interest) {
    return wait(Object.values(S.users).filter((u) => (q && nameKey(u.displayName).startsWith(nameKey(q))) || (interest && (u.interests || []).includes(interest))).map((u) => ({ ...u })));
  },
  async discoverUsers(cur, size = 5) {
    const at = cur || 0, all = Object.values(S.users);
    return wait({ users: all.slice(at, at + size).map((u) => ({ ...u })), cur: at + size, done: at + size >= all.length });
  },
  async updateMe(f, oldName) {
    if (f.displayName && f.displayName !== oldName && nameUsed(f.displayName)) throw new Error("Bu kullanıcı adı alınmış.");
    Object.assign(S.users.me, f); emit();
  },
  async adoptMine() { return "ok"; },
  async migrateAll() { return wait({ names: 0, posts: 0, comments: 0, renamed: [] }); },

  async getFeed(after = 0, size = 9) { const all = newest(S.posts); return wait({ posts: all.slice(after, after + size), after: after + size, done: after + size >= all.length }); },
  async getPost(pid) { const p = S.posts.find((x) => x.id === pid); return wait(p ? copy(p) : null); },
  async getPostsBy(u) { return wait(newest(S.posts.filter((p) => p.uid === u.uid))); },
  async getLikedPosts() { return wait({ posts: newest(S.posts.filter((p) => p.likedBy.includes("me"))), done: true }); },
  async searchPosts(field, word) { return wait(newest(S.posts.filter((p) => (p[field] || []).includes(fold(word))))); },
  async createPost({ urls, caption, username, location = "", musicTitle = "", musicUrl = "" }) {
    const p = { id: id(), uid: "me", username, imageUrls: urls, caption, location, musicTitle, musicUrl, ...postIndex({ caption, location, musicTitle }), likedBy: [], likesCount: 0, isArchived: false, createdAt: Date.now() };
    S.posts.unshift(p); emit(); return p.id;
  },
  async deletePost(pid) { S.posts = S.posts.filter((p) => p.id !== pid); emit(); },
  async setArchived(pid, v) { const p = S.posts.find((x) => x.id === pid); if (p) p.isArchived = v; emit(); },
  async setLike(pid, liked) {
    const p = S.posts.find((x) => x.id === pid); if (!p || p.likedBy.includes("me") === liked) return;
    p.likedBy = p.likedBy.filter((n) => n !== "me"); if (liked) p.likedBy.push("me");
    p.likesCount = Math.max(0, p.likesCount + (liked ? 1 : -1)); emit();
  },
  async getComments(pid) { return wait([...(S.comments[pid] || [])]); },
  async addComment(pid, username, text) { (S.comments[pid] ||= []).push({ id: id(), uid: "me", username, text, createdAt: Date.now() }); emit(); return S.comments[pid].at(-1).id; },

  async getStories() { const since = Date.now() - 864e5; return wait(S.stories.filter((s) => s.createdAt > since)); },
  async addStory(url, username, isCloseFriends) { S.stories.push({ id: id(), uid: "me", username, imageUrl: url, isCloseFriends, createdAt: Date.now(),
    viewers: { u1: { uid: "u1", username: "elif.yilmaz", seenAt: Date.now(), reaction: "🔥" }, u4: { uid: "u4", username: "can.demir", seenAt: Date.now() } } }); emit(); },
  async viewStory(sid, username) { const s = S.stories.find((x) => x.id === sid); if (s) { ((s.viewers ||= {}).me ||= { uid: "me", username }).seenAt = Date.now(); emit(); } },
  async reactStory(sid, username, emoji) { const s = S.stories.find((x) => x.id === sid); if (s) { ((s.viewers ||= {}).me ||= { uid: "me", username, seenAt: Date.now() }).reaction = emoji; emit(); } },
  async getStoryViewers(sid) { return wait(Object.values(S.stories.find((x) => x.id === sid)?.viewers || {})); },
  async getSaved() { return wait([...(S.saved || [])]); },
  async setSaved(pid, on) { S.saved = (S.saved || []).filter((x) => x !== pid); if (on) S.saved.push(pid); emit(); },

  async getMySwipes() { return wait(new Map(S.swipes.filter((x) => x.swiperId === "me").map((x) => [x.swipedId, x.action]))); },
  async getLikedMe() { return wait(S.swipes.filter((x) => x.swipedId === "me" && x.action !== "left").map((x) => x.swiperId)); },
  async swipe(target, action, myName, theirName) {
    S.swipes = S.swipes.filter((s) => !(s.swiperId === "me" && s.swipedId === target));
    S.swipes.push({ swiperId: "me", swipedId: target, action });
    emit();
    if (action === "left") return null;
    if (!S.swipes.some((s) => s.swiperId === target && s.swipedId === "me" && s.action !== "left")) return null;
    return this.getOrCreateChat(target, myName, theirName, true);
  },
  async undoSwipe(target) { S.swipes = S.swipes.filter((s) => !(s.swiperId === "me" && s.swipedId === target)); emit(); },

  async setFollow(target, on) {
    const me = S.users.me, t = S.users[target];
    me.following = me.following.filter((x) => x !== target); t.followers = t.followers.filter((x) => x !== "me");
    if (on) { me.following.push(target); t.followers.push("me"); }
    emit();
  },
  async setCloseFriend(target, on) { const me = S.users.me; me.closeFriends = me.closeFriends.filter((x) => x !== target); if (on) me.closeFriends.push(target); emit(); },

  watchChats(cb) { return watch(() => cb(S.chats.filter((c) => c.users.includes("me")).map((c) => ({ ...c })).sort((a, b) => b.updatedAt - a.updatedAt))); },
  watchChat(cid, cb) { return watch(() => { const c = S.chats.find((x) => x.id === cid); if (c) cb({ ...c }); }); },
  async getOrCreateChat(other, myName, otherName, isMatch = false) {
    let c = S.chats.find((x) => x.users.includes("me") && x.users.includes(other));
    if (c) { if (isMatch && !c.isMatch) { c.isMatch = true; c.lastMessage = "Yeni Eşleşme!"; c.updatedAt = Date.now(); emit(); } return c.id; }
    c = { id: id(), users: ["me", other], userNames: [myName, otherName], isMatch, lastMessage: isMatch ? "Yeni Eşleşme!" : "", lastSenderId: "", seenBy: ["me"], updatedAt: Date.now(), typing: {} };
    S.chats.push(c); S.messages[c.id] = []; emit(); return c.id;
  },
  watchMessages(cid, count, cb) { return watch(() => cb((S.messages[cid] || []).slice(-count))); },
  async sendMessage(cid, text, preview, extra = {}) {
    const c = S.chats.find((x) => x.id === cid); if (!c) return;
    (S.messages[cid] ||= []).push({ id: id(), senderId: "me", text, timestamp: Date.now(), ...extra });
    const mid = S.messages[cid].at(-1).id;
    Object.assign(c, { lastMessage: preview, lastSenderId: "me", seenBy: ["me"], updatedAt: Date.now() });
    emit();
    const other = c.users.find((u) => u !== "me");
    setTimeout(() => { c.seenBy = ["me", other]; c.typing = { [other]: Date.now() }; emit(); }, 900);
    setTimeout(() => {
      const r = REPLIES[Math.floor(Math.random() * REPLIES.length)];
      S.messages[cid].push({ id: id(), senderId: other, text: r, timestamp: Date.now() });
      Object.assign(c, { lastMessage: r, lastSenderId: other, seenBy: [other], updatedAt: Date.now(), typing: {} });
      emit();
    }, 2600);
    return mid;
  },
  async reactMessage(cid, mid, emoji) {
    const m = S.messages[cid].find((x) => x.id === mid); if (!m) return;
    m.reactions = { ...m.reactions }; if (emoji) m.reactions.me = emoji; else delete m.reactions.me;
    emit();
  },
  async deleteMessage(cid, mid, last) {
    S.messages[cid] = S.messages[cid].filter((x) => x.id !== mid);
    if (last) Object.assign(S.chats.find((x) => x.id === cid), last);
    S.notifications = S.notifications.filter((x) => x.id !== mid);
    emit();
  },
  async markSeen(cid) { const c = S.chats.find((x) => x.id === cid); if (c && !c.seenBy.includes("me")) { c.seenBy.push("me"); emit(); } },
  async setTyping() {},

  watchNotifications(_name, cb) { return watch(() => cb(S.notifications.filter((n) => n.toUid === "me").sort((a, b) => b.createdAt - a.createdAt))); },
  async notify(n) { S.notifications = S.notifications.filter((x) => x.id !== n.id); S.notifications.push({ fromUid: "me", ...n, id: n.id || id(), createdAt: Date.now() }); emit(); },

  async getNotes() { const since = Date.now() - 864e5; return wait(S.notes.filter((n) => n.createdAt > since).sort((a, b) => b.createdAt - a.createdAt)); },
  async addNote(text, username) { S.notes.push({ id: id(), uid: "me", username, text, createdAt: Date.now() }); emit(); },

  async upload(file) {
    // Videos are too big for localStorage: use an in-memory URL (lasts until reload).
    if (file.type.startsWith("video/")) return URL.createObjectURL(file);
    // Images arrive already compressed, so a data URL stays small.
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
  },
  async scrubEmail() {},
  async setBlocked(target, on) {
    const me = S.users.me, t = S.users[target];
    me.blocked = (me.blocked || []).filter((x) => x !== target);
    if (on) {
      me.blocked.push(target);
      me.following = me.following.filter((x) => x !== target); me.followers = me.followers.filter((x) => x !== target);
      me.closeFriends = me.closeFriends.filter((x) => x !== target);
      t.followers = t.followers.filter((x) => x !== "me"); t.following = t.following.filter((x) => x !== "me");
    }
    emit();
  },
  async report(r) { (S.reports ||= []).push({ id: id(), reporterId: "me", status: "open", createdAt: Date.now(), ...r }); emit(); },
  async getReports() { return wait([...(S.reports || [])].sort((a, b) => b.createdAt - a.createdAt)); },
  async setReportStatus(rid, status) { const r = (S.reports || []).find((x) => x.id === rid); if (r) r.status = status; emit(); },
  reset() { localStorage.removeItem(KEY); location.reload(); },
};

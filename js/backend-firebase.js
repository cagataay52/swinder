// Firebase backend. Uses the same Firestore collections as the earlier Swinder
// pages, so existing users, posts, swipes and chats keep working.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  updateProfile, onAuthStateChanged, signOut,
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";
import {
  getFirestore, collection, getDocs, doc, getDoc, addDoc, setDoc, updateDoc, deleteDoc,
  query, where, arrayUnion, arrayRemove, onSnapshot, increment, Timestamp, deleteField, writeBatch,
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";
import { getStorage, ref as sref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyAb8OS_PIroDWGpApmPfrCkKltb_F6J__0",
  authDomain: "swinder-79534.firebaseapp.com",
  projectId: "swinder-79534",
  storageBucket: "swinder-79534.firebasestorage.app",
  messagingSenderId: "704644873549",
  appId: "1:704644873549:web:d95f561ec912b94cf2cb04",
};
const CLOUD_NAME = "dv9c3ygco";
const UPLOAD_PRESET = "ntc9cq4y";
// Optional: Firebase Console > Cloud Messaging > Web Push certificates. Empty = Firebase's default key.
const VAPID_KEY = "";
export const ADMIN_EMAIL = "kcagatay239@gmail.com"; // same admin as the earlier pages; must match firestore.rules

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

const ms = (t) => (t?.toMillis ? t.toMillis() : t?.seconds ? t.seconds * 1000 : typeof t === "number" ? t : t ? new Date(t).getTime() : 0);
const now = () => new Date();
const uid = () => auth.currentUser?.uid;

function normPost(d) {
  const x = d.data();
  const urls = Array.isArray(x.imageUrls) && x.imageUrls.length ? x.imageUrls : x.imageUrl ? [x.imageUrl] : [];
  return { id: d.id, ...x, imageUrls: urls, likedBy: x.likedBy || [], likesCount: x.likesCount || 0, createdAt: ms(x.createdAt) };
}

export const backend = {
  name: "firebase",

  onAuth(cb) {
    return onAuthStateChanged(auth, async (u) => {
      if (!u) return cb(null);
      const token = await u.getIdTokenResult().catch(() => null);
      cb({ uid: u.uid, displayName: u.displayName, email: u.email, isAdmin: token?.claims?.email === ADMIN_EMAIL });
    });
  },
  async login(email, pass) { await signInWithEmailAndPassword(auth, email, pass); },
  async register(name, email, pass, extra = {}) {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await updateProfile(cred.user, { displayName: name });
    await setDoc(doc(db, "kullanicilar", cred.user.uid), {
      displayName: name, following: [], followers: [], closeFriends: [], blocked: [], isPremium: false, createdAt: now(), ...extra,
    }, { merge: true });
  },
  async logout() { await this.unregisterPush(); return signOut(auth); },

  async getUsers() {
    const snap = await getDocs(collection(db, "kullanicilar"));
    return snap.docs.map((d) => ({ uid: d.id, followers: [], following: [], closeFriends: [], ...d.data() }));
  },
  async getUser(id) {
    const d = await getDoc(doc(db, "kullanicilar", id));
    return d.exists() ? { uid: d.id, followers: [], following: [], closeFriends: [], ...d.data() } : null;
  },
  async updateMe(fields) {
    await setDoc(doc(db, "kullanicilar", uid()), fields, { merge: true });
    if (fields.displayName) await updateProfile(auth.currentUser, { displayName: fields.displayName });
  },

  async getPosts() {
    const snap = await getDocs(collection(db, "gonderiler"));
    return snap.docs.map(normPost).sort((a, b) => b.createdAt - a.createdAt);
  },
  async createPost({ urls, caption, username, location = "", musicTitle = "", musicUrl = "" }) {
    const ref = await addDoc(collection(db, "gonderiler"), {
      imageUrls: urls, imageUrl: urls[0], caption, username, uid: uid(), location, musicTitle, musicUrl,
      likesCount: 0, likedBy: [], isArchived: false, createdAt: now(),
    });
    return ref.id;
  },
  async deletePost(id) { await deleteDoc(doc(db, "gonderiler", id)); },
  async setArchived(id, v) { await updateDoc(doc(db, "gonderiler", id), { isArchived: v }); },
  async setLike(postId, myName, liked) {
    await updateDoc(doc(db, "gonderiler", postId), {
      likedBy: liked ? arrayUnion(myName) : arrayRemove(myName),
      likesCount: increment(liked ? 1 : -1),
    });
  },
  async getComments(postId) {
    const snap = await getDocs(collection(db, `gonderiler/${postId}/yorumlar`));
    return snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) })).sort((a, b) => a.createdAt - b.createdAt);
  },
  async addComment(postId, username, text) {
    await addDoc(collection(db, `gonderiler/${postId}/yorumlar`), { username, uid: uid(), text, createdAt: now(), likesCount: 0, likedBy: [] });
  },

  async getStories() {
    const since = Date.now() - 24 * 3600 * 1000;
    const snap = await getDocs(collection(db, "hikayeler"));
    return snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) }))
      .filter((s) => s.createdAt > since).sort((a, b) => a.createdAt - b.createdAt);
  },
  async addStory(url, username, isCloseFriends) {
    await addDoc(collection(db, "hikayeler"), { imageUrl: url, username, uid: uid(), isCloseFriends, createdAt: now() });
  },

  // Who saw a story. Only the story's owner can list these; everyone writes just their own entry.
  async viewStory(storyId, username) {
    await setDoc(doc(db, `hikayeler/${storyId}/gorenler/${uid()}`), { uid: uid(), username, seenAt: now() }, { merge: true });
  },
  async reactStory(storyId, username, emoji) {
    await setDoc(doc(db, `hikayeler/${storyId}/gorenler/${uid()}`), { uid: uid(), username, reaction: emoji || deleteField() }, { merge: true });
  },
  async getStoryViewers(storyId) {
    const snap = await getDocs(collection(db, `hikayeler/${storyId}/gorenler`));
    return snap.docs.map((d) => ({ ...d.data(), uid: d.id, seenAt: ms(d.data().seenAt) })).sort((a, b) => !!b.reaction - !!a.reaction || b.seenAt - a.seenAt);
  },

  // Saved posts live in their own private document, not in the profile everyone can read.
  async getSaved() {
    const d = await getDoc(doc(db, "kaydedilenler", uid()));
    return d.exists() ? d.data().posts || [] : [];
  },
  async setSaved(postId, on) {
    await setDoc(doc(db, "kaydedilenler", uid()), { posts: on ? arrayUnion(postId) : arrayRemove(postId) }, { merge: true });
  },

  async getSwipes() {
    const me = uid();
    const [mine, theirs] = await Promise.all([
      getDocs(query(collection(db, "kaydirmalar"), where("swiperId", "==", me))),
      getDocs(query(collection(db, "kaydirmalar"), where("swipedId", "==", me))),
    ]);
    const swiped = new Map();
    mine.forEach((d) => swiped.set(d.data().swipedId, d.data().action));
    const likedMe = new Set();
    theirs.forEach((d) => { const x = d.data(); if (x.action === "right" || x.action === "super") likedMe.add(x.swiperId); });
    return { swiped, likedMe };
  },
  async swipe(targetUid, action, myName, theirName) {
    const me = uid();
    await setDoc(doc(db, "kaydirmalar", `${me}_${targetUid}`), { swiperId: me, swipedId: targetUid, action, timestamp: now() });
    if (action !== "right" && action !== "super") return null;
    const theirs = await getDoc(doc(db, "kaydirmalar", `${targetUid}_${me}`));
    if (!theirs.exists() || !["right", "super"].includes(theirs.data().action)) return null;
    const chatId = await this.getOrCreateChat(targetUid, myName, theirName, true);
    return chatId;
  },
  async undoSwipe(targetUid) { await deleteDoc(doc(db, "kaydirmalar", `${uid()}_${targetUid}`)); },

  async setFollow(targetUid, follow) {
    const me = uid();
    await updateDoc(doc(db, "kullanicilar", me), { following: follow ? arrayUnion(targetUid) : arrayRemove(targetUid) });
    await updateDoc(doc(db, "kullanicilar", targetUid), { followers: follow ? arrayUnion(me) : arrayRemove(me) });
  },
  async setCloseFriend(targetUid, on) {
    await updateDoc(doc(db, "kullanicilar", uid()), { closeFriends: on ? arrayUnion(targetUid) : arrayRemove(targetUid) });
  },

  watchChats(cb) {
    return onSnapshot(query(collection(db, "eslesmeler"), where("users", "array-contains", uid())), (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, seenBy: [], ...d.data(), updatedAt: ms(d.data().updatedAt) })).sort((a, b) => b.updatedAt - a.updatedAt));
    }, () => cb([]));
  },
  async getOrCreateChat(otherUid, myName, otherName, isMatch = false) {
    const me = uid();
    const snap = await getDocs(query(collection(db, "eslesmeler"), where("users", "array-contains", me)));
    const found = snap.docs.find((d) => (d.data().users || []).includes(otherUid));
    if (found) {
      if (isMatch && !found.data().isMatch) await updateDoc(found.ref, { isMatch: true, lastMessage: "Yeni Eşleşme!", updatedAt: now() });
      return found.id;
    }
    const ref = await addDoc(collection(db, "eslesmeler"), {
      users: [me, otherUid], userNames: [myName, otherName], isMatch,
      lastMessage: isMatch ? "Yeni Eşleşme!" : "", lastSenderId: "", seenBy: [me], updatedAt: now(),
    });
    return ref.id;
  },
  watchMessages(chatId, cb) {
    return onSnapshot(collection(db, `eslesmeler/${chatId}/mesajlar`), (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...d.data(), timestamp: ms(d.data().timestamp) })).sort((a, b) => a.timestamp - b.timestamp));
    }, () => cb([]));
  },
  watchChat(chatId, cb) {
    return onSnapshot(doc(db, "eslesmeler", chatId), (d) => d.exists() && cb({ id: d.id, seenBy: [], ...d.data() }), () => {});
  },
  async sendMessage(chatId, text, preview, extra = {}) {
    const me = uid();
    const msg = await addDoc(collection(db, `eslesmeler/${chatId}/mesajlar`), { senderId: me, text, timestamp: now(), read: false, ...extra });
    await updateDoc(doc(db, "eslesmeler", chatId), {
      lastMessage: preview, lastSenderId: me, seenBy: [me], updatedAt: now(), [`typing.${me}`]: 0,
    });
    return msg.id;
  },
  async reactMessage(chatId, msgId, emoji) {
    await updateDoc(doc(db, `eslesmeler/${chatId}/mesajlar/${msgId}`), { [`reactions.${uid()}`]: emoji || deleteField() });
  },
  // Unsend: removes the message and the notification that quoted it. `last` replaces the
  // chat summary when the removed message was the newest one.
  async deleteMessage(chatId, msgId, last) {
    await deleteDoc(doc(db, `eslesmeler/${chatId}/mesajlar/${msgId}`));
    if (last) await updateDoc(doc(db, "eslesmeler", chatId), last);
    await deleteDoc(doc(db, "bildirimler", msgId)).catch(() => {});
  },
  async markSeen(chatId) { await updateDoc(doc(db, "eslesmeler", chatId), { seenBy: arrayUnion(uid()) }).catch(() => {}); },
  async setTyping(chatId) { await updateDoc(doc(db, "eslesmeler", chatId), { [`typing.${uid()}`]: Date.now() }).catch(() => {}); },

  watchNotifications(myName, cb) {
    return onSnapshot(query(collection(db, "bildirimler"), where("to", "==", myName)), (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) })).sort((a, b) => b.createdAt - a.createdAt));
    }, () => cb([]));
  },
  // A fixed id makes repeats (like, unlike, like...) a no-op instead of a second notification.
  async notify({ id, to, toUid, from, text, type, link }) {
    const data = { to, toUid, from, fromUid: uid(), text: text.slice(0, 300), type, link, createdAt: now() };
    await (id ? setDoc(doc(db, "bildirimler", id), data) : addDoc(collection(db, "bildirimler"), data)).catch(() => {});
  },

  // Push: this device's token is stored privately; functions/index.js sends to it.
  pushToken: null,
  async registerPush(registration) {
    const { getMessaging, getToken, isSupported } = await import("https://www.gstatic.com/firebasejs/10.8.1/firebase-messaging.js");
    if (!(await isSupported())) throw new Error("Bu tarayıcı bildirimleri desteklemiyor.");
    const token = await getToken(getMessaging(app), { serviceWorkerRegistration: registration, vapidKey: VAPID_KEY || undefined });
    await setDoc(doc(db, `bildirimTokenlari/${uid()}/cihazlar/${token}`), { createdAt: now() });
    this.pushToken = token;
  },
  async unregisterPush() {
    if (!this.pushToken) return;
    await deleteDoc(doc(db, `bildirimTokenlari/${uid()}/cihazlar/${this.pushToken}`)).catch(() => {});
    this.pushToken = null;
  },

  async getNotes() {
    const snap = await getDocs(query(collection(db, "notlar"), where("expiresAt", ">", now())));
    return snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) })).sort((a, b) => b.createdAt - a.createdAt);
  },
  async addNote(text, username) {
    await addDoc(collection(db, "notlar"), {
      uid: uid(), username, text, createdAt: now(), expiresAt: Timestamp.fromMillis(Date.now() + 24 * 3600 * 1000),
    });
  },

  // Profiles are readable by every signed-in user, so e-mail addresses must not live there.
  async scrubEmail() { await updateDoc(doc(db, "kullanicilar", uid()), { email: deleteField() }).catch(() => {}); },

  async setBlocked(targetUid, on) {
    const me = uid();
    const batch = writeBatch(db);
    if (on) {
      batch.update(doc(db, "kullanicilar", me), {
        blocked: arrayUnion(targetUid), following: arrayRemove(targetUid), followers: arrayRemove(targetUid), closeFriends: arrayRemove(targetUid),
      });
      batch.update(doc(db, "kullanicilar", targetUid), { followers: arrayRemove(me), following: arrayRemove(me) });
    } else {
      batch.update(doc(db, "kullanicilar", me), { blocked: arrayRemove(targetUid) });
    }
    await batch.commit();
  },
  async report({ targetId, postId = null, reason, details = "" }) {
    await addDoc(collection(db, "sikayetler"), { reporterId: uid(), targetId, postId, reason, details, status: "open", createdAt: now() });
  },
  async getReports() {
    const snap = await getDocs(collection(db, "sikayetler"));
    return snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) })).sort((a, b) => b.createdAt - a.createdAt);
  },
  async setReportStatus(id, status) { await updateDoc(doc(db, "sikayetler", id), { status }); },

  async upload(file) {
    // Cloudinary first (as before); if it refuses, fall back to Firebase Storage.
    let cloudErr;
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("upload_preset", UPLOAD_PRESET);
      const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/auto/upload`, { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (data.secure_url) return data.secure_url;
      cloudErr = data.error?.message || `HTTP ${res.status}`;
    } catch (e) { cloudErr = e.message; }
    console.warn("Cloudinary yüklemesi başarısız:", cloudErr);
    try {
      const ext = (file.name.match(/\.\w+$/) || [""])[0];
      const r = sref(storage, `uploads/${uid()}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
      await uploadBytes(r, file, { contentType: file.type });
      return await getDownloadURL(r);
    } catch (e) {
      throw new Error(`Yükleme başarısız. Cloudinary: ${cloudErr}. Firebase Storage: ${e.code || e.message}`);
    }
  },
};

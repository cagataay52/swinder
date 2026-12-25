// Firebase backend. Uses the same Firestore collections as the earlier Swinder
// pages, so existing users, posts, swipes and chats keep working.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  updateProfile, onAuthStateChanged, signOut, sendPasswordResetEmail, EmailAuthProvider, reauthenticateWithCredential, deleteUser,
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";
import {
  getFirestore, collection, getDocs, doc, getDoc, addDoc, setDoc, updateDoc, deleteDoc,
  query, where, arrayUnion, arrayRemove, onSnapshot, increment, Timestamp, deleteField, writeBatch, runTransaction,
  orderBy, limit, startAfter, startAt, endAt, documentId, collectionGroup,
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";
import { getStorage, ref as sref, uploadBytes, getDownloadURL, listAll, deleteObject } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-storage.js";
import { nameKey, postIndex } from "./text.js";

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
auth.languageCode = "tr"; // password reset e-mails

const ms = (t) => (t?.toMillis ? t.toMillis() : t?.seconds ? t.seconds * 1000 : typeof t === "number" ? t : t ? new Date(t).getTime() : 0);
const now = () => new Date();
const uid = () => auth.currentUser?.uid;

function normPost(d) {
  const x = d.data();
  const urls = Array.isArray(x.imageUrls) && x.imageUrls.length ? x.imageUrls : x.imageUrl ? [x.imageUrl] : [];
  return { id: d.id, ...x, imageUrls: urls, likedBy: x.likedBy || [], likesCount: x.likesCount || 0, createdAt: ms(x.createdAt) };
}

const normUser = (d) => ({ followers: [], following: [], closeFriends: [], ...d.data(), uid: d.id });
const userRef = (id) => doc(db, "kullanicilar", id);
const nameRef = (name) => doc(db, "kullaniciadlari", nameKey(name));
const validId = (name) => !!name && !/\//.test(name) && !/^\.{1,2}$/.test(name) && !/^__.*__$/.test(name);

async function inBatches(docs, fn, size = 200) {
  for (let i = 0; i < docs.length; i += size) {
    const batch = writeBatch(db);
    docs.slice(i, i + size).forEach((d) => fn(batch, d));
    await batch.commit();
  }
}

// ---- usernames: `kullaniciadlari/{lowercase name}` holds the owner's uid, so a name has one owner.
async function readName(name) {
  try { return await getDoc(nameRef(name)); }
  catch (e) { if (e.code === "permission-denied") return null; throw e; } // security rules older than this version
}
const TAKEN = () => new Error("Bu kullanıcı adı alınmış.");
async function saveWithName(name, fields, oldName) {
  const me = uid(), held = await readName(name);
  if (held?.exists() && held.data().uid !== me) throw TAKEN();
  // Accounts from before names were reserved.
  const same = await getDocs(query(collection(db, "kullanicilar"), where("displayName", "==", name), limit(2)));
  if (same.docs.some((d) => d.id !== me)) throw TAKEN();
  const batch = writeBatch(db);
  if (held && !held.exists()) batch.set(nameRef(name), { uid: me });
  if (held && validId(oldName) && nameKey(oldName) !== nameKey(name)) {
    const old = await readName(oldName);
    if (old?.exists() && old.data().uid === me) batch.delete(old.ref);
  }
  batch.set(userRef(me), { ...fields, displayName: name }, { merge: true });
  try { await batch.commit(); }
  catch (e) { if (held && e.code === "permission-denied") throw TAKEN(); throw e; } // someone reserved it a moment ago
}

// ---- records from before posts and likes pointed at account ids (they used usernames)
const likesById = (likedBy, idOf) => [...new Set((likedBy || []).map((x) => idOf(x) || x))];
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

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
    try {
      await saveWithName(name, { following: [], followers: [], closeFriends: [], blocked: [], isPremium: false, createdAt: now(), ...extra });
    } catch (e) {
      await deleteUser(cred.user).catch(() => {}); // free the e-mail address for another try
      throw e;
    }
    await updateProfile(cred.user, { displayName: name });
  },
  async resetPassword(email) {
    // Same answer whether or not the address has an account.
    try { await sendPasswordResetEmail(auth, email); } catch (e) { if (e.code !== "auth/user-not-found") throw e; }
  },
  async logout() { await this.unregisterPush(); return signOut(auth); },

  async getUser(id) {
    const d = await getDoc(userRef(id));
    return d.exists() ? normUser(d) : null;
  },
  async findUser(name) {
    if (!validId(name)) return null;
    const held = await readName(name);
    if (held?.exists()) return this.getUser(held.data().uid);
    const snap = await getDocs(query(collection(db, "kullanicilar"), where("displayName", "==", name), limit(1)));
    return snap.docs[0] ? normUser(snap.docs[0]) : null;
  },
  // Usernames that start with `q`, plus everyone with `interest` when one is given.
  async searchUsers(q, interest) {
    const starts = (field, v) => [orderBy(field), startAt(v), endAt(v + "\uf8ff"), limit(15)];
    const jobs = [];
    if (validId(q)) {
      jobs.push(getDocs(query(collection(db, "kullaniciadlari"), ...starts(documentId(), nameKey(q))))
        .then((snap) => Promise.all(snap.docs.map((d) => this.getUser(d.data().uid)))));
      jobs.push(getDocs(query(collection(db, "kullanicilar"), ...starts("displayName", q))).then((snap) => snap.docs.map(normUser)));
    }
    if (interest) jobs.push(getDocs(query(collection(db, "kullanicilar"), where("interests", "array-contains", interest), limit(20))).then((snap) => snap.docs.map(normUser)));
    const lists = await Promise.all(jobs.map((j) => j.catch(() => [])));
    return [...new Map(lists.flat().filter(Boolean).map((u) => [u.uid, u])).values()];
  },
  // People for the swipe deck, a page at a time: starts at a random point in the
  // collection and wraps around once, so everyone gets shown to someone.
  async discoverUsers(cur, size = 40) {
    const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    cur ||= { from: Array.from({ length: 20 }, () => abc[Math.floor(Math.random() * abc.length)]).join(""), wrapped: false, last: null };
    const snap = await getDocs(query(collection(db, "kullanicilar"), where(documentId(), cur.wrapped ? "<" : ">=", cur.from),
      orderBy(documentId()), ...(cur.last ? [startAfter(cur.last)] : []), limit(size)));
    const full = snap.size === size;
    return {
      users: snap.docs.map(normUser), done: !full && cur.wrapped,
      cur: full ? { ...cur, last: snap.docs.at(-1) } : { ...cur, wrapped: true, last: null },
    };
  },
  async updateMe(fields, oldName) {
    if (fields.displayName && fields.displayName !== oldName) {
      await saveWithName(fields.displayName, fields, oldName);
      await updateProfile(auth.currentUser, { displayName: fields.displayName });
    } else await setDoc(userRef(uid()), fields, { merge: true });
  },

  // Reserves my existing username and links my older posts and likes to my account id.
  // Returns "ok", "taken" (someone else holds the name) or "later" (rules not updated yet).
  async adoptMine(name) {
    const me = uid(), held = validId(name) ? await readName(name) : undefined;
    if (held === null) return "later";
    if (!held || (held.exists() && held.data().uid !== me)) return "taken";
    if (!held.exists()) await setDoc(nameRef(name), { uid: me });
    const posts = collection(db, "gonderiler"), idOf = (n) => (n === name ? me : null);
    const [own, liked] = await Promise.all([
      getDocs(query(posts, where("username", "==", name))), getDocs(query(posts, where("likedBy", "array-contains", name)))]);
    await inBatches(liked.docs, (b, d) => {
      const before = d.data().likedBy, after = likesById(before, idOf);
      b.update(d.ref, { likedBy: after, likesCount: Math.max(0, (d.data().likesCount || 0) + after.length - new Set(before).size) });
    });
    await inBatches(own.docs.filter((d) => !d.data().uid || (d.data().uid === me && !d.data().ara)), (b, d) => b.update(d.ref, { uid: me, ...postIndex(d.data()) }));
    return "ok";
  },
  // The same for every account at once, plus comments. Admin only; safe to run again.
  async migrateAll(onStep = () => {}) {
    onStep("Kullanıcı adları...");
    const users = (await getDocs(collection(db, "kullanicilar"))).docs.map((d) => ({ ref: d.ref, id: d.id, name: d.data().displayName, at: ms(d.data().createdAt) }))
      .filter((u) => u.name).sort((a, b) => a.at - b.at); // the oldest account keeps a shared name
    const owner = new Map((await getDocs(collection(db, "kullaniciadlari"))).docs.map((d) => [d.id, d.data().uid]));
    const claimed = new Set(owner.values()), byName = new Map(), renamed = [], jobs = [];
    users.filter((u) => owner.get(nameKey(u.name)) === u.id).forEach((u) => byName.set(u.name, u.id));
    users.filter((u) => !claimed.has(u.id)).forEach((u) => {
      if (validId(u.name) && !owner.has(nameKey(u.name))) { owner.set(nameKey(u.name), u.id); byName.set(u.name, u.id); jobs.push({ key: nameKey(u.name), u }); return; }
      const base = nameKey(u.name).replace(/[^a-z0-9._çğıöşü]/g, "").slice(0, 26).padEnd(3, "_");
      let n = 2; while (owner.has(base + n)) n++;
      owner.set(base + n, u.id); renamed.push([u.name, base + n]); jobs.push({ key: base + n, u, rename: true });
    });
    await inBatches(jobs, (b, j) => {
      if (j.rename) b.update(j.u.ref, { displayName: j.key });
      b.set(doc(db, "kullaniciadlari", j.key), { uid: j.u.id });
    }, 8); // each name costs the rules two look-ups, and a batch may use 20

    onStep("Gönderiler...");
    const idOf = (n) => byName.get(n);
    const posts = (await getDocs(collection(db, "gonderiler"))).docs, changes = [];
    let comments = 0;
    posts.forEach((d) => {
      const x = d.data(), patch = {}, likes = likesById(x.likedBy, idOf);
      if (!x.uid && idOf(x.username)) patch.uid = idOf(x.username);
      if (!x.ara) Object.assign(patch, postIndex(x));
      if (!sameList(likes, x.likedBy || [])) patch.likedBy = likes;
      if (Object.keys(patch).length) changes.push({ ref: d.ref, patch });
    });
    await inBatches(changes, (b, c) => b.update(c.ref, c.patch));
    for (let i = 0; i < posts.length; i++) {
      if (i % 20 === 0) onStep(`Yorumlar... ${i}/${posts.length}`);
      const old = (await getDocs(collection(db, `gonderiler/${posts[i].id}/yorumlar`))).docs.filter((d) => !d.data().uid && idOf(d.data().username));
      comments += old.length;
      await inBatches(old, (b, d) => b.update(d.ref, { uid: idOf(d.data().username) }));
    }
    return { names: jobs.length, posts: changes.length, comments, renamed };
  },

  // Deletes everything this account created, then the account itself. Asks Firebase to check
  // the password first. If a step fails the account survives, so it can simply be run again.
  async deleteAccount(password, onStep = () => {}) {
    const user = auth.currentUser, me = user.uid;
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    const col = (path) => collection(db, path);
    const wipe = async (q) => inBatches((await getDocs(q)).docs, (b, d) => b.delete(d.ref));
    // Needs the indexes in firestore.indexes.json; without them these records stay, shown as "Silinmiş kullanıcı".
    const wipeEverywhere = (name) => wipe(query(collectionGroup(db, name), where("uid", "==", me))).catch((e) => console.warn(`${name} silinemedi:`, e.message));
    const profile = (await getDoc(userRef(me))).data() || {};

    onStep("Gönderiler siliniyor...");
    await this.adoptMine(profile.displayName).catch(() => {});
    for (const [parent, child] of [["gonderiler", "yorumlar"], ["hikayeler", "gorenler"]]) {
      const { docs } = await getDocs(query(col(parent), where("uid", "==", me)));
      for (const d of docs) await wipe(col(`${parent}/${d.id}/${child}`));
      await inBatches(docs, (b, d) => b.delete(d.ref));
      await wipeEverywhere(child);
    }
    const liked = await getDocs(query(col("gonderiler"), where("likedBy", "array-contains", me)));
    await inBatches(liked.docs, (b, d) => b.update(d.ref, { likedBy: arrayRemove(me), likesCount: Math.max(0, (d.data().likesCount || 0) - 1) }));

    onStep("Mesajlar siliniyor...");
    const chats = await getDocs(query(col("eslesmeler"), where("users", "array-contains", me)));
    for (const d of chats.docs) {
      await wipe(query(col(`eslesmeler/${d.id}/mesajlar`), where("senderId", "==", me)));
      const x = d.data(), last = x.lastSenderId === me || !x.lastSenderId;
      await updateDoc(d.ref, {
        userNames: x.users.map((u, i) => (u === me ? "Silinmiş kullanıcı" : x.userNames?.[i] || "")), isMatch: false,
        ...(last ? { lastMessage: "Hesap silindi", lastSenderId: me } : {}), [`typing.${me}`]: deleteField(),
      });
    }

    onStep("Hesap siliniyor...");
    for (const [name, field] of [["bildirimler", "toUid"], ["bildirimler", "fromUid"], ["notlar", "uid"], ["kaydirmalar", "swiperId"]]) await wipe(query(col(name), where(field, "==", me)));
    for (const field of ["followers", "following"]) {
      const snap = await getDocs(query(col("kullanicilar"), where(field, "array-contains", me)));
      await inBatches(snap.docs.filter((d) => d.id !== me), (b, d) => b.update(d.ref, { [field]: arrayRemove(me) }));
    }
    await wipe(col(`bildirimTokenlari/${me}/cihazlar`));
    await deleteDoc(doc(db, "kaydedilenler", me));
    await listAll(sref(storage, `uploads/${me}`)).then((r) => Promise.all(r.items.map(deleteObject))).catch(() => {});
    const batch = writeBatch(db);
    const held = validId(profile.displayName) ? await readName(profile.displayName) : null;
    if (held?.exists() && held.data().uid === me) batch.delete(held.ref);
    batch.delete(userRef(me));
    await batch.commit();
    await deleteUser(user);
  },

  // Newest posts, a page at a time. `after` is the `after` of the previous page.
  async getFeed(after, size = 24) {
    const snap = await getDocs(query(collection(db, "gonderiler"), orderBy("createdAt", "desc"), ...(after ? [startAfter(after)] : []), limit(size)));
    return { posts: snap.docs.map(normPost), after: snap.docs.at(-1) || after, done: snap.size < size };
  },
  async getPost(id) {
    const d = await getDoc(doc(db, "gonderiler", id));
    return d.exists() ? normPost(d) : null;
  },
  async getPostsBy(u, max = 500) {
    const posts = collection(db, "gonderiler");
    const snap = await getDocs(query(posts, where("uid", "==", u.uid), limit(max)));
    if (snap.size) return snap.docs.map(normPost);
    // Not linked to an account id yet (see adoptMine / migrateAll).
    const old = await getDocs(query(posts, where("username", "==", u.displayName || ""), limit(max)));
    return old.docs.filter((d) => !d.data().uid).map((d) => ({ ...normPost(d), uid: u.uid }));
  },
  async getLikedPosts(after, size = 30) {
    const snap = await getDocs(query(collection(db, "gonderiler"), where("likedBy", "array-contains", uid()), ...(after ? [startAfter(after)] : []), limit(size)));
    return { posts: snap.docs.map(normPost), after: snap.docs.at(-1), done: snap.size < size };
  },
  // `field` is "tags" (a #tag) or "ara" (any word of the caption, place or song).
  async searchPosts(field, word) {
    return (await getDocs(query(collection(db, "gonderiler"), where(field, "array-contains", word), limit(60)))).docs.map(normPost);
  },
  async createPost({ urls, caption, username, location = "", musicTitle = "", musicUrl = "" }) {
    const ref = await addDoc(collection(db, "gonderiler"), {
      imageUrls: urls, imageUrl: urls[0], caption, username, uid: uid(), location, musicTitle, musicUrl,
      ...postIndex({ caption, location, musicTitle }),
      likesCount: 0, likedBy: [], isArchived: false, createdAt: now(),
    });
    return ref.id;
  },
  async deletePost(id) { await deleteDoc(doc(db, "gonderiler", id)); },
  async setArchived(id, v) { await updateDoc(doc(db, "gonderiler", id), { isArchived: v }); },
  async setLike(postId, liked, oldName) {
    const me = uid(), ref = doc(db, "gonderiler", postId);
    await runTransaction(db, async (t) => {
      const x = (await t.get(ref)).data(), before = [...new Set(x.likedBy || [])];
      const after = before.filter((v) => v !== me && v !== oldName); if (liked) after.push(me);
      if (sameList(before, after)) return;
      t.update(ref, { likedBy: after, likesCount: Math.max(0, (x.likesCount || 0) + after.length - before.length) });
    });
  },
  async getComments(postId) {
    const snap = await getDocs(collection(db, `gonderiler/${postId}/yorumlar`));
    return snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) })).sort((a, b) => a.createdAt - b.createdAt);
  },
  async addComment(postId, username, text) {
    return (await addDoc(collection(db, `gonderiler/${postId}/yorumlar`), { username, uid: uid(), text, createdAt: now(), likesCount: 0, likedBy: [] })).id;
  },

  async getStories() {
    const snap = await getDocs(query(collection(db, "hikayeler"), where("createdAt", ">", new Date(Date.now() - 24 * 3600 * 1000))));
    return snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) })).sort((a, b) => a.createdAt - b.createdAt);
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

  async getMySwipes() {
    const snap = await getDocs(query(collection(db, "kaydirmalar"), where("swiperId", "==", uid())));
    return new Map(snap.docs.map((d) => [d.data().swipedId, d.data().action]));
  },
  async getLikedMe() {
    const snap = await getDocs(query(collection(db, "kaydirmalar"), where("swipedId", "==", uid()), where("action", "in", ["right", "super"])));
    return snap.docs.map((d) => d.data().swiperId);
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
  // The newest `count` messages.
  watchMessages(chatId, count, cb) {
    return onSnapshot(query(collection(db, `eslesmeler/${chatId}/mesajlar`), orderBy("timestamp", "desc"), limit(count)), (snap) => {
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
    const col = collection(db, "bildirimler"), me = uid();
    let stop, pruned = false;
    const listen = (q, onError) => {
      stop = onSnapshot(q, (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) })).sort((a, b) => b.createdAt - a.createdAt);
        cb(list);
        // Keep the list short: drop what is older than a month or beyond the newest hundred.
        const old = list.filter((n, i) => n.toUid === me && (i >= 100 || n.createdAt < Date.now() - 30 * 864e5)).slice(0, 200);
        if (!pruned && old.length) { pruned = true; inBatches(old, (b, n) => b.delete(doc(col, n.id))).catch(() => {}); }
      }, onError);
    };
    // Older security rules only allow looking them up by username.
    listen(query(col, where("toUid", "==", me)), () => listen(query(col, where("to", "==", myName)), () => cb([])));
    return () => stop();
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
  async scrubEmail() { await updateDoc(userRef(uid()), { email: deleteField() }).catch(() => {}); },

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

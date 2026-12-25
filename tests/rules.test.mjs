// Exercises firestore.rules with the same writes the Swinder app makes.
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc, setDoc, getDoc, getDocs, updateDoc, addDoc, deleteDoc, collection, query, where,
  arrayUnion, arrayRemove, increment, writeBatch, deleteField, collectionGroup,
} from "firebase/firestore";
import fs from "fs";

const env = await initializeTestEnvironment({
  projectId: "swinder-rules-test",
  firestore: { rules: fs.readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 },
});
let pass = 0, fail = 0;
async function t(name, p) {
  try { await p; pass++; console.log("  ok  ", name); }
  catch (e) { fail++; console.log("  FAIL", name, "-", (e.message || e).split("\n")[0]); }
}
const ok = (n, f) => t(n, assertSucceeds(f()));
const no = (n, f) => t(n, assertFails(f()));

const A = env.authenticatedContext("alice", { email: "alice@x.com" }).firestore();
const B = env.authenticatedContext("bob", { email: "bob@x.com" }).firestore();
const C = env.authenticatedContext("carol", { email: "carol@x.com" }).firestore();
const ADM = env.authenticatedContext("admin", { email: "kcagatay239@gmail.com" }).firestore();
const ANON = env.unauthenticatedContext().firestore();

await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, "kullanicilar/legacy"), { displayName: "eski", email: "eski@x.com", followers: [], following: [] });
  await setDoc(doc(db, "kullanicilar/capital"), { displayName: "Büyük Harf", followers: [], following: [] });
  await setDoc(doc(db, "gonderiler/oldpost"), { username: "alice", imageUrl: "x", likesCount: 0, likedBy: [] });
  await setDoc(doc(db, "gonderiler/oldlike"), { username: "eski", imageUrl: "x", likesCount: 1, likedBy: ["alice"] });
  await setDoc(doc(db, "bildirimler/oldnoti"), { to: "alice", from: "bob", text: "eski" });
});

// A profile and its username are written together, the way the app does it.
const profile = (name, extra = {}) => ({ displayName: name, following: [], followers: [], closeFriends: [], blocked: [], isPremium: false, ...extra });
const register = (db, uid, name, data = profile(name), key = name) => {
  const b = writeBatch(db); b.set(doc(db, "kullaniciadlari", key), { uid }); b.set(doc(db, "kullanicilar", uid), data, { merge: true }); return b.commit();
};
const EVE = env.authenticatedContext("eve", { email: "eve@x.com" }).firestore();
const CAP = env.authenticatedContext("capital", { email: "cap@x.com" }).firestore();

console.log("users");
await ok("alice registers", () => register(A, "alice", "alice"));
await ok("bob registers", () => register(B, "bob", "bob"));
await ok("carol registers", () => register(C, "carol", "carol"));
await no("register as premium", () => register(EVE, "eve", "eve", profile("eve", { isPremium: true })));
await no("register someone else's profile", () => setDoc(doc(A, "kullanicilar/zed"), { displayName: "zed" }));

console.log("usernames");
await no("register with a taken name", () => register(EVE, "eve", "alice"));
await no("profile with a taken name, name left out", () => setDoc(doc(EVE, "kullanicilar/eve"), profile("alice")));
await no("profile without reserving its name", () => setDoc(doc(EVE, "kullanicilar/eve"), profile("eve")));
await no("name with capitals", () => register(EVE, "eve", "Alice", profile("Alice"), "alice"));
await no("lookalike letters", () => register(EVE, "eve", "\u0430lice"));
await no("reserve a name for later", () => setDoc(doc(A, "kullaniciadlari/spare"), { uid: "alice" }));
await no("reserve a name for someone else", () => setDoc(doc(A, "kullaniciadlari/eski"), { uid: "legacy" }));
await no("take over a reserved name", () => setDoc(doc(B, "kullaniciadlari/alice"), { uid: "bob" }));
await no("rename to a taken name", () => updateDoc(doc(B, "kullanicilar/bob"), { displayName: "alice" }));
await no("drop the name while still using it", () => deleteDoc(doc(B, "kullaniciadlari/bob")));
await ok("look a name up", () => getDoc(doc(A, "kullaniciadlari/bob")));
const rename = (from, to) => { const b = writeBatch(C); b.set(doc(C, "kullaniciadlari", to), { uid: "carol" }); b.delete(doc(C, "kullaniciadlari", from)); b.update(doc(C, "kullanicilar/carol"), { displayName: to }); return b.commit(); };
await ok("rename", () => rename("carol", "carol.2"));
await ok("rename back", () => rename("carol.2", "carol"));
await ok("older account with capitals reserves its name", () => setDoc(doc(CAP, "kullaniciadlari/büyük harf"), { uid: "capital" }));
await ok("admin reserves a name for an older account", () => setDoc(doc(ADM, "kullaniciadlari/eski"), { uid: "legacy" }));
await no("anonymous read users", () => getDocs(collection(ANON, "kullanicilar")));
await ok("read all users", () => getDocs(collection(A, "kullanicilar")));
await ok("edit own profile (merge)", () => setDoc(doc(A, "kullanicilar/alice"), { bio: "hi", interests: ["☕ Kahve"], photos: ["u"] }, { merge: true }));
await ok("remove own email field", () => updateDoc(doc(A, "kullanicilar/alice"), { email: deleteField() }));
await no("make self premium", () => updateDoc(doc(A, "kullanicilar/alice"), { isPremium: true }));
await ok("admin grants premium", () => updateDoc(doc(ADM, "kullanicilar/bob"), { isPremium: true }));
await no("edit someone else's bio", () => updateDoc(doc(A, "kullanicilar/bob"), { bio: "hacked" }));
await ok("follow bob (own following)", () => updateDoc(doc(A, "kullanicilar/alice"), { following: arrayUnion("bob") }));
await ok("follow bob (bob's followers += me)", () => updateDoc(doc(A, "kullanicilar/bob"), { followers: arrayUnion("alice") }));
await no("add someone else to bob's followers", () => updateDoc(doc(A, "kullanicilar/bob"), { followers: arrayUnion("carol") }));
await no("make bob follow me", () => updateDoc(doc(A, "kullanicilar/bob"), { following: arrayUnion("alice") }));
await ok("unfollow bob", () => updateDoc(doc(A, "kullanicilar/bob"), { followers: arrayRemove("alice") }));
await ok("follow legacy user without arrays", () => updateDoc(doc(A, "kullanicilar/legacy"), { followers: arrayUnion("alice") }));

console.log("posts");
let pid;
await ok("create post", async () => { pid = (await addDoc(collection(A, "gonderiler"), { uid: "alice", username: "alice", imageUrls: ["u"], imageUrl: "u", caption: "c", likesCount: 0, likedBy: [], isArchived: false, createdAt: new Date() })).id; });
await no("create post as someone else", () => addDoc(collection(A, "gonderiler"), { uid: "bob", username: "bob", likesCount: 0 }));
await no("create post with fake likes", () => addDoc(collection(A, "gonderiler"), { uid: "alice", likesCount: 500 }));
await ok("bob likes", () => updateDoc(doc(B, "gonderiler", pid), { likedBy: arrayUnion("bob"), likesCount: increment(1) }));
await no("bob likes twice", () => updateDoc(doc(B, "gonderiler", pid), { likesCount: increment(1) }));
await no("bob likes for carol", () => updateDoc(doc(B, "gonderiler", pid), { likedBy: arrayUnion("carol"), likesCount: increment(1) }));
await no("carol removes bob's like", () => updateDoc(doc(C, "gonderiler", pid), { likedBy: arrayRemove("bob"), likesCount: increment(-1) }));
await no("owner invents likes", () => updateDoc(doc(A, "gonderiler", pid), { likesCount: 900 }));
await ok("alice's old like moves to her account id", () => updateDoc(doc(A, "gonderiler/oldlike"), { likedBy: ["alice"], likesCount: 1 }));
await ok("bob unlikes", () => updateDoc(doc(B, "gonderiler", pid), { likedBy: arrayRemove("bob"), likesCount: increment(-1) }));
await no("bob adds 100 likes", () => updateDoc(doc(B, "gonderiler", pid), { likesCount: increment(100) }));
await no("bob edits caption", () => updateDoc(doc(B, "gonderiler", pid), { caption: "x" }));
await ok("owner archives", () => updateDoc(doc(A, "gonderiler", pid), { isArchived: true }));
await ok("owner edits legacy post (by username)", () => updateDoc(doc(A, "gonderiler/oldpost"), { isArchived: true }));
await no("give a post to someone else", () => updateDoc(doc(A, "gonderiler", pid), { uid: "bob" }));
await no("bob claims alice's older post", () => updateDoc(doc(B, "gonderiler/oldpost"), { uid: "bob" }));
await ok("alice links her older post", () => updateDoc(doc(A, "gonderiler/oldpost"), { uid: "alice", tags: [], ara: ["x"] }));
await no("bob deletes alice's post", () => deleteDoc(doc(B, "gonderiler", pid)));
await ok("bob comments", () => addDoc(collection(B, `gonderiler/${pid}/yorumlar`), { uid: "bob", username: "bob", text: "nice", createdAt: new Date(), likesCount: 0, likedBy: [] }));
await no("comment as someone else", () => addDoc(collection(B, `gonderiler/${pid}/yorumlar`), { uid: "carol", username: "carol", text: "x" }));
await ok("read comments", () => getDocs(collection(C, `gonderiler/${pid}/yorumlar`)));
await ok("bob finds his own comments", () => getDocs(query(collectionGroup(B, "yorumlar"), where("uid", "==", "bob"))));
await no("bob collects alice's comments", () => getDocs(query(collectionGroup(B, "yorumlar"), where("uid", "==", "alice"))));
await no("carol deletes bob's comment", async () => deleteDoc((await getDocs(collection(C, `gonderiler/${pid}/yorumlar`))).docs[0].ref));
await ok("post owner deletes a comment", async () => deleteDoc((await getDocs(collection(A, `gonderiler/${pid}/yorumlar`))).docs[0].ref));
await ok("story", () => addDoc(collection(A, "hikayeler"), { uid: "alice", username: "alice", imageUrl: "u", isCloseFriends: false, createdAt: new Date() }));
await no("story as someone else", () => addDoc(collection(A, "hikayeler"), { uid: "bob", imageUrl: "u" }));
const story = (await getDocs(collection(A, "hikayeler"))).docs[0].id;
await ok("bob is recorded as viewer", () => setDoc(doc(B, `hikayeler/${story}/gorenler/bob`), { uid: "bob", username: "bob", seenAt: new Date() }, { merge: true }));
await ok("bob reacts", () => setDoc(doc(B, `hikayeler/${story}/gorenler/bob`), { uid: "bob", username: "bob", reaction: "🔥" }, { merge: true }));
await ok("bob takes reaction back", () => setDoc(doc(B, `hikayeler/${story}/gorenler/bob`), { uid: "bob", username: "bob", reaction: deleteField() }, { merge: true }));
await no("react with a long text", () => setDoc(doc(B, `hikayeler/${story}/gorenler/bob`), { uid: "bob", reaction: "x".repeat(50) }, { merge: true }));
await no("record someone else as viewer", () => setDoc(doc(B, `hikayeler/${story}/gorenler/carol`), { uid: "carol", username: "carol" }));
await ok("owner lists viewers", () => getDocs(collection(A, `hikayeler/${story}/gorenler`)));
await no("viewer lists viewers", () => getDocs(collection(B, `hikayeler/${story}/gorenler`)));
await ok("note", () => addDoc(collection(A, "notlar"), { uid: "alice", username: "alice", text: "selam", createdAt: new Date(), expiresAt: new Date(Date.now() + 864e5) }));
await ok("read notes query", () => getDocs(query(collection(B, "notlar"), where("expiresAt", ">", new Date()))));
await ok("owner deletes post", () => deleteDoc(doc(A, "gonderiler", pid)));

console.log("swipes & matches");
await ok("alice swipes right on bob", () => setDoc(doc(A, "kaydirmalar/alice_bob"), { swiperId: "alice", swipedId: "bob", action: "right", timestamp: new Date() }));
await ok("check missing reverse swipe", () => getDoc(doc(A, "kaydirmalar/bob_alice")));
await no("forge swipe for bob", () => setDoc(doc(A, "kaydirmalar/bob_alice"), { swiperId: "bob", swipedId: "alice", action: "right" }));
await no("swipe with mismatched doc id", () => setDoc(doc(A, "kaydirmalar/alice_carol"), { swiperId: "alice", swipedId: "bob", action: "right" }));
await no("create match without mutual like", () => addDoc(collection(A, "eslesmeler"), { users: ["alice", "bob"], userNames: ["alice", "bob"], isMatch: true, updatedAt: new Date() }));
await ok("bob swipes right on alice", () => setDoc(doc(B, "kaydirmalar/bob_alice"), { swiperId: "bob", swipedId: "alice", action: "right", timestamp: new Date() }));
await ok("my swipes query", () => getDocs(query(collection(A, "kaydirmalar"), where("swiperId", "==", "alice"))));
await ok("liked-me query", () => getDocs(query(collection(A, "kaydirmalar"), where("swipedId", "==", "alice"))));
await no("read all swipes", () => getDocs(collection(A, "kaydirmalar")));
await ok("read reverse swipe once it exists", () => getDoc(doc(A, "kaydirmalar/bob_alice")));
let chat;
await ok("create match after mutual like", async () => { chat = (await addDoc(collection(A, "eslesmeler"), { users: ["alice", "bob"], userNames: ["alice", "bob"], isMatch: true, lastMessage: "Yeni Eşleşme!", lastSenderId: "", seenBy: ["alice"], updatedAt: new Date() })).id; });
await ok("my chats query", () => getDocs(query(collection(B, "eslesmeler"), where("users", "array-contains", "bob"))));
await no("carol reads alice-bob chat", () => getDoc(doc(C, "eslesmeler", chat)));
await ok("bob sends message", () => addDoc(collection(B, `eslesmeler/${chat}/mesajlar`), { senderId: "bob", text: "selam", timestamp: new Date(), read: false }));
await ok("bob updates chat summary", () => updateDoc(doc(B, "eslesmeler", chat), { lastMessage: "selam", lastSenderId: "bob", seenBy: ["bob"], updatedAt: new Date(), "typing.bob": 0 }));
await ok("alice marks seen", () => updateDoc(doc(A, "eslesmeler", chat), { seenBy: arrayUnion("alice") }));
let msg;
await ok("bob sends voice message", async () => { msg = (await addDoc(collection(B, `eslesmeler/${chat}/mesajlar`), { senderId: "bob", text: "[SES] https://x/y.webm", dur: 4, timestamp: new Date(), read: false })).id; });
await ok("alice reacts to it", () => updateDoc(doc(A, `eslesmeler/${chat}/mesajlar`, msg), { "reactions.alice": "❤️" }));
await ok("bob reacts too", () => updateDoc(doc(B, `eslesmeler/${chat}/mesajlar`, msg), { "reactions.bob": "😂" }));
await ok("alice removes her reaction", () => updateDoc(doc(A, `eslesmeler/${chat}/mesajlar`, msg), { "reactions.alice": deleteField() }));
await no("alice reacts as bob", () => updateDoc(doc(A, `eslesmeler/${chat}/mesajlar`, msg), { "reactions.bob": "😢" }));
await no("alice removes bob's reaction", () => updateDoc(doc(A, `eslesmeler/${chat}/mesajlar`, msg), { "reactions.bob": deleteField() }));
await no("carol reacts", () => updateDoc(doc(C, `eslesmeler/${chat}/mesajlar`, msg), { "reactions.carol": "❤️" }));
await no("alice rewrites bob's message", () => updateDoc(doc(A, `eslesmeler/${chat}/mesajlar`, msg), { text: "x" }));
await no("alice unsends bob's message", () => deleteDoc(doc(A, `eslesmeler/${chat}/mesajlar`, msg)));
await ok("bob unsends his message", () => deleteDoc(doc(B, `eslesmeler/${chat}/mesajlar`, msg)));
await no("send message as other user", () => addDoc(collection(B, `eslesmeler/${chat}/mesajlar`), { senderId: "alice", text: "x" }));
await no("carol posts into their chat", () => addDoc(collection(C, `eslesmeler/${chat}/mesajlar`), { senderId: "carol", text: "x" }));
await no("carol reads their messages", () => getDocs(collection(C, `eslesmeler/${chat}/mesajlar`)));
await ok("plain DM (not a match)", () => addDoc(collection(C, "eslesmeler"), { users: ["carol", "alice"], userNames: ["carol", "alice"], isMatch: false, updatedAt: new Date() }));
await no("DM between two other people", () => addDoc(collection(C, "eslesmeler"), { users: ["alice", "bob"], isMatch: false }));

console.log("notifications");
await no("notification without account ids", () => addDoc(collection(A, "bildirimler"), { to: "bob", from: "alice", text: "x", createdAt: new Date() }));
const noti = { to: "bob", toUid: "bob", from: "alice", fromUid: "alice", text: "sana bir mesaj gönderdi: x", type: "message", link: "#/messages/x", createdAt: new Date() };
await ok("notify with link and fixed id", () => setDoc(doc(A, "bildirimler/m1"), noti));
await no("repeat of the same notification", () => setDoc(doc(A, "bildirimler/m1"), noti));
await no("notification with someone else's uid", () => addDoc(collection(A, "bildirimler"), { ...noti, fromUid: "carol" }));
await no("notification linking outside the app", () => addDoc(collection(A, "bildirimler"), { ...noti, link: "https://evil.example" }));
await no("carol deletes it", () => deleteDoc(doc(C, "bildirimler/m1")));
await ok("sender takes it back", () => deleteDoc(doc(A, "bildirimler/m1")));
await no("spoof sender name", () => addDoc(collection(A, "bildirimler"), { ...noti, from: "carol" }));
await ok("bob reads own notifications", () => getDocs(query(collection(B, "bildirimler"), where("toUid", "==", "bob"))));
await ok("alice finds what she sent", () => getDocs(query(collection(A, "bildirimler"), where("fromUid", "==", "alice"))));
await no("alice reads bob's notifications", () => getDocs(query(collection(A, "bildirimler"), where("toUid", "==", "bob"))));
await no("reading by username", () => getDocs(query(collection(A, "bildirimler"), where("to", "==", "alice"))));

console.log("blocking & reports");
await ok("bob blocks alice (batch)", async () => {
  const b = writeBatch(B);
  b.update(doc(B, "kullanicilar/bob"), { blocked: arrayUnion("alice"), following: arrayRemove("alice"), followers: arrayRemove("alice"), closeFriends: arrayRemove("alice") });
  b.update(doc(B, "kullanicilar/alice"), { followers: arrayRemove("bob"), following: arrayRemove("bob") });
  await b.commit();
});
await no("alice messages bob after block", () => addDoc(collection(A, `eslesmeler/${chat}/mesajlar`), { senderId: "alice", text: "?", timestamp: new Date() }));
await no("alice pushes to bob after block", () => addDoc(collection(A, "bildirimler"), noti));
await no("alice reacts in the chat after block", async () => updateDoc(doc(A, `eslesmeler/${chat}/mesajlar`, (await getDocs(collection(A, `eslesmeler/${chat}/mesajlar`))).docs[0].id), { "reactions.alice": "❤️" }));
await no("alice re-follows bob after block", () => updateDoc(doc(A, "kullanicilar/bob"), { followers: arrayUnion("alice") }));
await no("alice opens new DM with bob", () => addDoc(collection(A, "eslesmeler"), { users: ["alice", "bob"], isMatch: false }));
await ok("bob unblocks", () => updateDoc(doc(B, "kullanicilar/bob"), { blocked: arrayRemove("alice") }));
await ok("alice can message again", () => addDoc(collection(A, `eslesmeler/${chat}/mesajlar`), { senderId: "alice", text: "tekrar", timestamp: new Date() }));
await ok("report", () => addDoc(collection(A, "sikayetler"), { reporterId: "alice", targetId: "carol", postId: null, reason: "Spam", details: "", status: "open", createdAt: new Date() }));
await no("report as someone else", () => addDoc(collection(A, "sikayetler"), { reporterId: "bob", targetId: "carol", reason: "Spam", status: "open" }));
await no("user reads reports", () => getDocs(collection(A, "sikayetler")));
await ok("admin reads reports", () => getDocs(collection(ADM, "sikayetler")));

console.log("private data");
await ok("save a post", () => setDoc(doc(A, "kaydedilenler/alice"), { posts: arrayUnion("p1") }, { merge: true }));
await ok("read own saved posts", () => getDoc(doc(A, "kaydedilenler/alice")));
await ok("read own saved posts before any exist", () => getDoc(doc(B, "kaydedilenler/bob")));
await no("read someone else's saved posts", () => getDoc(doc(B, "kaydedilenler/alice")));
await ok("register device", () => setDoc(doc(A, "bildirimTokenlari/alice/cihazlar/tok:1"), { createdAt: new Date() }));
await no("register a device for someone else", () => setDoc(doc(B, "bildirimTokenlari/alice/cihazlar/tok2"), { createdAt: new Date() }));
await no("read someone else's devices", () => getDocs(collection(B, "bildirimTokenlari/alice/cihazlar")));
await ok("remove device on logout", () => deleteDoc(doc(A, "bildirimTokenlari/alice/cihazlar/tok:1")));

console.log("closing the account");
await no("carol deletes alice's profile", () => deleteDoc(doc(C, "kullanicilar/alice")));
await ok("alice deletes profile and name", () => { const b = writeBatch(A); b.delete(doc(A, "kullaniciadlari/alice")); b.delete(doc(A, "kullanicilar/alice")); return b.commit(); });
await no("messaging a deleted account", () => addDoc(collection(B, `eslesmeler/${chat}/mesajlar`), { senderId: "bob", text: "?", timestamp: new Date() }));
await ok("the name is free again", () => register(EVE, "eve", "alice"));
await no("the new alice reads the old one's notifications", () => getDoc(doc(EVE, "bildirimler/oldnoti")));

console.log(`\n${pass} passed, ${fail} failed`);
await env.cleanup();
process.exit(fail ? 1 : 0);

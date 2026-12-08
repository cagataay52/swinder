// Exercises firestore.rules with the same writes the Swinder app makes.
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc, setDoc, getDoc, getDocs, updateDoc, addDoc, deleteDoc, collection, query, where,
  arrayUnion, arrayRemove, increment, writeBatch, deleteField,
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
  await setDoc(doc(db, "gonderiler/oldpost"), { username: "alice", imageUrl: "x", likesCount: 0, likedBy: [] });
});

console.log("users");
await ok("alice registers", () => setDoc(doc(A, "kullanicilar/alice"), { displayName: "alice", following: [], followers: [], closeFriends: [], blocked: [], isPremium: false }));
await ok("bob registers", () => setDoc(doc(B, "kullanicilar/bob"), { displayName: "bob", following: [], followers: [], closeFriends: [], blocked: [], isPremium: false }));
await ok("carol registers", () => setDoc(doc(C, "kullanicilar/carol"), { displayName: "carol", following: [], followers: [], closeFriends: [], blocked: [], isPremium: false }));
await no("register as premium", () => setDoc(doc(env.authenticatedContext("eve").firestore(), "kullanicilar/eve"), { displayName: "eve", isPremium: true }));
await no("register someone else's profile", () => setDoc(doc(A, "kullanicilar/zed"), { displayName: "zed" }));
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
await ok("bob unlikes", () => updateDoc(doc(B, "gonderiler", pid), { likedBy: arrayRemove("bob"), likesCount: increment(-1) }));
await no("bob adds 100 likes", () => updateDoc(doc(B, "gonderiler", pid), { likesCount: increment(100) }));
await no("bob edits caption", () => updateDoc(doc(B, "gonderiler", pid), { caption: "x" }));
await ok("owner archives", () => updateDoc(doc(A, "gonderiler", pid), { isArchived: true }));
await ok("owner edits legacy post (by username)", () => updateDoc(doc(A, "gonderiler/oldpost"), { isArchived: true }));
await no("bob deletes alice's post", () => deleteDoc(doc(B, "gonderiler", pid)));
await ok("bob comments", () => addDoc(collection(B, `gonderiler/${pid}/yorumlar`), { uid: "bob", username: "bob", text: "nice", createdAt: new Date(), likesCount: 0, likedBy: [] }));
await no("comment as someone else", () => addDoc(collection(B, `gonderiler/${pid}/yorumlar`), { uid: "carol", username: "carol", text: "x" }));
await ok("read comments", () => getDocs(collection(C, `gonderiler/${pid}/yorumlar`)));
await ok("story", () => addDoc(collection(A, "hikayeler"), { uid: "alice", username: "alice", imageUrl: "u", isCloseFriends: false, createdAt: new Date() }));
await no("story as someone else", () => addDoc(collection(A, "hikayeler"), { uid: "bob", imageUrl: "u" }));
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
await no("send message as other user", () => addDoc(collection(B, `eslesmeler/${chat}/mesajlar`), { senderId: "alice", text: "x" }));
await no("carol posts into their chat", () => addDoc(collection(C, `eslesmeler/${chat}/mesajlar`), { senderId: "carol", text: "x" }));
await no("carol reads their messages", () => getDocs(collection(C, `eslesmeler/${chat}/mesajlar`)));
await ok("plain DM (not a match)", () => addDoc(collection(C, "eslesmeler"), { users: ["carol", "alice"], userNames: ["carol", "alice"], isMatch: false, updatedAt: new Date() }));
await no("DM between two other people", () => addDoc(collection(C, "eslesmeler"), { users: ["alice", "bob"], isMatch: false }));

console.log("notifications");
await ok("notify bob", () => addDoc(collection(A, "bildirimler"), { to: "bob", from: "alice", text: "gönderini beğendi.", createdAt: new Date() }));
await no("spoof sender name", () => addDoc(collection(A, "bildirimler"), { to: "bob", from: "carol", text: "x" }));
await ok("bob reads own notifications", () => getDocs(query(collection(B, "bildirimler"), where("to", "==", "bob"))));
await no("alice reads bob's notifications", () => getDocs(query(collection(A, "bildirimler"), where("to", "==", "bob"))));

console.log("blocking & reports");
await ok("bob blocks alice (batch)", async () => {
  const b = writeBatch(B);
  b.update(doc(B, "kullanicilar/bob"), { blocked: arrayUnion("alice"), following: arrayRemove("alice"), followers: arrayRemove("alice"), closeFriends: arrayRemove("alice") });
  b.update(doc(B, "kullanicilar/alice"), { followers: arrayRemove("bob"), following: arrayRemove("bob") });
  await b.commit();
});
await no("alice messages bob after block", () => addDoc(collection(A, `eslesmeler/${chat}/mesajlar`), { senderId: "alice", text: "?", timestamp: new Date() }));
await no("alice re-follows bob after block", () => updateDoc(doc(A, "kullanicilar/bob"), { followers: arrayUnion("alice") }));
await no("alice opens new DM with bob", () => addDoc(collection(A, "eslesmeler"), { users: ["alice", "bob"], isMatch: false }));
await ok("bob unblocks", () => updateDoc(doc(B, "kullanicilar/bob"), { blocked: arrayRemove("alice") }));
await ok("alice can message again", () => addDoc(collection(A, `eslesmeler/${chat}/mesajlar`), { senderId: "alice", text: "tekrar", timestamp: new Date() }));
await ok("report", () => addDoc(collection(A, "sikayetler"), { reporterId: "alice", targetId: "carol", postId: null, reason: "Spam", details: "", status: "open", createdAt: new Date() }));
await no("report as someone else", () => addDoc(collection(A, "sikayetler"), { reporterId: "bob", targetId: "carol", reason: "Spam", status: "open" }));
await no("user reads reports", () => getDocs(collection(A, "sikayetler")));
await ok("admin reads reports", () => getDocs(collection(ADM, "sikayetler")));

console.log(`\n${pass} passed, ${fail} failed`);
await env.cleanup();
process.exit(fail ? 1 : 0);

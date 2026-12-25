// Runs functions/push.js against the Firestore emulator with a fake messaging service.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { sendPush } from "../functions/push.js";

const require = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
initializeApp({ projectId: "swinder-push-test" });
const db = getFirestore();

let sent = [];
const messaging = {
  async sendEachForMulticast(m) {
    sent.push(m);
    const responses = m.tokens.map((t) => (t.startsWith("dead") ? { success: false, error: { code: "messaging/registration-token-not-registered" } }
      : t.startsWith("busy") ? { success: false, error: { code: "messaging/internal-error" } } : { success: true }));
    return { responses, successCount: responses.filter((r) => r.success).length };
  },
};
const devices = async (uid) => (await db.collection(`bildirimTokenlari/${uid}/cihazlar`).get()).docs.map((d) => d.id).sort();
const push = (n) => { sent = []; return sendPush({ db, messaging }, "n1", n); };

await db.doc("kullanicilar/bob").set({ displayName: "bob", blocked: ["mallory"] });
await db.doc("kullanicilar/carol").set({ displayName: "carol" });
for (const t of ["dead1", "good1", "busy1"]) await db.doc(`bildirimTokenlari/bob/cihazlar/${t}`).set({ createdAt: new Date() });

const n = { to: "bob", toUid: "bob", from: "alice", fromUid: "alice", text: "selam", link: "#/messages/x" };
assert.deepEqual(await push(n), { sent: 1, removed: 1 });
assert.deepEqual(sent[0].data, { id: "n1", title: "alice", body: "selam", link: "#/messages/x" });
assert.deepEqual(await devices("bob"), ["busy1", "good1"], "only the dead device is dropped");
console.log("  ok   sends to every device and drops dead ones");

assert.deepEqual(await push({ to: "bob", from: "alice", text: "eski" }), { sent: 1, removed: 0 });
assert.equal(sent[0].data.link, "");
console.log("  ok   older notification without uid is found by name");

for (const [name, x] of [["blocked sender", { ...n, fromUid: "mallory" }], ["no devices", { ...n, to: "carol", toUid: "carol" }], ["unknown user", { ...n, toUid: "nobody" }]]) {
  assert.deepEqual(await push(x), { sent: 0, removed: 0 }); assert.equal(sent.length, 0);
  console.log("  ok   nothing sent:", name);
}
process.exit(0);

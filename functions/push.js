// Turns one `bildirimler` document into push messages for the recipient's devices.
// Kept apart from index.js so tests can run it with a fake messaging service.

const DEAD = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);

async function recipient(db, n) {
  if (n.toUid) {
    const d = await db.doc(`kullanicilar/${n.toUid}`).get();
    return d.exists ? d : null;
  }
  // Notifications from older versions only carry the username.
  const q = await db.collection("kullanicilar").where("displayName", "==", n.to || "").limit(1).get();
  return q.docs[0] || null;
}

export async function sendPush({ db, messaging }, id, n) {
  const user = await recipient(db, n);
  if (!user) return { sent: 0, removed: 0 };
  if (n.fromUid && (user.get("blocked") || []).includes(n.fromUid)) return { sent: 0, removed: 0 };

  const devices = (await db.collection(`bildirimTokenlari/${user.id}/cihazlar`).get()).docs;
  if (!devices.length) return { sent: 0, removed: 0 };

  // Data only: sw.js decides whether and how to show it.
  const res = await messaging.sendEachForMulticast({
    tokens: devices.slice(0, 500).map((d) => d.id),
    data: { id, title: n.from || "Swinder", body: n.text || "", link: n.link || "" },
    webpush: { headers: { Urgency: "high", TTL: "86400" } },
  });
  const dead = devices.filter((_, i) => DEAD.has(res.responses[i]?.error?.code));
  await Promise.all(dead.map((d) => d.ref.delete()));
  return { sent: res.successCount, removed: dead.length };
}

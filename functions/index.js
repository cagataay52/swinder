import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { logger } from "firebase-functions";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { sendPush } from "./push.js";

initializeApp();

// Every like, match, message... writes a `bildirimler` document; this forwards it to the phone.
// maxInstances caps what a flood of notifications could cost.
export const bildirimGonder = onDocumentCreated({ document: "bildirimler/{id}", maxInstances: 5 }, async (event) => {
  if (!event.data) return;
  const res = await sendPush({ db: getFirestore(), messaging: getMessaging() }, event.params.id, event.data.data());
  logger.info("push", res);
});

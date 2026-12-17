import { riyadhTime, sendWhatsApp, summary } from "./shared.mjs";

// حارس السرعة: one trial alert, started by hand, to prove the WhatsApp settings of this repository deliver.
// It opens no page and measures nothing

const sent = await sendWhatsApp(`تجربة تنبيه حارس السرعة (${riyadhTime()})\nهذه رسالة تجربة فقط، لا يوجد بطء في الموقع`);
summary([sent ? "رسالة التجربة قبلها الواتساب" : "رسالة التجربة لم ترسل"]);
if (!sent) process.exit(1);

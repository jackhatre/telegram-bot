// بوت تيليجرام: مساعد جاك. Vercel Function + Gemini + Supabase للذاكرة القصيرة.
// الأسرار (BOT_TOKEN, GEMINI_API_KEY, SUPABASE_URL, SUPABASE_KEY) في إعدادات Vercel، مش هنا.

const MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-2.5-flash"];
const SYSTEM =
  "You are a helpful AI assistant on Telegram. Reply in Egyptian Arabic unless the user writes in English. Keep replies short, friendly and helpful.";
const MAX_TURNS = 10;
const env = process.env;

async function sha(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json().catch(() => ({}));
}

async function sb(method, path, body, prefer) {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) return null;
  try {
    const r = await fetch(env.SUPABASE_URL + "/rest/v1/" + path, {
      method,
      headers: {
        apikey: env.SUPABASE_KEY,
        Authorization: "Bearer " + env.SUPABASE_KEY,
        "Content-Type": "application/json",
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(4000),
    });
    const t = await r.text();
    return t ? JSON.parse(t) : [];
  } catch (_e) {
    return null;
  }
}

async function loadHistory(chatId) {
  const rows = await sb("GET", `tg_chats?select=history&chat_id=eq.${chatId}`);
  return (rows && rows[0] && rows[0].history) || [];
}

async function saveHistory(chatId, history) {
  await sb(
    "POST",
    "tg_chats",
    [{ chat_id: chatId, history: history.slice(-MAX_TURNS), updated_at: new Date().toISOString() }],
    "resolution=merge-duplicates"
  );
}

async function askGemini(history) {
  let lastErr = "";
  for (const model of MODELS) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM }] },
            contents: history.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
          }),
          signal: AbortSignal.timeout(12000),
        }
      );
      if (r.ok) {
        const j = await r.json();
        const text = j?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
        if (text) return { text };
      } else {
        lastErr = String(r.status);
      }
    } catch (_e) {
      lastErr = "timeout";
    }
  }
  return { error: lastErr };
}

async function handle(update) {
  const msg = update.message;
  if (!msg) return;
  const chatId = msg.chat.id;
  const text = msg.text;
  if (!text) {
    await tg("sendMessage", { chat_id: chatId, text: "أنا بفهم الرسايل المكتوبة بس دلوقتي 🙏" });
    return;
  }
  if (text.startsWith("/start")) {
    await tg("sendMessage", {
      chat_id: chatId,
      text: "أهلاً بيك! أنا مساعد جاك 🤖 اسألني أي حاجة وهرد عليك بالمصري.\n\nالرسايل بتتعالج بواسطة Gemini من جوجل.\nلو عايز تبدأ من جديد ابعت /reset",
    });
    return;
  }
  if (text.startsWith("/reset")) {
    await sb("DELETE", `tg_chats?chat_id=eq.${chatId}`);
    await tg("sendMessage", { chat_id: chatId, text: "تمام، بدأنا من جديد ✅" });
    return;
  }
  await tg("sendChatAction", { chat_id: chatId, action: "typing" });
  const history = await loadHistory(chatId);
  history.push({ role: "user", text: text.slice(0, 4000) });
  const res = await askGemini(history.slice(-MAX_TURNS));
  let reply;
  if (res.text) {
    reply = res.text;
    history.push({ role: "model", text: reply });
    await saveHistory(chatId, history);
  } else if (res.error === "429") {
    reply = "المساعد وصل للحد المجاني بتاع النهارده من جوجل 🙏 جرب تاني بعد شوية أو بكرة.";
  } else {
    reply = "السيرفر مشغول شوية دلوقتي 🙏 جرب تاني بعد دقيقة.";
  }
  await tg("sendMessage", { chat_id: chatId, text: reply.slice(0, 4000) });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (!env.BOT_TOKEN || !env.GEMINI_API_KEY) return new Response("not configured", { status: 503 });
    const secret = await sha("hook:" + env.BOT_TOKEN);

    if (request.method === "GET" && url.searchParams.has("setup")) {
      const r = await tg("setWebhook", {
        url: "https://" + url.host + "/api/bot",
        secret_token: secret,
        allowed_updates: ["message"],
      });
      return new Response(JSON.stringify({ ok: r.ok, description: r.description }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret)
        return new Response("forbidden", { status: 403 });
      try {
        await handle(await request.json());
      } catch (_e) {}
      return new Response("ok");
    }
    return new Response("Jack assistant bot is running.");
  },
};

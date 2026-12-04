// بوت تيليجرام: مساعد جاك. Deno Deploy + Gemini.
// الأسرار (BOT_TOKEN, GEMINI_API_KEY) بتتحط في إعدادات Deno Deploy، مش هنا.

const kv = await Deno.openKv();
const env = {
  BOT_TOKEN: Deno.env.get("BOT_TOKEN"),
  GEMINI_API_KEY: Deno.env.get("GEMINI_API_KEY"),
};

const MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-2.5-flash"];
const SYSTEM =
  "You are a helpful AI assistant on Telegram. Reply in Egyptian Arabic unless the user writes in English. Keep replies short, friendly and helpful.";
const MAX_TURNS = 10;

async function sha(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b: number) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

async function tg(env: any, method: string, body: unknown) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json().catch(() => ({}));
}

async function askGemini(env: any, history: any[]): Promise<{text?: string; error?: string}> {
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
            contents: history.map((m: any) => ({ role: m.role, parts: [{ text: m.text }] })),
          }),
          signal: AbortSignal.timeout(12000),
        }
      );
      if (r.ok) {
        const j: any = await r.json();
        const text = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("") || "";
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

async function loadHistory(chatId: number): Promise<any[]> {
  try {
    const r = await kv.get(["h", chatId]);
    return (r.value as any[]) || [];
  } catch (_e) {
    return [];
  }
}

async function saveHistory(chatId: number, history: any[]) {
  try {
    await kv.set(["h", chatId], history.slice(-MAX_TURNS), { expireIn: 7 * 24 * 3600 * 1000 });
  } catch (_e) {}
}

async function handle(env: any, update: any) {
  const msg = update.message;
  if (!msg) return;
  const chatId = msg.chat.id;
  const text = msg.text;
  if (!text) {
    await tg(env, "sendMessage", { chat_id: chatId, text: "أنا بفهم الرسايل المكتوبة بس دلوقتي 🙏" });
    return;
  }
  if (text.startsWith("/start")) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: "أهلاً بيك! أنا مساعد جاك 🤖 اسألني أي حاجة وهرد عليك بالمصري.\n\nالرسايل بتتعالج بواسطة Gemini من جوجل.\nلو عايز تبدأ من جديد ابعت /reset",
    });
    return;
  }
  if (text.startsWith("/reset")) {
    try { await kv.delete(["h", chatId]); } catch (_e) {}
    await tg(env, "sendMessage", { chat_id: chatId, text: "تمام، بدأنا من جديد ✅" });
    return;
  }
  await tg(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  const history = await loadHistory(chatId);
  history.push({ role: "user", text: text.slice(0, 4000) });
  const res = await askGemini(env, history.slice(-MAX_TURNS));
  let reply: string;
  if (res.text) {
    reply = res.text;
    history.push({ role: "model", text: reply });
    await saveHistory(chatId, history);
  } else if (res.error === "429") {
    reply = "المساعد وصل للحد المجاني بتاع النهارده من جوجل 🙏 جرب تاني بعد شوية أو بكرة.";
  } else {
    reply = "السيرفر مشغول شوية دلوقتي 🙏 جرب تاني بعد دقيقة.";
  }
  await tg(env, "sendMessage", { chat_id: chatId, text: reply.slice(0, 4000) });
}

Deno.serve(async (request: Request) => {
  const url = new URL(request.url);
  if (!env.BOT_TOKEN || !env.GEMINI_API_KEY) return new Response("not configured", { status: 503 });
  const secret = await sha("hook:" + env.BOT_TOKEN);

  if (url.pathname === "/setup") {
    const r: any = await tg(env, "setWebhook", {
      url: "https://" + url.host + "/hook",
      secret_token: secret,
      allowed_updates: ["message"],
    });
    return new Response(JSON.stringify({ ok: r.ok, description: r.description }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  if (url.pathname === "/hook" && request.method === "POST") {
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret)
      return new Response("forbidden", { status: 403 });
    const update = await request.json();
    handle(env, update).catch((e) => console.log("handle error", String(e)));
    return new Response("ok");
  }
  return new Response("Jack assistant bot is running.");
});

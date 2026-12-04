// بيسجّل الويبهوك بتاع تيليجرام: افتح /.netlify/functions/setup مرة واحدة بعد النشر.
const env = process.env;

async function sha(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

export default async (request) => {
  if (!env.BOT_TOKEN) return new Response("not configured", { status: 503 });
  const host = new URL(request.url).host;
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/setWebhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: "https://" + host + "/.netlify/functions/bot-background",
      secret_token: await sha("hook:" + env.BOT_TOKEN),
      allowed_updates: ["message"],
    }),
  });
  const j = await r.json().catch(() => ({}));
  return new Response(JSON.stringify({ ok: j.ok, description: j.description }), {
    headers: { "Content-Type": "application/json" },
  });
};


import {
  generateProfile,
  parseProfileServiceResponse
} from "@udid-tools/core";

async function sendTelegram(env, method, data) {
  const response = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }
  );

  return response.json();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("MOVIX is running");
    }

    if (url.pathname === "/health") {
      return Response.json({
        status: "online",
        bot: "MOVIX",
        token: Boolean(env.TELEGRAM_BOT_TOKEN),
        admin: Boolean(env.ADMIN_CHAT_ID),
        kv: Boolean(env.UDID_KV)
      });
    }

    // Тест генерации профиля
    if (url.pathname === "/test-library") {
      try {
        const generated = await generateProfile({
          profile: {
            kind: "profile-service",
            identifier: "com.movix.profile-service",
            displayName: "MOVIX Device Identification",
            organization: "MOVIX",
            service: {
              responseUrl:
                "https://movix-github.movsbestl.workers.dev/profile-response",
              deviceAttributes: ["UDID"]
            }
          }
        });

        if (!generated.ok) {
          return Response.json({
            ok: false,
            error: generated.error.code
          });
        }

        return Response.json({
          ok: true,
          contentType: generated.value.contentType,
          dataLength: generated.value.data.length
        });
      } catch (error) {
        return Response.json({
          ok: false,
          error: "GENERATION_FAILED"
        }, { status: 500 });
      }
    }

    // Telegram webhook
    if (url.pathname === "/telegram" && request.method === "POST") {
      const secret = request.headers.get(
        "X-Telegram-Bot-Api-Secret-Token"
      );

      if (!env.WEBHOOK_SECRET || secret !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }

      try {
        const update = await request.json();
        const message = update.message;
        const chatId = message?.chat?.id;
        const text = (message?.text || "").trim();

        if (!chatId || !message) {
          return Response.json({ ok: true });
        }

        if (text === "/start") {
          await sendTelegram(env, "sendMessage", {
            chat_id: chatId,
            text:
              "Добро пожаловать в MOVIX!\n\n" +
              "Отправьте сюда UDID вашего iPhone, полученный самостоятельно.\n\n" +
              "После проверки мы передадим его администратору.\n\n" +
              "Отправляя UDID, вы соглашаетесь на его передачу администратору MOVIX."
          });

          return Response.json({ ok: true });
        }

        if (text === "/help") {
          await sendTelegram(env, "sendMessage", {
            chat_id: chatId,
            text:
              "Отправьте UDID iPhone одним сообщением. Обычно это 40 шестнадцатеричных символов."
          });

          return Response.json({ ok: true });
        }

        // Проверка формата UDID
        if (!/^[0-9a-fA-F]{40}$/.test(text)) {
          await sendTelegram(env, "sendMessage", {
            chat_id: chatId,
            text:
              "Не удалось распознать UDID. Отправьте корректный UDID из 40 символов."
          });

          return Response.json({ ok: true });
        }

        const result = await sendTelegram(env, "sendMessage", {
          chat_id: env.ADMIN_CHAT_ID,
          text:
            "Новый UDID для MOVIX\n\n" +
            "UDID: " + text.toUpperCase() + "\n" +
            "Telegram ID клиента: " + chatId
        });

        if (!result.ok) {
          throw new Error("Admin notification failed");
        }

        await sendTelegram(env, "sendMessage", {
          chat_id: chatId,
          text: "UDID принят и передан администратору MOVIX."
        });

        return Response.json({ ok: true });
      } catch {
        return Response.json({ ok: false });
      }
    }

    return new Response("Not Found", { status: 404 });
  }
};

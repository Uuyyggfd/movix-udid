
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
        admin: Boolean(env.ADMIN_CHAT_ID)
      });
    }

    if (url.pathname === "/telegram" && request.method === "POST") {
      const secret = request.headers.get(
        "X-Telegram-Bot-Api-Secret-Token"
      );

      if (!env.WEBHOOK_SECRET || secret !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }

      if (!env.TELEGRAM_BOT_TOKEN) {
        return new Response("Bot token missing", { status: 500 });
      }

      try {
        const update = await request.json();
        const message = update.message;
        const chatId = message?.chat?.id;
        const text = message?.text || "";

        if (chatId && text === "/start") {
          await sendTelegram(env, "sendMessage", {
            chat_id: chatId,
            text:
              "Добро пожаловать в MOVIX!\n\n" +
              "Мы готовим безопасную систему получения UDID для iPhone.\n\n" +
              "Пока сервис находится в разработке. " +
              "Не устанавливайте тестовые профили."
          });
        } else if (chatId && text === "/help") {
          await sendTelegram(env, "sendMessage", {
            chat_id: chatId,
            text: "MOVIX — помощь по работе сервиса UDID. Скоро здесь появится инструкция."
          });
        }

        return Response.json({ ok: true });
      } catch {
        return Response.json({ ok: false }, { status: 200 });
      }
    }

    return new Response("Not Found", { status: 404 });
  }
};

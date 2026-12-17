
import {
  generateProfile,
  parseProfileServiceResponse
} from "@udid-tools/core";

const BOT_NAME = "MOVIX";
const CHALLENGE_TTL = 900;
const BROADCAST_TTL = 600;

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

function isAdmin(chatId, env) {
  return String(chatId) === String(env.ADMIN_CHAT_ID);
}

async function registerUser(env, chat) {
  if (!chat || chat.type !== "private") return;
  if (isAdmin(chat.id, env)) return;

  await env.UDID_KV.put(
    `user:${chat.id}`,
    JSON.stringify({
      chatId: String(chat.id),
      username: chat.username || null,
      firstName: chat.first_name || null,
      registeredAt: Date.now()
    })
  );
}

async function getAllUsers(env) {
  const users = [];
  let cursor;

  do {
    const result = await env.UDID_KV.list({
      prefix: "user:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });

    for (const key of result.keys) {
      const chatId = key.name.slice(5);
      if (chatId) users.push(chatId);
    }

    cursor = result.list_complete ? undefined : result.cursor;
  } while (cursor);

  return users;
}

async function createProfileLink(request, env, chat) {
  const challenge = crypto.randomUUID();

  await env.UDID_KV.put(
    `challenge:${challenge}`,
    JSON.stringify({
      chatId: String(chat.id),
      username: chat.username || null,
      firstName: chat.first_name || null,
      createdAt: Date.now()
    }),
    { expirationTtl: CHALLENGE_TTL }
  );

  const url = new URL("/profile", request.url);
  url.searchParams.set("c", challenge);

  await sendTelegram(env, "sendMessage", {
    chat_id: chat.id,
    text:
      "Для получения UDID открой ссылку на iPhone и установи временный профиль MOVIX.\n\n" +
      "После установки твой UDID будет отправлен тебе и администратору.",
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: "Установить профиль",
            url: url.toString()
          }
        ]
      ]
    }
  });
}

async function startBroadcast(env, chatId) {
  await env.UDID_KV.put(
    `broadcast:${chatId}`,
    JSON.stringify({ startedAt: Date.now() }),
    { expirationTtl: BROADCAST_TTL }
  );

  await sendTelegram(env, "sendMessage", {
    chat_id: chatId,
    text:
      "Режим рассылки включён.\n\n" +
      "Отправь мне текст или фотографию с подписью — я разошлю её всем зарегистрированным пользователям.\n\n" +
      "Для отмены отправь /cancel."
  });
}

async function cancelBroadcast(env, chatId) {
  await env.UDID_KV.delete(`broadcast:${chatId}`);

  await sendTelegram(env, "sendMessage", {
    chat_id: chatId,
    text: "Рассылка отменена."
  });
}

async function showStats(env, chatId) {
  const users = await getAllUsers(env);

  await sendTelegram(env, "sendMessage", {
    chat_id: chatId,
    text:
      "Статистика MOVIX\n\n" +
      "Зарегистрированных пользователей: " + users.length
  });
}

async function sendBroadcast(env, message, adminChatId) {
  const users = await getAllUsers(env);

  let sent = 0;
  let failed = 0;

  for (const userId of users) {
    try {
      const result = await sendTelegram(env, "copyMessage", {
        chat_id: userId,
        from_chat_id: adminChatId,
        message_id: message.message_id
      });

      if (result.ok) {
        sent++;
      } else {
        failed++;
      }
    } catch (error) {
      failed++;
      console.error("Broadcast delivery error:", error);
    }
  }

  await sendTelegram(env, "sendMessage", {
    chat_id: adminChatId,
    text:
      "Рассылка завершена.\n\n" +
      "Всего пользователей: " + users.length + "\n" +
      "Успешно отправлено: " + sent + "\n" +
      "Не удалось отправить: " + failed
  });
}

async function handleTelegram(request, env) {
  const update = await request.json();

  if (update.callback_query) {
    const callback = update.callback_query;
    const chat = callback.message.chat;

    await registerUser(env, chat);

    await sendTelegram(env, "answerCallbackQuery", {
      callback_query_id: callback.id
    });

    if (callback.data === "get_udid") {
      await createProfileLink(request, env, chat);
    }

    return Response.json({ ok: true });
  }

  if (!update.message) {
    return Response.json({ ok: true });
  }

  const message = update.message;
  const chat = message.chat;
  const chatId = chat.id;
  const text = message.text || "";

  await registerUser(env, chat);

  if (isAdmin(chatId, env)) {
    if (text === "/broadcast") {
      await startBroadcast(env, chatId);
      return Response.json({ ok: true });
    }

    if (text === "/cancel") {
      await cancelBroadcast(env, chatId);
      return Response.json({ ok: true });
    }

    if (text === "/stats") {
      await showStats(env, chatId);
      return Response.json({ ok: true });
    }

    const broadcastState = await env.UDID_KV.get(
      `broadcast:${chatId}`
    );

    if (broadcastState) {
      const hasText = Boolean(message.text);
      const hasPhoto = Array.isArray(message.photo) &&
        message.photo.length > 0;

      if (!hasText && !hasPhoto) {
        await sendTelegram(env, "sendMessage", {
          chat_id: chatId,
          text:
            "Поддерживаются текстовые сообщения и фотографии с подписью.\n\n" +
            "Отправь текст или фотографию либо используй /cancel."
        });

        return Response.json({ ok: true });
      }

      await env.UDID_KV.delete(`broadcast:${chatId}`);

      await sendBroadcast(env, message, chatId);

      return Response.json({ ok: true });
    }
  }

  if (text === "/start" || text.startsWith("/start@")) {
    await sendTelegram(env, "sendMessage", {
      chat_id: chatId,
      text:
        "Добро пожаловать в MOVIX!\n\n" +
        "Сервис поможет получить UDID вашего iPhone.",
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "Получить UDID",
              callback_data: "get_udid"
            }
          ]
        ]
      }
    });

    return Response.json({ ok: true });
  }

  if (text === "Получить UDID") {
    await createProfileLink(request, env, chat);
    return Response.json({ ok: true });
  }

  return Response.json({ ok: true });
}

async function handleProfile(request, env) {
  const url = new URL(request.url);
  const challenge = url.searchParams.get("c");

  if (!challenge) {
    return new Response("Не указан код запроса", { status: 400 });
  }

  const saved = await env.UDID_KV.get(`challenge:${challenge}`);

  if (!saved) {
    return new Response(
      "Ссылка недействительна или срок её действия истёк.",
      { status: 410 }
    );
  }

  const profileResult = await generateProfile({
    profile: {
      kind: "profile-service",
      identifier: "com.movix.udid.profile-service",
      displayName: "MOVIX UDID",
      organization: "MOVIX",
      service: {
        responseUrl:
          `${url.origin}/profile-response?c=${encodeURIComponent(challenge)}`,
        deviceAttributes: ["UDID"],
        challenge: {
          type: "string",
          value: challenge
        }
      }
    }
  });

  if (!profileResult.ok) {
    return new Response("Не удалось создать профиль.", {
      status: 500
    });
  }

  return new Response(profileResult.value.data, {
    headers: {
      "Content-Type": profileResult.value.contentType,
      "Content-Disposition": 'attachment; filename="MOVIX.mobileconfig"',
      "Cache-Control": "no-store"
    }
  });
}

function createFinalProfile() {
  const profileUUID = crypto.randomUUID();

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array/>
  <key>PayloadDescription</key>
  <string>Завершение запроса MOVIX UDID</string>
  <key>PayloadDisplayName</key>
  <string>MOVIX</string>
  <key>PayloadIdentifier</key>
  <string>com.movix.udid.result</string>
  <key>PayloadOrganization</key>
  <string>MOVIX</string>
  <key>PayloadUUID</key>
  <string>${profileUUID}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
  <key>PayloadType</key>
  <string>Configuration</string>
</dict>
</plist>`;
}

async function handleProfileResponse(request, env) {
  const url = new URL(request.url);
  const challenge = url.searchParams.get("c");

  if (!challenge) {
    return new Response("Запрос не найден", { status: 400 });
  }

  const key = `challenge:${challenge}`;
  const saved = await env.UDID_KV.get(key);

  if (!saved) {
    return new Response("Срок действия запроса истёк.", {
      status: 410
    });
  }

  const data = JSON.parse(saved);

  if (!data.udid) {
    const responseBody = await request.arrayBuffer();

    const parsed = await parseProfileServiceResponse(responseBody, {
      expectedChallenge: {
        type: "string",
        value: challenge
      },
      requiredAttributes: ["UDID"]
    });

    if (!parsed.ok) {
      return new Response("Не удалось проверить ответ iPhone.", {
        status: 400
      });
    }

    const udid = parsed.value.attributes.udid;

    if (!udid) {
      return new Response("UDID не найден.", { status: 400 });
    }

    data.udid = udid;

    await env.UDID_KV.put(
      key,
      JSON.stringify(data),
      { expirationTtl: CHALLENGE_TTL }
    );

    const username = data.username
      ? "@" + data.username
      : "не указан";

    const firstName = data.firstName || "Не указано";

    const adminMessage =
      "📥 НОВЫЙ UDID MOVIX\n\n" +
      "👤 Клиент: " + firstName + "\n" +
      "Telegram: " + username + "\n" +
      "Telegram ID: " + data.chatId + "\n\n" +
      "📱 UDID клиента:\n" + udid;

    const clientMessage =
      "✅ UDID успешно получен!\n\n" +
      "📱 Твой UDID:\n" + udid + "\n\n" +
      "Сохрани его — он может понадобиться для дальнейшей настройки.";

    const adminResult = await sendTelegram(env, "sendMessage", {
      chat_id: env.ADMIN_CHAT_ID,
      text: adminMessage
    });

    const clientResult = await sendTelegram(env, "sendMessage", {
      chat_id: data.chatId,
      text: clientMessage
    });

    if (!adminResult.ok) {
      console.error("Не удалось отправить UDID администратору:", adminResult);
    }

    if (!clientResult.ok) {
      console.error("Не удалось отправить UDID клиенту:", clientResult);
    }
  }

  const finalProfile = createFinalProfile();

  return new Response(finalProfile, {
    status: 200,
    headers: {
      "Content-Type": "application/x-apple-aspen-config",
      "Cache-Control": "no-store"
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (url.pathname === "/health") {
        return Response.json({
          status: "online",
          bot: BOT_NAME,
          token: Boolean(env.TELEGRAM_BOT_TOKEN),
          admin: Boolean(env.ADMIN_CHAT_ID),
          kv: Boolean(env.UDID_KV)
        });
      }

      if (url.pathname === "/telegram" && request.method === "POST") {
        return await handleTelegram(request, env);
      }

      if (url.pathname === "/profile" && request.method === "GET") {
        return await handleProfile(request, env);
      }

      if (
        url.pathname === "/profile-response" &&
        request.method === "POST"
      ) {
        return await handleProfileResponse(request, env);
      }

      return new Response("Not Found", { status: 404 });
    } catch (error) {
      console.error("MOVIX error:", error);

      return new Response("Внутренняя ошибка MOVIX.", {
        status: 500
      });
    }
  }
};

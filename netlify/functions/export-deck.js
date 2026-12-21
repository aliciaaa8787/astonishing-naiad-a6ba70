// netlify/functions/export-deck.js
export async function handler(event) {
  // 只允許 POST
  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Method Not Allowed" }),
    };
  }

  let bodyData;
  try {
    bodyData = JSON.parse(event.body || "{}");
  } catch {
    return {
      statusCode: 400,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "請求格式錯誤，請傳送 JSON" }),
    };
  }

  // 前端傳進來的格式：{ deck: [{ cardId: "19363", cardName: "超級袋獸ex", count: 4 }, ...] }
  const deck = Array.isArray(bodyData.deck) ? bodyData.deck : [];
  if (deck.length === 0) {
    return {
      statusCode: 400,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "牌組是空的，無法產生代碼" }),
    };
  }

  const total = deck.reduce((sum, item) => sum + (parseInt(item.count, 10) || 0), 0);
  if (total !== 60) {
    return {
      statusCode: 400,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: `牌組總張數必須為 60 張（目前為 ${total} 張）` }),
    };
  }

  // 組成 form-urlencoded 格式：deckData[0][cardId]=...
  const params = new URLSearchParams();
  deck.forEach((item, idx) => {
    params.append(`deckData[${idx}][cardId]`, String(item.cardId));
    params.append(`deckData[${idx}][cardName]`, String(item.cardName || ""));
    params.append(`deckData[${idx}][count]`, String(item.count));
  });

  const commonHeaders = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    "Origin": "https://asia.pokemon-card.com",
    "Referer": "https://asia.pokemon-card.com/tw/deck-build/",
    "X-Requested-With": "XMLHttpRequest",
  };

  try {
    // 步驟 1：送出牌組到 beforecheck/ 產生官方代碼
    const checkRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/beforecheck/", {
      method: "POST",
      headers: commonHeaders,
      body: params.toString(),
    });

    const checkText = await checkRes.text();
    const cookies = checkRes.headers.get("set-cookie") || "";

    // 嘗試從回應文字（JSON 或 HTML）中找出官方代碼格式 XXXXXX-XXXXXX-XXXXXX
    let deckCode = null;
    try {
      const checkJson = JSON.parse(checkText);
      if (checkJson.deckCode) deckCode = checkJson.deckCode;
      else if (checkJson.code) deckCode = checkJson.code;
      else if (checkJson.data?.deckCode) deckCode = checkJson.data.deckCode;
    } catch {
      // 不是純 JSON 就用正則找
    }

    if (!deckCode) {
      const match = checkText.match(/([A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6})/);
      if (match) deckCode = match[1];
    }

    if (!deckCode) {
      return {
        statusCode: 422,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          error: "官網 beforecheck 沒有回傳牌組代碼（可能需要額外欄位或 Cookie）",
          status: checkRes.status,
          preview: checkText.slice(0, 500),
        }),
      };
    }

    // 步驟 2：通知官網產生牌組預覽圖 deck-image/
    let thumbUrl = `https://asia.pokemon-card.com/tw/deck-img/${deckCode}.png`;
    try {
      const imgParams = new URLSearchParams();
      imgParams.append("deckCode", deckCode);

      const imgHeaders = { ...commonHeaders };
      if (cookies) imgHeaders["Cookie"] = cookies;

      const imgRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/deck-image/", {
        method: "POST",
        headers: imgHeaders,
        body: imgParams.toString(),
      });

      const imgText = await imgRes.text();
      const imgJson = JSON.parse(imgText);
      if (imgJson?.success?.thumbUrl) {
        thumbUrl = imgJson.success.thumbUrl;
      }
    } catch {
      // 產生圖片失敗不影響代碼回傳，維持預設縮圖網址
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deckCode,
        thumbUrl,
        recipeUrl: `https://asia.pokemon-card.com/tw/deck-build/recipe/${deckCode}/`,
      }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: `伺服器錯誤：${err.message}` }),
    };
  }
}

// netlify/functions/export-deck.js
export async function handler(event) {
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

  const baseHeaders = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    "Origin": "https://asia.pokemon-card.com",
    "Referer": "https://asia.pokemon-card.com/tw/deck-build/",
  };

  try {
    // 步驟 1：先呼叫 beforecheck/ 驗證並取得 Cookie
    const checkRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/beforecheck/", {
      method: "POST",
      headers: {
        ...baseHeaders,
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: params.toString(),
    });

    const checkCookies = checkRes.headers.get("set-cookie") || "";
    const checkText = await checkRes.text();

    // 步驟 2：呼叫 register/ 真正註冊牌組並抓取 302 導向網址中的 deckCode
    const regHeaders = {
      ...baseHeaders,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    };
    if (checkCookies) regHeaders["Cookie"] = checkCookies;

    const regRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/register/", {
      method: "POST",
      headers: regHeaders,
      body: params.toString(),
      redirect: "manual", // 攔截 302 重新導向，直接從 Location 拿 deckCode
    });

    const location = regRes.headers.get("location") || "";
    const regCookies = regRes.headers.get("set-cookie") || checkCookies;

    let deckCode = null;
    // 從 302 Location（例如 code/?deckCode=PYtRUm-ZroALx-lqLTwm）擷取代碼
    const locMatch = location.match(/([A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6})/);
    if (locMatch) deckCode = locMatch[1];

    // 萬一沒有 302，改從回應網址或內容中尋找代碼
    let regText = "";
    if (!deckCode) {
      const urlMatch = (regRes.url || "").match(/([A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6})/);
      if (urlMatch) {
        deckCode = urlMatch[1];
      } else {
        regText = await regRes.text();
        const bodyMatch = regText.match(/([A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6})/);
        if (bodyMatch) deckCode = bodyMatch[1];
      }
    }

    if (!deckCode) {
      return {
        statusCode: 422,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          error: "官網 register 沒有回傳牌組代碼（可能需要額外欄位）",
          regStatus: regRes.status,
          location,
          checkPreview: checkText.slice(0, 200),
          regPreview: regText.slice(0, 400),
        }),
      };
    }

    // 步驟 3：通知官網產生牌組預覽圖 deck-image/
    let thumbUrl = `https://asia.pokemon-card.com/tw/deck-img/${deckCode}.png`;
    try {
      const imgParams = new URLSearchParams();
      imgParams.append("deckCode", deckCode);

      const imgHeaders = {
        ...baseHeaders,
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
      };
      if (regCookies) imgHeaders["Cookie"] = regCookies;

      const imgRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/deck-image/", {
        method: "POST",
        headers: imgHeaders,
        body: imgParams.toString(),
      });

      const imgJson = await imgRes.json();
      if (imgJson?.success?.thumbUrl) {
        thumbUrl = imgJson.success.thumbUrl;
      }
    } catch {
      // 產生圖片失敗不影響代碼回傳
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

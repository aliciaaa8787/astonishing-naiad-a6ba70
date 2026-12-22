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

  const baseHeaders = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
    "Origin": "https://asia.pokemon-card.com",
    "Referer": "https://asia.pokemon-card.com/tw/deck-build/",
  };

  // 小工具：把多個 Set-Cookie 合併成單一 Cookie header
  function mergeCookies(existingCookieStr, res) {
    const map = new Map();
    if (existingCookieStr) {
      existingCookieStr.split(";").forEach((pair) => {
        const idx = pair.indexOf("=");
        if (idx > 0) map.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
      });
    }
    const rawList = typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : []);

    rawList.forEach((raw) => {
      const firstPart = raw.split(";")[0];
      const idx = firstPart.indexOf("=");
      if (idx > 0) map.set(firstPart.slice(0, idx).trim(), firstPart.slice(idx + 1).trim());
    });

    return Array.from(map.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
  }

  try {
    // 步驟 1：先 GET 官網牌組構築頁，取得 Cookie 與 CSRF token
    const pageRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/", {
      method: "GET",
      headers: {
        ...baseHeaders,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    const pageHtml = await pageRes.text();
    let cookieJar = mergeCookies("", pageRes);

    // 嘗試從 HTML 中擷取 token（支援 input[name="token"]、data-token 或 JS 變數）
    let token = "";
    const tokenPatterns = [
      /name=["']token["'][^>]*value=["']([^"']+)["']/i,
      /value=["']([^"']+)["'][^>]*name=["']token["']/i,
      /"token"\s*:\s*"([^"]+)"/i,
      /data-token=["']([^"']+)["']/i,
    ];
    for (const pattern of tokenPatterns) {
      const m = pageHtml.match(pattern);
      if (m && m[1]) {
        token = m[1];
        break;
      }
    }

    // 步驟 2：先送 beforecheck/ 驗證（維持與瀏覽器一致的流程）
    const checkParams = new URLSearchParams();
    deck.forEach((item, idx) => {
      checkParams.append(`deckData[${idx}][cardId]`, String(item.cardId));
      checkParams.append(`deckData[${idx}][cardName]`, String(item.cardName || ""));
      checkParams.append(`deckData[${idx}][count]`, String(item.count));
    });

    const checkRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/beforecheck/", {
      method: "POST",
      headers: {
        ...baseHeaders,
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        ...(cookieJar ? { Cookie: cookieJar } : {}),
      },
      body: checkParams.toString(),
    });
    cookieJar = mergeCookies(cookieJar, checkRes);
    const checkText = await checkRes.text();

    // 步驟 3：送出 register/（使用 token + JSON 字串格式的 deckData）
    const deckJsonArray = deck.map((item) => ({
      cardId: String(item.cardId),
      cardName: String(item.cardName || ""),
      count: String(item.count),
    }));

    const regParams = new URLSearchParams();
    if (token) regParams.append("token", token);
    regParams.append("deckData", JSON.stringify(deckJsonArray));

    const regRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/register/", {
      method: "POST",
      headers: {
        ...baseHeaders,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Content-Type": "application/x-www-form-urlencoded",
        ...(cookieJar ? { Cookie: cookieJar } : {}),
      },
      body: regParams.toString(),
      redirect: "manual",
    });

    cookieJar = mergeCookies(cookieJar, regRes);
    const location = regRes.headers.get("location") || "";

    let deckCode = null;
    const locMatch = location.match(/([A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6})/);
    if (locMatch) deckCode = locMatch[1];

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
          error: "官網 register 沒有回傳牌組代碼",
          foundToken: Boolean(token),
          regStatus: regRes.status,
          location,
          checkPreview: checkText.slice(0, 200),
          regPreview: regText.slice(0, 400),
        }),
      };
    }

    // 步驟 4：通知官網產生牌組預覽圖 deck-image/
    let thumbUrl = `https://asia.pokemon-card.com/tw/deck-img/${deckCode}.png`;
    try {
      const imgParams = new URLSearchParams();
      imgParams.append("deckCode", deckCode);

      const imgRes = await fetch("https://asia.pokemon-card.com/tw/deck-build/deck-image/", {
        method: "POST",
        headers: {
          ...baseHeaders,
          "Accept": "application/json, text/javascript, */*; q=0.01",
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          ...(cookieJar ? { Cookie: cookieJar } : {}),
        },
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

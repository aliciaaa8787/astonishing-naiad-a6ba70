// netlify/functions/import-deck.js
export async function handler(event) {
  const code = (event.queryStringParameters?.code || "").trim();
  if (!code) {
    return {
      statusCode: 400,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "請提供牌組代碼" }),
    };
  }

  // 台灣寶可夢官方牌組確認頁面網址
  const url = `https://asia.pokemon-card.com/tw/deck-build/recipe/${encodeURIComponent(code)}/`;

  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
      },
    });

    if (!res.ok) {
      return {
        statusCode: 404,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: `找不到此牌組代碼（官網回傳 ${res.status}）` }),
      };
    }

    const html = await res.text();

    // 1. 解析牌組名稱（抓 <title> 或 <h1>）
    let name = `牌組 ${code}`;
    const h1Match = html.match(/<h1[^>]*class="[^"]*pageHeader[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)
      || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1Match) {
      const cleaned = h1Match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (cleaned && !cleaned.includes("牌組構築")) {
        name = cleaned;
      }
    }

    // 2. 解析卡片 ID 與張數
    // 官方台灣站牌組頁面通常會有 cardId / tw000xxxxx.png 或是 /card-search/detail/20128/ 與張數
    const cards = {};

    // 方法 A：抓卡片列表區塊（常見結構：<input name="deck_pke" value="20128_4_1"> 或類似格式）
    const hiddenMatches = [...html.matchAll(/value="(\d{4,6})_(\d+)_\d+"/g)];
    if (hiddenMatches.length > 0) {
      for (const m of hiddenMatches) {
        const cardId = String(parseInt(m[1], 10)); // 去除前導零，對應 cards.json
        const count = parseInt(m[2], 10);
        if (cardId && count > 0) {
          cards[cardId] = (cards[cardId] || 0) + count;
        }
      }
    }

    // 方法 B：如果上面沒抓到，改抓 JSON / data 屬性裡成對出現的 detail/ID 與張數
    if (Object.keys(cards).length === 0) {
      const imgCountMatches = [
        ...html.matchAll(/tw(\d{8})\.png[\s\S]{0,300}?(?:class="[^"]*count[^"]*"[^>]*>|<span>)(\d+)\s*張?<\/(?:span|div|td)>/gi)
      ];
      for (const m of imgCountMatches) {
        const cardId = String(parseInt(m[1], 10));
        const count = parseInt(m[2], 10);
        if (cardId && count > 0) {
          cards[cardId] = (cards[cardId] || 0) + count;
        }
      }
    }

    // 方法 C：抓官方 HTML 常見的 id="cardID" 或 href="/tw/card-search/detail/20128/"
    if (Object.keys(cards).length === 0) {
      const detailMatches = [
        ...html.matchAll(/\/tw\/card-search\/detail\/(\d+)\/[\s\S]{0,250}?>\s*(\d+)\s*張?\s*</gi)
      ];
      for (const m of detailMatches) {
        const cardId = String(parseInt(m[1], 10));
        const count = parseInt(m[2], 10);
        if (cardId && count > 0) {
          cards[cardId] = (cards[cardId] || 0) + count;
        }
      }
    }

    const total = Object.values(cards).reduce((sum, n) => sum + n, 0);
    if (total === 0) {
      return {
        statusCode: 422,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: "有連到官網，但解析不到卡片清單（可能是官網改版或代碼格式不同）" }),
      };
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, cards, total }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: `伺服器錯誤：${err.message}` }),
    };
  }
}


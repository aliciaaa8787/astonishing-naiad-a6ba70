// netlify/functions/import-deck.js
export async function handler(event) {
  const rawCode = (event.queryStringParameters?.code || "").trim();
  const debugMode = event.queryStringParameters?.debug === "1";

  // 允許使用者不小心貼整串網址，自動擷取最後的代碼
  const codeMatch = rawCode.match(/([A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6})/);
  const code = codeMatch ? codeMatch[1] : rawCode;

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
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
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

    // 1. 解析牌組名稱
    let name = `牌組 ${code}`;
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1Match) {
      const cleaned = h1Match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (cleaned && !cleaned.includes("牌組構築")) {
        name = cleaned;
      }
    }

    const cards = {};
    const addCard = (idStr, countStr) => {
      const id = String(parseInt(idStr, 10));
      const count = parseInt(countStr, 10);
      if (id && id !== "NaN" && count > 0 && count <= 60) {
        cards[id] = (cards[id] || 0) + count;
      }
    };

    // 方法 A：日本/舊版隱藏欄位格式 value="20128_4_1"
    for (const m of html.matchAll(/value="(\d{4,6})_(\d+)_\d+"/g)) {
      addCard(m[1], m[2]);
    }

    // 方法 B：網頁內嵌 JSON（如 "cardId":20128,"count":4 或 "id":20128,"num":4）
    if (Object.keys(cards).length === 0) {
      for (const m of html.matchAll(/"(?:cardId|card_id|id)"\s*:\s*"?(\d{4,6})"?\s*,\s*[^}]{0,120}?"(?:count|num|amount|qty)"\s*:\s*"?(\d+)"?/gi)) {
        addCard(m[1], m[2]);
      }
    }

    // 方法 C：圖片檔名 tw00020128.png 搭配後面的張數（支援 4張 / ×4 / x4 / >4<）
    if (Object.keys(cards).length === 0) {
      for (const m of html.matchAll(/tw(\d{8})\.png[\s\S]{0,400}?(?:[×xX]\s*|>)(\d{1,2})\s*(?:張)?\s*</gi)) {
        addCard(m[1], m[2]);
      }
    }

    // 方法 D：連結 /card-search/detail/20128 搭配後面的張數
    if (Object.keys(cards).length === 0) {
      for (const m of html.matchAll(/card-search\/detail\/(\d+)[\s\S]{0,400}?(?:[×xX]\s*|>)(\d{1,2})\s*(?:張)?\s*</gi)) {
        addCard(m[1], m[2]);
      }
    }

    const total = Object.values(cards).reduce((sum, n) => sum + n, 0);

    if (total === 0 || debugMode) {
      // 抓取關鍵片段供除錯：看有沒有出現 detail/、tw000、或 script
      const hasDetail = /card-search\/detail\/\d+/.test(html);
      const hasTwPng = /tw\d{8}\.png/.test(html);
      const firstDetailIdx = html.search(/card-search\/detail\/\d+|tw\d{8}\.png|cardId/);
      const snippet = firstDetailIdx >= 0
        ? html.slice(Math.max(0, firstDetailIdx - 100), firstDetailIdx + 500)
        : html.slice(0, 800);

      if (total === 0) {
        return {
          statusCode: 422,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            error: "有連到官網，但解析不到卡片清單",
            debug: { htmlLength: html.length, hasDetail, hasTwPng, snippet },
          }),
        };
      }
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

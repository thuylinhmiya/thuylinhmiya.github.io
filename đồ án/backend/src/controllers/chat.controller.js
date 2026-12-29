const { pool } = require('../config/db');

const MODEL_CHAIN = [
  process.env.GEMINI_MODEL || 'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite'
].filter((model, index, list) => model && list.indexOf(model) === index);

const MAX_INPUT_CHARS = 8000;
const MAX_HISTORY_TURNS = 24;
const MAX_HISTORY_ITEM_CHARS = 8000;
const MAX_OUTPUT_TOKENS = 8192;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function buildUserContext(user) {
  try {
    if (user.role === 'buyer') {
      const [orders, products] = await Promise.all([
        pool.query(
          `SELECT order_code, total_amount, order_status,
            (SELECT t.payment_status FROM transactions t WHERE t.order_id = o.id ORDER BY t.created_at DESC LIMIT 1) AS payment_status
           FROM orders o WHERE buyer_id = $1 ORDER BY created_at DESC LIMIT 10`,
          [user.id]
        ),
        pool.query(
          `SELECT name, price, stock_quantity, description FROM products WHERE status = 'active' AND stock_quantity > 0 ORDER BY created_at DESC LIMIT 20`
        )
      ]);
      return `User: ${user.fullName} (role: buyer).
Recent orders (${orders.rowCount}): ${JSON.stringify(orders.rows)}
Available marketplace products (${products.rowCount}): ${JSON.stringify(products.rows)}`;
    }
    if (user.role === 'seller') {
      const [orders, products] = await Promise.all([
        pool.query(
          `SELECT order_code, total_amount, order_status FROM orders WHERE seller_id = $1 ORDER BY created_at DESC LIMIT 10`,
          [user.id]
        ),
        pool.query(
          `SELECT name, price, stock_quantity, status FROM products WHERE seller_id = $1 ORDER BY created_at DESC LIMIT 20`,
          [user.id]
        )
      ]);
      return `User: ${user.fullName} (role: seller).
Incoming store orders (${orders.rowCount}): ${JSON.stringify(orders.rows)}
Store products (${products.rowCount}): ${JSON.stringify(products.rows)}`;
    }
    const [stats, pending] = await Promise.all([
      pool.query(
        `SELECT
          (SELECT COUNT(*)::int FROM users) AS total_users,
          (SELECT COUNT(*)::int FROM orders) AS total_orders,
          (SELECT COUNT(*)::int FROM transactions WHERE payment_status IN ('submitted','under_review')) AS pending_reviews,
          (SELECT COUNT(*)::int FROM disputes WHERE dispute_status IN ('open','under_review')) AS open_disputes`
      ),
      pool.query(
        `SELECT t.transaction_reference, t.amount, o.order_code
         FROM transactions t JOIN orders o ON o.id = t.order_id
         WHERE t.payment_status IN ('submitted','under_review') ORDER BY t.created_at ASC LIMIT 12`
      )
    ]);
    return `User: ${user.fullName} (role: admin).
Platform summary: ${JSON.stringify(stats.rows[0])}
Pending verification queue: ${JSON.stringify(pending.rows)}`;
  } catch {
    return `User: ${user.fullName} (role: ${user.role}). Database context temporarily unavailable.`;
  }
}

function normalizeContents(history, message) {
  const safe = [];
  if (Array.isArray(history)) {
    for (const item of history.slice(-MAX_HISTORY_TURNS)) {
      const role = item?.role === 'model' ? 'model' : item?.role === 'user' ? 'user' : null;
      const text = typeof item?.text === 'string' ? item.text.trim().slice(0, MAX_HISTORY_ITEM_CHARS) : '';
      if (!role || !text) continue;
      if (safe.length === 0 && role !== 'user') continue;
      if (safe.length > 0 && safe[safe.length - 1].role === role) {
        safe[safe.length - 1].parts[0].text += `\n${text}`;
      } else {
        safe.push({ role, parts: [{ text }] });
      }
    }
  }
  if (safe.length > 0 && safe[safe.length - 1].role === 'user') {
    safe[safe.length - 1].parts[0].text += `\n${message}`;
  } else {
    safe.push({ role: 'user', parts: [{ text: message }] });
  }
  return safe;
}

async function callGemini(model, apiKey, systemText, contents) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const generationConfig = {
    maxOutputTokens: MAX_OUTPUT_TOKENS
  };
  if (/^gemini-(3|4)/i.test(model)) {
    generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemText }] },
      contents,
      generationConfig
    }),
    signal: AbortSignal.timeout(25000)
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(payload?.error?.message || `Gemini API returned ${response.status}`);
    err.status = response.status;
    throw err;
  }

  const parts = payload?.candidates?.[0]?.content?.parts || [];
  const reply = parts
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text)
    .join('')
    .trim();

  return reply || 'I received an empty response. Please try asking in a different way.';
}

async function askAssistant(req, res) {
  const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!rawMessage) {
    return res.status(400).json({ success: false, message: 'Please enter a message.' });
  }
  const message = rawMessage.slice(0, MAX_INPUT_CHARS);
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const context = await buildUserContext(req.user);

  if (!apiKey) {
    return res.json({
      success: true,
      mode: 'fallback',
      reply: `AI API key is not configured yet (add GEMINI_API_KEY in Render Environment Variables to enable full Gemini AI).\n\nLive snapshot for ${req.user.fullName}:\n${context}`
    });
  }

  const systemText = [
    'You are TrustLedger AI Assistant, a friendly, helpful, intelligent assistant embedded inside the TrustLedger e-commerce and transaction verification dashboard.',
    'Answer ANY question naturally, thoroughly, and accurately (both general knowledge questions and TrustLedger-specific questions).',
    'Give detailed, well-structured responses using clear paragraphs and bullet points when helpful. Never cut an answer short to just 1-2 sentences unless the user explicitly asks for a brief reply.',
    'Always reply in the same language the user writes in (Vietnamese if they write Vietnamese, English if they write English).',
    'Format prices in VND when referencing store products or orders.',
    'Only discuss data belonging to the current logged-in user context below. Never invent orders or expose private data of other users.',
    'Current live database context:',
    context
  ].join('\n');

  const contents = normalizeContents(req.body?.history, message);
  let sawRateLimit = false;

  for (let i = 0; i < MODEL_CHAIN.length; i += 1) {
    const model = MODEL_CHAIN[i];
    try {
      const reply = await callGemini(model, apiKey, systemText, contents);
      return res.json({ success: true, mode: 'gemini', model, reply });
    } catch (err) {
      console.error(`Gemini error (${model}, status=${err.status || err.name}):`, err.message);
      if (err.status === 401 || err.status === 403) {
        return res.status(502).json({
          success: false,
          message: 'AI API key is invalid or unauthorized. Please check GEMINI_API_KEY in Render.'
        });
      }
      if (err.status === 429) sawRateLimit = true;
      if (i < MODEL_CHAIN.length - 1) await sleep(600);
    }
  }

  if (sawRateLimit) {
    return res.status(429).json({
      success: false,
      message: 'Free AI rate limit reached. Please wait about 30 seconds and try again.'
    });
  }

  return res.status(502).json({
    success: false,
    message: 'AI assistant is temporarily busy. Please try again in a moment.'
  });
}

module.exports = { askAssistant };
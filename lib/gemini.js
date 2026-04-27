function stripCodeFence(text) {
  return String(text || '').replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
}

function fallbackPrompt(context = {}) {
  const brand = context.brandKit || {};
  const pieces = [
    `Create a polished static ad for ${brand.brand_name || 'the brand'}.`,
    context.goal ? `Campaign goal: ${context.goal}.` : '',
    context.reference ? `Use the reference style as inspiration: ${context.reference}.` : '',
    context.product ? `Feature this product image/content: ${context.product}.` : '',
    brand.description ? `Brand context: ${brand.description}.` : '',
    `Use colors ${brand.primary_color || '#111827'}, ${brand.secondary_color || '#f8fafc'}, and ${brand.accent_color || '#f97316'}.`,
    'Keep the layout clear, premium, readable, and optimized for a social static ad.'
  ];
  return pieces.filter(Boolean).join(' ');
}

async function generateContent({ prompt, env = process.env, json = false, timeoutMs = 25000 }) {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) {
    const error = new Error('GEMINI_API_KEY is not configured.');
    error.code = 'MISSING_GEMINI_KEY';
    throw error;
  }
  const model = env.GEMINI_MODEL || 'gemini-1.5-flash';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: json ? { responseMimeType: 'application/json' } : {}
        })
      }
    );
    if (!res.ok) throw new Error(`Gemini request failed with ${res.status}`);
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text).filter(Boolean).join('\n') || '';
    if (!text.trim()) throw new Error('Gemini returned an empty response.');
    if (!json) return { text: text.trim(), model };
    return { json: JSON.parse(stripCodeFence(text)), text, model };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { fallbackPrompt, generateContent, stripCodeFence };

const { fallbackPrompt, generateContent } = require('./gemini');

function brandConstraintText(brandKit) {
  if (!brandKit) return '';
  return [
    `Brand: ${brandKit.brand_name}.`,
    brandKit.description ? `Description: ${brandKit.description}.` : '',
    brandKit.typography ? `Typography: ${brandKit.typography}.` : '',
    `Palette: primary ${brandKit.primary_color}, secondary ${brandKit.secondary_color}, accent ${brandKit.accent_color}.`
  ].filter(Boolean).join(' ');
}

async function composePrompt({ brandKit, intelligence, reference, product, goal, env }) {
  const local = fallbackPrompt({ brandKit, reference, product, goal });
  try {
    const intelText = intelligence?.length
      ? intelligence.map((item) => `${item.persona}: ${item.pain_point}; ${item.angle}; ${item.visual_direction}`).join('\n')
      : 'No saved strategy profiles.';
    const response = await generateContent({
      env,
      prompt: `Write one executable static ad image prompt. No markdown. No labels.

${brandConstraintText(brandKit)}
Strategy profiles:
${intelText}
Reference style: ${reference || 'none'}
Product context: ${product || 'none'}
Campaign goal: ${goal || 'direct response ad'}`,
      json: false
    });
    const text = response.text.replace(/^prompt:\s*/i, '').trim();
    if (text.length < 30) throw new Error('Composed prompt was too short.');
    return { prompt: text, fallback: false, model: response.model, rationale: 'Composed from brand kit, strategy profiles, and campaign context.' };
  } catch (error) {
    return { prompt: local, fallback: true, model: 'local-fallback', rationale: error.message };
  }
}

module.exports = { brandConstraintText, composePrompt };

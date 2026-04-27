function normalizeImages(result) {
  const images = result?.images || result?.data?.images || result?.image ? [result.image] : [];
  return images.map((image, index) => ({
    url: image.url || image,
    status: 'success',
    index,
    width: image.width || null,
    height: image.height || null,
    seed: image.seed || null
  })).filter((image) => image.url);
}

async function generateStaticAd({ prompt, imageUrl, size, env = process.env, timeoutMs = 60000 }) {
  if (!env.FAL_KEY) {
    const error = new Error('FAL_KEY is not configured.');
    error.code = 'MISSING_FAL_KEY';
    throw error;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { fal } = await import('@fal-ai/client');
    fal.config({ credentials: env.FAL_KEY });
    const model = env.FAL_MODEL || 'fal-ai/flux/dev';
    const result = await fal.subscribe(model, {
      input: {
        prompt,
        image_url: imageUrl || undefined,
        image_size: size || 'square_hd',
        num_images: Number(env.FAL_NUM_IMAGES || 1)
      },
      signal: controller.signal
    });
    const images = normalizeImages(result);
    if (images.length === 0) throw new Error('FAL returned no image URLs.');
    return { images, provider: 'fal', model };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { generateStaticAd, normalizeImages };

const { corsHeaders, rateLimit, tooManyRequests, fetchWithTimeout } = require('../lib/http');

const ALLOWED_PREFIXES = [
  'https://yt3.googleusercontent.com/',
  'https://lh3.googleusercontent.com/',
  'https://yt3.ggpht.com/',
];

exports.handler = async function (event, context) {
  const retryAfter = rateLimit(event, 'proxy-image', 600, 60000);
  if (retryAfter) return tooManyRequests(event, retryAfter, false);

  const params = event.queryStringParameters || {};
  const url = typeof params.url === 'string' && params.url.length <= 2048 ? params.url : '';
  if (!url || !ALLOWED_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return {
      statusCode: 400,
      headers: corsHeaders(event, { 'Content-Type': 'text/plain' }),
      body: 'Invalid or missing image URL',
    };
  }

  try {
    const response = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://www.youtube.com/',
        'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
      },
    }, 8000);

    if (response.ok) {
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      return {
        statusCode: 200,
        headers: corsHeaders(event, {
          'Content-Type': response.headers.get('content-type') || 'image/jpeg',
          'Cache-Control': 'public, max-age=86400, s-maxage=604800',
        }),
        body: buffer.toString('base64'),
        isBase64Encoded: true,
      };
    }
  } catch (err) {
    console.error('Error proxying image in netlify function:', err);
  }

  return {
    statusCode: 404,
    headers: corsHeaders(event, { 'Content-Type': 'text/plain' }),
    body: 'Image not found or request failed',
  };
};

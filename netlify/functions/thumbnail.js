const { corsHeaders, rateLimit, tooManyRequests, fetchWithTimeout } = require('../lib/http');

exports.handler = async function (event, context) {
  const retryAfter = rateLimit(event, 'thumbnail', 600, 60000);
  if (retryAfter) return tooManyRequests(event, retryAfter, false);

  const params = event.queryStringParameters || {};
  const id = params.id;
  if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    return {
      statusCode: 400,
      headers: corsHeaders(event, { 'Content-Type': 'text/plain' }),
      body: 'Invalid video ID',
    };
  }

  const candidates = [
    `https://i.ytimg.com/vi/${id}/hq720.jpg`,
    `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
  ];

  for (const url of candidates) {
    try {
      const response = await fetchWithTimeout(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Referer': 'https://www.youtube.com/',
          'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
        },
      }, 5000);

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
    } catch (_) {
      // try next candidate
    }
  }

  return {
    statusCode: 404,
    headers: corsHeaders(event, { 'Content-Type': 'text/plain' }),
    body: 'Thumbnail not found',
  };
};

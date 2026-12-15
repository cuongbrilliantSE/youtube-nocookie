const { corsHeaders, rateLimit, tooManyRequests } = require('../lib/http');
const dns = require('dns');
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

exports.handler = async function (event) {
  const headers = corsHeaders(event, {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=300',
  });

  const retryAfter = rateLimit(event, 'suggest', 120, 60000);
  if (retryAfter) return tooManyRequests(event, retryAfter, true);

  try {
    const params = event.queryStringParameters || {};
    const q = (params.q || '').trim().slice(0, 200);
    if (!q) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, suggestions: [] }),
      };
    }

    const hl = params.hl === 'en' ? 'en' : 'vi';
    const gl = params.gl === 'US' ? 'US' : 'VN';
    const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${hl}&gl=${gl}&q=${encodeURIComponent(q)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });
    clearTimeout(timer);

    if (!res.ok) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, suggestions: [] }),
      };
    }

    const data = await res.json();
    const suggestions = Array.isArray(data && data[1])
      ? data[1].filter((s) => typeof s === 'string' && s.trim()).slice(0, 8)
      : [];

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ success: true, suggestions }),
    };
  } catch (err) {
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ success: true, suggestions: [] }),
    };
  }
};

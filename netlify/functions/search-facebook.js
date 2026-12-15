const { corsHeaders } = require('../lib/http');

// Deprecated: the Facebook search scraper no longer returns results (the
// upstream search page it parsed has changed) and no part of the frontend
// calls this endpoint. Return 410 instead of burning function invocations
// on a request that always fails. Restore a real implementation here if
// the feature comes back.
exports.handler = async function (event, context) {
  return {
    statusCode: 410,
    headers: corsHeaders(event, {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=3600',
    }),
    body: JSON.stringify({ error: 'Facebook search is no longer available' }),
  };
};

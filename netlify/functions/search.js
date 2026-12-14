const dns = require('dns');
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

const SEARCH_FILTER_PARAMS = {
  relevance: '',
  shorts: 'EgIYAQ==',
  latest: 'CAISAhAB',
  views: 'CAMSAhAB',
  today: 'EgQIAhAB',
  week: 'EgQIAxAB',
  long: 'EgIYAg==',
  live: 'EgJAAQ==',
};

const parseInnerTubeViews = (viewsText) => {
  if (!viewsText) return 0;

  const clean = viewsText.toLowerCase()
    .replace(/l\u01b0\u1ee3t xem|ng\u01b0\u1eddi \u0111ang xem|ng\u01b0\u1eddi xem|watching|views|view|ng\u01b0\u1eddi \u0111\u0103ng k\u00fd|subscribers|subscriber/g, '')
    .trim();

  let multiplier = 1;
  if (clean.includes('b') || clean.includes('t\u1ef7')) {
    multiplier = 1000000000;
  } else if (clean.includes('tr') || clean.includes('m')) {
    multiplier = 1000000;
  } else if (clean.includes('n') || clean.includes('k') || clean.includes('ngh\u00ecn')) {
    multiplier = 1000;
  }

  if (multiplier > 1) {
    const numStr = clean.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const num = parseFloat(numStr) || 0;
    return Math.floor(num * multiplier);
  } else {
    const numStr = clean.replace(/[^0-9]/g, '');
    const num = parseInt(numStr, 10) || 0;
    return num;
  }
};

const extractText = (obj) => {
  if (!obj) return '';
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || '').join('');
  return '';
};

const parseVideoRenderer = (v) => {
  if (!v || !v.videoId) return null;
  const videoId = v.videoId;
  const title = extractText(v.title);
  const duration = extractText(v.lengthText);
  const viewsText = extractText(v.viewCountText);
  const ago = extractText(v.publishedTimeText);
  const desc = extractText(v.descriptionSnippet) ||
    (Array.isArray(v.detailedMetadataSnippets) && v.detailedMetadataSnippets[0]
      ? extractText(v.detailedMetadataSnippets[0].snippetText)
      : '');
  const ownerRun = v.ownerText && v.ownerText.runs && v.ownerText.runs[0];
  const browseId =
    ownerRun &&
    ownerRun.navigationEndpoint &&
    ownerRun.navigationEndpoint.browseEndpoint &&
    ownerRun.navigationEndpoint.browseEndpoint.browseId;
  const isLive = Boolean(
    (v.badges && v.badges.some((b) => b.metadataBadgeRenderer && b.metadataBadgeRenderer.style === 'BADGE_STYLE_TYPE_LIVE_NOW')) ||
    (!duration && /\u0111ang xem|watching/i.test(viewsText || ''))
  );
  const isShort = Boolean(v.navigationEndpoint?.reelWatchEndpoint);

  return {
    id: videoId,
    title: title || '',
    thumbnail: `/api/thumbnail?id=${videoId}`,
    duration: isShort && !duration ? 'Shorts' : (duration || ''),
    isLive,
    isShort,
    author: (ownerRun && ownerRun.text) || '',
    authorUrl: browseId ? `/channel/${browseId}` : '',
    views: parseInnerTubeViews(viewsText),
    ago: ago || '',
    desc: desc || '',
  };
};

const parseShortsLockup = (sl) => {
  if (!sl) return null;
  const videoId =
    sl.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
    (sl.entityId ? String(sl.entityId).replace(/^shorts-shelf-item-/, '') : '');
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

  const title = sl.overlayMetadata?.primaryText?.content || sl.accessibilityText || '';
  const metaParts = sl.overlayMetadata?.secondRow?.metadataParts || [];
  const rawMeta = metaParts.map((p) => p?.text?.content || '').filter(Boolean).join(' · ');
  let viewsText = '';
  let ago = '';
  if (rawMeta) {
    const parts = rawMeta.split('·').map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      if (/tr\u01b0\u1edbc|ago/i.test(part)) {
        ago = part;
      } else if (/l\u01b0\u1ee3t xem|view|\d/i.test(part) && !viewsText) {
        viewsText = part;
      }
    }
  }

  return {
    id: videoId,
    title,
    thumbnail: `/api/thumbnail?id=${videoId}`,
    duration: 'Shorts',
    isLive: false,
    isShort: true,
    author: '',
    authorUrl: '',
    views: parseInnerTubeViews(viewsText),
    ago,
    desc: '',
  };
};

const parseChannelRenderer = (ch) => {
  if (!ch || !ch.channelId) return null;
  const title = extractText(ch.title);
  if (!title) return null;
  const thumbs = ch.thumbnail && ch.thumbnail.thumbnails;
  let avatarUrl = thumbs && thumbs.length ? thumbs[thumbs.length - 1].url : '';
  if (avatarUrl && avatarUrl.startsWith('//')) {
    avatarUrl = `https:${avatarUrl}`;
  }
  const subRaw = extractText(ch.subscriberCountText);
  const vidRaw = extractText(ch.videoCountText);
  // YouTube sometimes swaps handle into subscriberCountText and subs into videoCountText
  let handle = '';
  let subscribers = '';
  for (const txt of [subRaw, vidRaw]) {
    if (!txt) continue;
    if (txt.trim().startsWith('@')) {
      handle = txt.trim();
    } else if (/ng\u01b0\u1eddi \u0111\u0103ng k\u00fd|subscriber/i.test(txt)) {
      subscribers = txt.trim();
    }
  }

  return {
    id: ch.channelId,
    title,
    handle,
    subscribers,
    url: `/channel/${ch.channelId}`,
    avatar: avatarUrl ? `/api/proxy-image?url=${encodeURIComponent(avatarUrl)}` : '',
  };
};

const parseSearchContents = (sections, filter = 'relevance') => {
  const videos = [];
  const channels = [];
  const seenVideoIds = new Set();
  const seenChannelIds = new Set();
  let continuationToken = '';
  let didYouMean = '';

  const pushShort = (shortItem) => {
    const parsed = parseShortsLockup(shortItem);
    if (parsed && !seenVideoIds.has(parsed.id)) {
      seenVideoIds.add(parsed.id);
      videos.push(parsed);
    }
  };

  for (const section of sections || []) {
    if (
      section.continuationItemRenderer &&
      section.continuationItemRenderer.continuationEndpoint &&
      section.continuationItemRenderer.continuationEndpoint.continuationCommand
    ) {
      continuationToken = section.continuationItemRenderer.continuationEndpoint.continuationCommand.token || '';
      continue;
    }

    const items = section.itemSectionRenderer && section.itemSectionRenderer.contents;
    if (!Array.isArray(items)) continue;

    for (const item of items) {
      if (item.videoRenderer) {
        const parsed = parseVideoRenderer(item.videoRenderer);
        if (parsed && !seenVideoIds.has(parsed.id)) {
          if (filter === 'shorts' && !parsed.isShort) {
            parsed.isShort = true;
          }
          seenVideoIds.add(parsed.id);
          videos.push(parsed);
        }
      } else if (item.gridShelfViewModel && Array.isArray(item.gridShelfViewModel.contents)) {
        for (const sub of item.gridShelfViewModel.contents) {
          if (sub.shortsLockupViewModel) pushShort(sub.shortsLockupViewModel);
        }
      } else if (item.reelShelfRenderer && Array.isArray(item.reelShelfRenderer.items)) {
        for (const sub of item.reelShelfRenderer.items) {
          if (sub.shortsLockupViewModel) pushShort(sub.shortsLockupViewModel);
        }
      } else if (item.shortsLockupViewModel) {
        pushShort(item.shortsLockupViewModel);
      } else if (item.channelRenderer && channels.length < 2 && filter !== 'shorts') {
        const parsedCh = parseChannelRenderer(item.channelRenderer);
        if (parsedCh && !seenChannelIds.has(parsedCh.id)) {
          seenChannelIds.add(parsedCh.id);
          channels.push(parsedCh);
        }
      } else if (item.didYouMeanRenderer && !didYouMean) {
        didYouMean = extractText(item.didYouMeanRenderer.correctedQuery);
      } else if (item.showingResultsForRenderer && !didYouMean) {
        didYouMean = extractText(item.showingResultsForRenderer.correctedQuery);
      }
    }
  }

  return { videos, channels, didYouMean, continuationToken };
};

const getSearchData = async (query, hl, gl, filter) => {
  const url = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
  const effectiveQuery =
    filter === 'shorts' && !/#shorts\b|\bshorts\b/i.test(query)
      ? `${query} #shorts`
      : query;
  const body = {
    context: {
      client: {
        hl: hl === 'en' ? 'en' : 'vi',
        gl: gl === 'US' ? 'US' : 'VN',
        clientName: 'WEB',
        clientVersion: '2.20260731.00.00',
        osName: 'Windows',
        osVersion: '10.0',
        platform: 'DESKTOP',
      },
    },
    query: effectiveQuery,
  };

  const sp = SEARCH_FILTER_PARAMS[filter];
  if (sp) {
    body.params = sp;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error('Failed to fetch search results from InnerTube');
  return res.json();
};

const getSearchContinuationData = async (token) => {
  const url = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
  const body = {
    context: {
      client: {
        hl: 'vi',
        gl: 'VN',
        clientName: 'WEB',
        clientVersion: '2.20260731.00.00',
        osName: 'Windows',
        osVersion: '10.0',
        platform: 'DESKTOP',
      },
    },
    continuation: token,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error('Failed to fetch search continuation from InnerTube');
  return res.json();
};

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  };

  try {
    const params = event.queryStringParameters || {};
    const token = params.token;

    if (token) {
      const data = await getSearchContinuationData(token);
      const continuationItems =
        (data.onResponseReceivedCommands &&
          data.onResponseReceivedCommands[0] &&
          data.onResponseReceivedCommands[0].appendContinuationItemsAction &&
          data.onResponseReceivedCommands[0].appendContinuationItemsAction.continuationItems) ||
        [];

      const { videos, continuationToken } = parseSearchContents(continuationItems);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          videos,
          continuationToken,
        }),
      };
    }

    const query = params.q;
    if (!query) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing query or token parameter' }),
      };
    }

    const hl = params.hl || 'vi';
    const gl = params.gl || 'VN';
    const filter = params.filter || 'relevance';

    const data = await getSearchData(query, hl, gl, filter);
    const contents =
      (data.contents &&
        data.contents.twoColumnSearchResultsRenderer &&
        data.contents.twoColumnSearchResultsRenderer.primaryContents &&
        data.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer &&
        data.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents) ||
      [];

    const parsed = parseSearchContents(contents, filter);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        ...parsed,
      }),
    };
  } catch (error) {
    console.error('Search error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Failed to perform search' }),
    };
  }
};

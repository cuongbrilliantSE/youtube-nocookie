const dns = require('dns');
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

const express = require('express');
const fs = require('fs');
const path = require('path');
const yts = require('yt-search');
const { exec } = require('child_process');
const util = require('util');
const { Readable } = require('stream');

const execPromise = util.promisify(exec);

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const LIVE_RELOAD = process.env.LIVE_RELOAD === '1';
const PUBLIC_DIR = path.join(__dirname, 'public');

const LIVE_RELOAD_SNIPPET =
  `<script>(function(){var es=new EventSource('/__live-reload'),lost=false;es.onmessage=function(e){if(e.data==='reload')location.reload();};es.onerror=function(){lost=true;};es.onopen=function(){if(lost)location.reload();};})();</script>`;

function sendIndexHtml(res) {
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  if (!LIVE_RELOAD) {
    return res.sendFile(indexPath);
  }
  fs.readFile(indexPath, 'utf8', (err, html) => {
    if (err) {
      return res.status(500).send('Failed to load index.html');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(html.replace('</body>', `${LIVE_RELOAD_SNIPPET}\n</body>`));
  });
}

if (LIVE_RELOAD) {
  const liveClients = new Set();

  app.get('/__live-reload', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(': connected\n\n');
    liveClients.add(res);

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      liveClients.delete(res);
    });
  });

  let reloadTimer = null;
  const triggerReload = () => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      for (const client of liveClients) {
        client.write('data: reload\n\n');
      }
    }, 120);
  };

  try {
    fs.watch(PUBLIC_DIR, { recursive: true }, triggerReload);
  } catch {
    fs.watch(PUBLIC_DIR, triggerReload);
  }

  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/') && req.path !== '/__live-reload') {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.get(['/', '/index.html'], (req, res) => sendIndexHtml(res));
}

// Serve static files from the 'public' directory
app.use(express.static(PUBLIC_DIR));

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

function extractInnerTubeText(obj) {
  if (!obj) return '';
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || '').join('');
  return '';
}

const searchAuthorCache = new Map();

function isDurationShort(durationStr, title) {
  if (!durationStr || /live|tr\u1ef1c ti\u1ebfp/i.test(durationStr)) return false;
  const parts = String(durationStr).trim().split(':').map(Number);
  if (parts.some(Number.isNaN)) return false;
  let secs = 0;
  if (parts.length === 2) secs = parts[0] * 60 + parts[1];
  else if (parts.length === 3) secs = parts[0] * 3600 + parts[1] * 60 + parts[2];
  else if (parts.length === 1) secs = parts[0];
  else return false;
  if (secs <= 0) return false;
  if (secs <= 62) return true;
  if (secs <= 95 && /#shorts\b/i.test(title || '')) return true;
  return false;
}

async function enrichMissingAuthors(videos) {
  if (!Array.isArray(videos) || videos.length === 0) return videos;
  const missing = videos.filter((v) => v && v.id && !v.author);
  if (missing.length === 0) return videos;

  await Promise.all(
    missing.map(async (v) => {
      const cached = searchAuthorCache.get(v.id);
      if (cached) {
        v.author = cached.author;
        if (!v.authorUrl && cached.authorUrl) v.authorUrl = cached.authorUrl;
        return;
      }
      try {
        const targetUrl = v.isShort
          ? `https://www.youtube.com/shorts/${v.id}`
          : `https://www.youtube.com/watch?v=${v.id}`;
        const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`;
        const resp = await fetch(oembedUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(1500),
        });
        if (!resp.ok) return;
        const info = await resp.json();
        const author = (info && info.author_name) || '';
        let authorUrl = '';
        if (info && info.author_url) {
          authorUrl = info.author_url.replace(/^https?:\/\/(www\.)?youtube\.com/i, '');
        }
        if (author) {
          v.author = author;
          if (!v.authorUrl && authorUrl) v.authorUrl = authorUrl;
          if (searchAuthorCache.size >= 300) {
            const firstKey = searchAuthorCache.keys().next().value;
            searchAuthorCache.delete(firstKey);
          }
          searchAuthorCache.set(v.id, { author, authorUrl });
        }
      } catch {
        // Ignore oEmbed timeouts/failures
      }
    })
  );
  return videos;
}

function parseSearchVideoRenderer(v) {
  if (!v || !v.videoId) return null;
  const videoId = v.videoId;
  const title = extractInnerTubeText(v.title);
  const duration = extractInnerTubeText(v.lengthText);
  const viewsText = extractInnerTubeText(v.viewCountText);
  const ago = extractInnerTubeText(v.publishedTimeText);
  const desc = extractInnerTubeText(v.descriptionSnippet) ||
    (Array.isArray(v.detailedMetadataSnippets) && v.detailedMetadataSnippets[0]
      ? extractInnerTubeText(v.detailedMetadataSnippets[0].snippetText)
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
  const hasShortsOverlay = Boolean(
    v.thumbnailOverlays &&
      v.thumbnailOverlays.some(
        (o) => o.thumbnailOverlayTimeStatusRenderer && o.thumbnailOverlayTimeStatusRenderer.style === 'SHORTS'
      )
  );
  const isShort = Boolean(
    v.navigationEndpoint?.reelWatchEndpoint ||
    hasShortsOverlay ||
    (!isLive && isDurationShort(duration, title))
  );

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
}

function parseSearchShortsLockup(sl) {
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
}

function parseSearchChannelRenderer(ch) {
  if (!ch || !ch.channelId) return null;
  const title = extractInnerTubeText(ch.title);
  if (!title) return null;
  const thumbs = ch.thumbnail && ch.thumbnail.thumbnails;
  let avatarUrl = thumbs && thumbs.length ? thumbs[thumbs.length - 1].url : '';
  if (avatarUrl && avatarUrl.startsWith('//')) {
    avatarUrl = `https:${avatarUrl}`;
  }
  const subRaw = extractInnerTubeText(ch.subscriberCountText);
  const vidRaw = extractInnerTubeText(ch.videoCountText);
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
}

function parseSearchContents(sections, filter = 'relevance') {
  const videos = [];
  const channels = [];
  const seenVideoIds = new Set();
  const seenChannelIds = new Set();
  let continuationToken = '';
  let didYouMean = '';

  const pushShort = (shortItem) => {
    const parsed = parseSearchShortsLockup(shortItem);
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
        const parsed = parseSearchVideoRenderer(item.videoRenderer);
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
        const parsedCh = parseSearchChannelRenderer(item.channelRenderer);
        if (parsedCh && !seenChannelIds.has(parsedCh.id)) {
          seenChannelIds.add(parsedCh.id);
          channels.push(parsedCh);
        }
      } else if (item.didYouMeanRenderer && !didYouMean) {
        didYouMean = extractInnerTubeText(item.didYouMeanRenderer.correctedQuery);
      } else if (item.showingResultsForRenderer && !didYouMean) {
        didYouMean = extractInnerTubeText(item.showingResultsForRenderer.correctedQuery);
      }
    }
  }

  return { videos, channels, didYouMean, continuationToken };
}

// Search autocomplete suggestions endpoint
app.get('/api/suggest', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) return res.json({ success: true, suggestions: [] });

    const hl = req.query.hl === 'en' ? 'en' : 'vi';
    const gl = req.query.gl === 'US' ? 'US' : 'VN';
    const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${hl}&gl=${gl}&q=${encodeURIComponent(q)}`;
    const response = await fetchWithTimeout(url, {
      timeout: 3000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });
    if (!response.ok) return res.json({ success: true, suggestions: [] });
    const data = await response.json();
    const suggestions = Array.isArray(data && data[1])
      ? data[1].filter((s) => typeof s === 'string' && s.trim()).slice(0, 8)
      : [];
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ success: true, suggestions });
  } catch (_) {
    res.json({ success: true, suggestions: [] });
  }
});

// Search API endpoint — uses YouTube's internal search endpoint
app.get('/api/search', async (req, res) => {
  try {
    const token = req.query.token;
    if (token) {
      const data = await getSearchContinuationData(token);
      const continuationItems =
        (data.onResponseReceivedCommands &&
          data.onResponseReceivedCommands[0] &&
          data.onResponseReceivedCommands[0].appendContinuationItemsAction &&
          data.onResponseReceivedCommands[0].appendContinuationItemsAction.continuationItems) ||
        [];
      const { videos, continuationToken } = parseSearchContents(continuationItems);
      await enrichMissingAuthors(videos);

      return res.json({
        success: true,
        videos,
        continuationToken,
      });
    }

    const query = req.query.q;
    if (!query) {
      return res.status(400).json({ error: 'Missing query or token parameter' });
    }

    const hl = req.query.hl || 'vi';
    const gl = req.query.gl || 'VN';
    const filter = req.query.filter || 'relevance';

    const data = await getSearchData(query, hl, gl, filter);
    const contents =
      (data.contents &&
        data.contents.twoColumnSearchResultsRenderer &&
        data.contents.twoColumnSearchResultsRenderer.primaryContents &&
        data.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer &&
        data.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents) ||
      [];

    const parsed = parseSearchContents(contents, filter);
    await enrichMissingAuthors(parsed.videos);

    res.json({
      success: true,
      ...parsed,
    });
  } catch (error) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Failed to perform search' });
  }
});

// Related videos endpoint — uses YouTube's Watch Next endpoint for co-watch recommendations
app.get('/api/related', async (req, res) => {
  try {
    const hl = req.query.hl || 'vi';
    const gl = req.query.gl || 'VN';
    const token = req.query.token;

    if (token) {
      const data = await getWatchNextData({ continuation: token }, hl, gl);
      const items =
        (data.onResponseReceivedEndpoints &&
          data.onResponseReceivedEndpoints[0] &&
          data.onResponseReceivedEndpoints[0].appendContinuationItemsAction &&
          data.onResponseReceivedEndpoints[0].appendContinuationItemsAction.continuationItems) ||
        [];
      const parsed = parseRelatedItems(items);
      return res.json({ success: true, ...parsed });
    }

    const id = req.query.id;
    if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid or missing video id' });
    }

    const data = await getWatchNextData({ videoId: id }, hl, gl);
    const results =
      (data.contents &&
        data.contents.twoColumnWatchNextResults &&
        data.contents.twoColumnWatchNextResults.secondaryResults &&
        data.contents.twoColumnWatchNextResults.secondaryResults.secondaryResults &&
        data.contents.twoColumnWatchNextResults.secondaryResults.secondaryResults.results) ||
      [];

    const parsed = parseRelatedItems(results);
    const video = parseWatchVideoInfo(data, id);
    res.json({ success: true, video, ...parsed });
  } catch (error) {
    console.error('Related API error:', error);
    res.status(500).json({ error: 'Failed to fetch related videos' });
  }
});

// Playlist API endpoint — uses InnerTube browse API (VL<listId>)
app.get('/api/playlist', async (req, res) => {
  try {
    const hl = req.query.hl || 'vi';
    const gl = req.query.gl || 'VN';
    const token = req.query.token;

    if (token) {
      const data = await getBrowseData({ continuation: token }, hl, gl);
      const items =
        data?.onResponseReceivedActions?.[0]?.appendContinuationItemsAction?.continuationItems || [];
      const parsed = parsePlaylistItems(items);
      return res.json({ success: true, ...parsed });
    }

    const rawList = (req.query.list || req.query.id || '').trim();
    if (!rawList || !/^[a-zA-Z0-9_-]{10,}$/.test(rawList)) {
      return res.status(400).json({ error: 'Invalid or missing playlist ID' });
    }

    const listId = rawList.startsWith('VL') ? rawList.slice(2) : rawList;
    const browseId = rawList.startsWith('VL') ? rawList : `VL${rawList}`;
    const data = await getBrowseData({ browseId }, hl, gl);

    const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
    const sections = tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
    const parsed = parsePlaylistItems(sections);
    const playlist = parsePlaylistHeader(data, listId);

    res.json({
      success: true,
      playlist,
      ...parsed,
    });
  } catch (error) {
    console.error('Playlist API error:', error);
    res.status(500).json({ error: 'Failed to fetch playlist data' });
  }
});

// HTML Entity decoder for Yahoo search results (supports Vietnamese characters)
function decodeHtmlEntities(str) {
  if (!str) return '';
  return str.replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(dec))
    .replace(/&dstrok;/gi, 'đ')
    .replace(/&Dstrok;/gi, 'Đ')
    .replace(/&[a-zA-Z0-9]+;/g, (match) => {
      const entities = {
        '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'",
        '&nbsp;': ' ', '&agrave;': 'à', '&aacute;': 'á', '&acirc;': 'â',
        '&atilde;': 'ã', '&egrave;': 'è', '&eacute;': 'é', '&ecirc;': 'ê',
        '&igrave;': 'ì', '&iacute;': 'í', '&ograve;': 'ò', '&oacute;': 'ó',
        '&ocirc;': 'ô', '&otilde;': 'õ', '&ugrave;': 'ù', '&uacute;': 'ú',
        '&yacute;': 'ý', '&Agrave;': 'À', '&Aacute;': 'Á', '&Acirc;': 'Â',
        '&Atilde;': 'Ã', '&Egrave;': 'È', '&Eacute;': 'É', '&Ecirc;': 'Ê',
        '&Igrave;': 'Ì', '&Iacute;': 'Í', '&Ograve;': 'Ò', '&Oacute;': 'Ó',
        '&Ocirc;': 'Ô', '&Otilde;': 'Õ', '&Ugrave;': 'Ù', '&Uacute;': 'Ú',
        '&Yacute;': 'Ý', '&deg;': '°'
      };
      return entities[match] || match;
    });
}

// Helper function to fetch with a timeout using AbortController
async function fetchWithTimeout(resource, options = {}) {
  const { timeout = 3500 } = options;
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);

  const response = await fetch(resource, {
    ...options,
    signal: controller.signal
  });
  clearTimeout(id);
  return response;
}

// Thumbnail proxy endpoint — avoids browser CORS/hotlink blocks on i.ytimg.com
app.get('/api/thumbnail', async (req, res) => {
  const id = req.query.id;
  if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    return res.status(400).send('Invalid video ID');
  }

  const candidates = [
    `https://i.ytimg.com/vi/${id}/hq720.jpg`,
    `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
  ];

  for (const url of candidates) {
    try {
      const response = await fetchWithTimeout(url, {
        timeout: 5000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Referer': 'https://www.youtube.com/',
          'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
        },
      });

      if (response.ok) {
        res.setHeader('Content-Type', response.headers.get('content-type') || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        const { Readable } = require('stream');
        Readable.fromWeb(response.body).pipe(res);
        return;
      }
    } catch (_) {
      // try next candidate
    }
  }

});

// Image proxy endpoint — avoids browser CORS/hotlink blocks on yt3.googleusercontent.com
app.get('/api/proxy-image', async (req, res) => {
  const url = req.query.url;
  if (
    !url ||
    (!url.startsWith('https://yt3.googleusercontent.com/') &&
      !url.startsWith('https://lh3.googleusercontent.com/') &&
      !url.startsWith('https://yt3.ggpht.com/'))
  ) {
    return res.status(400).send('Invalid image URL');
  }

  try {
    const response = await fetchWithTimeout(url, {
      timeout: 8000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://www.youtube.com/',
        'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
      },
    });

    if (response.ok) {
      res.setHeader('Content-Type', response.headers.get('content-type') || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      const { Readable } = require('stream');
      Readable.fromWeb(response.body).pipe(res);
    } else {
      res.status(response.status).send('Failed to fetch image');
    }
  } catch (err) {
    console.error('Error proxying image:', err);
    res.status(500).send('Internal error proxying image');
  }
});

// Channel API endpoint using InnerTube browse API
app.get('/api/channel', async (req, res) => {
  try {
    const token = req.query.token;
    if (token) {
      const passedChannelId = req.query.id || '';
      const passedChannelName = req.query.name || '';
      const data = await getChannelContinuationData(token);
      let items = [];
      if (data.onResponseReceivedActions && data.onResponseReceivedActions[0] && data.onResponseReceivedActions[0].appendContinuationItemsAction) {
        items = data.onResponseReceivedActions[0].appendContinuationItemsAction.continuationItems || [];
      }
      
      const videos = [];
      let nextToken = '';
      
      for (const item of items) {
        if (item.continuationItemRenderer && item.continuationItemRenderer.continuationEndpoint && item.continuationItemRenderer.continuationEndpoint.continuationCommand) {
          nextToken = item.continuationItemRenderer.continuationEndpoint.continuationCommand.token || '';
          continue;
        }
        
        const richContent = item.richItemRenderer && item.richItemRenderer.content;
        const v = (richContent && richContent.videoRenderer) || item.videoRenderer;
        const lockup = (richContent && richContent.lockupViewModel) || item.lockupViewModel;
        const shortsLockup = (richContent && richContent.shortsLockupViewModel) || item.shortsLockupViewModel;

        if (shortsLockup) {
          const parsedShort = parseSearchShortsLockup(shortsLockup);
          if (parsedShort) {
            parsedShort.author = passedChannelName || '';
            parsedShort.authorUrl = passedChannelId ? `/channel/${passedChannelId}` : '';
            videos.push(parsedShort);
          }
        } else if (v) {
          const videoId = v.videoId;
          const title = v.title && (v.title.simpleText || (v.title.runs && v.title.runs[0] && v.title.runs[0].text));
          const thumbnail = `/api/thumbnail?id=${videoId}`;
          const duration = v.lengthText && (v.lengthText.simpleText || (v.lengthText.runs && v.lengthText.runs[0] && v.lengthText.runs[0].text));
          const viewsText = v.viewCountText && (v.viewCountText.simpleText || (v.viewCountText.runs && v.viewCountText.runs[0] && v.viewCountText.runs[0].text));
          const ago = v.publishedTimeText && (v.publishedTimeText.simpleText || (v.publishedTimeText.runs && v.publishedTimeText.runs[0] && v.publishedTimeText.runs[0].text));
          const desc = v.descriptionSnippet && v.descriptionSnippet.runs && v.descriptionSnippet.runs.map(r => r.text).join('');

          videos.push({
            id: videoId,
            title: title || '',
            thumbnail,
            duration: duration || '',
            author: passedChannelName || '',
            authorUrl: passedChannelId ? `/channel/${passedChannelId}` : '',
            views: parseInnerTubeViews(viewsText),
            ago: ago || '',
            desc: desc || ''
          });
        } else if (lockup) {
          const videoId = lockup.contentId;
          const metaVM = lockup.metadata && lockup.metadata.lockupMetadataViewModel;
          const title = metaVM && metaVM.title && metaVM.title.content;
          const thumbnail = `/api/thumbnail?id=${videoId}`;
          
          let duration = '';
          const overlays = lockup.contentImage && lockup.contentImage.thumbnailViewModel && lockup.contentImage.thumbnailViewModel.overlays;
          if (overlays) {
            const bottomOverlay = overlays.find(o => o.thumbnailBottomOverlayViewModel);
            if (bottomOverlay && bottomOverlay.thumbnailBottomOverlayViewModel.badges) {
              const badge = bottomOverlay.thumbnailBottomOverlayViewModel.badges.find(b => b.thumbnailBadgeViewModel);
              if (badge) {
                duration = badge.thumbnailBadgeViewModel.text || '';
              }
            }
          }

          let viewsText = '';
          let ago = '';
          if (metaVM && metaVM.metadata && metaVM.metadata.contentMetadataViewModel && metaVM.metadata.contentMetadataViewModel.metadataRows) {
            const rows = metaVM.metadata.contentMetadataViewModel.metadataRows;
            if (rows[1] && rows[1].metadataParts) {
              const parts = rows[1].metadataParts;
              if (parts[0] && parts[0].text) viewsText = parts[0].text.content || '';
              if (parts[1] && parts[1].text) ago = parts[1].text.content || '';
            } else if (rows[0] && rows[0].metadataParts) {
              rows[0].metadataParts.forEach(p => {
                const text = p.text && p.text.content;
                if (text) {
                  if (text.includes('lượt xem') || text.includes('view') || text.includes('views')) {
                    viewsText = text;
                  } else if (text.trim().length > 0) {
                    ago = text;
                  }
                }
              });
            }
          }

          videos.push({
            id: videoId,
            title: title || '',
            thumbnail,
            duration: duration || '',
            author: passedChannelName || '',
            authorUrl: passedChannelId ? `/channel/${passedChannelId}` : '',
            views: parseInnerTubeViews(viewsText),
            ago: ago || '',
            desc: ''
          });
        }
      }
      
      return res.json({
        success: true,
        videos,
        continuationToken: nextToken
      });
    }

    const id = req.query.id;
    if (!id) {
      return res.status(400).json({ error: 'Missing channel id or token parameter' });
    }

    let channelId = id;
    if (!channelId.startsWith('UC') || channelId.length !== 24) {
      channelId = await resolveChannelId(id);
    }

    const tabType = req.query.tab === 'shorts' ? 'shorts' : 'videos';
    const data = await getChannelData(channelId, tabType);

    let channelTitle = '';
    let channelAvatar = '';
    let channelBanner = '';
    let channelSubs = '';

    const header = data.header;
    if (header) {
      if (header.c4TabbedHeaderRenderer) {
        const renderer = header.c4TabbedHeaderRenderer;
        channelTitle = renderer.title || '';
        if (renderer.avatar && renderer.avatar.thumbnails) {
          channelAvatar = renderer.avatar.thumbnails[renderer.avatar.thumbnails.length - 1].url;
        }
        if (renderer.banner && renderer.banner.thumbnails) {
          channelBanner = renderer.banner.thumbnails[renderer.banner.thumbnails.length - 1].url;
        }
        if (renderer.subscriberCountText) {
          channelSubs = renderer.subscriberCountText.simpleText || (renderer.subscriberCountText.runs && renderer.subscriberCountText.runs[0] && renderer.subscriberCountText.runs[0].text) || '';
        }
      } else if (header.pageHeaderRenderer) {
        const renderer = header.pageHeaderRenderer;
        const vm = renderer.content && renderer.content.pageHeaderViewModel;
        if (vm) {
          channelTitle = vm.title && vm.title.dynamicTextViewModel && vm.title.dynamicTextViewModel.text && vm.title.dynamicTextViewModel.text.content || '';
          if (vm.image && vm.image.decoratedAvatarViewModel && vm.image.decoratedAvatarViewModel.avatar && vm.image.decoratedAvatarViewModel.avatar.avatarViewModel && vm.image.decoratedAvatarViewModel.avatar.avatarViewModel.image && vm.image.decoratedAvatarViewModel.avatar.avatarViewModel.image.sources) {
            const srcs = vm.image.decoratedAvatarViewModel.avatar.avatarViewModel.image.sources;
            channelAvatar = srcs[srcs.length - 1].url;
          }
          if (vm.banner && vm.banner.imageBannerViewModel && vm.banner.imageBannerViewModel.image && vm.banner.imageBannerViewModel.image.sources) {
            const srcs = vm.banner.imageBannerViewModel.image.sources;
            channelBanner = srcs[srcs.length - 1].url;
          }
          if (vm.metadata && vm.metadata.contentMetadataViewModel && vm.metadata.contentMetadataViewModel.metadataRows) {
            const partsList = [];
            for (const row of vm.metadata.contentMetadataViewModel.metadataRows) {
              if (row.metadataParts) {
                for (const part of row.metadataParts) {
                  const text = part.text && part.text.content;
                  if (text && text.trim().length > 0) {
                    partsList.push(text.trim());
                  }
                }
              }
            }
            channelSubs = partsList.filter(p => p !== channelTitle).join(' · ');
          }
        }
      }
    }

    const meta = data.metadata && data.metadata.channelMetadataRenderer;
    if (meta) {
      if (!channelTitle) channelTitle = meta.title || '';
      if (!channelAvatar) channelAvatar = (meta.avatar && meta.avatar.thumbnails && meta.avatar.thumbnails[0].url) || '';
    }

    const allTabs = (data.contents && data.contents.twoColumnBrowseResultsRenderer && data.contents.twoColumnBrowseResultsRenderer.tabs) || [];
    const hasShorts = allTabs.some(t =>
      t.tabRenderer && (
        /^shorts$/i.test((t.tabRenderer.title || '').trim()) ||
        /\/shorts$/i.test(t.tabRenderer.endpoint?.commandMetadata?.webCommandMetadata?.url || '')
      )
    );

    let items = [];
    const sortTokens = {};
    const tab = allTabs.find(t => t.tabRenderer && t.tabRenderer.selected) ||
                allTabs[1] ||
                allTabs[0];
    
    const tabContent = tab && tab.tabRenderer && tab.tabRenderer.content;
    if (tabContent) {
      if (tabContent.richGridRenderer) {
        const rg = tabContent.richGridRenderer;
        if (rg.contents) items = rg.contents;
        const chipList =
          (rg.header && rg.header.chipBarViewModel && rg.header.chipBarViewModel.chips) ||
          (rg.header && rg.header.feedFilterChipBarRenderer && rg.header.feedFilterChipBarRenderer.contents) ||
          [];
        for (const chipItem of chipList) {
          const vm = chipItem.chipViewModel;
          const legacy = chipItem.chipCloudChipRenderer;
          const label = vm
            ? (vm.text || '')
            : (legacy ? extractInnerTubeText(legacy.text) : '');
          const tok = vm
            ? (vm.tapCommand?.innertubeCommand?.continuationCommand?.token || '')
            : (legacy?.navigationEndpoint?.continuationCommand?.token || '');
          const lower = label.toLowerCase().trim();
          if (!tok) continue;
          if (/m\u1edbi nh\u1ea5t|latest/i.test(lower)) sortTokens.latest = tok;
          else if (/ph\u1ed5 bi\u1ebfn|popular/i.test(lower)) sortTokens.popular = tok;
          else if (/c\u0169 nh\u1ea5t|oldest/i.test(lower)) sortTokens.oldest = tok;
        }
      } else if (tabContent.sectionListRenderer && tabContent.sectionListRenderer.contents) {
        const itemSec = tabContent.sectionListRenderer.contents[0].itemSectionRenderer;
        const grid = itemSec && itemSec.contents && itemSec.contents[0].gridRenderer;
        if (grid && grid.items) {
          items = grid.items;
        }
      }
    }

    const requestedSort = (req.query.sort || 'latest').toLowerCase();
    if (requestedSort !== 'latest' && sortTokens[requestedSort]) {
      const sortedData = await getChannelContinuationData(sortTokens[requestedSort]);
      const actions = sortedData.onResponseReceivedActions || [];
      const bodyAction =
        actions.find(a => a.reloadContinuationItemsCommand && a.reloadContinuationItemsCommand.slot === 'RELOAD_CONTINUATION_SLOT_BODY') ||
        actions.find(a => a.reloadContinuationItemsCommand && Array.isArray(a.reloadContinuationItemsCommand.continuationItems) && a.reloadContinuationItemsCommand.continuationItems.length > 1) ||
        actions.find(a => a.appendContinuationItemsAction);
      const sortedItems =
        bodyAction?.reloadContinuationItemsCommand?.continuationItems ||
        bodyAction?.appendContinuationItemsAction?.continuationItems;
      if (Array.isArray(sortedItems)) {
        items = sortedItems;
      }
    }

    const videos = [];
    for (const item of items) {
      const richContent = item.richItemRenderer && item.richItemRenderer.content;
      const v = (richContent && richContent.videoRenderer) || item.videoRenderer;
      const lockup = (richContent && richContent.lockupViewModel) || item.lockupViewModel;
      const shortsLockup = (richContent && richContent.shortsLockupViewModel) || item.shortsLockupViewModel;

      if (shortsLockup) {
        const parsedShort = parseSearchShortsLockup(shortsLockup);
        if (parsedShort) {
          parsedShort.author = channelTitle || '';
          parsedShort.authorUrl = `/channel/${channelId}`;
          videos.push(parsedShort);
        }
      } else if (v) {
        const videoId = v.videoId;
        const title = v.title && (v.title.simpleText || (v.title.runs && v.title.runs[0] && v.title.runs[0].text));
        const thumbnail = `/api/thumbnail?id=${videoId}`;
        const duration = v.lengthText && (v.lengthText.simpleText || (v.lengthText.runs && v.lengthText.runs[0] && v.lengthText.runs[0].text));
        const viewsText = v.viewCountText && (v.viewCountText.simpleText || (v.viewCountText.runs && v.viewCountText.runs[0] && v.viewCountText.runs[0].text));
        const ago = v.publishedTimeText && (v.publishedTimeText.simpleText || (v.publishedTimeText.runs && v.publishedTimeText.runs[0] && v.publishedTimeText.runs[0].text));
        const desc = v.descriptionSnippet && v.descriptionSnippet.runs && v.descriptionSnippet.runs.map(r => r.text).join('');

        videos.push({
          id: videoId,
          title: title || '',
          thumbnail,
          duration: duration || '',
          author: channelTitle || '',
          authorUrl: `/channel/${channelId}`,
          views: parseInnerTubeViews(viewsText),
          ago: ago || '',
          desc: desc || ''
        });
      } else if (lockup) {
        const videoId = lockup.contentId;
        const metaVM = lockup.metadata && lockup.metadata.lockupMetadataViewModel;
        const title = metaVM && metaVM.title && metaVM.title.content;
        const thumbnail = `/api/thumbnail?id=${videoId}`;
        
        let duration = '';
        const overlays = lockup.contentImage && lockup.contentImage.thumbnailViewModel && lockup.contentImage.thumbnailViewModel.overlays;
        if (overlays) {
          const bottomOverlay = overlays.find(o => o.thumbnailBottomOverlayViewModel);
          if (bottomOverlay && bottomOverlay.thumbnailBottomOverlayViewModel.badges) {
            const badge = bottomOverlay.thumbnailBottomOverlayViewModel.badges.find(b => b.thumbnailBadgeViewModel);
            if (badge) {
              duration = badge.thumbnailBadgeViewModel.text || '';
            }
          }
        }

        let viewsText = '';
        let ago = '';
        if (metaVM && metaVM.metadata && metaVM.metadata.contentMetadataViewModel && metaVM.metadata.contentMetadataViewModel.metadataRows) {
          const rows = metaVM.metadata.contentMetadataViewModel.metadataRows;
          if (rows[1] && rows[1].metadataParts) {
            const parts = rows[1].metadataParts;
            if (parts[0] && parts[0].text) viewsText = parts[0].text.content || '';
            if (parts[1] && parts[1].text) ago = parts[1].text.content || '';
          } else if (rows[0] && rows[0].metadataParts) {
            rows[0].metadataParts.forEach(p => {
              const text = p.text && p.text.content;
              if (text) {
                if (text.includes('lượt xem') || text.includes('view') || text.includes('views')) {
                  viewsText = text;
                } else if (!text.includes(channelTitle) && text.trim().length > 0) {
                  ago = text;
                }
              }
            });
          }
        }

        videos.push({
          id: videoId,
          title: title || '',
          thumbnail,
          duration: duration || '',
          author: channelTitle || '',
          authorUrl: `/channel/${channelId}`,
          views: parseInnerTubeViews(viewsText),
          ago: ago || '',
          desc: ''
        });
      }
    }

    const proxyAvatar = channelAvatar ? `/api/proxy-image?url=${encodeURIComponent(channelAvatar)}` : '';
    const proxyBanner = channelBanner ? `/api/proxy-image?url=${encodeURIComponent(channelBanner)}` : '';

    let continuationToken = '';
    const contItem = items.find(item => item.continuationItemRenderer);
    if (contItem && contItem.continuationItemRenderer.continuationEndpoint && contItem.continuationItemRenderer.continuationEndpoint.continuationCommand) {
      continuationToken = contItem.continuationItemRenderer.continuationEndpoint.continuationCommand.token || '';
    }

    res.json({
      success: true,
      channel: {
        id: channelId,
        title: channelTitle,
        avatar: proxyAvatar,
        banner: proxyBanner,
        subscribers: channelSubs,
        hasShorts
      },
      videos,
      continuationToken
    });
  } catch (error) {
    console.error('Channel API error:', error);
    res.status(500).json({ error: 'Failed to fetch channel data' });
  }
});

async function resolveChannelId(identifier) {
  let cleanId = identifier.trim();
  if (cleanId.startsWith('/')) cleanId = cleanId.slice(1);
  if (cleanId.startsWith('channel/')) cleanId = cleanId.replace('channel/', '');
  if (cleanId.startsWith('user/')) cleanId = cleanId.replace('user/', '');

  if (cleanId.startsWith('UC') && cleanId.length === 24) {
    return cleanId;
  }

  let url = `https://www.youtube.com/${cleanId}`;
  if (!cleanId.startsWith('@') && !cleanId.startsWith('user/')) {
    url = `https://www.youtube.com/@${cleanId}`;
  }

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7'
    }
  });

  if (!res.ok) throw new Error(`Failed to fetch channel page: ${url}`);
  const html = await res.text();

  const patterns = [
    /<link rel="canonical" href="https:\/\/www.youtube.com\/channel\/(UC[a-zA-Z0-9_-]{22})"/,
    /meta property="og:url" content="https:\/\/www.youtube.com\/channel\/(UC[a-zA-Z0-9_-]{22})"/,
    /"externalId":"(UC[a-zA-Z0-9_-]{22})"/,
    /"channelId":"(UC[a-zA-Z0-9_-]{22})"/,
    /"browseId":"(UC[a-zA-Z0-9_-]{22})"/
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return match[1];
  }

  throw new Error(`Could not resolve channel ID for ${identifier}`);
}

async function getChannelData(channelId, tabType = 'videos') {
  const url = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false';
  const body = {
    context: {
      client: {
        hl: "vi",
        gl: "VN",
        clientName: "WEB",
        clientVersion: "2.20260731.00.00",
        osName: "Windows",
        osVersion: "10.0",
        platform: "DESKTOP"
      }
    },
    browseId: channelId,
    params: tabType === 'shorts' ? "EgZzaG9ydHPyBgUKA5oBAA==" : "EgZ2aWRlb3PyBgQKAjoA"
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'accept': '*/*',
      'accept-language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
      'content-type': 'application/json',
      'origin': 'https://www.youtube.com',
      'referer': 'https://www.youtube.com/',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
      'x-youtube-client-name': '1',
      'x-youtube-client-version': '2.20260731.00.00'
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) throw new Error('Failed to fetch channel from InnerTube');
  const data = await res.json();
  return data;
}

// Search Facebook Reels API endpoint using multi-engine fallback (Bing, Yahoo, DuckDuckGo)
app.get('/api/search/facebook', async (req, res) => {
  const query = req.query.q;
  if (!query) {
    return res.status(400).json({ error: 'Missing query parameter' });
  }

  const engines = [
    {
      name: 'Yahoo France',
      url: `https://fr.search.yahoo.com/search?q=site:facebook.com/reel+${encodeURIComponent(query)}`
    },
    {
      name: 'Yahoo UK',
      url: `https://uk.search.yahoo.com/search?q=site:facebook.com/reel+${encodeURIComponent(query)}`
    },
    {
      name: 'Yahoo Germany',
      url: `https://de.search.yahoo.com/search?q=site:facebook.com/reel+${encodeURIComponent(query)}`
    },
    {
      name: 'Yahoo Spain',
      url: `https://es.search.yahoo.com/search?q=site:facebook.com/reel+${encodeURIComponent(query)}`
    },
    {
      name: 'Yahoo US',
      url: `https://search.yahoo.com/search?q=site:facebook.com/reel+${encodeURIComponent(query)}`
    },
    {
      name: 'Bing',
      url: `https://www.bing.com/search?q=site:facebook.com/reel+${encodeURIComponent(query)}`
    },
    {
      name: 'DuckDuckGo',
      url: `https://html.duckduckgo.com/html/?q=site:facebook.com/reel+${encodeURIComponent(query)}`
    }
  ];

  let lastError = null;

  for (const engine of engines) {
    try {
      console.log(`Trying Facebook search via ${engine.name}...`);
      const response = await fetchWithTimeout(engine.url, {
        timeout: 4000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5'
        }
      });

      if (!response.ok) {
        throw new Error(`${engine.name} returned status: ${response.status}`);
      }

      const html = await response.text();
      const aRegex = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
      let match;
      const videos = [];

      while ((match = aRegex.exec(html)) !== null && videos.length < 12) {
        let href = match[1];
        const aContent = match[2];

        // Decode RU parameter from Yahoo redirect URL
        const ruMatch = href.match(/RU=(https%3a%2f%2f[^/]+)/i);
        if (ruMatch) {
          href = decodeURIComponent(ruMatch[1]);
        }

        // Handle DuckDuckGo redirect URL format
        if (href.startsWith('/l/?') || href.includes('uddg=')) {
          const uddgMatch = href.match(/uddg=([^&]+)/);
          if (uddgMatch) {
            href = decodeURIComponent(uddgMatch[1]);
          }
        }

        if (href.includes('facebook.com/reel/')) {
          const reelIdMatch = href.match(/\/reel\/([0-9a-zA-Z_-]+)/);
          const reelId = reelIdMatch ? reelIdMatch[1] : '';

          if (reelId) {
            // Find titles matching headers or spans, generic fallbacks
            const titleMatch = aContent.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) ||
              aContent.match(/<span[^>]*>([\s\S]*?)<\/span>/) ||
              [null, ''];
            let title = titleMatch[1] ? titleMatch[1].replace(/<[^>]*>/g, '').trim() : '';
            title = decodeHtmlEntities(title);
            title = title.replace(/\s*-\s*Facebook\s*$/i, '');

            // De-duplicate reel IDs
            if (!videos.some(v => v.id === reelId)) {
              videos.push({
                id: reelId,
                title: title || `Facebook Reel ${reelId}`,
                url: `https://www.facebook.com/reel/${reelId}/`,
                thumbnail: '',
                duration: 'Reel',
                author: 'Facebook Creator',
                views: null,
                ago: null
              });
            }
          }
        }
      }

      if (videos.length > 0) {
        console.log(`Successfully found ${videos.length} videos from ${engine.name}`);
        return res.json({ success: true, videos });
      } else {
        console.log(`No videos found on ${engine.name}, trying next...`);
      }
    } catch (error) {
      console.warn(`Search via ${engine.name} failed:`, error.message);
      lastError = error;
    }
  }

  console.error('All search engines failed to return results.');
  res.status(500).json({
    error: 'Failed to perform Facebook search on all engines',
    details: lastError ? lastError.message : 'Unknown network error'
  });
});

// Proxy Video Stream endpoint using yt-dlp stdout pipe (fixes 403 Forbidden CDN issues)
app.get('/api/video/facebook', (req, res) => {
  const id = req.query.id;
  if (!id) {
    return res.status(400).send('Missing video ID');
  }

  // Security check to prevent command injection
  if (!/^[0-9a-zA-Z_-]+$/.test(id)) {
    return res.status(400).send('Invalid video ID format');
  }

  // Set response headers for direct MP4 stream
  res.setHeader('Content-Type', 'video/mp4');

  // Spawn yt-dlp process to stream video directly to stdout
  const { spawn } = require('child_process');
  const child = spawn('yt-dlp', [
    '-o', '-',
    '-f', 'mp4/best',
    `https://www.facebook.com/reel/${id}`
  ]);

  // Pipe yt-dlp stdout stream directly to express response
  child.stdout.pipe(res);

  // Log errors if any
  child.stderr.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg.includes('ERROR')) {
      console.error(`yt-dlp error for ID ${id}:`, msg);
    }
  });

  // Handle stream termination/disconnects safely to prevent crashes & save resources
  res.on('close', () => {
    if (!child.killed) {
      child.kill('SIGKILL');
    }
  });

  child.on('error', (err) => {
    console.error('Failed to start yt-dlp streaming:', err);
    if (!res.headersSent) {
      res.status(500).send('Streaming error');
    }
  });
});

// Catch-all route to serve index.html
app.get('*', (req, res) => {
  sendIndexHtml(res);
});

app.listen(PORT, HOST, () => {
  console.log(`==================================================`);
  console.log(`  YouTube No-Cookie Embed Server is running!`);
  console.log(`  Local URL: http://localhost:${PORT}`);
  if (LIVE_RELOAD) {
    console.log(`  Live Reload: ENABLED (watching public/ & server.js)`);
  }
  console.log(`==================================================`);
});

function parseInnerTubeViews(viewsText) {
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
}

async function getChannelContinuationData(token) {
  const url = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false';
  const body = {
    context: {
      client: {
        hl: "vi",
        gl: "VN",
        clientName: "WEB",
        clientVersion: "2.20260731.00.00",
        osName: "Windows",
        osVersion: "10.0",
        platform: "DESKTOP"
      }
    },
    continuation: token
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'accept': '*/*',
      'accept-language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
      'content-type': 'application/json',
      'origin': 'https://www.youtube.com',
      'referer': 'https://www.youtube.com/',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
      'x-youtube-client-name': '1',
      'x-youtube-client-version': '2.20260731.00.00'
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) throw new Error('Failed to fetch channel continuation from InnerTube');
  return res.json();
}

async function getSearchData(query, hl, gl, filter) {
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
        clientName: "WEB",
        clientVersion: "2.20260731.00.00",
        osName: "Windows",
        osVersion: "10.0",
        platform: "DESKTOP"
      }
    },
    query: effectiveQuery
  };

  const sp = SEARCH_FILTER_PARAMS[filter];
  if (sp) {
    body.params = sp;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) throw new Error('Failed to fetch search results from InnerTube');
  return res.json();
}

async function getSearchContinuationData(token) {
  const url = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
  const body = {
    context: {
      client: {
        hl: "vi",
        gl: "VN",
        clientName: "WEB",
        clientVersion: "2.20260731.00.00",
        osName: "Windows",
        osVersion: "10.0",
        platform: "DESKTOP"
      }
    },
    continuation: token
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) throw new Error('Failed to fetch search continuation from InnerTube');
  return res.json();
}

async function getWatchNextData(payload, hl = 'vi', gl = 'VN') {
  const url = 'https://www.youtube.com/youtubei/v1/next?prettyPrint=false';
  const body = {
    context: {
      client: {
        hl: hl === 'en' ? 'en' : 'vi',
        gl: gl === 'US' ? 'US' : 'VN',
        clientName: 'WEB',
        clientVersion: '2.20260731.00.00',
        osName: 'Windows',
        osVersion: '10.0',
        platform: 'DESKTOP'
      }
    },
    ...payload
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) throw new Error('Failed to fetch related videos from InnerTube');
  return res.json();
}

function parseRelatedItems(items) {
  const videos = [];
  let continuationToken = '';

  for (const item of items || []) {
    if (
      item.continuationItemRenderer &&
      item.continuationItemRenderer.continuationEndpoint &&
      item.continuationItemRenderer.continuationEndpoint.continuationCommand
    ) {
      continuationToken = item.continuationItemRenderer.continuationEndpoint.continuationCommand.token || '';
      continue;
    }

    if (item.lockupViewModel) {
      const lv = item.lockupViewModel;
      if (lv.contentType && lv.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO' && lv.contentType !== 'LOCKUP_CONTENT_TYPE_SHORT') continue;

      const videoId = lv.contentId;
      if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) continue;

      const metaVM = lv.metadata && lv.metadata.lockupMetadataViewModel;
      const title = (metaVM && metaVM.title && metaVM.title.content) || '';
      if (!title) continue;

      let duration = '';
      let isLive = false;
      let hasShortsBadge = lv.contentType === 'LOCKUP_CONTENT_TYPE_SHORT';
      const overlays =
        lv.contentImage &&
        lv.contentImage.thumbnailViewModel &&
        lv.contentImage.thumbnailViewModel.overlays;
      if (overlays) {
        const bottomOverlay = overlays.find((o) => o.thumbnailBottomOverlayViewModel);
        const badges = bottomOverlay && bottomOverlay.thumbnailBottomOverlayViewModel.badges;
        const badgeObj = badges && badges.find((b) => b.thumbnailBadgeViewModel);
        if (badgeObj && badgeObj.thumbnailBadgeViewModel) {
          const b = badgeObj.thumbnailBadgeViewModel;
          if (
            b.badgeStyle === 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' ||
            /tr\u1ef1c ti\u1ebfp|^live$/i.test((b.text || '').trim())
          ) {
            isLive = true;
          } else if (
            b.badgeStyle === 'THUMBNAIL_OVERLAY_BADGE_STYLE_SHORTS' ||
            /^shorts$/i.test((b.text || '').trim())
          ) {
            hasShortsBadge = true;
          } else {
            duration = b.text || '';
          }
        }
      }

      let author = '';
      let viewsText = '';
      let ago = '';
      const rows =
        metaVM &&
        metaVM.metadata &&
        metaVM.metadata.contentMetadataViewModel &&
        metaVM.metadata.contentMetadataViewModel.metadataRows;

      if (rows && rows.length > 0) {
        if (rows[0] && rows[0].metadataParts && rows[0].metadataParts[0] && rows[0].metadataParts[0].text) {
          author = rows[0].metadataParts[0].text.content || '';
        }
        const statRow = rows[1];
        if (statRow && statRow.metadataParts) {
          statRow.metadataParts.forEach((part, idx) => {
            const rawText = (part.text && part.text.content) || '';
            const a11y = part.accessibilityLabel || '';
            const probe = `${rawText} ${a11y}`;
            if (/tr\u01b0\u1edbc|ago/i.test(rawText)) {
              ago = rawText;
            } else if (
              /l\u01b0\u1ee3t xem|\u0111ang xem|views|view|watching/i.test(probe) ||
              (idx === 0 && /\d/.test(rawText))
            ) {
              viewsText = a11y || rawText;
              if (/\u0111ang xem|watching/i.test(probe)) isLive = true;
            } else if (!ago && rawText.trim()) {
              ago = rawText;
            }
          });
        }
      }

      const browseId =
        metaVM &&
        metaVM.image &&
        metaVM.image.decoratedAvatarViewModel &&
        metaVM.image.decoratedAvatarViewModel.rendererContext &&
        metaVM.image.decoratedAvatarViewModel.rendererContext.commandContext &&
        metaVM.image.decoratedAvatarViewModel.rendererContext.commandContext.onTap &&
        metaVM.image.decoratedAvatarViewModel.rendererContext.commandContext.onTap.innertubeCommand &&
        metaVM.image.decoratedAvatarViewModel.rendererContext.commandContext.onTap.innertubeCommand.browseEndpoint &&
        metaVM.image.decoratedAvatarViewModel.rendererContext.commandContext.onTap.innertubeCommand.browseEndpoint.browseId;

      const hasReelEndpoint = Boolean(
        lv.rendererContext &&
        lv.rendererContext.commandContext &&
        lv.rendererContext.commandContext.onTap &&
        lv.rendererContext.commandContext.onTap.innertubeCommand &&
        lv.rendererContext.commandContext.onTap.innertubeCommand.reelWatchEndpoint
      );
      const isShort = Boolean(
        hasShortsBadge ||
        hasReelEndpoint ||
        (!isLive && isDurationShort(duration, title))
      );

      videos.push({
        id: videoId,
        title,
        thumbnail: `/api/thumbnail?id=${videoId}`,
        duration: isShort && !duration ? 'Shorts' : duration,
        isLive,
        isShort,
        author,
        authorUrl: browseId ? `/channel/${browseId}` : '',
        views: parseInnerTubeViews(viewsText),
        ago,
        desc: ''
      });
    } else if (item.compactVideoRenderer) {
      const v = item.compactVideoRenderer;
      const videoId = v.videoId;
      if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) continue;

      const title =
        (v.title && (v.title.simpleText || (v.title.runs && v.title.runs.map((r) => r.text).join('')))) || '';
      const duration =
        (v.lengthText && (v.lengthText.simpleText || (v.lengthText.runs && v.lengthText.runs[0] && v.lengthText.runs[0].text))) || '';
      const viewsText =
        (v.viewCountText && (v.viewCountText.simpleText || (v.viewCountText.runs && v.viewCountText.runs.map((r) => r.text).join('')))) || '';
      const ago =
        (v.publishedTimeText && (v.publishedTimeText.simpleText || (v.publishedTimeText.runs && v.publishedTimeText.runs[0] && v.publishedTimeText.runs[0].text))) || '';
      const ownerRun = (v.longBylineText && v.longBylineText.runs && v.longBylineText.runs[0]) ||
        (v.shortBylineText && v.shortBylineText.runs && v.shortBylineText.runs[0]);
      const browseId =
        ownerRun &&
        ownerRun.navigationEndpoint &&
        ownerRun.navigationEndpoint.browseEndpoint &&
        ownerRun.navigationEndpoint.browseEndpoint.browseId;
      const isLive = !duration && /\u0111ang xem|watching/i.test(viewsText);
      const hasShortsOverlay = Boolean(
        v.thumbnailOverlays &&
          v.thumbnailOverlays.some(
            (o) => o.thumbnailOverlayTimeStatusRenderer && o.thumbnailOverlayTimeStatusRenderer.style === 'SHORTS'
          )
      );
      const isShort = Boolean(
        (v.navigationEndpoint && v.navigationEndpoint.reelWatchEndpoint) ||
        hasShortsOverlay ||
        (!isLive && isDurationShort(duration, title))
      );

      videos.push({
        id: videoId,
        title,
        thumbnail: `/api/thumbnail?id=${videoId}`,
        duration: isShort && !duration ? 'Shorts' : duration,
        isLive,
        isShort,
        author: (ownerRun && ownerRun.text) || '',
        authorUrl: browseId ? `/channel/${browseId}` : '',
        views: parseInnerTubeViews(viewsText),
        ago,
        desc: ''
      });
    }
  }

  return { videos, continuationToken };
}

function stripBidi(str) {
  return String(str || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
}

function parseWatchVideoInfo(data, videoId) {
  const contents =
    (data &&
      data.contents &&
      data.contents.twoColumnWatchNextResults &&
      data.contents.twoColumnWatchNextResults.results &&
      data.contents.twoColumnWatchNextResults.results.results &&
      data.contents.twoColumnWatchNextResults.results.results.contents) ||
    [];

  const primary = contents.find((c) => c.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer;
  const secondary = contents.find((c) => c.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer;
  if (!primary && !secondary) return null;

  const title =
    (primary &&
      primary.title &&
      (primary.title.simpleText || (primary.title.runs && primary.title.runs.map((r) => r.text).join('')))) ||
    '';

  const vc = primary && primary.viewCount && primary.viewCount.videoViewCountRenderer;
  const viewsText =
    (vc &&
      ((vc.viewCount &&
        (vc.viewCount.simpleText || (vc.viewCount.runs && vc.viewCount.runs.map((r) => r.text).join('')))) ||
        (vc.shortViewCount &&
          (vc.shortViewCount.simpleText ||
            (vc.shortViewCount.runs && vc.shortViewCount.runs.map((r) => r.text).join('')))))) ||
    '';
  const isLive = Boolean((vc && vc.isLive) || /\u0111ang xem|watching/i.test(viewsText));
  const ago =
    (primary &&
      ((primary.relativeDateText && primary.relativeDateText.simpleText) ||
        (primary.dateText && primary.dateText.simpleText))) ||
    '';

  let author = '';
  let browseId = '';
  let subscribers = '';
  let avatarUrl = '';

  const owner = secondary && secondary.owner && secondary.owner.videoOwnerRenderer;
  if (owner) {
    if (owner.title) {
      author =
        owner.title.simpleText || (owner.title.runs && owner.title.runs.map((r) => r.text).join('')) || '';
      const titleRun = owner.title.runs && owner.title.runs[0];
      browseId =
        (owner.navigationEndpoint &&
          owner.navigationEndpoint.browseEndpoint &&
          owner.navigationEndpoint.browseEndpoint.browseId) ||
        (titleRun &&
          titleRun.navigationEndpoint &&
          titleRun.navigationEndpoint.browseEndpoint &&
          titleRun.navigationEndpoint.browseEndpoint.browseId) ||
        '';
    }
    if (owner.subscriberCountText) {
      subscribers =
        owner.subscriberCountText.simpleText ||
        (owner.subscriberCountText.runs && owner.subscriberCountText.runs.map((r) => r.text).join('')) ||
        '';
    }
    if (owner.thumbnail && owner.thumbnail.thumbnails && owner.thumbnail.thumbnails.length > 0) {
      avatarUrl = owner.thumbnail.thumbnails[owner.thumbnail.thumbnails.length - 1].url || '';
    }

    if (!author && owner.attributedTitle) {
      const collabItems =
        owner.attributedTitle.commandRuns?.[0]?.onTap?.innertubeCommand?.showDialogCommand?.panelLoadingStrategy
          ?.inlineContent?.dialogViewModel?.customContent?.listViewModel?.listItems || [];
      const firstCollab = collabItems[0] && collabItems[0].listItemViewModel;
      if (firstCollab) {
        author = stripBidi(firstCollab.title && firstCollab.title.content);
        const subRaw = stripBidi(firstCollab.subtitle && firstCollab.subtitle.content);
        if (subRaw) {
          const parts = subRaw.split('•').map((p) => stripBidi(p)).filter(Boolean);
          const subPart = parts.find((p) => /ng\u01b0\u1eddi \u0111\u0103ng k\u00fd|subscriber/i.test(p)) || parts[parts.length - 1];
          if (subPart && !subPart.startsWith('@')) subscribers = subPart;
        }
        browseId =
          browseId ||
          firstCollab.leadingAccessory?.avatarViewModel?.endpoint?.innertubeCommand?.browseEndpoint?.browseId ||
          '';
        avatarUrl =
          avatarUrl ||
          firstCollab.leadingAccessory?.avatarViewModel?.image?.sources?.[0]?.url ||
          '';
      }
      if (!author) {
        author = stripBidi(owner.attributedTitle.content);
      }
    }
    if (!avatarUrl) {
      avatarUrl =
        owner.avatarStack?.avatarStackViewModel?.avatars?.[0]?.avatarViewModel?.image?.sources?.[0]?.url || '';
    }
  }

  const desc =
    (secondary &&
      ((secondary.attributedDescription && secondary.attributedDescription.content) ||
        (secondary.description &&
          secondary.description.runs &&
          secondary.description.runs.map((r) => r.text).join('')))) ||
    '';

  return {
    id: videoId,
    title,
    thumbnail: `/api/thumbnail?id=${videoId}`,
    author,
    authorUrl: browseId ? `/channel/${browseId}` : '',
    authorAvatar: avatarUrl ? `/api/proxy-image?url=${encodeURIComponent(avatarUrl)}` : '',
    subscribers,
    views: parseInnerTubeViews(viewsText),
    isLive,
    ago,
    desc
  };
}

async function getBrowseData(payload, hl = 'vi', gl = 'VN') {
  const url = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false';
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
    ...payload,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error('Failed to fetch playlist from InnerTube');
  return res.json();
}

function parseLockupPlaylistVideo(lv) {
  if (!lv || (lv.contentType && lv.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO')) return null;
  const videoId = lv.contentId;
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

  const metaVM = lv.metadata && lv.metadata.lockupMetadataViewModel;
  const title = (metaVM && metaVM.title && metaVM.title.content) || '';
  if (!title) return null;

  let duration = '';
  let isLive = false;
  const overlays =
    lv.contentImage &&
    lv.contentImage.thumbnailViewModel &&
    lv.contentImage.thumbnailViewModel.overlays;
  if (overlays) {
    const bottomOverlay = overlays.find((o) => o.thumbnailBottomOverlayViewModel);
    const badges = bottomOverlay && bottomOverlay.thumbnailBottomOverlayViewModel.badges;
    const badgeObj = badges && badges.find((b) => b.thumbnailBadgeViewModel);
    if (badgeObj && badgeObj.thumbnailBadgeViewModel) {
      const b = badgeObj.thumbnailBadgeViewModel;
      if (
        b.badgeStyle === 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' ||
        /tr\u1ef1c ti\u1ebfp|^live$/i.test((b.text || '').trim())
      ) {
        isLive = true;
      } else {
        duration = b.text || '';
      }
    }
  }

  let author = '';
  let browseId = '';
  let viewsText = '';
  let ago = '';
  const rows =
    metaVM &&
    metaVM.metadata &&
    metaVM.metadata.contentMetadataViewModel &&
    metaVM.metadata.contentMetadataViewModel.metadataRows;

  if (rows && rows.length > 0) {
    const authorPart = rows[0] && rows[0].metadataParts && rows[0].metadataParts[0];
    if (authorPart && authorPart.text) {
      author = authorPart.text.content || '';
      browseId =
        authorPart.text.commandRuns?.[0]?.onTap?.innertubeCommand?.browseEndpoint?.browseId || '';
    }
    const statRow = rows[1];
    if (statRow && statRow.metadataParts) {
      statRow.metadataParts.forEach((part, idx) => {
        const rawText = (part.text && part.text.content) || '';
        const a11y = part.accessibilityLabel || '';
        const probe = `${rawText} ${a11y}`;
        if (/tr\u01b0\u1edbc|ago/i.test(rawText)) {
          ago = rawText;
        } else if (
          /l\u01b0\u1ee3t xem|\u0111ang xem|views|view|watching/i.test(probe) ||
          (idx === 0 && /\d/.test(rawText))
        ) {
          viewsText = a11y || rawText;
          if (/\u0111ang xem|watching/i.test(probe)) isLive = true;
        } else if (!ago && rawText.trim()) {
          ago = rawText;
        }
      });
    }
  }

  if (!browseId) {
    browseId =
      metaVM?.image?.decoratedAvatarViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand
        ?.browseEndpoint?.browseId || '';
  }

  return {
    id: videoId,
    title,
    thumbnail: `/api/thumbnail?id=${videoId}`,
    duration,
    isLive,
    author,
    authorUrl: browseId ? `/channel/${browseId}` : '',
    views: parseInnerTubeViews(viewsText),
    ago,
    desc: '',
  };
}

function parsePlaylistVideoRenderer(v) {
  if (!v || !v.videoId) return null;
  const videoId = v.videoId;
  const title = extractInnerTubeText(v.title);
  const duration = extractInnerTubeText(v.lengthText);
  const ownerRun = v.shortBylineText && v.shortBylineText.runs && v.shortBylineText.runs[0];
  const browseId = ownerRun?.navigationEndpoint?.browseEndpoint?.browseId || '';
  const infoText = extractInnerTubeText(v.videoInfo);
  let viewsText = '';
  let ago = '';
  if (infoText) {
    const parts = infoText.split('•').map((s) => s.trim());
    viewsText = parts[0] || '';
    ago = parts[1] || '';
  }

  return {
    id: videoId,
    title: title || '',
    thumbnail: `/api/thumbnail?id=${videoId}`,
    duration: duration || '',
    isLive: false,
    author: (ownerRun && ownerRun.text) || '',
    authorUrl: browseId ? `/channel/${browseId}` : '',
    views: parseInnerTubeViews(viewsText),
    ago,
    desc: '',
  };
}

function extractBrowseContinuationToken(item) {
  if (!item) return '';
  if (item.continuationItemViewModel) {
    return (
      item.continuationItemViewModel.continuationCommand?.innertubeCommand?.continuationCommand?.token || ''
    );
  }
  if (item.continuationItemRenderer) {
    return item.continuationItemRenderer.continuationEndpoint?.continuationCommand?.token || '';
  }
  return '';
}

function parsePlaylistItems(items) {
  const videos = [];
  const seen = new Set();
  let continuationToken = '';

  for (const item of items || []) {
    const token = extractBrowseContinuationToken(item);
    if (token) {
      continuationToken = token;
      continue;
    }

    if (item.itemSectionRenderer && Array.isArray(item.itemSectionRenderer.contents)) {
      const sub = parsePlaylistItems(item.itemSectionRenderer.contents);
      for (const v of sub.videos) {
        if (!seen.has(v.id)) {
          seen.add(v.id);
          videos.push(v);
        }
      }
      if (sub.continuationToken) continuationToken = sub.continuationToken;
      continue;
    }

    if (item.playlistVideoListRenderer && Array.isArray(item.playlistVideoListRenderer.contents)) {
      const sub = parsePlaylistItems(item.playlistVideoListRenderer.contents);
      for (const v of sub.videos) {
        if (!seen.has(v.id)) {
          seen.add(v.id);
          videos.push(v);
        }
      }
      if (sub.continuationToken) continuationToken = sub.continuationToken;
      continue;
    }

    let parsed = null;
    if (item.lockupViewModel) {
      parsed = parseLockupPlaylistVideo(item.lockupViewModel);
    } else if (item.playlistVideoRenderer) {
      parsed = parsePlaylistVideoRenderer(item.playlistVideoRenderer);
    }

    if (parsed && !seen.has(parsed.id)) {
      seen.add(parsed.id);
      videos.push(parsed);
    }
  }

  return { videos, continuationToken };
}

function parsePlaylistHeader(data, listId) {
  let title = '';
  let author = '';
  let authorBrowseId = '';
  let authorAvatar = '';
  let videoCountText = '';
  let viewCountText = '';

  const pageVM = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;
  if (pageVM) {
    title = pageVM.title?.dynamicTextViewModel?.text?.content || '';
    const rows = pageVM.metadata?.contentMetadataViewModel?.metadataRows || [];
    for (const row of rows) {
      for (const part of row.metadataParts || []) {
        if (part.avatarStack?.avatarStackViewModel) {
          const stack = part.avatarStack.avatarStackViewModel;
          const rawAuthor = stack.text?.content || '';
          author = rawAuthor.replace(/^c\u1ee7a\s+/i, '').replace(/^by\s+/i, '').trim();
          authorBrowseId =
            stack.text?.commandRuns?.[0]?.onTap?.innertubeCommand?.browseEndpoint?.browseId ||
            stack.rendererContext?.commandContext?.onTap?.innertubeCommand?.browseEndpoint?.browseId ||
            '';
          authorAvatar = stack.avatars?.[0]?.avatarViewModel?.image?.sources?.[0]?.url || '';
        } else if (part.text?.content) {
          const txt = part.text.content.trim();
          if (/video/i.test(txt)) {
            videoCountText = txt;
          } else if (/l\u01b0\u1ee3t xem|view/i.test(txt)) {
            viewCountText = txt;
          }
        }
      }
    }
  }

  const plHeader = data?.header?.playlistHeaderRenderer;
  if (plHeader) {
    if (!title) title = extractInnerTubeText(plHeader.title);
    if (!author) author = extractInnerTubeText(plHeader.ownerText);
    if (!authorBrowseId) {
      authorBrowseId = plHeader.ownerEndpoint?.browseEndpoint?.browseId || '';
    }
    if (!videoCountText) videoCountText = extractInnerTubeText(plHeader.numVideosText);
    if (!viewCountText) videoCountText = extractInnerTubeText(plHeader.viewCountText);
  }

  const meta = data?.metadata?.playlistMetadataRenderer;
  if (meta && !title) {
    title = meta.title || '';
  }

  return {
    id: listId,
    title: title || `Danh s\u00e1ch ph\u00e1t ${listId}`,
    author,
    authorUrl: authorBrowseId ? `/channel/${authorBrowseId}` : '',
    authorAvatar: authorAvatar ? `/api/proxy-image?url=${encodeURIComponent(authorAvatar)}` : '',
    videoCountText,
    viewCountText,
  };
}




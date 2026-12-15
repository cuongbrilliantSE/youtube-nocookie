const { corsHeaders, rateLimit, tooManyRequests } = require('../lib/http');
const dns = require('dns');
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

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

const fetchBrowsePlaylist = async (payload, hl = 'vi', gl = 'VN') => {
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
};

const parseLockupVideo = (lv) => {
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
};

const parsePlaylistVideoRenderer = (v) => {
  if (!v || !v.videoId) return null;
  const videoId = v.videoId;
  const title = extractText(v.title);
  const duration = extractText(v.lengthText);
  const ownerRun = v.shortBylineText && v.shortBylineText.runs && v.shortBylineText.runs[0];
  const browseId = ownerRun?.navigationEndpoint?.browseEndpoint?.browseId || '';
  const infoText = extractText(v.videoInfo);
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
};

const extractContinuationToken = (item) => {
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
};

const parsePlaylistItems = (items) => {
  const videos = [];
  const seen = new Set();
  let continuationToken = '';

  for (const item of items || []) {
    const token = extractContinuationToken(item);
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
      parsed = parseLockupVideo(item.lockupViewModel);
    } else if (item.playlistVideoRenderer) {
      parsed = parsePlaylistVideoRenderer(item.playlistVideoRenderer);
    }

    if (parsed && !seen.has(parsed.id)) {
      seen.add(parsed.id);
      videos.push(parsed);
    }
  }

  return { videos, continuationToken };
};

const parsePlaylistHeader = (data, listId) => {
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
    if (!title) title = extractText(plHeader.title);
    if (!author) author = extractText(plHeader.ownerText);
    if (!authorBrowseId) {
      authorBrowseId = plHeader.ownerEndpoint?.browseEndpoint?.browseId || '';
    }
    if (!videoCountText) videoCountText = extractText(plHeader.numVideosText);
    if (!viewCountText) viewCountText = extractText(plHeader.viewCountText);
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
};

exports.handler = async function (event) {
  const headers = corsHeaders(event, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  const successHeaders = Object.assign({}, headers, {
    'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
  });

  const retryAfter = rateLimit(event, 'playlist', 60, 60000);
  if (retryAfter) return tooManyRequests(event, retryAfter, true);

  try {
    const params = event.queryStringParameters || {};
    const hl = params.hl || 'vi';
    const gl = params.gl || 'VN';

    if (params.token) {
      if (typeof params.token !== 'string' || params.token.length > 8192) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid continuation token' }) };
      }
      const data = await fetchBrowsePlaylist({ continuation: params.token }, hl, gl);
      const items =
        data?.onResponseReceivedActions?.[0]?.appendContinuationItemsAction?.continuationItems || [];
      const parsed = parsePlaylistItems(items);
      return {
        statusCode: 200,
        headers: successHeaders,
        body: JSON.stringify({ success: true, ...parsed }),
      };
    }

    const rawList = (params.list || params.id || '').trim();
    if (!rawList || !/^[a-zA-Z0-9_-]{10,200}$/.test(rawList)) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Invalid or missing playlist ID' }),
      };
    }

    const listId = rawList.startsWith('VL') ? rawList.slice(2) : rawList;
    const browseId = rawList.startsWith('VL') ? rawList : `VL${rawList}`;
    const data = await fetchBrowsePlaylist({ browseId }, hl, gl);

    const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
    const sections = tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];
    const parsed = parsePlaylistItems(sections);
    const playlist = parsePlaylistHeader(data, listId);

    return {
      statusCode: 200,
      headers: successHeaders,
      body: JSON.stringify({
        success: true,
        playlist,
        ...parsed,
      }),
    };
  } catch (error) {
    console.error('Playlist API error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Failed to fetch playlist data' }),
    };
  }
};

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

const fetchWatchNext = async (payload, hl = 'vi', gl = 'VN') => {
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

  if (!res.ok) throw new Error('Failed to fetch related videos from InnerTube');
  return res.json();
};

const parseRelatedItems = (items) => {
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
      if (lv.contentType && lv.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') continue;

      const videoId = lv.contentId;
      if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) continue;

      const metaVM = lv.metadata && lv.metadata.lockupMetadataViewModel;
      const title = (metaVM && metaVM.title && metaVM.title.content) || '';
      if (!title) continue;

      let duration = '';
      let isLive = false;
      let hasShortsBadge = false;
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
          const iconName = b.icon?.sources?.[0]?.clientResource?.imageName || '';
          if (iconName === 'SHORTS' || /^shorts$/i.test((b.text || '').trim())) {
            hasShortsBadge = true;
          }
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
      const durMatch = String(duration || '').trim().match(/^(\d+):(\d{2})$/);
      const durSecs = durMatch ? Number(durMatch[1]) * 60 + Number(durMatch[2]) : null;
      const isShort = Boolean(
        hasShortsBadge ||
        (lv.contentType && lv.contentType.includes('SHORT')) ||
        lv.rendererContext?.commandContext?.onTap?.innertubeCommand?.reelWatchEndpoint ||
        (!isLive && durSecs !== null && durSecs > 0 && (durSecs <= 60 || (durSecs <= 90 && /#shorts\b|\bshorts\b/i.test(title))))
      );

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

      const avatarSrcs =
        metaVM &&
        metaVM.image &&
        metaVM.image.decoratedAvatarViewModel &&
        metaVM.image.decoratedAvatarViewModel.avatar &&
        metaVM.image.decoratedAvatarViewModel.avatar.avatarViewModel &&
        metaVM.image.decoratedAvatarViewModel.avatar.avatarViewModel.image &&
        metaVM.image.decoratedAvatarViewModel.avatar.avatarViewModel.image.sources;
      const avatarUrl = avatarSrcs && avatarSrcs.length ? avatarSrcs[avatarSrcs.length - 1].url : '';

      videos.push({
        id: videoId,
        title,
        thumbnail: `/api/thumbnail?id=${videoId}`,
        duration: isShort && !duration ? 'Shorts' : duration,
        isLive,
        isShort,
        author,
        authorUrl: browseId ? `/channel/${browseId}` : '',
        authorAvatar: avatarUrl ? `/api/proxy-image?url=${encodeURIComponent(avatarUrl.startsWith('//') ? `https:${avatarUrl}` : avatarUrl)}` : '',
        views: parseInnerTubeViews(viewsText),
        ago,
        desc: '',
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
      const durMatch = String(duration || '').trim().match(/^(\d+):(\d{2})$/);
      const durSecs = durMatch ? Number(durMatch[1]) * 60 + Number(durMatch[2]) : null;
      const isShort = Boolean(
        v.navigationEndpoint?.reelWatchEndpoint ||
        (!isLive && durSecs !== null && durSecs > 0 && (durSecs <= 60 || (durSecs <= 90 && /#shorts\b|\bshorts\b/i.test(title))))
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
        authorAvatar: channelAvatarPath(v),
        views: parseInnerTubeViews(viewsText),
        ago,
        desc: '',
      });
    }
  }

  return { videos, continuationToken };
};


const channelAvatarPath = (v) => {
  const thumbs = v && v.channelThumbnailSupportedRenderers &&
    v.channelThumbnailSupportedRenderers.channelThumbnailWithLinkRenderer &&
    v.channelThumbnailSupportedRenderers.channelThumbnailWithLinkRenderer.thumbnail &&
    v.channelThumbnailSupportedRenderers.channelThumbnailWithLinkRenderer.thumbnail.thumbnails;
  const url = thumbs && thumbs.length ? thumbs[thumbs.length - 1].url : '';
  return url ? `/api/proxy-image?url=${encodeURIComponent(url.startsWith('//') ? `https:${url}` : url)}` : '';
};

const stripBidi = (str) => String(str || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();

const parseWatchVideoInfo = (data, videoId) => {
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

    // Newer multi-channel / collaborator layout uses attributedTitle + avatarStack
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
    desc,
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

  const retryAfter = rateLimit(event, 'related', 60, 60000);
  if (retryAfter) return tooManyRequests(event, retryAfter, true);

  try {
    const params = event.queryStringParameters || {};
    const hl = params.hl || 'vi';
    const gl = params.gl || 'VN';

    if (params.token) {
      if (typeof params.token !== 'string' || params.token.length > 8192) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid continuation token' }) };
      }
      const data = await fetchWatchNext({ continuation: params.token }, hl, gl);
      const items =
        (data.onResponseReceivedEndpoints &&
          data.onResponseReceivedEndpoints[0] &&
          data.onResponseReceivedEndpoints[0].appendContinuationItemsAction &&
          data.onResponseReceivedEndpoints[0].appendContinuationItemsAction.continuationItems) ||
        [];
      const parsed = parseRelatedItems(items);
      return {
        statusCode: 200,
        headers: successHeaders,
        body: JSON.stringify({ success: true, ...parsed }),
      };
    }

    const id = params.id;
    if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Invalid or missing video id' }),
      };
    }

    const data = await fetchWatchNext({ videoId: id }, hl, gl);
    const results =
      (data.contents &&
        data.contents.twoColumnWatchNextResults &&
        data.contents.twoColumnWatchNextResults.secondaryResults &&
        data.contents.twoColumnWatchNextResults.secondaryResults.secondaryResults &&
        data.contents.twoColumnWatchNextResults.secondaryResults.secondaryResults.results) ||
      [];

    const parsed = parseRelatedItems(results);
    const video = parseWatchVideoInfo(data, id);
    return {
      statusCode: 200,
      headers: successHeaders,
      body: JSON.stringify({ success: true, video, ...parsed }),
    };
  } catch (error) {
    console.error('Related API error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Failed to fetch related videos' }),
    };
  }
};

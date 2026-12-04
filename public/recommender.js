(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = factory();
    } else {
        root.YeutubeRecommender = factory();
    }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    const MAX_HISTORY_ITEMS = 50;

    // Vietnamese + English stopwords & YouTube title boilerplate words
    const STOPWORDS = new Set([
        // Vietnamese
        'và', 'của', 'cho', 'với', 'trong', 'những', 'các', 'một', 'này', 'đó', 'đây', 'kia',
        'khi', 'được', 'không', 'như', 'từ', 'trên', 'dưới', 'về', 'ra', 'vào', 'lên', 'xuống',
        'đến', 'tới', 'tại', 'theo', 'cách', 'làm', 'sao', 'nhất', 'rất', 'quá', 'lắm', 'cùng', 'nhiều',
        'hơn', 'mới', 'xem', 'nghe', 'hay', 'cực', 'siêu', 'phần', 'tập', 'ngày', 'tháng', 'năm',
        'của', 'bị', 'bởi', 'vì', 'nên', 'nhưng', 'hoặc', 'hay', 'là', 'có', 'đã', 'đang', 'sẽ',
        'rồi', 'chỉ', 'cũng', 'vẫn', 'còn', 'thì', 'mà', 'để', 'qua', 'lại', 'người', 'mình',
        'bạn', 'anh', 'em', 'chị', 'tôi', 'chúng', 'ta', 'họ', 'nó', 'ai', 'gì', 'nào', 'đâu',
        'bao', 'nhiêu', 'mấy', 'lần', 'cái', 'chiếc', 'con', 'việc', 'chuyện', 'điều', 'thứ',
        'tất', 'cả', 'mọi', 'mỗi', 'vài', 'hết', 'xong', 'luôn', 'ngay', 'liền', 'vừa', 'mới',
        'nhé', 'nha', 'nhỉ', 'chứ', 'ơi', 'ạ', 'ừ', 'vâng', 'thật', 'sự', 'kiểu', 'dạng',
        'hiện', 'nay', 'giờ', 'hôm', 'qua', 'mai', 'tuần', 'tổng', 'hợp', 'bắt', 'đầu',
        'tiếp', 'tục', 'cuối', 'đầu', 'tiên', 'cực', 'kỳ', 'đỉnh', 'cao', 'chuẩn', 'xịn',
        // English & YouTube generic terms
        'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'how', 'why', 'when',
        'where', 'who', 'are', 'was', 'were', 'been', 'have', 'has', 'had', 'will', 'would',
        'can', 'could', 'should', 'into', 'onto', 'over', 'under', 'about', 'after', 'before',
        'your', 'you', 'our', 'their', 'his', 'her', 'its', 'not', 'but', 'all', 'any', 'some',
        'more', 'most', 'other', 'than', 'then', 'too', 'very', 'just', 'only', 'also', 'out',
        'official', 'video', 'videos', 'clip', 'clips', 'mv', 'audio', 'lyrics', 'lyric',
        'vietsub', 'sub', 'engsub', 'karaoke', 'hd', 'fhd', 'uhd', '4k', '8k', '1080p', '720p',
        'full', 'live', 'stream', 'episode', 'ep', 'part', 'vol', 'ver', 'version', 'feat', 'ft',
        'prod', 'channel', 'youtube', 'tiktok', 'shorts', 'short', 'trending', 'xuhuong', 'hot',
        'top', 'best', 'new', 'views', 'view', 'triệu', 'tỷ', 'nghìn'
    ]);

    const BOILERPLATE_SEGMENT_RE = /^(?:official\s*(?:music\s*)?(?:video|mv|audio|lyric\s*video|visualizer)?|music\s*video|lyric\s*video|lyrics|vietsub(?:\s*\+\s*kara)?|thuy\u1ebft\s*minh|l\u1ed3ng\s*ti\u1ebfng|full\s*hd|4k(?:\s*ultra\s*hd)?|hd|karaoke|audio|teaser|trailer\s*official)$/i;

    const BRACKET_NOISE_RE = /[\[\(][^\]\)]*(?:official|vietsub|thuy\u1ebft\s*minh|l\u1ed3ng\s*ti\u1ebfng|lyric|karaoke|full\s*hd|4k|1080p|hd|audio|mv\s*ch\u00ednh\s*th\u1ee9c|b\u1ea3n\s*\u0111\u1eb9p)[^\]\)]*[\]\)]/gi;

    const EPISODE_NOISE_RE = /\b(?:t\u1eadp|ep\.?|episode|ph\u1ea7n|part|vol\.?|s\u1ed1)\s*#?\d+(?:\s*[\-\/]\s*\d+)?\b/gi;

    function normalizeSpace(str) {
        return String(str || '').replace(/\s+/g, ' ').trim();
    }

    function normalizeKey(str) {
        return normalizeSpace(str).toLowerCase();
    }

    function isPlaceholderTitle(title, id) {
        if (!title) return true;
        const t = normalizeSpace(title);
        if (!t) return true;
        if (id && t.toLowerCase() === `video ${String(id).toLowerCase()}`) return true;
        if (/^video\s+[a-z0-9_-]{11}$/i.test(t)) return true;
        if (/^đang tải thông tin video/i.test(t)) return true;
        return false;
    }

    function isValidChannelName(name) {
        if (!name) return false;
        const n = normalizeKey(name);
        if (!n || n === 'không rõ kênh' || n === 'unknown' || n === 'youtube') return false;
        return true;
    }

    function parseDurationSeconds(durationStr) {
        if (!durationStr || typeof durationStr !== 'string') return null;
        const clean = durationStr.trim();
        if (!/^\d+(?::\d{1,2}){1,2}$/.test(clean)) return null;
        const parts = clean.split(':').map(Number);
        if (parts.some(isNaN)) return null;
        if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
        if (parts.length === 2) return parts[0] * 60 + parts[1];
        return null;
    }

    function getDurationBucket(seconds, isLive) {
        if (isLive) return 'live';
        if (seconds === null || seconds === undefined) return 'medium';
        if (seconds < 240) return 'short';      // < 4m
        if (seconds <= 1200) return 'medium';   // 4m - 20m
        return 'long';                          // > 20m
    }

    function parseFreshnessBoost(agoStr) {
        if (!agoStr) return 0.25;
        const s = agoStr.toLowerCase();
        if (/ph\u00fat|minute|gi\u00e2y|second|v\u1eeba\s*xong|just\s*now/i.test(s)) return 1.0;
        if (/gi\u1edd|ti\u1ebfng|hour/i.test(s)) return 0.92;
        if (/ng\u00e0y|day|h\u00f4m\s*qua|yesterday/i.test(s)) {
            const m = s.match(/(\d+)/);
            const days = m ? parseInt(m[1], 10) : 1;
            return days <= 3 ? 0.82 : 0.68;
        }
        if (/tu\u1ea7n|week/i.test(s)) return 0.55;
        if (/th\u00e1ng|month/i.test(s)) {
            const m = s.match(/(\d+)/);
            const months = m ? parseInt(m[1], 10) : 1;
            return months <= 3 ? 0.4 : 0.25;
        }
        if (/n\u0103m|year/i.test(s)) return 0.12;
        return 0.25;
    }

    function cleanTitleForExtraction(rawTitle, authorName) {
        if (!rawTitle) return '';
        let t = String(rawTitle);
        t = t.replace(BRACKET_NOISE_RE, ' ');
        t = t.replace(/#(?:shorts|short|trending|xuhuong|fyp|viral)\b/gi, ' ');
        t = t.replace(/#([\p{L}\p{N}_]+)/gu, ' $1 ');
        t = t.replace(EPISODE_NOISE_RE, ' ');
        t = t.replace(/\b20(?:1\d|2\d|30)\b/g, ' ');
        if (isValidChannelName(authorName)) {
            const escapedAuthor = authorName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (escapedAuthor.length >= 3) {
                t = t.replace(new RegExp(`(?:^|[|\\-–—•:])\\s*${escapedAuthor}\\s*(?=$|[|\\-–—•:])`, 'gi'), ' | ');
            }
        }
        return normalizeSpace(t);
    }

    function tokenizeWords(text) {
        if (!text) return [];
        const matches = String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
        return matches.filter(w => {
            if (w.length < 2) return false;
            if (/^\d+$/.test(w)) return false;
            return true;
        });
    }

    function extractContentFeatures(title, desc, author) {
        const result = {
            tokens: [],
            bigrams: [],
            segments: []
        };
        if (isPlaceholderTitle(title)) return result;

        const cleaned = cleanTitleForExtraction(title, author);
        const rawSegments = cleaned
            .split(/\s*(?:\||\/|•|·|\s[-–—]\s|:)\s*/g)
            .map(s => normalizeSpace(s.replace(/[\[\]\(\)"'“”‘’!?.,;~]+/g, ' ')))
            .filter(s => s && !BOILERPLATE_SEGMENT_RE.test(s));

        const seenTokens = new Set();
        const seenBigrams = new Set();
        const seenSegments = new Set();

        for (const seg of rawSegments) {
            const segWords = tokenizeWords(seg);
            const meaningfulWords = segWords.filter(w => !STOPWORDS.has(w));

            for (const w of meaningfulWords) {
                if (!seenTokens.has(w)) {
                    seenTokens.add(w);
                    result.tokens.push(w);
                }
            }

            // Sliding bigrams & trigrams within segment (preserves phrase boundaries)
            for (let i = 0; i < segWords.length - 1; i++) {
                const w1 = segWords[i];
                const w2 = segWords[i + 1];
                if (!STOPWORDS.has(w1) && !STOPWORDS.has(w2)) {
                    const bg = `${w1} ${w2}`;
                    if (!seenBigrams.has(bg)) {
                        seenBigrams.add(bg);
                        result.bigrams.push(bg);
                    }
                }
                if (i < segWords.length - 2) {
                    const w3 = segWords[i + 2];
                    if (!STOPWORDS.has(w1) && !STOPWORDS.has(w3) && meaningfulWords.length >= 2) {
                        const tg = `${w1} ${w2} ${w3}`;
                        if (!seenBigrams.has(tg)) {
                            seenBigrams.add(tg);
                            result.bigrams.push(tg);
                        }
                    }
                }
            }

            // Clean natural segment (2 to 4 words, mostly non-stopwords)
            if (segWords.length >= 2 && segWords.length <= 4 && meaningfulWords.length >= 2) {
                // Trim leading/trailing stopwords from display segment
                const rawTokens = seg.split(/\s+/);
                while (rawTokens.length > 2 && STOPWORDS.has(rawTokens[0].toLowerCase())) rawTokens.shift();
                while (rawTokens.length > 2 && STOPWORDS.has(rawTokens[rawTokens.length - 1].toLowerCase())) rawTokens.pop();
                const displayLabel = rawTokens.join(' ');
                const segKey = displayLabel.toLowerCase();
                if (displayLabel.length >= 4 && displayLabel.length <= 36 && !seenSegments.has(segKey)) {
                    seenSegments.add(segKey);
                    result.segments.push({ key: segKey, label: toSmartLabel(displayLabel) });
                }
            }
        }

        // Light description keywords (lower weight handled by caller)
        if (desc) {
            const descWords = tokenizeWords(String(desc).slice(0, 200))
                .filter(w => !STOPWORDS.has(w) && w.length >= 3)
                .slice(0, 8);
            for (const w of descWords) {
                if (!seenTokens.has(w)) {
                    seenTokens.add(w);
                    result.tokens.push(w);
                }
            }
        }

        return result;
    }

    function toSmartLabel(phrase) {
        const s = normalizeSpace(phrase);
        if (!s) return '';
        // If ALL CAPS, convert to Title Case for cleaner chip appearance
        if (s === s.toUpperCase() && s.length > 4) {
            return s
                .toLowerCase()
                .split(' ')
                .map(w => w.charAt(0).toUpperCase() + w.slice(1))
                .join(' ');
        }
        return s.charAt(0).toUpperCase() + s.slice(1);
    }

    // ── History Enrichment Helpers ──
    function upsertHistoryEntry(history, video, apiBase = '') {
        const list = Array.isArray(history) ? [...history] : [];
        const existing = list.find(item => item && item.id === video.id);
        const filtered = list.filter(item => item && item.id !== video.id);

        const author = video.author || video.channel || (existing && (existing.author || existing.channel)) || '';
        const title = (!isPlaceholderTitle(video.title, video.id) ? video.title : (existing && existing.title)) || video.title || '';

        const entry = {
            id: video.id,
            title,
            channel: author,
            author,
            authorUrl: video.authorUrl || (existing && existing.authorUrl) || '',
            thumbnail: video.thumbnail || (existing && existing.thumbnail) || `${apiBase}/api/thumbnail?id=${video.id}`,
            views: video.views || (existing && existing.views) || 0,
            ago: video.ago || (existing && existing.ago) || '',
            duration: video.duration || (existing && existing.duration) || '',
            desc: (video.desc || (existing && existing.desc) || '').slice(0, 280),
            isLive: Boolean(video.isLive || (existing && existing.isLive)),
            platform: 'youtube',
            url: `https://www.youtube-nocookie.com/embed/${video.id}`,
            timestamp: new Date().toLocaleString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
                day: '2-digit',
                month: '2-digit'
            }),
            watchedAt: Date.now(),
            watchCount: ((existing && existing.watchCount) || 0) + 1,
            watchSeconds: (existing && existing.watchSeconds) || 0
        };

        filtered.unshift(entry);
        if (filtered.length > MAX_HISTORY_ITEMS) {
            filtered.length = MAX_HISTORY_ITEMS;
        }
        return filtered;
    }

    function updateHistoryWatchDuration(history, videoId, elapsedSeconds) {
        if (!Array.isArray(history) || !videoId || !(elapsedSeconds > 0)) return history;
        const capped = Math.min(Math.round(elapsedSeconds), 7200);
        if (capped < 1) return history;
        return history.map(item => {
            if (!item || item.id !== videoId) return item;
            return {
                ...item,
                watchSeconds: Math.max(item.watchSeconds || 0, 0) + capped
            };
        });
    }

    function getHistorySignature(history, saved) {
        const yt = (history || []).filter(h => h && h.id && (!h.platform || h.platform === 'youtube'));
        if (yt.length === 0) return 'empty';
        const topPart = yt
            .slice(0, 12)
            .map(h => `${h.id}:${h.watchCount || 1}`)
            .join(',');
        const savedPart = (saved || []).slice(0, 8).map(s => s.id).join(',');
        return `${yt.length}|${topPart}|${savedPart}`;
    }

    // ── Stage 1: User Interest Profile Builder ──
    function buildUserProfile(history, saved = []) {
        const ytHistory = (history || []).filter(
            item => item && item.id && (!item.platform || item.platform === 'youtube')
        );
        if (ytHistory.length === 0) return null;

        const now = Date.now();
        const savedIds = new Set((saved || []).map(s => s && s.id).filter(Boolean));
        const watchedIds = new Set(ytHistory.map(h => h.id));

        const channelMap = new Map();  // normAuthor -> { name, authorUrl, score, count, bestVideoId }
        const topicMap = new Map();    // phraseKey -> { key, label, score, videoIds: Set }
        const tokenMap = new Map();    // token -> { score, videoIds: Set }
        const durationBuckets = { short: 0.2, medium: 0.4, long: 0.2, live: 0.1 };

        const weightedItems = [];

        ytHistory.forEach((item, index) => {
            // Position recency decay (0 = latest watched)
            const posDecay = Math.pow(0.88, index);

            // Optional wall-clock time decay (7-day half-life) blended with position decay
            let recency = posDecay;
            if (item.watchedAt && item.watchedAt > 0 && now >= item.watchedAt) {
                const ageDays = (now - item.watchedAt) / (1000 * 3600 * 24);
                const timeDecay = Math.pow(0.5, ageDays / 7);
                recency = 0.65 * posDecay + 0.35 * timeDecay;
            }

            // Engagement factor
            let engagement = 1.0;
            const watchCount = item.watchCount || 1;
            if (watchCount > 1) {
                engagement *= 1 + 0.28 * Math.min(watchCount - 1, 3);
            }
            if (typeof item.watchSeconds === 'number' && item.watchSeconds > 0) {
                if (item.watchSeconds < 8 && watchCount === 1) {
                    engagement *= 0.48; // bounced quickly
                } else if (item.watchSeconds >= 180) {
                    engagement *= 1.45; // deep watch
                } else if (item.watchSeconds >= 45) {
                    engagement *= 1.25; // solid watch
                }
            }
            if (savedIds.has(item.id)) {
                engagement *= 1.45;
            }

            const weight = recency * engagement;
            const author = item.author || item.channel || '';
            const features = extractContentFeatures(item.title, item.desc, author);

            weightedItems.push({
                item,
                index,
                weight,
                author,
                features
            });

            // Channel affinity
            if (isValidChannelName(author)) {
                const cKey = normalizeKey(author);
                const prev = channelMap.get(cKey);
                if (prev) {
                    prev.score += weight;
                    prev.count += 1;
                    if (!prev.authorUrl && item.authorUrl) prev.authorUrl = item.authorUrl;
                } else {
                    channelMap.set(cKey, {
                        key: cKey,
                        name: normalizeSpace(author),
                        authorUrl: item.authorUrl || '',
                        score: weight,
                        count: 1,
                        bestVideoId: item.id
                    });
                }
            }

            // Segments (high-precision multi-word topics)
            for (const seg of features.segments) {
                const entry = topicMap.get(seg.key) || {
                    key: seg.key,
                    label: seg.label,
                    score: 0,
                    videoIds: new Set(),
                    isSegment: true
                };
                entry.score += weight * 1.35;
                entry.videoIds.add(item.id);
                topicMap.set(seg.key, entry);
            }

            // Bigrams & trigrams
            for (const bg of features.bigrams) {
                const wordCount = bg.split(' ').length;
                const specificity = wordCount >= 3 ? 1.2 : 1.0;
                const entry = topicMap.get(bg) || {
                    key: bg,
                    label: toSmartLabel(bg),
                    score: 0,
                    videoIds: new Set(),
                    isSegment: false
                };
                entry.score += weight * specificity;
                entry.videoIds.add(item.id);
                topicMap.set(bg, entry);
            }

            // Unigram tokens
            for (const tok of features.tokens) {
                const entry = tokenMap.get(tok) || { score: 0, videoIds: new Set() };
                entry.score += weight;
                entry.videoIds.add(item.id);
                tokenMap.set(tok, entry);
            }

            // Duration preference
            const secs = parseDurationSeconds(item.duration);
            const bucket = getDurationBucket(secs, item.isLive);
            durationBuckets[bucket] = (durationBuckets[bucket] || 0) + weight;
        });

        // Incorporate Saved bookmarks as auxiliary affinity signals
        (saved || []).forEach(s => {
            if (!s || !s.id || watchedIds.has(s.id)) return;
            const bonusWeight = 0.55;
            const author = s.author || s.channel || '';
            if (isValidChannelName(author)) {
                const cKey = normalizeKey(author);
                const prev = channelMap.get(cKey);
                if (prev) {
                    prev.score += bonusWeight;
                } else {
                    channelMap.set(cKey, {
                        key: cKey,
                        name: normalizeSpace(author),
                        authorUrl: s.authorUrl || '',
                        score: bonusWeight,
                        count: 1,
                        bestVideoId: s.id
                    });
                }
            }
            const features = extractContentFeatures(s.title, s.desc, author);
            for (const bg of features.bigrams) {
                const entry = topicMap.get(bg) || {
                    key: bg,
                    label: toSmartLabel(bg),
                    score: 0,
                    videoIds: new Set(),
                    isSegment: false
                };
                entry.score += bonusWeight * 0.85;
                entry.videoIds.add(s.id);
                topicMap.set(bg, entry);
            }
        });

        // Finalize channel loyalty boost
        const channels = Array.from(channelMap.values())
            .map(c => ({
                ...c,
                finalScore: c.score * (1 + 0.22 * Math.min(c.count - 1, 4))
            }))
            .sort((a, b) => b.finalScore - a.finalScore);

        const maxChannelScore = channels.length > 0 ? channels[0].finalScore : 1;
        channels.forEach(c => {
            c.normScore = c.finalScore / maxChannelScore;
            channelMap.set(c.key, c);
        });

        // Finalize topic scores with cross-video recurrence reinforcement & deduplicate near-identical substrings
        const rawTopics = Array.from(topicMap.values())
            .map(t => ({
                ...t,
                docFreq: t.videoIds.size,
                finalScore: t.score * (1 + 0.45 * Math.min(t.videoIds.size - 1, 4))
            }))
            .sort((a, b) => b.finalScore - a.finalScore);

        const dedupedTopics = [];
        const channelKeys = new Set(channels.map(c => c.key));
        for (const t of rawTopics) {
            if (channelKeys.has(t.key)) continue; // already represented in channels
            const tWords = new Set(t.key.split(' '));
            const isRedundant = dedupedTopics.some(existing => {
                if (existing.key.includes(t.key) || t.key.includes(existing.key)) {
                    return true;
                }
                const eWords = existing.key.split(' ');
                const overlap = eWords.filter(w => tWords.has(w)).length;
                return overlap / Math.min(tWords.size, eWords.length) >= 0.65;
            });
            if (!isRedundant) {
                dedupedTopics.push(t);
            }
            if (dedupedTopics.length >= 16) break;
        }

        const maxTopicScore = dedupedTopics.length > 0 ? dedupedTopics[0].finalScore : 1;
        topicMap.forEach(t => {
            const reinforced = t.score * (1 + 0.45 * Math.min(t.videoIds.size - 1, 4));
            t.normScore = Math.min(reinforced / maxTopicScore, 1);
        });

        // Fallback single-token topics if history only had short/single-word titles
        const topTokens = Array.from(tokenMap.entries())
            .map(([token, info]) => ({
                token,
                docFreq: info.videoIds.size,
                finalScore: info.score * (1 + 0.35 * Math.min(info.videoIds.size - 1, 4))
            }))
            .sort((a, b) => b.finalScore - a.finalScore);

        const maxTokenScore = topTokens.length > 0 ? topTokens[0].finalScore : 1;
        topTokens.forEach(t => {
            const entry = tokenMap.get(t.token);
            if (entry) entry.normScore = Math.min(t.finalScore / maxTokenScore, 1);
        });

        if (dedupedTopics.length === 0 && topTokens.length > 0) {
            topTokens.slice(0, 5).forEach(tk => {
                if (!channelKeys.has(tk.token)) {
                    dedupedTopics.push({
                        key: tk.token,
                        label: toSmartLabel(tk.token),
                        finalScore: tk.finalScore,
                        docFreq: tk.docFreq
                    });
                }
            });
        }

        // Normalize duration bucket preferences
        const totalDurWeight = Object.values(durationBuckets).reduce((a, b) => a + b, 0) || 1;
        const durationPrefs = {};
        for (const [k, v] of Object.entries(durationBuckets)) {
            durationPrefs[k] = v / totalDurWeight;
        }

        // Select up to 3 diverse seed videos from history for co-watch (/api/related)
        const seeds = selectDiverseSeeds(weightedItems);

        // Build UI filter chips
        const chips = buildInterestChips(ytHistory, channels, dedupedTopics);

        return {
            historyCount: ytHistory.length,
            watchedIds,
            savedIds,
            weightedItems,
            channels,
            channelMap,
            topics: dedupedTopics,
            topicMap,
            topTokens,
            tokenMap,
            durationPrefs,
            seeds,
            chips
        };
    }

    function selectDiverseSeeds(weightedItems) {
        if (weightedItems.length === 0) return [];
        const seeds = [];
        const usedChannels = new Set();

        // Seed 1: Most recent watch (index 0, or index 1 if index 0 was an ultra-short bounce and index 1 exists)
        let first = weightedItems[0];
        if (
            weightedItems.length > 1 &&
            first.item.watchSeconds > 0 &&
            first.item.watchSeconds < 6 &&
            weightedItems[1].weight > first.weight
        ) {
            first = weightedItems[1];
        }
        seeds.push({
            id: first.item.id,
            title: first.item.title,
            author: first.author,
            weight: Math.max(first.weight, 0.85),
            reason: 'recent'
        });
        if (first.author) usedChannels.add(normalizeKey(first.author));

        // Seed 2 & 3: Highest-weighted distinct items (preferring different channels/topics)
        const sortedByWeight = [...weightedItems].sort((a, b) => b.weight - a.weight);
        for (const cand of sortedByWeight) {
            if (seeds.length >= 3) break;
            if (seeds.some(s => s.id === cand.item.id)) continue;
            const cKey = cand.author ? normalizeKey(cand.author) : '';
            if (cKey && usedChannels.has(cKey) && weightedItems.length > seeds.length + 1) {
                continue;
            }
            seeds.push({
                id: cand.item.id,
                title: cand.item.title,
                author: cand.author,
                weight: cand.weight,
                reason: 'affinity'
            });
            if (cKey) usedChannels.add(cKey);
        }

        // Fill up to min(3, weightedItems.length) if channel constraint skipped items
        for (const cand of sortedByWeight) {
            if (seeds.length >= 3) break;
            if (!seeds.some(s => s.id === cand.item.id)) {
                seeds.push({
                    id: cand.item.id,
                    title: cand.item.title,
                    author: cand.author,
                    weight: cand.weight,
                    reason: 'history'
                });
            }
        }

        return seeds;
    }

    function buildInterestChips(ytHistory, channels, topics) {
        const chips = [{ id: 'all', label: 'Tất cả', type: 'all' }];

        if (ytHistory.length >= 2) {
            chips.push({ id: 'recent', label: 'Xem gần đây', type: 'recent' });
        }

        // Interleave top topics and favorite channels up to 6 extra chips
        const mixed = [];
        channels.slice(0, 3).forEach(c => {
            mixed.push({
                id: `ch:${c.key}`,
                label: c.name.length > 24 ? `${c.name.slice(0, 22)}…` : c.name,
                query: c.name,
                seedVideoId: c.bestVideoId,
                type: 'channel',
                score: c.finalScore * 1.05
            });
        });
        topics.slice(0, 5).forEach(t => {
            const firstVideoId = t.videoIds ? Array.from(t.videoIds)[0] : '';
            mixed.push({
                id: `tp:${t.key}`,
                label: t.label.length > 26 ? `${t.label.slice(0, 24)}…` : t.label,
                query: t.key,
                seedVideoId: firstVideoId,
                type: 'topic',
                score: t.finalScore
            });
        });

        mixed
            .sort((a, b) => b.score - a.score)
            .slice(0, 6)
            .forEach(item => chips.push(item));

        return chips;
    }

    // ── Stage 2: Multi-Source Candidate Plan ──
    function buildCandidatePlan(profile, options = {}) {
        const { activeChip = null, refreshEpoch = 0 } = options;
        const sources = [];

        if (activeChip && activeChip.type === 'channel') {
            sources.push({
                kind: 'search',
                query: activeChip.query,
                weight: 1.25,
                tag: `channel:${activeChip.query}`
            });
            if (activeChip.seedVideoId) {
                sources.push({
                    kind: 'related',
                    videoId: activeChip.seedVideoId,
                    fallbackQuery: activeChip.query,
                    weight: 1.0,
                    tag: `related:${activeChip.seedVideoId}`
                });
            }
            return sources;
        }

        if (activeChip && activeChip.type === 'topic') {
            sources.push({
                kind: 'search',
                query: activeChip.query,
                weight: 1.25,
                tag: `topic:${activeChip.query}`
            });
            if (activeChip.seedVideoId) {
                sources.push({
                    kind: 'related',
                    videoId: activeChip.seedVideoId,
                    fallbackQuery: activeChip.query,
                    weight: 0.95,
                    tag: `related:${activeChip.seedVideoId}`
                });
            }
            return sources;
        }

        if (activeChip && activeChip.type === 'recent') {
            const recentItems = profile.weightedItems.slice(0, 3);
            recentItems.forEach((entry, idx) => {
                const fallback = buildFallbackQueryForItem(entry.item);
                sources.push({
                    kind: 'related',
                    videoId: entry.item.id,
                    fallbackQuery: fallback,
                    weight: 1.2 - idx * 0.2,
                    tag: `recent:${entry.item.id}`
                });
            });
            const topRecentTopic = recentItems[0] &&
                (recentItems[0].features.segments[0]?.key || recentItems[0].features.bigrams[0]);
            if (topRecentTopic) {
                sources.push({
                    kind: 'search',
                    query: topRecentTopic,
                    weight: 0.95,
                    tag: `topic:${topRecentTopic}`
                });
            }
            return sources;
        }

        // Default "Tất cả" (blended personalized feed)
        // 1. Up to 3 co-watch related seeds
        const seedPool = profile.seeds;
        seedPool.slice(0, 3).forEach((seed, idx) => {
            sources.push({
                kind: 'related',
                videoId: seed.id,
                fallbackQuery: buildFallbackQueryForItem(seed),
                weight: (idx === 0 ? 1.15 : 0.95) * Math.min(Math.max(seed.weight, 0.55), 1.3),
                tag: `related:${seed.id}`
            });
        });

        // 2. Topic & Channel search queries (rotated gently on manual refresh for fresh discovery)
        const topicPool = profile.topics.slice(0, 6);
        const channelPool = profile.channels.slice(0, 4);
        const searchQueries = new Set();

        if (topicPool.length > 0) {
            const primaryTopic = topicPool[refreshEpoch % Math.min(topicPool.length, 2)];
            if (primaryTopic && primaryTopic.key) {
                searchQueries.add(primaryTopic.key);
                sources.push({
                    kind: 'search',
                    query: primaryTopic.key,
                    weight: 1.05,
                    tag: `topic:${primaryTopic.key}`
                });
            }
        }

        if (channelPool.length > 0) {
            const favChannel = channelPool[refreshEpoch % Math.min(channelPool.length, 3)];
            if (favChannel && !searchQueries.has(favChannel.key)) {
                searchQueries.add(favChannel.key);
                sources.push({
                    kind: 'search',
                    query: favChannel.name,
                    weight: 0.95,
                    tag: `channel:${favChannel.key}`
                });
            }
        }

        // Secondary topic query for breadth if total sources < 5
        if (sources.length < 5 && topicPool.length > 1) {
            const secIdx = (1 + refreshEpoch) % topicPool.length;
            const secTopic = topicPool[secIdx];
            if (secTopic && !searchQueries.has(secTopic.key)) {
                searchQueries.add(secTopic.key);
                sources.push({
                    kind: 'search',
                    query: secTopic.key,
                    weight: 0.85,
                    tag: `topic:${secTopic.key}`
                });
            }
        }

        // Ensure at least 2 sources even for a single minimal history item
        if (sources.length < 2 && profile.weightedItems[0]) {
            const fb = buildFallbackQueryForItem(profile.weightedItems[0].item);
            if (fb && !searchQueries.has(fb.toLowerCase())) {
                sources.push({
                    kind: 'search',
                    query: fb,
                    weight: 0.9,
                    tag: `fallback:${fb}`
                });
            }
        }

        return sources.slice(0, 5);
    }

    function buildFallbackQueryForItem(item) {
        if (!item) return '';
        const author = item.author || item.channel || '';
        const features = extractContentFeatures(item.title, '', author);
        if (features.segments.length > 0) return features.segments[0].label;
        if (features.bigrams.length > 0) return features.bigrams[0];
        if (isValidChannelName(author)) return author;
        if (features.tokens.length > 0) return features.tokens.slice(0, 3).join(' ');
        return '';
    }

    // ── Stage 3: Multi-Factor Candidate Scoring & MMR Diversity Ranking ──
    function rankAndDiversifyCandidates(sourceBatches, profile, options = {}) {
        const {
            excludeIds = new Set(),
            activeChip = null,
            jitterSeed = 0
        } = options;

        const merged = new Map(); // videoId -> aggregated candidate record
        const unwatchedPool = new Map();
        const watchedFallbackPool = new Map();

        for (const batch of sourceBatches || []) {
            const sourceWeight = batch.weight || 1.0;
            const videos = batch.videos || [];
            videos.forEach((v, idx) => {
                if (!v || !v.id || !v.title) return;
                if (excludeIds.has(v.id)) return;

                const rankDecay = 1 / Math.sqrt(idx + 2); // idx=0 -> 0.707, idx=5 -> 0.378, idx=14 -> 0.25
                const contribution = sourceWeight * rankDecay;
                const isAlreadyWatched = profile.watchedIds.has(v.id);
                const targetMap = isAlreadyWatched ? watchedFallbackPool : unwatchedPool;

                const existing = targetMap.get(v.id);
                if (existing) {
                    existing.sourceScore += contribution * 0.85;
                    existing.sourceHits += 1;
                    // Fill missing metadata if a richer source provided it
                    if (!existing.video.desc && v.desc) existing.video.desc = v.desc;
                    if (!existing.video.authorUrl && v.authorUrl) existing.video.authorUrl = v.authorUrl;
                    if (!existing.video.views && v.views) existing.video.views = v.views;
                    if (!existing.video.ago && v.ago) existing.video.ago = v.ago;
                    if (!existing.video.duration && v.duration) existing.video.duration = v.duration;
                } else {
                    targetMap.set(v.id, {
                        video: { ...v },
                        sourceScore: contribution,
                        sourceHits: 1
                    });
                }
            });
        }

        // Prefer unwatched videos; only fall back to watched if unwatched is completely empty
        const activePool = unwatchedPool.size > 0 ? unwatchedPool : watchedFallbackPool;
        activePool.forEach((val, key) => merged.set(key, val));

        const scored = [];
        for (const entry of merged.values()) {
            const v = entry.video;
            const cFeatures = extractContentFeatures(v.title, v.desc, v.author);

            // 1. Source + Multi-source Consensus Score
            const consensusMultiplier = 1 + 0.25 * Math.min(entry.sourceHits - 1, 3);
            const normSource = Math.min(entry.sourceScore * consensusMultiplier, 1.8);

            // 2. Topic & Keyword Match Score
            let phraseMatch = 0;
            for (const seg of cFeatures.segments) {
                const hit = profile.topicMap.get(seg.key);
                if (hit) phraseMatch += hit.normScore * 1.1;
            }
            for (const bg of cFeatures.bigrams) {
                const hit = profile.topicMap.get(bg);
                if (hit) phraseMatch += hit.normScore * 0.85;
            }
            let tokenMatch = 0;
            for (const tok of cFeatures.tokens) {
                const hit = profile.tokenMap.get(tok);
                if (hit) tokenMatch += hit.normScore;
            }
            const normTokenMatch = cFeatures.tokens.length > 0
                ? tokenMatch / Math.sqrt(cFeatures.tokens.length + 1)
                : 0;
            const contentScore = Math.min(phraseMatch * 0.7 + normTokenMatch * 0.45, 1.5);

            // 3. Channel Affinity Score
            let channelScore = 0;
            const cKey = isValidChannelName(v.author) ? normalizeKey(v.author) : '';
            if (cKey && profile.channelMap.has(cKey)) {
                channelScore = profile.channelMap.get(cKey).normScore;
            }

            // 4. Chip Focus Bonus (if user clicked a specific channel/topic chip)
            let chipBonus = 0;
            if (activeChip && activeChip.type === 'channel' && cKey) {
                const targetKey = normalizeKey(activeChip.query);
                if (cKey === targetKey || cKey.includes(targetKey) || targetKey.includes(cKey)) {
                    chipBonus = 0.65;
                }
            } else if (activeChip && activeChip.type === 'topic' && activeChip.query) {
                const qWords = tokenizeWords(activeChip.query);
                const titleTokenSet = new Set(cFeatures.tokens);
                const matched = qWords.filter(w => titleTokenSet.has(w)).length;
                if (qWords.length > 0) {
                    chipBonus = 0.55 * (matched / qWords.length);
                }
            }

            // 5. Duration Preference Match
            const durSecs = parseDurationSeconds(v.duration);
            const durBucket = getDurationBucket(durSecs, v.isLive);
            const durationScore = profile.durationPrefs[durBucket] || 0.25;

            // 6. Popularity / View Quality & Freshness
            const qualityScore = v.views > 0 ? Math.min(Math.log10(v.views + 10) / 7, 1.0) : 0.35;
            const freshnessScore = parseFreshnessBoost(v.ago);

            // Subtle deterministic exploration jitter when user clicks Refresh
            let jitter = 0;
            if (jitterSeed > 0) {
                let h = jitterSeed * 2654435761;
                for (let i = 0; i < v.id.length; i++) {
                    h = ((h << 5) - h + v.id.charCodeAt(i)) | 0;
                }
                jitter = ((Math.abs(h) % 1000) / 1000 - 0.5) * 0.14;
            }

            const totalScore =
                0.36 * normSource +
                0.28 * contentScore +
                0.18 * channelScore +
                0.06 * durationScore +
                0.06 * qualityScore +
                0.06 * freshnessScore +
                chipBonus +
                jitter;

            scored.push({
                video: v,
                score: totalScore,
                channelKey: cKey,
                tokenSet: new Set(cFeatures.tokens)
            });
        }

        scored.sort((a, b) => b.score - a.score);

        // MMR-style Diversity Re-ranking
        const isSingleChannelChip = Boolean(activeChip && activeChip.type === 'channel');
        return diversifyCandidates(scored, { relaxChannelCap: isSingleChannelChip });
    }

    function computeJaccard(setA, setB) {
        if (!setA.size || !setB.size) return 0;
        let intersection = 0;
        for (const item of setA) {
            if (setB.has(item)) intersection++;
        }
        if (intersection === 0) return 0;
        return intersection / (setA.size + setB.size - intersection);
    }

    function diversifyCandidates(scoredList, { relaxChannelCap = false } = {}) {
        const remaining = [...scoredList];
        const selected = [];
        const channelCounts = new Map();

        while (remaining.length > 0) {
            let bestIdx = 0;
            let bestAdjusted = -Infinity;

            // Evaluate top window of remaining candidates for fast O(N * W) selection
            const windowSize = Math.min(remaining.length, 30);
            for (let i = 0; i < windowSize; i++) {
                const cand = remaining[i];
                let penalty = 0;

                if (!relaxChannelCap && cand.channelKey) {
                    const countSoFar = channelCounts.get(cand.channelKey) || 0;
                    // Diminishing returns per channel so one channel doesn't flood the home grid
                    penalty += countSoFar * 0.14;

                    // Extra spacing penalty if the same channel appeared in the last 2 picks
                    const len = selected.length;
                    if (len >= 1 && selected[len - 1].channelKey === cand.channelKey) {
                        penalty += 0.35;
                    } else if (len >= 2 && selected[len - 2].channelKey === cand.channelKey) {
                        penalty += 0.18;
                    }
                }

                // Near-duplicate title penalty against recently selected items
                const checkStart = Math.max(0, selected.length - 10);
                let maxSim = 0;
                for (let j = checkStart; j < selected.length; j++) {
                    const sim = computeJaccard(cand.tokenSet, selected[j].tokenSet);
                    if (sim > maxSim) maxSim = sim;
                }
                if (maxSim > 0.55) {
                    penalty += (maxSim - 0.4) * 0.55;
                }

                const adjusted = cand.score - penalty;
                if (adjusted > bestAdjusted) {
                    bestAdjusted = adjusted;
                    bestIdx = i;
                }
            }

            const chosen = remaining.splice(bestIdx, 1)[0];
            selected.push(chosen);
            if (chosen.channelKey) {
                channelCounts.set(chosen.channelKey, (channelCounts.get(chosen.channelKey) || 0) + 1);
            }
        }

        return selected.map(s => s.video);
    }

    // ── End-to-End Fetch Coordinator ──
    async function fetchSourceBatch(source, apiBase = '') {
        const hl = 'vi';
        const gl = 'VN';

        if (source.kind === 'related' && source.videoId) {
            try {
                const res = await fetch(
                    `${apiBase}/api/related?id=${encodeURIComponent(source.videoId)}&hl=${hl}&gl=${gl}`
                );
                if (res.ok) {
                    const data = await res.json();
                    if (data && data.success && Array.isArray(data.videos) && data.videos.length > 0) {
                        return {
                            weight: source.weight,
                            videos: data.videos,
                            continuation: data.continuationToken
                                ? { kind: 'related', token: data.continuationToken, weight: source.weight * 0.85 }
                                : null
                        };
                    }
                }
            } catch (_) {
                // Fall back seamlessly to search query below
            }

            if (source.fallbackQuery) {
                return fetchSearchSource(source.fallbackQuery, source.weight * 0.9, apiBase, hl, gl);
            }
            return { weight: source.weight, videos: [], continuation: null };
        }

        if (source.kind === 'search' && source.query) {
            return fetchSearchSource(source.query, source.weight, apiBase, hl, gl);
        }

        return { weight: source.weight || 1, videos: [], continuation: null };
    }

    async function fetchSearchSource(query, weight, apiBase, hl = 'vi', gl = 'VN') {
        try {
            const res = await fetch(
                `${apiBase}/api/search?q=${encodeURIComponent(query)}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`
            );
            if (!res.ok) return { weight, videos: [], continuation: null };
            const data = await res.json();
            if (data && data.success && Array.isArray(data.videos)) {
                return {
                    weight,
                    videos: data.videos,
                    continuation: data.continuationToken
                        ? { kind: 'search', token: data.continuationToken, weight: weight * 0.85 }
                        : null
                };
            }
        } catch (_) {
            // ignore individual source failure
        }
        return { weight, videos: [], continuation: null };
    }

    async function fetchContinuationBatch(cont, apiBase = '') {
        if (!cont || !cont.token) return { weight: 0.8, videos: [], continuation: null };
        const endpoint = cont.kind === 'related' ? '/api/related' : '/api/search';
        try {
            const res = await fetch(`${apiBase}${endpoint}?token=${encodeURIComponent(cont.token)}`);
            if (!res.ok) return { weight: cont.weight || 0.8, videos: [], continuation: null };
            const data = await res.json();
            if (data && data.success && Array.isArray(data.videos)) {
                return {
                    weight: cont.weight || 0.8,
                    videos: data.videos,
                    continuation: data.continuationToken
                        ? { kind: cont.kind, token: data.continuationToken, weight: (cont.weight || 0.8) * 0.9 }
                        : null
                };
            }
        } catch (_) {
            // ignore failure
        }
        return { weight: cont.weight || 0.8, videos: [], continuation: null };
    }

    async function generateHomeFeed(history, saved, options = {}) {
        const { apiBase = '', activeChip = null, refreshEpoch = 0 } = options;
        const profile = buildUserProfile(history, saved);
        if (!profile) {
            return {
                hasHistory: false,
                videos: [],
                chips: [],
                continuations: [],
                profile: null
            };
        }

        const plan = buildCandidatePlan(profile, { activeChip, refreshEpoch });
        const batches = await Promise.all(plan.map(src => fetchSourceBatch(src, apiBase)));

        const continuations = batches
            .map(b => b.continuation)
            .filter(Boolean);

        const ranked = rankAndDiversifyCandidates(batches, profile, {
            activeChip,
            jitterSeed: refreshEpoch
        });

        return {
            hasHistory: true,
            videos: ranked,
            chips: profile.chips,
            continuations,
            profile
        };
    }

    async function generateMoreFeed(profile, continuations, shownIds, options = {}) {
        const { apiBase = '', activeChip = null } = options;
        if (!profile || !Array.isArray(continuations) || continuations.length === 0) {
            return { videos: [], continuations: [] };
        }

        // Pull up to 2 continuation tokens at a time for smooth pagination
        const activeConts = continuations.slice(0, 2);
        const restConts = continuations.slice(2);

        const batches = await Promise.all(activeConts.map(c => fetchContinuationBatch(c, apiBase)));
        const nextConts = [
            ...restConts,
            ...batches.map(b => b.continuation).filter(Boolean)
        ];

        const videos = rankAndDiversifyCandidates(batches, profile, {
            excludeIds: shownIds || new Set(),
            activeChip
        });

        return { videos, continuations: nextConts };
    }

    return {
        upsertHistoryEntry,
        updateHistoryWatchDuration,
        getHistorySignature,
        buildUserProfile,
        buildCandidatePlan,
        rankAndDiversifyCandidates,
        generateHomeFeed,
        generateMoreFeed,
        extractContentFeatures
    };
});

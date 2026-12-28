document.addEventListener('DOMContentLoaded', () => {
    // ── State ──
    let theme = 'dark';
    let view = 'home';
    let query = '';
    let currentVideo = null;
    function loadStoredArray(key) {
        try {
            const value = JSON.parse(localStorage.getItem(key));
            return Array.isArray(value) ? value : [];
        } catch (_) {
            return [];
        }
    }
    let saved = loadStoredArray('hush_saved_v1');
    let history = loadStoredArray('yt_embed_history');
    let searchResults = [];
    let isSearching = false;
    let miniVideoData = null;   // video object currently in mini player
    let playbackTime = 0;       // last reported position of the active player
    let playbackState = -1;     // 1 = playing, 2 = paused
    let playbackStamp = 0;      // when playbackTime was reported
    let playbackDuration = 0;   // duration reported by the player, seconds
    let viewBeforeWatch = 'home'; // where the user was before opening a video
    let scrollBeforeWatch = 0;    // and how far down that page they were
    let channelReturnView = 'home'; // where the channel page's back button should go
    let keepHomeFeedOnReturn = false; // returning home keeps the feed as it was
    let scrollBeforeChannel = 0; // where the user was before opening a channel page
    let watchStartTime = null;  // Date.now() when current video started playing
    let currentSuggested = []; // related videos loaded for the currently open video
    let hasAutoAdvanced = false; // guards against firing auto-advance more than once per video
    let currentChannelFilter = null; // name of the channel currently being filtered
    let channelContinuationToken = '';
    let isLoadingMoreChannel = false;
    let currentChannelId = '';
    let currentChannelName = '';
    let currentChannelIdentifier = '';
    let currentChannelTab = 'videos';
    let currentChannelSort = 'latest';
    let currentPlaylistId = '';
    let currentPlaylistMeta = null;
    let playlistVideos = [];
    let playlistContinuationToken = '';
    let isLoadingMorePlaylist = false;
    let activePlaylistContext = null; // { id, title, videos: [] } when watching from a playlist
    let searchContinuationToken = '';
    let isLoadingMoreSearch = false;
    let searchFilter = 'relevance';
    let searchRequestToken = 0;
    let searchAbortController = null;
    let searchChannels = [];
    let searchDidYouMeanText = '';
    let recentSearches = [];
    recentSearches = loadStoredArray('yeutube_search_history_v1');
    let suggestItems = [];
    let suggestActiveIdx = -1;
    let suggestTimer = null;
    let suggestAbortController = null;
    let suggestRequestToken = 0;
    const suggestCache = new Map();
    const SEARCH_FILTERS = [
        { id: 'relevance', label: 'Liên quan nhất' },
        { id: 'shorts', label: 'Shorts' },
        { id: 'latest', label: 'Mới nhất' },
        { id: 'views', label: 'Nhiều lượt xem' },
        { id: 'today', label: 'Hôm nay' },
        { id: 'week', label: 'Tuần này' },
        { id: 'long', label: 'Trên 20 phút' },
        { id: 'live', label: 'Trực tiếp' }
    ];
    let recVideos = [];
    let recBuffer = [];
    let recContinuations = [];
    let recProfile = null;
    let recChips = [];
    let activeRecChip = { id: 'all', label: 'Tất cả', type: 'all' };
    let recCacheKey = '';
    let recRefreshEpoch = 0;
    let recRequestToken = 0;
    let isLoadingRecs = false;
    let isLoadingMoreRecs = false;
    let activeWatchSession = null;
    const Recommender = window.YeutubeRecommender || null;
    const isCapacitorNative =
        Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
        location.protocol === 'capacitor:' ||
        location.protocol === 'file:' ||
        (location.hostname === 'localhost' && location.port === '');
    const API_BASE = isCapacitorNative ? 'https://yeutube.netlify.app' : '';

    // ── Avatar palette ──
    const AVATAR_COLORS = ['#3FCFC0', '#B58EF0', '#E8A93F', '#5FA8F5', '#6EE7B7', '#F0A8C8'];

    function getAvatarColor(name) {
        if (!name) return AVATAR_COLORS[0];
        let h = 0;
        for (let i = 0; i < name.length; i++) h = (h + name.charCodeAt(i)) % AVATAR_COLORS.length;
        return AVATAR_COLORS[h];
    }

    function getInitials(name) {
        if (!name) return '?';
        const w = name.trim().split(/\s+/);
        if (w.length === 1) return w[0].slice(0, 2).toUpperCase();
        return (w[0][0] + w[w.length - 1][0]).toUpperCase();
    }

    function formatViews(views) {
        if (!views) return '';
        if (views >= 1000000) return (views / 1000000).toFixed(1).replace('.0', '') + 'Tr';
        if (views >= 1000) return (views / 1000).toFixed(1).replace('.0', '') + 'N';
        return String(views);
    }

    function formatFullNumber(num) {
        if (!num && num !== 0) return '';
        return Number(num).toLocaleString('vi-VN');
    }

    function cleanDescription(desc) {
        if (!desc) return '';
        const patterns = [
            /bấm\s+(đăng\s+ký|subscribe|subsbrice|sub)/i,
            /nhấn\s+(đăng\s+ký|subscribe|subsbrice|sub)/i,
            /click\s+(đăng\s+ký|subscribe|subsbrice|sub)/i,
            /đăng\s+ký\s+để/i,
            /subscribe\s+để/i,
            /đăng\s+ký\s+kênh/i,
            /subscribe\s+to/i,
            /theo\s+dõi\s+kênh/i,
            /nút\s+(đăng\s+ký|subscribe)/i,
            /subsbrice/i
        ];
        return desc.split('\n').filter(line => {
            return !patterns.some(regex => regex.test(line));
        }).join('\n').trim();
    }

    function escHtml(str) {
        if (!str && str !== 0) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function extractVideoId(input) {
        if (!input) return null;
        input = input.trim();
        const patterns = [
            /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube-nocookie\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
            /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
            /youtube\.com\/live\/([a-zA-Z0-9_-]{11})/,
        ];
        for (const p of patterns) {
            const m = input.match(p);
            if (m) return m[1];
        }
        if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;
        return null;
    }

    function extractPlaylistId(input) {
        if (!input) return null;
        input = input.trim();
        // Full URLs containing ?list=... or &list=...
        const urlMatch = input.match(/(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s]*[?&]list=([a-zA-Z0-9_-]{10,})/i);
        if (urlMatch) return urlMatch[1];
        // Standalone playlist IDs (PL..., OLAK5uy_..., UU..., RD..., FL..., LL...)
        if (/^(?:PL|UU|OL|RD|FL|LL|VL)[a-zA-Z0-9_-]{10,}$/.test(input)) {
            return input.startsWith('VL') ? input.slice(2) : input;
        }
        return null;
    }

    // ── DOM refs ──
    const htmlEl = document.documentElement;
    const sidebar = document.getElementById('sidebar');
    const drawerBackdrop = document.getElementById('drawerBackdrop');
    const hamburger = document.getElementById('hamburger');
    const searchWrap = document.getElementById('searchWrap');
    const searchInput = document.getElementById('searchInput');
    const searchClear = document.getElementById('searchClear');
    const searchSubmitBtn = document.getElementById('searchSubmitBtn');
    const searchSuggestBox = document.getElementById('searchSuggestBox');
    const fileWarning = document.getElementById('fileWarning');
    const errorMsg = document.getElementById('errorMsg');
    const errorText = document.getElementById('errorText');
    const navItems = document.querySelectorAll('.nav-item');

    // Home view
    const homeHeading = document.getElementById('homeHeading');
    const homeRefreshBtn = document.getElementById('homeRefreshBtn');
    const recChipsBar = document.getElementById('recChipsBar');
    const searchFiltersBar = document.getElementById('searchFiltersBar');
    const searchDidYouMean = document.getElementById('searchDidYouMean');
    const searchChannelsWrap = document.getElementById('searchChannelsWrap');
    const homeShortsSection = document.getElementById('homeShortsSection');
    const homeShortsRow = document.getElementById('homeShortsRow');
    const homeVideosHeading = document.getElementById('homeVideosHeading');
    const videoGrid = document.getElementById('videoGrid');
    const gridLoader = document.getElementById('gridLoader');
    const homeEmpty = document.getElementById('homeEmpty');
    const homeEmptyText = document.getElementById('homeEmptyText');

    // Mini player
    const miniPlayer = document.getElementById('miniPlayer');
    const miniFrame = document.getElementById('miniFrame');
    const miniPlayerTitle = document.getElementById('miniPlayerTitle');
    const miniExpandBtn = document.getElementById('miniExpandBtn');
    const miniCloseBtn = document.getElementById('miniCloseBtn');

    // Watch view
    const videoFrame = document.getElementById('videoFrame');
    const videoTitle = document.getElementById('videoTitle');
    const channelAvatar = document.getElementById('channelAvatar');
    const channelName = document.getElementById('channelName');
    const channelSubs = document.getElementById('channelSubs');
    const descriptionBox = document.getElementById('descriptionBox');
    const descriptionStats = document.getElementById('descriptionStats');
    const descriptionText = document.getElementById('descriptionText');
    const descriptionToggleText = document.getElementById('descriptionToggleText');
    const saveBtn = document.getElementById('saveBtn');
    const saveBtnText = document.getElementById('saveBtnText');
    const copyBtn = document.getElementById('copyBtn');
    const copyBtnText = document.getElementById('copyBtnText');
    const suggestedList = document.getElementById('suggestedList');
    const suggestedHeading = document.querySelector('#suggestedCol .suggested-heading');
    const backBtn = document.getElementById('backBtn');

    // Shorts view
    const shortsFeedEl = document.getElementById('shortsFeed');
    const shortsCloseBtn = document.getElementById('shortsCloseBtn');
    const shortsSearchBtn = document.getElementById('shortsSearchBtn');
    const shortsPrevBtn = document.getElementById('shortsPrevBtn');
    const shortsNextBtn = document.getElementById('shortsNextBtn');
    let shortsPool = []; // every Short seen in feeds/search/related, for the swipe queue
    let shortsQueue = [];
    let shortsActiveIndex = -1;
    let shortsObserver = null;

    // Channel view
    const channelBackBtn = document.getElementById('channelBackBtn');
    const channelBannerWrap = document.getElementById('channelBannerWrap');
    const channelBanner = document.getElementById('channelBanner');
    const channelProfileAvatar = document.getElementById('channelProfileAvatar');
    const channelProfileTitle = document.getElementById('channelProfileTitle');
    const channelProfileSubs = document.getElementById('channelProfileSubs');
    const channelGrid = document.getElementById('channelGrid');
    const channelTabs = document.getElementById('channelTabs');
    const channelSortBar = document.getElementById('channelSortBar');
    const channelLoader = document.getElementById('channelLoader');

    // Playlist view
    const playlistBackBtn = document.getElementById('playlistBackBtn');
    const playlistTitle = document.getElementById('playlistTitle');
    const playlistAuthor = document.getElementById('playlistAuthor');
    const playlistStats = document.getElementById('playlistStats');
    const playlistPlayAllBtn = document.getElementById('playlistPlayAllBtn');
    const playlistGrid = document.getElementById('playlistGrid');
    const playlistLoader = document.getElementById('playlistLoader');

    // Saved view
    const savedGrid = document.getElementById('savedGrid');
    const savedEmpty = document.getElementById('savedEmpty');

    // History view
    const historyRows = document.getElementById('historyRows');
    const historyEmpty = document.getElementById('historyEmpty');
    const clearHistoryBtn = document.getElementById('clearHistoryBtn');

    // ── Custom Dropdown Handler ──
    function setupCustomDropdown(dropdownId, selectId, labelId) {
        const container = document.getElementById(dropdownId);
        const select = document.getElementById(selectId);
        const label = document.getElementById(labelId);
        if (!container || !select) return;

        const btn = container.querySelector('.custom-dropdown-btn');
        const items = container.querySelectorAll('.custom-dropdown-item');

        function syncUI(val) {
            items.forEach(item => {
                const isActive = item.dataset.value === val;
                item.classList.toggle('active', isActive);
                if (isActive && label) {
                    label.textContent = item.dataset.label || item.textContent.trim();
                }
            });
        }

        if (btn) {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const isOpen = container.classList.contains('open');
                document.querySelectorAll('.custom-dropdown.open').forEach(d => d.classList.remove('open'));
                if (!isOpen) {
                    container.classList.add('open');
                    btn.setAttribute('aria-expanded', 'true');
                }
            });
        }

        items.forEach(item => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const val = item.dataset.value;
                select.value = val;
                syncUI(val);
                container.classList.remove('open');
                if (btn) btn.setAttribute('aria-expanded', 'false');
                select.dispatchEvent(new Event('change'));
            });
        });

        syncUI(select.value);
    }

    document.addEventListener('click', () => {
        document.querySelectorAll('.custom-dropdown.open').forEach(d => {
            d.classList.remove('open');
            const btn = d.querySelector('.custom-dropdown-btn');
            if (btn) btn.setAttribute('aria-expanded', 'false');
        });
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            document.querySelectorAll('.custom-dropdown.open').forEach(d => {
                d.classList.remove('open');
                const btn = d.querySelector('.custom-dropdown-btn');
                if (btn) btn.setAttribute('aria-expanded', 'false');
            });
        }
    });



    // ── Init ──
    applyTheme();
    if (location.protocol === 'file:') fileWarning.style.display = 'block';
    
    // Restore previous state if present (e.g. on page reload)
    const savedVideoStr = sessionStorage.getItem('yt_nocookie_video');
    const savedView = sessionStorage.getItem('yt_nocookie_view');
    const savedChannelId = sessionStorage.getItem('yt_nocookie_channel_id');
    const savedChannelName = sessionStorage.getItem('yt_nocookie_channel_name');
    const savedPlaylistId = sessionStorage.getItem('yt_nocookie_playlist_id');
    if ((savedView === 'watch' || savedView === 'shorts') && savedVideoStr) {
        try {
            const savedVideo = JSON.parse(savedVideoStr);
            openWatch(savedVideo, { isRestore: true });
        } catch (e) {
            showHomeDefault();
        }
    } else if (savedView === 'channel' && savedChannelId) {
        openChannel(savedChannelId, savedChannelName || 'Kênh');
    } else if (savedView === 'playlist' && savedPlaylistId) {
        openPlaylist(savedPlaylistId);
    } else if (savedView && savedView !== 'watch' && savedView !== 'shorts') {
        switchView(savedView);
    } else {
        showHomeDefault();
    }

    // ── Theme ──
    function applyTheme() {
        htmlEl.setAttribute('data-theme', 'dark');
    }

    channelName.addEventListener('click', () => {
        if (currentVideo && currentVideo.author) {
            openChannel(currentVideo.authorUrl, currentVideo.author);
        }
    });

    channelAvatar.addEventListener('click', () => {
        if (currentVideo && currentVideo.author) {
            openChannel(currentVideo.authorUrl, currentVideo.author);
        }
    });

    channelBackBtn.addEventListener('click', () => {
        const prevVideoStr = sessionStorage.getItem('yt_nocookie_video');
        const prevView = sessionStorage.getItem('yt_nocookie_prev_view') || 'home';
        if ((prevView === 'watch' || prevView === 'shorts') && prevVideoStr) {
            try {
                openWatch(JSON.parse(prevVideoStr));
            } catch (e) {
                switchView('home');
            }
        } else {
            const target = prevView === 'watch' ? 'home' : prevView;
            // Back from a channel is a return, not a fresh visit: keep the
            // home feed as it was (opening a video changed its cache key)
            // and land back at the scroll position the user left.
            if (target === 'home' && !query && recVideos.length > 0) {
                keepHomeFeedOnReturn = true;
            }
            switchView(target);
            requestAnimationFrame(() => window.scrollTo({ top: scrollBeforeChannel, behavior: 'instant' }));
        }
    });

    descriptionBox.addEventListener('click', () => {
        const isCollapsed = descriptionBox.classList.toggle('collapsed');
        descriptionToggleText.textContent = isCollapsed ? 'Thêm' : 'Ẩn bớt';
    });

    // ── Mobile nav ──
    hamburger.addEventListener('click', () => {
        sidebar.classList.add('open');
        drawerBackdrop.classList.add('open');
    });

    drawerBackdrop.addEventListener('click', closeMobileNav);

    function closeMobileNav() {
        sidebar.classList.remove('open');
        drawerBackdrop.classList.remove('open');
    }

    // ── Navigation ──
    const sidebarLogo = document.getElementById('sidebarLogo');

    function goHome() {
        searchInput.value = '';
        query = '';
        currentChannelFilter = null;
        searchFilter = 'relevance';
        searchChannels = [];
        searchDidYouMeanText = '';
        searchRequestToken++;
        if (searchAbortController) {
            searchAbortController.abort();
            searchAbortController = null;
        }
        isSearching = false;
        activeRecChip = { id: 'all', label: 'Tất cả', type: 'all' };
        closeSuggestions();
        toggleSearchClear();
        hideError();
        switchView('home');
        closeMobileNav();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    if (sidebarLogo) {
        sidebarLogo.addEventListener('click', goHome);
        sidebarLogo.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                goHome();
            }
        });
    }

    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const target = item.dataset.view;
            if (target === 'home') {
                goHome();
                return;
            }
            if (target === 'shorts') {
                closeMobileNav();
                openShortsHome();
                return;
            }
            searchInput.value = '';
            query = '';
            currentChannelFilter = null;
            toggleSearchClear();
            switchView(target);
            closeMobileNav();
        });
    });

    function setActiveNav(v) {
        navItems.forEach(item => item.classList.toggle('active', item.dataset.view === v));
        const bottomItems = document.querySelectorAll('.bottom-nav-item[data-bottom-view]');
        bottomItems.forEach(item =>
            item.classList.toggle('active', item.dataset.bottomView === v));
        const indicator = document.getElementById('bottomNavIndicator');
        const activeIndex = [...bottomItems].findIndex(item => item.dataset.bottomView === v);
        if (indicator && activeIndex >= 0) {
            indicator.style.transform = `translateX(${activeIndex * 100}%)`;
            indicator.style.opacity = '1';
        } else if (indicator) {
            indicator.style.opacity = '0';
        }
    }

    // Leave the watch page back to wherever the user came from (search
    // results, channel, saved...), keeping that page exactly as it was;
    // the video continues in the mini player.
    function returnFromWatch() {
        const target = (viewBeforeWatch && viewBeforeWatch !== 'watch') ? viewBeforeWatch : 'home';
        // Opening the video added it to history, which changes the home
        // feed's cache key, so switchView('home') would clear the grid and
        // load fresh recommendations instead of returning to the feed the
        // user left. Keep that feed for this return only; explicitly going
        // home (logo, Trang chủ tab) still refreshes as before.
        if (target === 'home' && !query && recVideos.length > 0) {
            keepHomeFeedOnReturn = true;
        }
        switchView(target);
        if (target === 'channel') {
            // switchView('channel') records 'watch' as the previous view, so
            // the channel back button would reopen the video just minimized
            // instead of leaving the channel. Restore where back should go.
            sessionStorage.setItem('yt_nocookie_prev_view', channelReturnView);
        }
        requestAnimationFrame(() => window.scrollTo({ top: scrollBeforeWatch, behavior: 'instant' }));
    }

    // Mobile watch: swipe down on the player handle to return
    // (the video continues in the mini player).
    const playerDragHandle = document.getElementById('playerDragHandle');
    if (playerDragHandle) {
        let dragStartY = null;
        playerDragHandle.addEventListener('touchstart', e => {
            dragStartY = e.touches[0].clientY;
        }, { passive: true });
        playerDragHandle.addEventListener('touchmove', e => {
            if (dragStartY === null) return;
            if (e.touches[0].clientY - dragStartY > 50) {
                dragStartY = null;
                returnFromWatch();
            }
        }, { passive: true });
        playerDragHandle.addEventListener('touchend', () => { dragStartY = null; }, { passive: true });
        playerDragHandle.addEventListener('click', returnFromWatch);
    }

    const mobileLogo = document.getElementById('mobileLogo');
    if (mobileLogo) {
        mobileLogo.addEventListener('click', goHome);
        mobileLogo.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goHome(); }
        });
    }
    // Swipe left/right on the bottom bar to slide between tabs.
    // The glass pill follows the finger, then snaps to the next tab.
    const bottomNavEl = document.getElementById('bottomNav');
    if (bottomNavEl) {
        let touchStartX = null;
        let dragDx = 0;
        let suppressClick = false;
        const indicatorEl = document.getElementById('bottomNavIndicator');
        const tabItems = () => [...document.querySelectorAll('.bottom-nav-item[data-bottom-view]')];
        bottomNavEl.addEventListener('click', e => {
            if (suppressClick) { e.preventDefault(); e.stopPropagation(); suppressClick = false; }
        }, true);
        bottomNavEl.addEventListener('touchstart', e => {
            touchStartX = e.touches[0].clientX;
            dragDx = 0;
        }, { passive: true });
        bottomNavEl.addEventListener('touchmove', e => {
            if (touchStartX === null || !indicatorEl) return;
            dragDx = e.touches[0].clientX - touchStartX;
            const items = tabItems();
            const current = items.findIndex(item => item.classList.contains('active'));
            if (current < 0) return;
            const slot = indicatorEl.offsetWidth;
            const clamped = Math.max(-current * slot, Math.min((items.length - 1 - current) * slot, dragDx));
            bottomNavEl.classList.add('dragging');
            indicatorEl.style.transform = `translateX(calc(${current * 100}% + ${clamped}px))`;
        }, { passive: true });
        const endSwipe = () => {
            if (touchStartX === null) return;
            const dx = dragDx;
            touchStartX = null;
            dragDx = 0;
            bottomNavEl.classList.remove('dragging');
            if (Math.abs(dx) < 36) {
                const items = tabItems();
                const current = items.findIndex(item => item.classList.contains('active'));
                if (indicatorEl && current >= 0) indicatorEl.style.transform = `translateX(${current * 100}%)`;
                return;
            }
            suppressClick = true;
            setTimeout(() => { suppressClick = false; }, 350);
            const items = tabItems();
            const current = items.findIndex(item => item.classList.contains('active'));
            const next = Math.min(items.length - 1, Math.max(0, current + (dx < 0 ? 1 : -1)));
            if (next !== current && items[next]) items[next].click();
            else if (indicatorEl && current >= 0) indicatorEl.style.transform = `translateX(${current * 100}%)`;
        };
        bottomNavEl.addEventListener('touchend', endSwipe, { passive: true });
        bottomNavEl.addEventListener('touchcancel', endSwipe, { passive: true });
    }


    // Mobile bottom Liquid Glass tab bar: reuse sidebar nav actions.
    document.querySelectorAll('.bottom-nav-item[data-bottom-view]').forEach(item => {
        item.addEventListener('click', () => {
            const target = document.querySelector(`.nav-item[data-view="${item.dataset.bottomView}"]`);
            if (target) target.click();
        });
    });

    function switchView(v) {
        const leavingWatch = view === 'watch' && v !== 'watch';
        if (view === 'shorts' && v !== 'shorts') stopShortsPlayer();
        if (v === 'channel') {
            sessionStorage.setItem('yt_nocookie_prev_view', view);
            // Remember where the page under the channel was scrolled to,
            // unless we are coming back from a video (that scroll is the
            // watch page's, not the page the channel was opened from).
            if (view !== 'watch' && view !== 'channel') {
                scrollBeforeChannel = window.scrollY || 0;
            }
        }

        view = v;
        sessionStorage.setItem('yt_nocookie_view', v);
        setActiveNav(v);
        document.querySelectorAll('.view').forEach(el => {
            el.style.display = 'none';
            el.classList.remove('active');
        });
        const el = document.getElementById(`view-${v}`);
        if (el) {
            el.style.display = 'block';
            el.classList.add('active');
        }

        if (leavingWatch && !miniVideoData) {
            flushActiveWatchDuration();
        }
        if (leavingWatch && miniVideoData) {
            activateMiniPlayer();
        }
        if (v === 'watch') {
            deactivateMiniPlayer();
        }

        if (v === 'saved') {
            syncPersistedState();
            renderSavedView();
        }
        if (v === 'history') {
            syncPersistedState();
            renderHistoryView();
        }
        if (v === 'home') {
            if (query) {
                if (homeRefreshBtn) homeRefreshBtn.style.display = 'none';
                if (recChipsBar) recChipsBar.style.display = 'none';
                renderSearchFilters();
                renderSearchDidYouMean(searchDidYouMeanText);
                renderSearchChannels(searchChannels);
                renderVideoGrid(videoGrid, searchResults);
                homeEmpty.style.display = searchResults.length === 0 && !isSearching ? 'flex' : 'none';
                gridLoader.style.display = isSearching ? 'flex' : 'none';
            } else {
                showHomeDefault();
            }
        }
    }

    function currentPlaybackSeconds() {
        let t = playbackTime || 0;
        if (playbackState === 1 && playbackStamp) t += (Date.now() - playbackStamp) / 1000;
        return Math.max(0, Math.floor(t));
    }

    function activateMiniPlayer() {
        const elapsed = currentPlaybackSeconds();
        const startParam = elapsed > 2 ? `&start=${elapsed}` : '';
        playbackTime = elapsed;
        playbackStamp = Date.now();
        miniFrame.src = `https://www.youtube-nocookie.com/embed/${miniVideoData.id}?autoplay=1${startParam}&rel=0&modestbranding=1&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
        miniPlayerTitle.textContent = miniVideoData.title || '';
        miniPlayer.style.display = 'block';
        videoFrame.src = ''; // dừng iframe chính
    }

    function deactivateMiniPlayer() {
        miniPlayer.style.display = 'none';
        miniFrame.src = '';
    }

    miniExpandBtn.addEventListener('click', () => {
        if (miniVideoData) openWatch(miniVideoData, { startAt: currentPlaybackSeconds() });
    });

    miniCloseBtn.addEventListener('click', () => {
        flushActiveWatchDuration();
        deactivateMiniPlayer();
        miniVideoData = null;
        watchStartTime = null;
    });

    // ── Search input, Autocomplete & Recent Searches ──
    function saveRecentSearch(term) {
        const clean = (term || '').trim();
        if (!clean || extractVideoId(clean)) return;
        recentSearches = [clean, ...recentSearches.filter(s => s.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
        try { localStorage.setItem('yeutube_search_history_v1', JSON.stringify(recentSearches)); } catch (_) {}
    }

    function removeRecentSearch(term) {
        recentSearches = recentSearches.filter(s => s !== term);
        try { localStorage.setItem('yeutube_search_history_v1', JSON.stringify(recentSearches)); } catch (_) {}
    }

    function closeSuggestions() {
        suggestRequestToken++;
        if (suggestTimer) {
            clearTimeout(suggestTimer);
            suggestTimer = null;
        }
        if (suggestAbortController) {
            suggestAbortController.abort();
            suggestAbortController = null;
        }
        if (!searchSuggestBox) return;
        searchSuggestBox.style.display = 'none';
        searchInput.setAttribute('aria-expanded', 'false');
        suggestItems = [];
        suggestActiveIdx = -1;
    }

    function renderSuggestions(items) {
        if (!searchSuggestBox) return;
        suggestItems = items || [];
        suggestActiveIdx = -1;

        if (suggestItems.length === 0) {
            closeSuggestions();
            return;
        }

        searchSuggestBox.innerHTML = '';
        suggestItems.forEach((item, idx) => {
            const row = document.createElement('div');
            row.className = `search-suggest-item${item.type === 'direct' ? ' direct-link' : ''}`;
            row.setAttribute('role', 'option');
            row.dataset.index = String(idx);

            const iconSvg = item.type === 'history'
                ? '<svg class="suggest-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>'
                : item.type === 'direct'
                    ? '<svg class="suggest-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>'
                    : '<svg class="suggest-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>';

            row.innerHTML = `${iconSvg}<span class="search-suggest-text">${escHtml(item.label || item.value)}</span>`;

            if (item.type === 'history') {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'search-suggest-remove';
                delBtn.title = 'Xóa khỏi lịch sử tìm kiếm';
                delBtn.setAttribute('aria-label', 'Xóa');
                delBtn.textContent = '×';
                delBtn.addEventListener('mousedown', e => {
                    e.preventDefault();
                    e.stopPropagation();
                    removeRecentSearch(item.value);
                    showSuggestionsFor(searchInput.value.trim());
                });
                row.appendChild(delBtn);
            }

            row.addEventListener('mousedown', e => {
                e.preventDefault();
                if (item.type === 'direct' && item.playlistId && !item.videoId) {
                    closeSuggestions();
                    searchInput.blur();
                    openPlaylist(item.playlistId);
                } else if (item.type === 'direct' && item.videoId) {
                    closeSuggestions();
                    searchInput.blur();
                    openWatchById(item.videoId, item.playlistId ? { playlistId: item.playlistId } : {});
                } else {
                    submitSearchQuery(item.value);
                }
            });

            searchSuggestBox.appendChild(row);
        });

        searchSuggestBox.style.display = 'block';
        searchInput.setAttribute('aria-expanded', 'true');
    }

    function updateActiveSuggestionHighlight() {
        if (!searchSuggestBox) return;
        const rows = searchSuggestBox.querySelectorAll('.search-suggest-item');
        rows.forEach((r, idx) => r.classList.toggle('active', idx === suggestActiveIdx));
        if (suggestActiveIdx >= 0 && suggestItems[suggestActiveIdx]) {
            const activeItem = suggestItems[suggestActiveIdx];
            if (activeItem.type !== 'direct') {
                searchInput.value = activeItem.value;
                query = activeItem.value;
                toggleSearchClear();
            }
        }
    }

    function showSuggestionsFor(rawVal) {
        const val = (rawVal || '').trim();
        const mySuggestToken = ++suggestRequestToken;
        if (suggestTimer) {
            clearTimeout(suggestTimer);
            suggestTimer = null;
        }
        if (suggestAbortController) {
            suggestAbortController.abort();
            suggestAbortController = null;
        }

        if (!val) {
            const histItems = recentSearches.map(s => ({ type: 'history', value: s, label: s }));
            renderSuggestions(histItems);
            return;
        }

        const directId = extractVideoId(val);
        const playlistId = extractPlaylistId(val);
        if (playlistId && !directId) {
            renderSuggestions([{
                type: 'direct',
                value: val,
                playlistId,
                label: `Mở danh sách phát YouTube (${playlistId})`
            }]);
            return;
        }
        if (directId) {
            renderSuggestions([{
                type: 'direct',
                value: val,
                videoId: directId,
                playlistId: playlistId || '',
                label: playlistId
                    ? `Mở video & danh sách phát (${directId})`
                    : `Mở trực tiếp video YouTube (${directId})`
            }]);
            return;
        }

        const lowerVal = val.toLowerCase();
        const matchingHistory = recentSearches
            .filter(s => s.toLowerCase().includes(lowerVal))
            .slice(0, 3)
            .map(s => ({ type: 'history', value: s, label: s }));

        if (suggestCache.has(lowerVal)) {
            const cached = suggestCache.get(lowerVal);
            const combined = mergeHistoryAndSuggestions(matchingHistory, cached);
            renderSuggestions(combined);
            return;
        }

        if (matchingHistory.length > 0) {
            renderSuggestions(matchingHistory);
        }

        suggestTimer = setTimeout(async () => {
            if (mySuggestToken !== suggestRequestToken) return;
            try {
                suggestAbortController = new AbortController();
                const res = await fetch(`${API_BASE}/api/suggest?q=${encodeURIComponent(val)}&hl=vi&gl=VN`, {
                    signal: suggestAbortController.signal
                });
                if (!res.ok || mySuggestToken !== suggestRequestToken) return;
                const data = await res.json();
                if (mySuggestToken !== suggestRequestToken || searchInput.value.trim() !== val) return;
                const live = (data && data.success && Array.isArray(data.suggestions)) ? data.suggestions : [];
                suggestCache.set(lowerVal, live);
                if (suggestCache.size > 60) {
                    const firstKey = suggestCache.keys().next().value;
                    suggestCache.delete(firstKey);
                }
                const combined = mergeHistoryAndSuggestions(matchingHistory, live);
                if (document.activeElement === searchInput && mySuggestToken === suggestRequestToken) {
                    renderSuggestions(combined);
                }
            } catch (_) {
                // ignore aborted or failed suggest calls
            }
        }, 150);
    }

    function mergeHistoryAndSuggestions(historyItems, liveList) {
        const seen = new Set(historyItems.map(h => h.value.toLowerCase()));
        const out = [...historyItems];
        for (const s of liveList || []) {
            const key = s.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                out.push({ type: 'suggest', value: s, label: s });
            }
            if (out.length >= 8) break;
        }
        return out;
    }

    function submitSearchQuery(rawInput, { resetFilter = true } = {}) {
        const q = (rawInput !== undefined ? rawInput : searchInput.value).trim();
        if (!q) return;
        closeSuggestions();
        searchInput.blur();
        searchInput.value = q;
        query = q;
        toggleSearchClear();
        currentChannelFilter = null;
        if (resetFilter) searchFilter = 'relevance';
        const directId = extractVideoId(q);
        const playlistId = extractPlaylistId(q);
        if (playlistId && !directId) {
            openPlaylist(playlistId);
            return;
        }
        if (directId) {
            openWatchById(directId, playlistId ? { playlistId } : {});
            return;
        }
        saveRecentSearch(q);
        if (view !== 'home') switchView('home');
        doSearch(q);
    }

    searchInput.addEventListener('focus', () => {
        showSuggestionsFor(searchInput.value);
    });

    searchInput.addEventListener('blur', () => {
        closeSuggestions();
    });

    searchInput.addEventListener('input', () => {
        query = searchInput.value.trim();
        toggleSearchClear();
        hideError();
        showSuggestionsFor(query);
    });

    searchInput.addEventListener('keydown', e => {
        const isDropdownOpen = searchSuggestBox && searchSuggestBox.style.display === 'block' && suggestItems.length > 0;
        if (e.key === 'ArrowDown' && isDropdownOpen) {
            e.preventDefault();
            suggestActiveIdx = (suggestActiveIdx + 1) % suggestItems.length;
            updateActiveSuggestionHighlight();
            return;
        }
        if (e.key === 'ArrowUp' && isDropdownOpen) {
            e.preventDefault();
            suggestActiveIdx = suggestActiveIdx <= 0 ? suggestItems.length - 1 : suggestActiveIdx - 1;
            updateActiveSuggestionHighlight();
            return;
        }
        if (e.key === 'Escape') {
            closeSuggestions();
            return;
        }
        if (e.key === 'Enter') {
            e.preventDefault();
            if (isDropdownOpen && suggestActiveIdx >= 0 && suggestItems[suggestActiveIdx]) {
                const chosen = suggestItems[suggestActiveIdx];
                if (chosen.type === 'direct' && chosen.playlistId && !chosen.videoId) {
                    closeSuggestions();
                    searchInput.blur();
                    openPlaylist(chosen.playlistId);
                    return;
                }
                if (chosen.type === 'direct' && chosen.videoId) {
                    closeSuggestions();
                    searchInput.blur();
                    openWatchById(chosen.videoId, chosen.playlistId ? { playlistId: chosen.playlistId } : {});
                    return;
                }
                submitSearchQuery(chosen.value);
                return;
            }
            submitSearchQuery(searchInput.value);
        }
    });

    if (searchSubmitBtn) {
        searchSubmitBtn.addEventListener('click', () => {
            // Collapsed mobile search: the first tap expands and focuses
            // (selecting the old query so it can be replaced), even when a
            // previous search is still in the box. Only a tap while the
            // input is already focused submits.
            if (window.innerWidth <= 900 && document.activeElement !== searchInput) {
                searchInput.focus();
                searchInput.select();
                return;
            }
            submitSearchQuery(searchInput.value);
        });
    }

    document.addEventListener('click', (e) => {
        if (searchWrap && !searchWrap.contains(e.target)) {
            closeSuggestions();
        }
    });

    searchClear.addEventListener('click', () => {
        searchInput.value = '';
        query = '';
        currentChannelFilter = null;
        searchFilter = 'relevance';
        searchChannels = [];
        searchDidYouMeanText = '';
        searchRequestToken++;
        if (searchAbortController) {
            searchAbortController.abort();
            searchAbortController = null;
        }
        isSearching = false;
        closeSuggestions();
        toggleSearchClear();
        homeHeading.textContent = 'Dành cho bạn';
        homeHeading.style.display = '';
        showHomeDefault();
        hideError();
    });

    function toggleSearchClear() {
        searchClear.classList.toggle('visible', searchInput.value.length > 0);
    }

    function searchChannel(name, url) {
        if (!name) return;
        
        let q = `"${name}"`;
        if (url) {
            const handleMatch = url.match(/@([a-zA-Z0-9_-]+)/);
            if (handleMatch) {
                q = `@${handleMatch[1]}`;
            }
        }
        
        currentChannelFilter = name;
        searchInput.value = q;
        query = q;
        toggleSearchClear();
        switchView('home');
        doSearch(q);
    }

    function setActiveChannelTab(tab) {
        currentChannelTab = ['shorts', 'playlists'].includes(tab) ? tab : 'videos';
        if (channelTabs) {
            channelTabs.querySelectorAll('.channel-tab').forEach(btn => {
                const isActive = btn.dataset.tab === currentChannelTab;
                btn.classList.toggle('active', isActive);
                btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
            });
        }
        if (channelGrid) {
            channelGrid.classList.toggle('shorts-grid', currentChannelTab === 'shorts');
        }
        if (channelSortBar) {
            channelSortBar.style.display = currentChannelTab === 'playlists' ? 'none' : '';
        }
    }

    function setActiveChannelSort(sort) {
        currentChannelSort = ['latest', 'popular', 'oldest'].includes(sort) ? sort : 'latest';
        if (channelSortBar) {
            channelSortBar.querySelectorAll('[data-sort]').forEach(btn => {
                const isActive = btn.dataset.sort === currentChannelSort;
                btn.classList.toggle('active', isActive);
                btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
            });
        }
    }

    if (channelTabs) {
        channelTabs.addEventListener('click', (e) => {
            const btn = e.target.closest('.channel-tab');
            if (!btn) return;
            const tab = ['shorts', 'playlists'].includes(btn.dataset.tab) ? btn.dataset.tab : 'videos';
            if (tab === currentChannelTab) return;
            const targetId = currentChannelId || currentChannelIdentifier;
            if (!targetId) return;
            loadChannelData(targetId, currentChannelName, tab, currentChannelSort);
        });
    }

    if (channelSortBar) {
        channelSortBar.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-sort]');
            if (!btn) return;
            const sort = btn.dataset.sort;
            if (sort === currentChannelSort) return;
            const targetId = currentChannelId || currentChannelIdentifier;
            if (!targetId) return;
            loadChannelData(targetId, currentChannelName, currentChannelTab, sort);
        });
    }

    function openChannel(authorUrl, authorName) {
        if (!authorUrl) {
            searchChannel(authorName);
            return;
        }

        let identifier = authorUrl.replace('https://youtube.com', '').replace('https://www.youtube.com', '').trim();
        if (identifier.startsWith('/')) identifier = identifier.slice(1);

        if (!identifier) {
            searchChannel(authorName);
            return;
        }

        switchView('channel');
        loadChannelData(identifier, authorName, 'videos', 'latest');
    }

    async function loadChannelData(identifier, authorName, tab = 'videos', sort = 'latest') {
        currentChannelIdentifier = identifier;
        setActiveChannelTab(tab);
        setActiveChannelSort(sort);
        channelGrid.innerHTML = '';
        channelContinuationToken = '';
        channelLoader.style.display = 'flex';
        if (tab === 'videos' && sort === 'latest') {
            channelBannerWrap.style.display = 'none';
            channelProfileAvatar.style.backgroundColor = getAvatarColor(authorName || 'Kênh');
            channelProfileAvatar.style.backgroundImage = 'none';
            channelProfileAvatar.textContent = getInitials(authorName || 'Kênh');
            channelProfileTitle.textContent = authorName || 'Đang tải...';
            channelProfileSubs.textContent = '';
        }

        try {
            const res = await fetch(`${API_BASE}/api/channel?id=${encodeURIComponent(identifier)}&tab=${encodeURIComponent(tab)}&sort=${encodeURIComponent(sort)}`);
            const data = await res.json();
            channelLoader.style.display = 'none';

            if (!data.success || !data.channel) {
                showError('Không thể tải thông tin kênh.');
                return;
            }

            const chan = data.channel;
            currentChannelId = chan.id;
            currentChannelName = chan.title;
            sessionStorage.setItem('yt_nocookie_channel_id', chan.id);
            sessionStorage.setItem('yt_nocookie_channel_name', chan.title);

            const playlistsTabBtn = document.getElementById('channelPlaylistsTab');
            if (playlistsTabBtn) {
                playlistsTabBtn.style.display = chan.hasPlaylists ? '' : 'none';
            }
            channelProfileTitle.textContent = chan.title || authorName || 'Kênh';
            if (chan.subscribers) {
                channelProfileSubs.textContent = chan.subscribers;
            } else {
                channelProfileSubs.textContent = '';
            }

            if (chan.avatar) {
                channelProfileAvatar.textContent = '';
                channelProfileAvatar.style.backgroundImage = `url("${chan.avatar}")`;
            }

            if (chan.banner) {
                channelBanner.src = chan.banner;
                channelBannerWrap.style.display = 'block';
            } else {
                channelBannerWrap.style.display = 'none';
            }

            if (tab === 'playlists' && data.playlists && data.playlists.length > 0) {
                data.playlists.forEach(pl => {
                    channelGrid.appendChild(createPlaylistCard(pl, chan.title));
                });
                channelContinuationToken = '';
            } else if (data.videos && data.videos.length > 0) {
                data.videos.forEach(video => {
                    channelGrid.appendChild(createVideoCard(video));
                });
                channelContinuationToken = data.continuationToken || '';
            } else {
                const emptyText = tab === 'shorts'
                    ? 'Kênh này chưa có video Shorts nào.'
                    : (tab === 'playlists'
                        ? 'Kênh này chưa có danh sách phát nào.'
                        : 'Kênh này chưa có video nào.');
                channelGrid.innerHTML = `<p style="grid-column: 1/-1; text-align: center; color: var(--textFaint); padding: 40px 0;">${emptyText}</p>`;
                channelContinuationToken = '';
            }
            isLoadingMoreChannel = false;
        } catch (e) {
            console.error('loadChannelData error:', e);
            channelLoader.style.display = 'none';
            showError('Đã xảy ra lỗi khi tải dữ liệu kênh.');
        }
    }

    // ── Playlist View ──
    if (playlistBackBtn) {
        playlistBackBtn.addEventListener('click', () => {
            switchView('home');
        });
    }

    if (playlistPlayAllBtn) {
        playlistPlayAllBtn.addEventListener('click', () => {
            if (!playlistVideos || playlistVideos.length === 0) return;
            const ctx = {
                id: currentPlaylistId,
                title: (currentPlaylistMeta && currentPlaylistMeta.title) || 'Danh sách phát',
                videos: playlistVideos
            };
            openWatch(playlistVideos[0], { playlistContext: ctx });
        });
    }

    function openPlaylist(listId) {
        if (!listId) return;
        currentPlaylistId = listId;
        sessionStorage.setItem('yt_nocookie_playlist_id', listId);
        switchView('playlist');
        loadPlaylistData(listId);
    }

    async function loadPlaylistData(listId) {
        if (!playlistGrid) return;
        playlistGrid.innerHTML = '';
        playlistVideos = [];
        playlistContinuationToken = '';
        isLoadingMorePlaylist = false;
        currentPlaylistMeta = null;
        if (playlistTitle) playlistTitle.textContent = 'Đang tải danh sách phát...';
        if (playlistAuthor) playlistAuthor.textContent = '';
        if (playlistStats) playlistStats.textContent = '';
        if (playlistPlayAllBtn) playlistPlayAllBtn.style.display = 'none';
        if (playlistLoader) playlistLoader.style.display = 'flex';
        hideError();

        try {
            const res = await fetch(`${API_BASE}/api/playlist?list=${encodeURIComponent(listId)}&hl=vi&gl=VN`);
            const data = await res.json();
            if (playlistLoader) playlistLoader.style.display = 'none';

            if (!data.success || !data.playlist) {
                if (playlistTitle) playlistTitle.textContent = 'Không thể tải danh sách phát';
                showError('Không thể tải danh sách phát YouTube này.');
                return;
            }

            const pl = data.playlist;
            currentPlaylistMeta = pl;
            if (playlistTitle) playlistTitle.textContent = pl.title || `Danh sách phát ${listId}`;
            if (playlistAuthor) {
                playlistAuthor.textContent = pl.author || '';
                playlistAuthor.onclick = () => {
                    if (pl.author) openChannel(pl.authorUrl, pl.author);
                };
            }
            if (playlistStats) {
                playlistStats.textContent = [pl.videoCountText, pl.viewCountText].filter(Boolean).join(' · ');
            }

            playlistVideos = Array.isArray(data.videos) ? data.videos : [];
            playlistContinuationToken = data.continuationToken || '';

            if (playlistVideos.length > 0) {
                if (playlistPlayAllBtn) playlistPlayAllBtn.style.display = 'inline-flex';
                playlistVideos.forEach(video => {
                    const card = createVideoCard(video);
                    card.addEventListener('click', (e) => {
                        if (e.target.closest('.card-bookmark-btn') || e.target.closest('.card-channel') || e.target.closest('.card-avatar')) return;
                        e.stopImmediatePropagation();
                        openWatch(video, {
                            playlistContext: {
                                id: currentPlaylistId,
                                title: pl.title || 'Danh sách phát',
                                videos: playlistVideos
                            }
                        });
                    }, true);
                    playlistGrid.appendChild(card);
                });
            } else {
                playlistGrid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: var(--textFaint); padding: 40px 0;">Danh sách phát này chưa có video nào hoặc đang ở chế độ riêng tư.</p>';
            }
        } catch (err) {
            console.error('loadPlaylistData error:', err);
            if (playlistLoader) playlistLoader.style.display = 'none';
            showError('Đã xảy ra lỗi khi tải danh sách phát.');
        }
    }

    async function loadMorePlaylistVideos() {
        if (isLoadingMorePlaylist || !playlistContinuationToken) return;
        isLoadingMorePlaylist = true;
        if (playlistLoader) playlistLoader.style.display = 'flex';

        try {
            const res = await fetch(`${API_BASE}/api/playlist?token=${encodeURIComponent(playlistContinuationToken)}`);
            const data = await res.json();
            if (playlistLoader) playlistLoader.style.display = 'none';

            if (data.success && Array.isArray(data.videos) && data.videos.length > 0) {
                const existingIds = new Set(playlistVideos.map(v => v.id));
                const newVideos = data.videos.filter(v => v && v.id && !existingIds.has(v.id));
                newVideos.forEach(video => {
                    playlistVideos.push(video);
                    const card = createVideoCard(video);
                    card.addEventListener('click', (e) => {
                        if (e.target.closest('.card-bookmark-btn') || e.target.closest('.card-channel') || e.target.closest('.card-avatar')) return;
                        e.stopImmediatePropagation();
                        openWatch(video, {
                            playlistContext: {
                                id: currentPlaylistId,
                                title: (currentPlaylistMeta && currentPlaylistMeta.title) || 'Danh sách phát',
                                videos: playlistVideos
                            }
                        });
                    }, true);
                    playlistGrid.appendChild(card);
                });
                playlistContinuationToken = data.continuationToken || '';
            } else {
                playlistContinuationToken = '';
            }
        } catch (err) {
            console.error('loadMorePlaylistVideos error:', err);
            if (playlistLoader) playlistLoader.style.display = 'none';
        } finally {
            isLoadingMorePlaylist = false;
        }
    }

    // ── Search API & Search UI Helpers ──
    function hideSearchExtras() {
        if (searchFiltersBar) {
            searchFiltersBar.style.display = 'none';
            searchFiltersBar.innerHTML = '';
        }
        if (searchDidYouMean) {
            searchDidYouMean.style.display = 'none';
            searchDidYouMean.innerHTML = '';
        }
        if (searchChannelsWrap) {
            searchChannelsWrap.style.display = 'none';
            searchChannelsWrap.innerHTML = '';
        }
    }

    function renderSearchFilters() {
        if (!searchFiltersBar || !query || currentChannelFilter) {
            if (searchFiltersBar) searchFiltersBar.style.display = 'none';
            return;
        }
        searchFiltersBar.innerHTML = '';
        SEARCH_FILTERS.forEach(f => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `rec-chip${searchFilter === f.id ? ' active' : ''}`;
            btn.setAttribute('role', 'tab');
            btn.setAttribute('aria-selected', searchFilter === f.id ? 'true' : 'false');
            btn.textContent = f.label;
            btn.addEventListener('click', () => {
                if (searchFilter === f.id) return;
                searchFilter = f.id;
                renderSearchFilters();
                doSearch(query);
            });
            searchFiltersBar.appendChild(btn);
        });
        searchFiltersBar.style.display = 'flex';
    }

    function renderSearchDidYouMean(corrected) {
        if (!searchDidYouMean) return;
        if (!corrected || corrected.toLowerCase() === query.toLowerCase()) {
            searchDidYouMean.style.display = 'none';
            searchDidYouMean.innerHTML = '';
            return;
        }
        searchDidYouMean.innerHTML = `Ý bạn muốn tìm: <button type="button" id="didYouMeanBtn">${escHtml(corrected)}</button>?`;
        const btn = searchDidYouMean.querySelector('#didYouMeanBtn');
        if (btn) {
            btn.addEventListener('click', () => {
                submitSearchQuery(corrected, { resetFilter: false });
            });
        }
        searchDidYouMean.style.display = 'block';
    }

    function renderSearchChannels(channels) {
        if (!searchChannelsWrap) return;
        if (!channels || channels.length === 0 || currentChannelFilter) {
            searchChannelsWrap.style.display = 'none';
            searchChannelsWrap.innerHTML = '';
            return;
        }
        searchChannelsWrap.innerHTML = '';
        channels.forEach(ch => {
            const card = document.createElement('div');
            card.className = 'search-channel-card';
            const color = getAvatarColor(ch.title);
            const initials = getInitials(ch.title);
            const metaText = [ch.handle, ch.subscribers].filter(Boolean).join(' · ');
            const avatarSrc = ch.avatar ? (ch.avatar.startsWith('http') ? ch.avatar : `${API_BASE}${ch.avatar}`) : '';

            card.innerHTML = `
                <div class="search-channel-avatar" style="background:${color}${avatarSrc ? `;background-image:url('${escHtml(avatarSrc)}')` : ''}">${avatarSrc ? '' : escHtml(initials)}</div>
                <div class="search-channel-info">
                    <div class="search-channel-name">${escHtml(ch.title)}</div>
                    ${metaText ? `<div class="search-channel-meta">${escHtml(metaText)}</div>` : ''}
                </div>
                <span class="search-channel-cta">Xem kênh</span>
            `;
            card.addEventListener('click', () => openChannel(ch.url, ch.title));
            searchChannelsWrap.appendChild(card);
        });
        searchChannelsWrap.style.display = 'flex';
    }

    async function doSearch(q) {
        const myToken = ++searchRequestToken;
        if (searchAbortController) {
            searchAbortController.abort();
        }
        searchAbortController = new AbortController();

        isSearching = true;
        recRequestToken++; // cancel any in-flight Home recommendation request
        isLoadingRecs = false;
        if (homeRefreshBtn) {
            homeRefreshBtn.classList.remove('loading');
            homeRefreshBtn.style.display = 'none';
        }
        if (recChipsBar) recChipsBar.style.display = 'none';

        searchResults = [];
        searchChannels = [];
        searchDidYouMeanText = '';
        searchContinuationToken = '';
        renderSearchFilters();
        if (searchDidYouMean) searchDidYouMean.style.display = 'none';
        if (searchChannelsWrap) searchChannelsWrap.style.display = 'none';
        if (homeShortsSection) homeShortsSection.style.display = 'none';
        if (homeShortsRow) homeShortsRow.innerHTML = '';
        if (homeVideosHeading) homeVideosHeading.style.display = 'none';

        videoGrid.innerHTML = '';
        homeEmpty.style.display = 'none';
        homeHeading.textContent = currentChannelFilter ? `Kênh: ${currentChannelFilter}` : '';
        homeHeading.style.display = currentChannelFilter ? '' : 'none';

        const loaderText = gridLoader.querySelector('span');
        if (loaderText) loaderText.textContent = 'Đang tìm kiếm...';
        gridLoader.style.display = 'flex';
        hideError();

        try {
            const gl = 'VN';
            const hl = 'vi';
            const filterParam = !currentChannelFilter && searchFilter && searchFilter !== 'relevance'
                ? `&filter=${encodeURIComponent(searchFilter)}`
                : '';
            const res = await fetch(
                `${API_BASE}/api/search?q=${encodeURIComponent(q)}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}${filterParam}`,
                { signal: searchAbortController.signal }
            );
            const data = await res.json();

            if (myToken !== searchRequestToken) return;

            gridLoader.style.display = 'none';
            isSearching = false;

            searchDidYouMeanText = data.didYouMean || '';
            searchChannels = Array.isArray(data.channels) ? data.channels : [];
            renderSearchDidYouMean(searchDidYouMeanText);
            renderSearchChannels(searchChannels);

            if (!data.success || !data.videos || data.videos.length === 0) {
                if (searchChannels.length === 0) {
                    homeHeading.style.display = '';
                    homeHeading.textContent = `Không tìm thấy video nào cho "${q}"`;
                    homeEmptyText.textContent = `Không tìm thấy video nào phù hợp với "${q}".`;
                    homeEmpty.style.display = 'flex';
                }
                return;
            }

            searchResults = data.videos;
            searchContinuationToken = data.continuationToken || '';
            isLoadingMoreSearch = false;
            if (currentChannelFilter) {
                const target = currentChannelFilter.toLowerCase().trim();
                const filtered = searchResults.filter(v => {
                    if (!v.author) return false;
                    const author = v.author.toLowerCase().trim();
                    return author === target || author.includes(target) || target.includes(author);
                });
                if (filtered.length > 0) {
                    searchResults = filtered;
                }
                homeHeading.textContent = `Kênh: ${currentChannelFilter}`;
            } else {
                homeHeading.textContent = '';
                homeHeading.style.display = 'none';
            }
            renderVideoGrid(videoGrid, searchResults);
        } catch (err) {
            if (err && err.name === 'AbortError') return;
            if (myToken !== searchRequestToken) return;
            console.error(err);
            gridLoader.style.display = 'none';
            isSearching = false;
            showError('Đã có lỗi khi tìm kiếm. Vui lòng thử lại.');
        }
    }

    // ── Home Personalized Recommendations ──
    function syncPersistedState() {
        try {
            const storedHistory = JSON.parse(localStorage.getItem('yt_embed_history'));
            if (Array.isArray(storedHistory)) history = storedHistory;
        } catch (_) {}
        try {
            const storedSaved = JSON.parse(localStorage.getItem('hush_saved_v1'));
            if (Array.isArray(storedSaved)) saved = storedSaved;
        } catch (_) {}
    }

    function renderRecChips() {
        if (!recChipsBar) return;
        if (!recChips || recChips.length <= 1) {
            recChipsBar.style.display = 'none';
            recChipsBar.innerHTML = '';
            return;
        }

        recChipsBar.innerHTML = '';
        recChips.forEach(chip => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `rec-chip${activeRecChip && activeRecChip.id === chip.id ? ' active' : ''}`;
            btn.setAttribute('role', 'tab');
            btn.setAttribute('aria-selected', activeRecChip && activeRecChip.id === chip.id ? 'true' : 'false');
            btn.textContent = chip.label;
            btn.addEventListener('click', () => {
                if (activeRecChip && activeRecChip.id === chip.id) return;
                activeRecChip = chip;
                renderRecChips();
                loadHomeRecommendations({ forceRefresh: false });
            });
            recChipsBar.appendChild(btn);
        });
        recChipsBar.style.display = 'flex';
    }

    function clearHomeSections() {
        if (homeShortsSection) homeShortsSection.style.display = 'none';
        if (homeShortsRow) homeShortsRow.innerHTML = '';
        if (homeVideosHeading) homeVideosHeading.style.display = 'none';
    }

    function rememberShorts(videos) {
        if (!Array.isArray(videos)) return;
        videos.forEach(v => {
            if (v && v.isShort && v.id && !shortsPool.some(s => s.id === v.id)) shortsPool.push(v);
        });
    }

    function renderHomeFeed(videos) {
        const list = Array.isArray(videos) ? videos : [];
        rememberShorts(list);
        const shorts = list.filter(v => v && v.isShort);
        const longVideos = list.filter(v => v && !v.isShort);

        if (homeShortsRow && homeShortsSection) {
            homeShortsRow.innerHTML = '';
            if (shorts.length > 0) {
                shorts.forEach(v => homeShortsRow.appendChild(createVideoCard(v)));
                homeShortsSection.style.display = 'block';
            } else {
                homeShortsSection.style.display = 'none';
            }
        }

        if (homeVideosHeading) {
            homeVideosHeading.style.display = shorts.length > 0 && longVideos.length > 0 ? 'block' : 'none';
        }

        renderVideoGrid(videoGrid, longVideos);
    }

    function showHomeDefault(options = {}) {
        syncPersistedState();
        hideSearchExtras();
        currentChannelFilter = null;
        homeHeading.textContent = 'Dành cho bạn';
        homeHeading.style.display = '';

        if (keepHomeFeedOnReturn) {
            keepHomeFeedOnReturn = false;
            if (recVideos.length > 0) {
                homeEmpty.style.display = 'none';
                gridLoader.style.display = 'none';
                if (homeRefreshBtn) homeRefreshBtn.style.display = 'inline-flex';
                renderRecChips();
                renderHomeFeed(recVideos);
                return;
            }
        }

        const ytHistory = (history || []).filter(item => item && item.id && (!item.platform || item.platform === 'youtube'));
        if (!Recommender || ytHistory.length === 0) {
            recVideos = [];
            recBuffer = [];
            recContinuations = [];
            recProfile = null;
            recChips = [];
            recCacheKey = '';
            clearHomeSections();
            videoGrid.innerHTML = '';
            gridLoader.style.display = 'none';
            if (homeRefreshBtn) homeRefreshBtn.style.display = 'none';
            if (recChipsBar) recChipsBar.style.display = 'none';
            homeEmptyText.textContent = 'Chưa có lịch sử xem. Hãy tìm kiếm và xem vài video để trang chủ đề xuất nội dung phù hợp cho bạn.';
            homeEmpty.style.display = 'flex';
            return;
        }

        const quickProfile = Recommender.buildUserProfile(history, saved);
        if (quickProfile) {
            recChips = quickProfile.chips || [];
            if (!activeRecChip || !recChips.some(c => c.id === activeRecChip.id)) {
                activeRecChip = recChips[0] || { id: 'all', label: 'Tất cả', type: 'all' };
            }
        }

        const desiredCacheKey = `${Recommender.getHistorySignature(history, saved)}|${activeRecChip ? activeRecChip.id : 'all'}`;
        if (!options.forceRefresh && desiredCacheKey === recCacheKey && recVideos.length > 0) {
            homeEmpty.style.display = 'none';
            gridLoader.style.display = 'none';
            if (homeRefreshBtn) homeRefreshBtn.style.display = 'inline-flex';
            renderRecChips();
            renderHomeFeed(recVideos);
            return;
        }

        loadHomeRecommendations(options);
    }

    async function loadHomeRecommendations({ forceRefresh = false } = {}) {
        if (!Recommender) return;
        if (forceRefresh) {
            recRefreshEpoch++;
        }

        const myToken = ++recRequestToken;
        isLoadingRecs = true;
        hideError();
        homeEmpty.style.display = 'none';
        clearHomeSections();
        videoGrid.innerHTML = '';

        if (homeRefreshBtn) {
            homeRefreshBtn.style.display = 'inline-flex';
            homeRefreshBtn.classList.add('loading');
        }
        renderRecChips();

        const loaderText = gridLoader.querySelector('span');
        if (loaderText) loaderText.textContent = 'Đang cá nhân hóa đề xuất cho bạn...';
        gridLoader.style.display = 'flex';

        try {
            const feed = await Recommender.generateHomeFeed(history, saved, {
                apiBase: API_BASE,
                activeChip: activeRecChip,
                refreshEpoch: recRefreshEpoch
            });

            if (myToken !== recRequestToken || query) return;

            gridLoader.style.display = 'none';
            isLoadingRecs = false;
            if (homeRefreshBtn) homeRefreshBtn.classList.remove('loading');

            if (!feed.hasHistory || !feed.videos || feed.videos.length === 0) {
                homeEmptyText.textContent = feed.hasHistory
                    ? 'Không thể tải đề xuất lúc này. Nhấn "Làm mới" hoặc thử tìm kiếm video.'
                    : 'Chưa có lịch sử xem. Hãy tìm kiếm và xem vài video để trang chủ đề xuất nội dung phù hợp cho bạn.';
                homeEmpty.style.display = 'flex';
                return;
            }

            recProfile = feed.profile;
            recChips = feed.chips || [];
            if (!activeRecChip || !recChips.some(c => c.id === activeRecChip.id)) {
                activeRecChip = recChips[0] || { id: 'all', label: 'Tất cả', type: 'all' };
            }
            renderRecChips();

            const INITIAL_COUNT = 20;
            recVideos = feed.videos.slice(0, INITIAL_COUNT);
            recBuffer = feed.videos.slice(INITIAL_COUNT);
            recContinuations = feed.continuations || [];
            recCacheKey = `${Recommender.getHistorySignature(history, saved)}|${activeRecChip.id}`;

            renderHomeFeed(recVideos);
        } catch (err) {
            if (myToken !== recRequestToken || query) return;
            console.error('loadHomeRecommendations error:', err);
            gridLoader.style.display = 'none';
            isLoadingRecs = false;
            if (homeRefreshBtn) homeRefreshBtn.classList.remove('loading');
            showError('Không thể tải danh sách đề xuất. Vui lòng thử lại.');
        }
    }

    if (homeRefreshBtn) {
        homeRefreshBtn.addEventListener('click', () => {
            if (isLoadingRecs || query) return;
            loadHomeRecommendations({ forceRefresh: true });
        });
    }

    window.addEventListener('yeutube:history-updated', () => {
        syncPersistedState();
        if (view === 'home' && !query) {
            showHomeDefault();
        } else if (view === 'history') {
            renderHistoryView();
        } else if (view === 'saved') {
            renderSavedView();
        }
    });

    // ── Video Grid ──
    function renderVideoGrid(container, videos) {
        rememberShorts(videos);
        container.innerHTML = '';
        if (container === videoGrid) {
            const isShortsGrid = Boolean(query && searchFilter === 'shorts' && !currentChannelFilter);
            container.classList.toggle('shorts-grid', isShortsGrid);
        }
        if (!videos || videos.length === 0) return;
        videos.forEach(video => container.appendChild(createVideoCard(video)));
    }


    function createPlaylistCard(playlist, channelTitle) {
        const card = document.createElement('div');
        card.className = 'video-card playlist-card';
        const thumb = playlist.thumbnail ? `${API_BASE}${playlist.thumbnail}` : '';
        card.innerHTML = `
            <div class="card-thumb-wrap">
                ${thumb ? `<img src="${escHtml(thumb)}" alt="${escHtml(playlist.title || '')}" loading="lazy" decoding="async">` : ''}
                ${playlist.countText ? `<span class="duration-badge">${escHtml(playlist.countText)}</span>` : ''}
            </div>
            <div class="card-meta">
                <div class="card-info">
                    <div class="card-title" title="${escHtml(playlist.title || '')}">${escHtml(playlist.title || '')}</div>
                    <div class="card-stats">Danh sách phát${channelTitle ? ` · ${escHtml(channelTitle)}` : ''}</div>
                </div>
            </div>`;
        card.addEventListener('click', () => openPlaylist(playlist.id));
        return card;
    }

    function createVideoCard(video) {
        const card = document.createElement('div');
        card.className = `video-card${video.isShort ? ' short-card' : ''}`;

        const isSaved = saved.some(s => s.id === video.id);
        const color = getAvatarColor(video.author);
        const initials = getInitials(video.author);
        const thumb = video.thumbnail || `${API_BASE}/api/thumbnail?id=${video.id}`;
        const viewsText = video.views ? `${formatViews(video.views)}${video.isLive ? ' người xem' : ' lượt xem'}` : '';
        const statsText = [viewsText, video.ago].filter(Boolean).join(' · ');

        card.innerHTML = `
            <div class="card-thumb-wrap">
                <img src="${escHtml(thumb)}" alt="${escHtml(video.title)}" loading="lazy" decoding="async">
                ${video.isLive ? `<span class="live-badge">TRỰC TIẾP</span>` : (!video.isShort && video.duration ? `<span class="duration-badge">${escHtml(video.duration)}</span>` : '')}
                <button class="card-bookmark-btn${isSaved ? ' saved' : ''}" data-id="${escHtml(video.id)}" title="${isSaved ? 'Bỏ lưu' : 'Lưu video'}" aria-label="${isSaved ? 'Bỏ lưu' : 'Lưu video'}">
                    <div class="bookmark-shape"></div>
                </button>
            </div>
            <div class="card-meta">
                ${video.isShort ? '' : `<div class="card-avatar" style="background:${color}${video.authorAvatar ? `;background-image:url('${escHtml(video.authorAvatar.startsWith('http') ? video.authorAvatar : API_BASE + video.authorAvatar)}');background-size:cover;background-position:center` : ''}">${video.authorAvatar ? '' : escHtml(initials)}</div>`}
                <div class="card-info">
                    <div class="card-title" title="${escHtml(video.title)}">${escHtml(video.title)}</div>
                    ${video.author ? `<div class="card-channel">${escHtml(video.author)}</div>` : ''}
                    ${statsText ? `<div class="card-stats">${escHtml(statsText)}</div>` : ''}
                </div>
            </div>`;

        card.addEventListener('click', e => {
            if (e.target.closest('.card-bookmark-btn')) return;
            openWatch(video);
        });

        card.querySelector('.card-bookmark-btn').addEventListener('click', e => {
            e.stopPropagation();
            toggleSaved(video);
            // Sync all bookmark buttons for this video id
            document.querySelectorAll(`.card-bookmark-btn[data-id="${video.id}"]`).forEach(btn => {
                const nowSaved = saved.some(s => s.id === video.id);
                btn.classList.toggle('saved', nowSaved);
                btn.title = nowSaved ? 'Bỏ lưu' : 'Lưu video';
            });
            if (currentVideo && currentVideo.id === video.id) updateSaveBtnState();
        });

        const channelBtn = card.querySelector('.card-channel');
        if (channelBtn && video.author) {
            channelBtn.addEventListener('click', e => {
                e.stopPropagation();
                openChannel(video.authorUrl, video.author);
            });
        }

        const avatarBtn = card.querySelector('.card-avatar');
        if (avatarBtn && video.author) {
            avatarBtn.style.cursor = 'pointer';
            avatarBtn.addEventListener('click', e => {
                e.stopPropagation();
                openChannel(video.authorUrl, video.author);
            });
        }

        return card;
    }

    // ── Shorts vertical player ──
    async function openShortsHome() {
        if (!shortsPool.length) {
            try {
                const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent('shorts')}&hl=vi&gl=VN&filter=shorts`);
                if (res.ok) {
                    const data = await res.json();
                    if (data && Array.isArray(data.videos)) rememberShorts(data.videos);
                }
            } catch (_) { }
        }
        if (shortsPool.length) openShorts(shortsPool[0]);
    }

    function openShorts(video, options = {}) {
        flushActiveWatchDuration();
        rememberShorts([video]);
        shortsQueue = [video, ...shortsPool.filter(s => s.id !== video.id)];
        shortsActiveIndex = -1;
        renderShortsFeed();
        switchView('shorts');
        if (shortsFeedEl) {
            shortsFeedEl.scrollTop = 0;
            shortsFeedEl.focus({ preventScroll: true });
        }
        activateShort(0, options);
        extendShortsQueue(video);
    }

    function renderShortsFeed() {
        if (!shortsFeedEl) return;
        if (shortsObserver) shortsObserver.disconnect();
        shortsFeedEl.innerHTML = '';
        shortsQueue.forEach((video, index) => {
            shortsFeedEl.appendChild(createShortsItem(video, index));
        });
        shortsObserver = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
                    activateShort(Number(entry.target.dataset.index));
                }
            });
        }, { root: shortsFeedEl, threshold: [0.6] });
        shortsFeedEl.querySelectorAll('.shorts-item').forEach(el => shortsObserver.observe(el));
    }

    function createShortsItem(video, index) {
        const item = document.createElement('div');
        item.className = 'shorts-item';
        item.dataset.index = String(index);
        const thumb = video.thumbnail || `${API_BASE}/api/thumbnail?id=${video.id}`;
        const isSaved = saved.some(s => s.id === video.id);
        item.innerHTML = `
            <div class="shorts-info">
                <div class="shorts-author" role="button" tabindex="0" title="Vào kênh">${escHtml(video.author || '')}</div>
                <div class="shorts-title">${escHtml(video.title || '')}</div>
            </div>
            <div class="shorts-stage">
                <img class="shorts-poster" src="${escHtml(thumb)}" alt="${escHtml(video.title || '')}" loading="lazy" decoding="async">
            </div>
            <div class="shorts-actions">
                <button class="shorts-action shorts-save-btn${isSaved ? ' saved' : ''}" type="button" aria-label="Lưu Short">
                    <span class="shorts-action-icon">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>
                    </span>
                    <span>${isSaved ? 'Đã lưu' : 'Lưu'}</span>
                </button>
                <button class="shorts-action shorts-copy-btn" type="button" aria-label="Sao chép liên kết riêng tư">
                    <span class="shorts-action-icon">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                    </span>
                    <span>Chia sẻ</span>
                </button>
            </div>`;
        const authorEl = item.querySelector('.shorts-author');
        const goChannel = e => {
            e.stopPropagation();
            if (video.author) openChannel(video.authorUrl, video.author);
        };
        authorEl.addEventListener('click', goChannel);
        authorEl.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goChannel(e); }
        });
        item.querySelector('.shorts-save-btn').addEventListener('click', e => {
            e.stopPropagation();
            toggleSaved(video);
            const nowSaved = saved.some(s => s.id === video.id);
            e.currentTarget.classList.toggle('saved', nowSaved);
            e.currentTarget.querySelector('span:last-child').textContent = nowSaved ? 'Đã lưu' : 'Lưu';
        });
        item.querySelector('.shorts-copy-btn').addEventListener('click', async e => {
            e.stopPropagation();
            const label = e.currentTarget.querySelector('span:last-child');
            try {
                await navigator.clipboard.writeText(`${location.origin}${location.pathname}?v=${video.id}`);
                label.textContent = 'Đã chép';
            } catch (_) {
                label.textContent = 'Lỗi chép';
            }
            setTimeout(() => { label.textContent = 'Chia sẻ'; }, 1600);
        });
        return item;
    }

    function activateShort(index, options = {}) {
        if (!shortsFeedEl || index < 0 || index >= shortsQueue.length) return;
        if (index === shortsActiveIndex && shortsFeedEl.querySelector('.shorts-item iframe')) return;
        // Stop the previous Short by removing its iframe.
        shortsFeedEl.querySelectorAll('.shorts-item iframe').forEach(frame => frame.remove());
        shortsActiveIndex = index;
        const video = shortsQueue[index];
        const item = shortsFeedEl.querySelector(`.shorts-item[data-index="${index}"]`);
        if (!item) return;
        const stage = item.querySelector('.shorts-stage');
        const frame = document.createElement('iframe');
        frame.title = video.title || 'Shorts';
        frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
        frame.allowFullscreen = true;
        frame.src = `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&rel=0&modestbranding=1&playsinline=1&loop=1&playlist=${video.id}&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
        stage.appendChild(frame);
        currentVideo = video;
        miniVideoData = null;
        sessionStorage.setItem('yt_nocookie_video', JSON.stringify(video));
        watchStartTime = Date.now();
        activeWatchSession = { id: video.id, startedAt: watchStartTime };
        if (!options.isRestore) addToHistory(video);
        if (index >= shortsQueue.length - 2) extendShortsQueue(video);
    }

    function goToShort(index) {
        if (!shortsFeedEl) return;
        const clamped = Math.max(0, Math.min(index, shortsQueue.length - 1));
        const item = shortsFeedEl.querySelector(`.shorts-item[data-index="${clamped}"]`);
        if (item) item.scrollIntoView({ behavior: 'smooth' });
    }

    async function extendShortsQueue(seedVideo) {
        try {
            let extra = [];
            const relRes = await fetch(`${API_BASE}/api/related?id=${encodeURIComponent(seedVideo.id)}&hl=vi&gl=VN`);
            if (relRes.ok) {
                const relData = await relRes.json();
                if (relData && Array.isArray(relData.videos)) extra = relData.videos.filter(v => v && v.isShort);
            }
            if (extra.length < 4) {
                const searchRes = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent('shorts')}&hl=vi&gl=VN&filter=shorts`);
                if (searchRes.ok) {
                    const searchData = await searchRes.json();
                    if (searchData && Array.isArray(searchData.videos)) {
                        extra = extra.concat(searchData.videos.filter(v => v && v.isShort));
                    }
                }
            }
            rememberShorts(extra);
            const fresh = extra.filter(v => !shortsQueue.some(s => s.id === v.id));
            if (!fresh.length || view !== 'shorts') return;
            const startIndex = shortsQueue.length;
            shortsQueue = shortsQueue.concat(fresh);
            fresh.forEach((video, i) => {
                const el = createShortsItem(video, startIndex + i);
                shortsFeedEl.appendChild(el);
                if (shortsObserver) shortsObserver.observe(el);
            });
        } catch (_) { }
    }

    function stopShortsPlayer() {
        if (shortsFeedEl) shortsFeedEl.querySelectorAll('iframe').forEach(frame => frame.remove());
        shortsActiveIndex = -1;
    }

    if (shortsCloseBtn) shortsCloseBtn.addEventListener('click', () => switchView('home'));
    if (shortsSearchBtn) shortsSearchBtn.addEventListener('click', () => {
        switchView('home');
        if (searchInput) searchInput.focus();
    });
    if (shortsPrevBtn) shortsPrevBtn.addEventListener('click', () => goToShort(shortsActiveIndex - 1));
    if (shortsNextBtn) shortsNextBtn.addEventListener('click', () => goToShort(shortsActiveIndex + 1));
    document.addEventListener('keydown', e => {
        if (view !== 'shorts') return;
        if (e.key === 'ArrowDown') { e.preventDefault(); goToShort(shortsActiveIndex + 1); }
        if (e.key === 'ArrowUp') { e.preventDefault(); goToShort(shortsActiveIndex - 1); }
        if (e.key === 'Escape') switchView('home');
    });

    // ── Watch View ──
    function openWatch(video, options = {}) {
        if (video && video.isShort && !options.forceWatch && !options.playlistContext) {
            openShorts(video, options);
            return;
        }
        flushActiveWatchDuration();
        if (view !== 'watch') {
            viewBeforeWatch = view || 'home';
            scrollBeforeWatch = window.scrollY || 0;
            if (view === 'channel') {
                const pv = sessionStorage.getItem('yt_nocookie_prev_view');
                channelReturnView = (pv && pv !== 'watch' && pv !== 'shorts' && pv !== 'channel') ? pv : 'home';
            }
        }
        if (options.playlistContext) {
            activePlaylistContext = options.playlistContext;
        } else if (!options.keepPlaylist) {
            activePlaylistContext = null;
        }
        currentVideo = video;
        miniVideoData = video;
        sessionStorage.setItem('yt_nocookie_video', JSON.stringify(video));
        watchStartTime = Date.now();
        activeWatchSession = { id: video.id, startedAt: watchStartTime };
        hasAutoAdvanced = false;
        playbackDuration = 0;
        playbackTime = options.startAt || 0;
        playbackState = -1;
        playbackStamp = Date.now();
        const startParam = options.startAt > 2 ? `&start=${Math.floor(options.startAt)}` : '';
        videoFrame.src = `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1${startParam}&rel=0&modestbranding=1&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;

        videoTitle.textContent = video.title || '';
        channelName.textContent = video.author || 'Không rõ kênh';

        channelSubs.textContent = '';

        const viewsText = video.views ? `${formatFullNumber(video.views)} lượt xem` : '';
        descriptionStats.textContent = [viewsText, video.ago].filter(Boolean).join(' · ');
        descriptionText.textContent = cleanDescription(video.desc) || 'Không có mô tả.';
        descriptionBox.classList.add('collapsed');
        descriptionToggleText.textContent = 'Thêm';

        const color = getAvatarColor(video.author);
        channelAvatar.style.backgroundColor = color;
        channelAvatar.style.backgroundImage = 'none';
        channelAvatar.textContent = getInitials(video.author);

        // Load actual channel details in background
        if (video.authorUrl) {
            let identifier = video.authorUrl.replace('https://youtube.com', '').replace('https://www.youtube.com', '').trim();
            if (identifier.startsWith('/')) identifier = identifier.slice(1);
            if (identifier) {
                fetch(`${API_BASE}/api/channel?id=${encodeURIComponent(identifier)}`)
                    .then(res => res.json())
                    .then(data => {
                        if (data.success && data.channel) {
                            if (data.channel.avatar) {
                                channelAvatar.textContent = '';
                                channelAvatar.style.backgroundImage = `url("${data.channel.avatar}")`;
                            }
                            if (data.channel.subscribers) {
                                channelSubs.textContent = data.channel.subscribers;
                            }
                        }
                    })
                    .catch(err => console.error('Error fetching watch page channel details:', err));
            }
        }

        updateSaveBtnState();
        if (!options.isRestore) {
            addToHistory(video);
        }
        switchView('watch');
        loadSuggested(video);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // Handshake required for the embedded player to start posting playerState updates.
    videoFrame.addEventListener('load', () => {
        try {
            videoFrame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'videoFrame' }), '*');
        } catch (e) { }
    });
    miniFrame.addEventListener('load', () => {
        try {
            miniFrame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'miniFrame' }), '*');
        } catch (e) { }
    });

    // Auto-advance: when the current video ends, play the first related video.
    window.addEventListener('message', (e) => {
        const fromMain = e.source === videoFrame.contentWindow;
        const fromMini = e.source === miniFrame.contentWindow;
        if (!fromMain && !fromMini) return;
        let data;
        try { data = JSON.parse(e.data); } catch (err) { return; }
        if (data.event === 'infoDelivery' && data.info) {
            if (typeof data.info.currentTime === 'number') {
                playbackTime = data.info.currentTime;
                playbackStamp = Date.now();
            }
            if (typeof data.info.playerState === 'number') playbackState = data.info.playerState;
            if (typeof data.info.duration === 'number' && data.info.duration > 0) playbackDuration = data.info.duration;
        }
        if (fromMain && data.event === 'infoDelivery' && data.info && data.info.playerState === 0 && !hasAutoAdvanced) {
            hasAutoAdvanced = true;
            playNextSuggested();
        }
    });

    // Watchdog: in an unfocused/incognito tab the browser throttles the
    // embed's timers and the "ended" (playerState 0) message may never
    // arrive. If extrapolated playback time passes the duration while
    // the player was playing, advance ourselves. Paused (state 2) near
    // the end must not advance.
    function checkPlaybackEnded() {
        if (view !== 'watch' || hasAutoAdvanced || !currentVideo) return;
        if (!playbackDuration || playbackState !== 1) return;
        if (currentPlaybackSeconds() >= playbackDuration - 0.5) {
            hasAutoAdvanced = true;
            playNextSuggested();
        }
    }
    setInterval(checkPlaybackEnded, 2000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkPlaybackEnded(); });
    window.addEventListener('focus', checkPlaybackEnded);

    function playNextSuggested() {
        if (activePlaylistContext && Array.isArray(activePlaylistContext.videos) && activePlaylistContext.videos.length > 0 && currentVideo) {
            const idx = activePlaylistContext.videos.findIndex(v => v.id === currentVideo.id);
            if (idx >= 0 && idx + 1 < activePlaylistContext.videos.length) {
                openWatch(activePlaylistContext.videos[idx + 1], { keepPlaylist: true });
                return;
            }
        }
        if (!currentSuggested.length) return;
        openWatch(currentSuggested[0]);
    }

    function openWatchById(id, opts = {}) {
        syncPersistedState();
        const playlistOpt = opts.playlistId ? { playlistContext: { id: opts.playlistId, title: 'Danh sách phát', videos: [] } } : {};
        const cached =
            history.find(item => item && item.id === id && item.title && !/^Video\s+[a-zA-Z0-9_-]{11}$/.test(item.title)) ||
            saved.find(item => item && item.id === id && item.title);
        if (cached) {
            openWatch({
                id,
                title: cached.title,
                author: cached.author || cached.channel || '',
                authorUrl: cached.authorUrl || '',
                desc: cached.desc || '',
                views: cached.views,
                ago: cached.ago,
                duration: cached.duration,
                isLive: cached.isLive || false,
                thumbnail: cached.thumbnail || `${API_BASE}/api/thumbnail?id=${id}`
            }, playlistOpt);
            return;
        }
        openWatch({
            id,
            title: 'Đang tải thông tin video...',
            author: '',
            thumbnail: `${API_BASE}/api/thumbnail?id=${id}`
        }, playlistOpt);
    }

    function applyWatchMetadata(meta) {
        if (!meta || !meta.id) return;

        // Hydrate history & saved entries in place without incrementing watchCount
        let historyChanged = false;
        history = (history || []).map(item => {
            if (!item || item.id !== meta.id) return item;
            historyChanged = true;
            const nextAuthor = meta.author || item.author || item.channel || '';
            return {
                ...item,
                title: meta.title || item.title,
                author: nextAuthor,
                channel: nextAuthor,
                authorUrl: meta.authorUrl || item.authorUrl || '',
                views: meta.views || item.views || 0,
                ago: meta.ago || item.ago || '',
                desc: (meta.desc || item.desc || '').slice(0, 280),
                isLive: Boolean(meta.isLive || item.isLive)
            };
        });
        if (historyChanged) saveHistory();

        let savedChanged = false;
        saved = (saved || []).map(item => {
            if (!item || item.id !== meta.id) return item;
            savedChanged = true;
            return {
                ...item,
                title: meta.title || item.title,
                author: meta.author || item.author || '',
                authorUrl: meta.authorUrl || item.authorUrl || '',
                views: meta.views || item.views || 0,
                ago: meta.ago || item.ago || '',
                desc: meta.desc || item.desc || '',
                isLive: Boolean(meta.isLive || item.isLive)
            };
        });
        if (savedChanged) localStorage.setItem('hush_saved_v1', JSON.stringify(saved));

        if (!currentVideo || currentVideo.id !== meta.id) return;

        const merged = {
            ...currentVideo,
            title: meta.title || currentVideo.title,
            author: meta.author || currentVideo.author || '',
            authorUrl: meta.authorUrl || currentVideo.authorUrl || '',
            views: meta.views || currentVideo.views || 0,
            ago: meta.ago || currentVideo.ago || '',
            desc: meta.desc || currentVideo.desc || '',
            isLive: Boolean(meta.isLive || currentVideo.isLive)
        };
        currentVideo = merged;
        if (miniVideoData && miniVideoData.id === meta.id) {
            miniVideoData = merged;
            miniPlayerTitle.textContent = merged.title || '';
        }
        sessionStorage.setItem('yt_nocookie_video', JSON.stringify(merged));

        if (merged.title) videoTitle.textContent = merged.title;
        channelName.textContent = merged.author || 'Không rõ kênh';

        if (meta.subscribers) {
            channelSubs.textContent = meta.subscribers;
        } else {
            channelSubs.textContent = '';
        }

        if (meta.authorAvatar) {
            const avatarSrc = meta.authorAvatar.startsWith('http') ? meta.authorAvatar : `${API_BASE}${meta.authorAvatar}`;
            channelAvatar.textContent = '';
            channelAvatar.style.backgroundImage = `url("${avatarSrc}")`;
        } else if (merged.author && !channelAvatar.style.backgroundImage) {
            channelAvatar.style.backgroundColor = getAvatarColor(merged.author);
            channelAvatar.textContent = getInitials(merged.author);
        }

        const viewsText = merged.views
            ? `${formatFullNumber(merged.views)}${merged.isLive ? ' người đang xem' : ' lượt xem'}`
            : '';
        descriptionStats.textContent = [viewsText, merged.ago].filter(Boolean).join(' · ');
        if (merged.desc) {
            descriptionText.textContent = cleanDescription(merged.desc) || 'Không có mô tả.';
        }
    }

    function updateSaveBtnState() {
        if (!currentVideo) return;
        const isSaved = saved.some(s => s.id === currentVideo.id);
        saveBtn.classList.toggle('saved-active', isSaved);
        saveBtnText.textContent = isSaved ? 'Đã lưu' : 'Lưu';
    }

    backBtn.addEventListener('click', () => {
        returnFromWatch();
    });

    saveBtn.addEventListener('click', () => {
        if (!currentVideo) return;
        toggleSaved(currentVideo);
        updateSaveBtnState();
        document.querySelectorAll(`.card-bookmark-btn[data-id="${currentVideo.id}"]`).forEach(btn => {
            const nowSaved = saved.some(s => s.id === currentVideo.id);
            btn.classList.toggle('saved', nowSaved);
        });
    });

    copyBtn.addEventListener('click', () => {
        if (!currentVideo) return;
        const url = `https://www.youtube-nocookie.com/embed/${currentVideo.id}`;
        navigator.clipboard.writeText(url).then(() => {
            copyBtnText.textContent = 'Đã sao chép';
            setTimeout(() => { copyBtnText.textContent = 'Sao chép liên kết riêng tư'; }, 1600);
        }).catch(() => {
            // Fallback for browsers that block clipboard
            copyBtnText.textContent = url;
            setTimeout(() => { copyBtnText.textContent = 'Sao chép liên kết riêng tư'; }, 3000);
        });
    });

    function renderPlaylistQueue(video) {
        if (!activePlaylistContext || !Array.isArray(activePlaylistContext.videos) || activePlaylistContext.videos.length === 0) {
            return false;
        }
        if (suggestedHeading) {
            suggestedHeading.textContent = activePlaylistContext.title || 'Danh sách phát';
        }
        suggestedList.innerHTML = '';
        activePlaylistContext.videos.forEach((v, idx) => {
            const item = createSuggestedItem(v);
            if (v.id === video.id) {
                item.classList.add('playlist-active');
            }
            const idxBadge = document.createElement('span');
            idxBadge.className = 'suggested-index';
            idxBadge.textContent = v.id === video.id ? '▶' : String(idx + 1);
            item.insertBefore(idxBadge, item.firstChild);
            item.addEventListener('click', (e) => {
                e.stopImmediatePropagation();
                openWatch(v, { keepPlaylist: true });
            }, true);
            suggestedList.appendChild(item);
        });
        const curIdx = activePlaylistContext.videos.findIndex(v => v.id === video.id);
        currentSuggested = curIdx >= 0
            ? activePlaylistContext.videos.slice(curIdx + 1)
            : activePlaylistContext.videos.filter(v => v.id !== video.id);
        return true;
    }

    async function loadSuggested(video) {
        suggestedList.innerHTML = '<div class="suggested-loader"><div class="spinner small"></div></div>';
        currentSuggested = [];
        if (suggestedHeading) suggestedHeading.textContent = 'Video liên quan';

        // If watching from a playlist whose items aren't loaded yet (e.g. watch?v=...&list=...), fetch playlist items
        if (activePlaylistContext && activePlaylistContext.id && activePlaylistContext.videos.length === 0) {
            try {
                const plRes = await fetch(`${API_BASE}/api/playlist?list=${encodeURIComponent(activePlaylistContext.id)}&hl=vi&gl=VN`);
                if (plRes.ok) {
                    const plData = await plRes.json();
                    if (plData && plData.success && Array.isArray(plData.videos) && plData.videos.length > 0) {
                        activePlaylistContext.title = (plData.playlist && plData.playlist.title) || activePlaylistContext.title;
                        activePlaylistContext.videos = plData.videos;
                    }
                }
            } catch (_) {}
        }

        const hasPlaylistQueue = renderPlaylistQueue(video);

        try {
            const gl = 'VN';
            const hl = 'vi';
            let relatedVideos = [];

            if (video.id) {
                try {
                    const relRes = await fetch(`${API_BASE}/api/related?id=${encodeURIComponent(video.id)}&hl=${hl}&gl=${gl}`);
                    if (relRes.ok) {
                        const relData = await relRes.json();
                        if (relData && relData.success) {
                            if (relData.video) {
                                applyWatchMetadata(relData.video);
                            }
                            if (Array.isArray(relData.videos) && relData.videos.length > 0) {
                                relatedVideos = relData.videos;
                            }
                        }
                    }
                } catch (_) {
                    // Fall back to search below
                }
            }

            if (hasPlaylistQueue) return;

            if (relatedVideos.length === 0) {
                const fallbackTitle = currentVideo && currentVideo.id === video.id ? currentVideo.title : video.title;
                const fallbackAuthor = currentVideo && currentVideo.id === video.id ? currentVideo.author : video.author;
                const q = encodeURIComponent(fallbackAuthor || fallbackTitle || 'music');
                const res = await fetch(`${API_BASE}/api/search?q=${q}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`);
                const data = await res.json();
                if (data && data.success && Array.isArray(data.videos)) {
                    relatedVideos = data.videos;
                }
            }

            suggestedList.innerHTML = '';
            if (relatedVideos.length === 0) {
                suggestedList.innerHTML = '<p style="font-size:13px;color:var(--textFaint);padding:8px 6px;">Không có video liên quan.</p>';
                return;
            }

            currentSuggested = relatedVideos.filter(v => v.id !== video.id).slice(0, 10);
            currentSuggested.forEach(v => {
                suggestedList.appendChild(createSuggestedItem(v));
            });
        } catch (err) {
            if (hasPlaylistQueue) return;
            console.error(err);
            suggestedList.innerHTML = '<p style="font-size:13px;color:var(--textFaint);padding:8px 6px;">Không thể tải video liên quan.</p>';
        }
    }

    function createSuggestedItem(video) {
        const item = document.createElement('div');
        item.className = 'suggested-item';
        const thumb = video.thumbnail || `${API_BASE}/api/thumbnail?id=${video.id}`;
        const viewsText = video.views ? `${formatViews(video.views)}${video.isLive ? ' người xem' : ' lượt xem'}` : '';

        item.innerHTML = `
            <div class="suggested-thumb-wrap">
                <img src="${escHtml(thumb)}" alt="${escHtml(video.title)}" loading="lazy" decoding="async">
                ${video.isLive ? `<span class="live-badge">TRỰC TIẾP</span>` : (video.duration ? `<span class="duration-badge">${escHtml(video.duration)}</span>` : '')}
            </div>
            <div class="suggested-info">
                <div class="suggested-title">${escHtml(video.title)}</div>
                <div class="suggested-channel">${escHtml(video.author || 'Không rõ kênh')}</div>
                ${viewsText ? `<div class="suggested-views">${escHtml(viewsText)}</div>` : ''}
            </div>`;

        item.addEventListener('click', () => openWatch(video));

        const channelBtn = item.querySelector('.suggested-channel');
        if (channelBtn && video.author) {
            channelBtn.addEventListener('click', e => {
                e.stopPropagation();
                openChannel(video.authorUrl, video.author);
            });
        }

        return item;
    }

    // ── Saved View ──
    function renderSavedView() {
        savedGrid.innerHTML = '';
        if (saved.length === 0) {
            savedEmpty.style.display = 'flex';
            savedGrid.style.display = 'none';
        } else {
            savedEmpty.style.display = 'none';
            savedGrid.style.display = 'grid';
            saved.forEach(video => savedGrid.appendChild(createVideoCard(video)));
        }
    }

    // ── History View ──
    function renderHistoryView() {
        historyRows.innerHTML = '';
        const ytHistory = history.filter(item => !item.platform || item.platform === 'youtube');

        if (ytHistory.length === 0) {
            historyEmpty.style.display = 'flex';
            clearHistoryBtn.style.display = 'none';
        } else {
            historyEmpty.style.display = 'none';
            clearHistoryBtn.style.display = 'inline-flex';
            ytHistory.forEach(item => historyRows.appendChild(createHistoryRow(item)));
        }
    }

    function createHistoryRow(item) {
        const row = document.createElement('div');
        row.className = 'history-row';
        const thumb = item.thumbnail || `${API_BASE}/api/thumbnail?id=${item.id}`;
        const channelText = item.channel || item.author || '';
        const viewsText = item.views ? `${formatViews(item.views)} lượt xem` : '';
        const subText = [channelText, viewsText].filter(Boolean).join(' · ');

        row.innerHTML = `
            <div class="history-row-thumb">
                <img src="${escHtml(thumb)}" alt="${escHtml(item.title || '')}" loading="lazy" decoding="async">
            </div>
            <div class="history-row-info">
                <div class="history-row-title">${escHtml(item.title || `Video ID: ${item.id}`)}</div>
                ${subText ? `<div class="history-row-sub">${escHtml(subText)}</div>` : ''}
                ${item.timestamp ? `<div class="history-row-time">Xem lúc ${escHtml(item.timestamp)}</div>` : ''}
            </div>`;

        row.addEventListener('click', () => {
            openWatch({
                id: item.id,
                title: item.title,
                author: item.channel || item.author || '',
                authorUrl: item.authorUrl || '',
                desc: item.desc || '',
                thumbnail: thumb,
                views: item.views,
                ago: item.ago,
                duration: item.duration,
                isLive: item.isLive || false,
            });
        });

        return row;
    }

    clearHistoryBtn.addEventListener('click', () => {
        history = [];
        recVideos = [];
        recBuffer = [];
        recContinuations = [];
        recProfile = null;
        recChips = [];
        recCacheKey = '';
        activeRecChip = { id: 'all', label: 'Tất cả', type: 'all' };
        saveHistory();
        renderHistoryView();
    });

    // ── Bookmarks ──
    function toggleSaved(video) {
        const idx = saved.findIndex(s => s.id === video.id);
        if (idx === -1) {
            saved.unshift({ ...video });
        } else {
            saved.splice(idx, 1);
        }
        localStorage.setItem('hush_saved_v1', JSON.stringify(saved));
    }

    // ── History storage ──
    function addToHistory(video) {
        syncPersistedState();
        if (Recommender) {
            history = Recommender.upsertHistoryEntry(history, video, API_BASE);
        } else {
            history = history.filter(item => item.id !== video.id);
            history.unshift({
                id: video.id,
                title: video.title || '',
                channel: video.author || '',
                author: video.author || '',
                authorUrl: video.authorUrl || '',
                thumbnail: video.thumbnail || `${API_BASE}/api/thumbnail?id=${video.id}`,
                views: video.views,
                ago: video.ago,
                duration: video.duration,
                isLive: video.isLive || false,
                platform: 'youtube',
                url: `https://www.youtube-nocookie.com/embed/${video.id}`,
                timestamp: new Date().toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }),
            });
            if (history.length > 50) history.pop();
        }
        saveHistory();
    }

    function flushActiveWatchDuration() {
        if (!activeWatchSession || !activeWatchSession.id || !activeWatchSession.startedAt) return;
        const elapsed = (Date.now() - activeWatchSession.startedAt) / 1000;
        const watchedId = activeWatchSession.id;
        activeWatchSession = null;
        if (Recommender && elapsed >= 2) {
            syncPersistedState();
            history = Recommender.updateHistoryWatchDuration(history, watchedId, elapsed);
            saveHistory();
        }
    }

    window.addEventListener('pagehide', flushActiveWatchDuration);

    function saveHistory() {
        localStorage.setItem('yt_embed_history', JSON.stringify(history));
    }

    // ── Errors ──
    function showError(msg) {
        errorMsg.style.display = 'flex';
        errorText.textContent = msg || 'Đã có lỗi xảy ra.';
    }

    function hideError() {
        errorMsg.style.display = 'none';
    }

    // ── Infinite scroll for channel, search, and Home recommendations ──
    async function loadMoreChannelVideos() {
        if (isLoadingMoreChannel || !channelContinuationToken) return;
        isLoadingMoreChannel = true;
        channelLoader.style.display = 'flex';

        try {
            const res = await fetch(`${API_BASE}/api/channel?token=${encodeURIComponent(channelContinuationToken)}&id=${encodeURIComponent(currentChannelId)}&name=${encodeURIComponent(currentChannelName)}`);
            const data = await res.json();
            channelLoader.style.display = 'none';

            if (data.success && data.videos && data.videos.length > 0) {
                data.videos.forEach(video => {
                    channelGrid.appendChild(createVideoCard(video));
                });
                channelContinuationToken = data.continuationToken || '';
            } else {
                channelContinuationToken = ''; // No more videos
            }
        } catch (e) {
            console.error('loadMoreChannelVideos error:', e);
            channelLoader.style.display = 'none';
        } finally {
            isLoadingMoreChannel = false;
        }
    }

    async function loadMoreSearchVideos() {
        if (isLoadingMoreSearch || isSearching || !searchContinuationToken) return;
        isLoadingMoreSearch = true;
        const myToken = searchRequestToken;

        const loaderText = gridLoader.querySelector('span');
        if (loaderText) loaderText.textContent = 'Đang tải thêm video...';
        gridLoader.style.display = 'flex';

        try {
            const res = await fetch(`${API_BASE}/api/search?token=${encodeURIComponent(searchContinuationToken)}`);
            const data = await res.json();
            if (myToken !== searchRequestToken) return;
            gridLoader.style.display = 'none';

            if (data.success && data.videos && data.videos.length > 0) {
                const existingIds = new Set(searchResults.map(v => v.id));
                let newVideos = data.videos.filter(v => v && v.id && !existingIds.has(v.id));
                if (currentChannelFilter) {
                    const target = currentChannelFilter.toLowerCase().trim();
                    newVideos = newVideos.filter(v => {
                        if (!v.author) return false;
                        const author = v.author.toLowerCase().trim();
                        return author === target || author.includes(target) || target.includes(author);
                    });
                }

                newVideos.forEach(video => {
                    videoGrid.appendChild(createVideoCard(video));
                    searchResults.push(video);
                });
                searchContinuationToken = data.continuationToken || '';
            } else {
                searchContinuationToken = '';
            }
        } catch (e) {
            console.error('loadMoreSearchVideos error:', e);
            gridLoader.style.display = 'none';
        } finally {
            isLoadingMoreSearch = false;
        }
    }

    async function loadMoreHomeRecommendations() {
        if (!Recommender || isLoadingRecs || isLoadingMoreRecs || query || !recProfile) return;

        const appendHomeBatch = (batch) => {
            batch.forEach(video => {
                if (video && video.isShort && homeShortsRow && homeShortsSection) {
                    homeShortsRow.appendChild(createVideoCard(video));
                    homeShortsSection.style.display = 'block';
                } else {
                    videoGrid.appendChild(createVideoCard(video));
                }
                recVideos.push(video);
            });
            if (homeVideosHeading && homeShortsSection) {
                const hasShorts = homeShortsSection.style.display !== 'none' && homeShortsRow && homeShortsRow.children.length > 0;
                homeVideosHeading.style.display = hasShorts && videoGrid.children.length > 0 ? 'block' : 'none';
            }
        };

        // Drain pre-ranked in-memory buffer first for instant pagination
        if (recBuffer.length >= 12 || (recBuffer.length > 0 && recContinuations.length === 0)) {
            appendHomeBatch(recBuffer.splice(0, 12));
            return;
        }

        if (recContinuations.length === 0) return;

        isLoadingMoreRecs = true;
        const myToken = recRequestToken;
        const loaderText = gridLoader.querySelector('span');
        if (loaderText) loaderText.textContent = 'Đang tải thêm đề xuất...';
        gridLoader.style.display = 'flex';

        try {
            const shownIds = new Set([
                ...recVideos.map(v => v.id),
                ...recBuffer.map(v => v.id)
            ]);
            const more = await Recommender.generateMoreFeed(recProfile, recContinuations, shownIds, {
                apiBase: API_BASE,
                activeChip: activeRecChip
            });

            if (myToken !== recRequestToken || query) return;
            gridLoader.style.display = 'none';

            recContinuations = more.continuations || [];
            if (more.videos && more.videos.length > 0) {
                recBuffer.push(...more.videos);
            }

            if (recBuffer.length > 0) {
                appendHomeBatch(recBuffer.splice(0, 16));
            }
        } catch (e) {
            console.error('loadMoreHomeRecommendations error:', e);
            gridLoader.style.display = 'none';
        } finally {
            isLoadingMoreRecs = false;
        }
    }

    window.addEventListener('scroll', () => {
        const scrollHeight = document.documentElement.scrollHeight;
        const scrollTop = window.scrollY || document.documentElement.scrollTop;
        const clientHeight = document.documentElement.clientHeight;

        if (view === 'channel') {
            if (scrollHeight - scrollTop - clientHeight < 400) {
                loadMoreChannelVideos();
            }
        } else if (view === 'playlist') {
            if (scrollHeight - scrollTop - clientHeight < 400) {
                loadMorePlaylistVideos();
            }
        } else if (view === 'home') {
            if (scrollHeight - scrollTop - clientHeight < 400) {
                if (query) {
                    loadMoreSearchVideos();
                } else {
                    loadMoreHomeRecommendations();
                }
            }
        }
    });
});

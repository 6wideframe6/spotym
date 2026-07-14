(function () {
  const RELEASE_RE = /\/release\/(album|ep|single|comp|mixtape|djmix|video|unauth)\//i;
  const SEARCH_RE = /\/search\b/i;
  const LISTENING_ROOT_XPATH = '/html/body/div[5]/div/div[1]/div[8]/div[2]/div/div[1]/div[4]/div/div/div[2]/div[4]';
  const ENTIRE_ALBUM_XPATH = '/html/body/div[5]/div/div[1]/div[8]/div[2]/div/div[1]/div[4]/div/div/div[7]/ul/li';
  const LISTENING_SAVE_XPATH = '/html/body/div[5]/div/div[1]/div[8]/div[2]/div/div[1]/div[4]/div/div/div[7]/div[2]/div/input[1]';

  const KNOWN_PLATFORM_DOMAINS = new Map([
    ['open.spotify.com', 'spotify'],
    ['spotify.com', 'spotify'],
    ['music.apple.com', 'apple music'],
    ['itunes.apple.com', 'apple music'],
    ['youtube.com', 'youtube'],
    ['youtu.be', 'youtube'],
    ['music.youtube.com', 'youtube music'],
    ['bandcamp.com', 'bandcamp'],
    ['soundcloud.com', 'soundcloud'],
    ['deezer.com', 'deezer'],
    ['tidal.com', 'tidal'],
    ['qobuz.com', 'qobuz'],
    ['amazon.com', 'amazon music'],
    ['music.amazon.com', 'amazon music'],
    ['discogs.com', 'discogs'],
    ['wikipedia.org', 'wikipedia']
  ]);

  const TELEGRAM_PLATFORM_ORDER = [
    'spotify',
    'apple music',
    'youtube',
    'youtube music',
    'bandcamp',
    'soundcloud',
    'deezer',
    'tidal',
    'qobuz',
    'amazon music'
  ];

  const RYM_INTERNAL_DOMAINS = new Set([
    'rateyourmusic.com',
    'www.rateyourmusic.com',
    'rym.link',
    'www.rym.link',
    'sonemic.com',
    'www.sonemic.com'
  ]);

  if (SEARCH_RE.test(location.pathname)) {
    initSearchPagePanel();
    return;
  }

  if (RELEASE_RE.test(location.pathname)) {
    initReleasePagePanel();
  }

  function initSearchPagePanel() {
    if (document.getElementById('rym-helper-panel')) return;

    const panel = createBasePanel('spotym');
    panel.classList.add('rym-helper-search-panel');

    const body = document.createElement('div');
    body.className = 'rym-helper-body';
    body.innerHTML = '<div class="rym-helper-search-results"></div>';
    panel.appendChild(body);
    document.documentElement.appendChild(panel);

    const render = debounce(() => renderSearchResults(panel), 250);
    render();

    const observer = new MutationObserver((mutations) => {
      if (mutations.some((mutation) => !panel.contains(mutation.target))) render();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    panel.querySelector('.rym-helper-close').addEventListener('click', () => {
      observer.disconnect();
      panel.remove();
    });
  }

  function renderSearchResults(panel) {
    const resultsBox = panel.querySelector('.rym-helper-search-results');
    const items = parseSearchReleaseLinks();
    resultsBox.innerHTML = '';

    for (const item of items.slice(0, 10)) {
      const card = document.createElement('article');
      card.className = 'rym-helper-result';

      const link = document.createElement('a');
      link.className = 'rym-helper-result-title';
      link.href = item.url;
      link.textContent = item.title;

      const actions = document.createElement('div');
      actions.className = 'rym-helper-result-actions';

      const openBtn = makeSmallButton('open', async () => {
        location.href = item.url;
      });

      const playBtn = makeSmallButton('Play', async () => {
        await setPendingReleaseAction(item.url, 'play');
        location.href = item.url;
      });

      actions.append(openBtn, playBtn);
      card.append(link, actions);
      resultsBox.appendChild(card);
    }
  }

  function initReleasePagePanel() {
    if (document.getElementById('rym-helper-panel')) return;

    const panel = createBasePanel('spotym');
    panel.innerHTML += `
      <div class="rym-helper-body">
        <div class="rym-helper-release"></div>
        <div class="rym-helper-grid">
          <button class="rym-helper-btn" data-action="play" type="button">Currently Listening</button>
          <button class="rym-helper-btn secondary" data-action="copy" type="button">copy text</button>
        </div>
        <section class="rym-helper-generated-section">
          <textarea class="rym-helper-generated-text" spellcheck="false"></textarea>
          <div class="rym-helper-link-preview"></div>
        </section>
      </div>
    `;

    document.documentElement.appendChild(panel);
    panel.querySelector('.rym-helper-close').addEventListener('click', () => panel.remove());

    const parsed = parseCurrentRelease();
    renderParsedRelease(panel, parsed);

    panel.addEventListener('click', async (event) => {
      const actionBtn = event.target.closest('[data-action]');
      if (!actionBtn) return;

      const action = actionBtn.dataset.action;
      if (action === 'play') return runPlay(panel);
      if (action === 'copy') return copyGeneratedText(panel);
    });

    runPendingReleaseAction(panel);
  }

  function createBasePanel(title) {
    const panel = document.createElement('aside');
    panel.id = 'rym-helper-panel';
    panel.innerHTML = `
      <div class="rym-helper-head">
        <div class="rym-helper-title"></div>
        <button class="rym-helper-close" type="button" title="close">×</button>
      </div>
    `;
    panel.querySelector('.rym-helper-title').textContent = title;
    return panel;
  }

  function renderParsedRelease(panel, result) {
    const releaseEl = panel.querySelector('.rym-helper-release');
    const textEl = panel.querySelector('.rym-helper-generated-text');
    const previewEl = panel.querySelector('.rym-helper-link-preview');

    releaseEl.textContent = [result.artist, result.album].filter(Boolean).join(' — ') || 'RYM release';
    textEl.value = formatPlainFallback(result);
    textEl.style.height = 'auto';
    textEl.style.height = `${Math.max(128, textEl.scrollHeight)}px`;

    previewEl.innerHTML = '';
    for (const [platform, url] of orderedPlatformItems(result.linksByPlatform)) {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noreferrer noopener';
      a.textContent = platform;
      previewEl.appendChild(a);
    }
  }

  async function copyGeneratedText(panel) {
    const result = parseCurrentRelease();
    const fragment = formatClipboardRichHtml(result);
    const plain = formatPlainFallback(result);
    const htmlDoc = `<html><body>${fragment}</body></html>`;

    try {
      if (navigator.clipboard?.write && window.ClipboardItem) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([htmlDoc], { type: 'text/html' }),
            'text/plain': new Blob([plain], { type: 'text/plain' })
          })
        ]);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(plain);
      } else {
        fallbackCopyPlain(panel.querySelector('.rym-helper-generated-text'), plain);
      }
    } catch (_err) {
      fallbackCopyPlain(panel.querySelector('.rym-helper-generated-text'), plain);
    }
  }

  function fallbackCopyPlain(textarea, plain) {
    if (!textarea) return;
    textarea.value = plain;
    textarea.focus();
    textarea.select();
    document.execCommand('copy');
  }

  function parseCurrentRelease() {
    const artistAlbumYear = extractAlbumInfo();
    const genres = extractGenres();
    const linksByPlatform = extractPlatformLinks();

    return {
      sourceUrl: location.href,
      artist: artistAlbumYear.artist,
      album: artistAlbumYear.album,
      year: artistAlbumYear.year,
      genres,
      hashtags: genreHashtags(genres),
      linksByPlatform
    };
  }

  function extractAlbumInfo() {
    let artist = '';
    let album = '';
    let year = '';

    const albumSelectors = [
      'div.album_title',
      'h1.album_title',
      '[class*="album_title"]',
      '[class*="release_title"]',
      'h1'
    ];
    for (const selector of albumSelectors) {
      const node = document.querySelector(selector);
      const candidate = cleanText(node?.innerText || node?.textContent || '');
      if (candidate && candidate.length < 220) {
        album = candidate;
        break;
      }
    }

    const artistSelectors = [
      'table.album_info a.artist',
      'a.artist',
      '[class*="artist"] a',
      'a[href*="/artist/"]'
    ];
    for (const selector of artistSelectors) {
      const node = document.querySelector(selector);
      const candidate = cleanText(node?.innerText || node?.textContent || '');
      if (candidate && candidate.length < 220 && !/rate your music|sonemic/i.test(candidate)) {
        artist = candidate;
        break;
      }
    }

    const metaTitle = stripRymTitleSuffix(
      metaContent('meta[property="og:title"]') ||
      metaContent('meta[name="twitter:title"]') ||
      cleanText(document.title)
    );

    if (metaTitle) {
      const clean = metaTitle.replace(/\s*:\s*Reviews.*$/i, '').trim();
      const cleanNoTrailingParens = clean.replace(/\s*\([^)]*\)\s*$/g, '').trim();
      const byMatch = cleanNoTrailingParens.match(/^(.*?)\s+by\s+(.*?)$/i);

      if (byMatch) {
        const albumCandidate = cleanText(byMatch[1]);
        const artistCandidate = cleanText(byMatch[2]);
        if (!album || shouldReplaceBadAlbum(album, artistCandidate)) album = albumCandidate;
        if (!artist) artist = artistCandidate;
      } else if (cleanNoTrailingParens.includes(' - ')) {
        const [left, ...rest] = cleanNoTrailingParens.split(' - ');
        const right = rest.join(' - ');
        if (!artist && left) artist = cleanText(left);
        if (!album && right) album = cleanText(right);
      }
    }

    album = cleanAlbumTitle(album, artist);

    const releaseDateCandidate = textFromSelectors([
      '.release_date',
      '[class*="release_date"]',
      'span[itemprop="datePublished"]',
      'time'
    ]);
    year = findYear(releaseDateCandidate) || findYear(metaTitle) || findYear(document.body?.innerText || '') || '';

    return {
      artist: artist || 'Unknown Artist',
      album: album || 'Unknown Album',
      year: year || 'Unknown Year'
    };
  }

  function shouldReplaceBadAlbum(album, artistCandidate) {
    if (!album) return true;
    if (!artistCandidate) return false;
    return new RegExp(`\\s+by\\s+${escapeRegExp(artistCandidate)}$`, 'i').test(album);
  }

  function cleanAlbumTitle(album, artist) {
    let out = stripRymTitleSuffix(cleanText(album));
    out = out.replace(/\s*:\s*Reviews.*$/i, '').trim();
    out = out.replace(/\s*\((?:Album|EP|Single|Mixtape|Compilation|Comp|DJ Mix|Video)[^)]*\)\s*$/i, '').trim();
    if (artist) {
      out = out.replace(new RegExp(`\\s+by\\s+${escapeRegExp(artist)}$`, 'i'), '').trim();
    }
    out = out.replace(/\s+by\s+Unknown Artist$/i, '').trim();
    return out;
  }

  function extractGenres() {
    const genres = [];
    const selectors = [
      'span.release_pri_genres a.genre',
      'span.release_sec_genres a.genre',
      'a.genre',
      'a[href*="/genre/"]',
      'a[href*="/genres/"]'
    ];

    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        const name = cleanText(node.innerText || node.textContent || '');
        if (name && name.length > 1 && name.length <= 80 && !/^(genres?|music|lists)$/i.test(name)) {
          genres.push(name);
        }
      }
    }

    const metaTitle = metaContent('meta[property="og:title"]') || cleanText(document.title);
    const paren = metaTitle.match(/\((?:Album|EP|Single|Mixtape|Compilation),\s*([^)]*)\)/i);
    if (paren) {
      for (const part of paren[1].split(',')) {
        const name = cleanText(part);
        if (name && name.length <= 80) genres.push(name);
      }
    }

    return dedupeKeepOrder(genres);
  }

  function extractPlatformLinks() {
    const linksByPlatform = new Map();
    const seenUrls = new Set();

    for (const anchor of document.querySelectorAll('a[href]')) {
      const rawHref = String(anchor.getAttribute('href') || '').trim();
      if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) continue;

      let url;
      try {
        url = new URL(rawHref, location.href);
      } catch {
        continue;
      }

      if (!/^https?:$/i.test(url.protocol)) continue;

      const domain = normalizeDomain(url.hostname);
      if (isRymInternalDomain(domain)) continue;

      const platform = platformNameForDomain(domain);
      if (!platform) continue;
      if (!isGoodPlatformUrl(platform, url)) continue;

      const normalizedUrl = stripTracking(url);
      if (seenUrls.has(normalizedUrl)) continue;
      seenUrls.add(normalizedUrl);

      if (!linksByPlatform.has(platform)) linksByPlatform.set(platform, []);
      linksByPlatform.get(platform).push(normalizedUrl);
    }

    return Object.fromEntries(linksByPlatform.entries());
  }

  function isGoodPlatformUrl(platform, url) {
    const host = normalizeDomain(url.hostname);
    const path = url.pathname.toLowerCase();

    if (platform === 'spotify') {
      // removes irrelevant RYM/Spotify artist, user, playlist, and redirect links and keeps only the release.
      return host === 'open.spotify.com' && /^\/album\//i.test(path);
    }

    if (platform === 'apple music') return /\/album\//i.test(path) || /\/playlist\//i.test(path);
    if (platform === 'bandcamp') return /\/album\//i.test(path) || /\/track\//i.test(path);
    if (platform === 'youtube' || platform === 'youtube music') return /watch|playlist|album/i.test(path + url.search);

    return true;
  }

  function stripTracking(url) {
    const clone = new URL(url.href);
    for (const key of [...clone.searchParams.keys()]) {
      if (/^(utm_|si$|fbclid$|gclid$|yclid$|igshid$|mc_)/i.test(key)) clone.searchParams.delete(key);
    }
    clone.hash = '';
    return clone.href;
  }

  function chooseBestUrl(platform, urls) {
    if (!urls?.length) return '';
    if (platform === 'spotify') return urls.find((url) => /\/album\//i.test(url)) || '';
    if (platform === 'youtube' || platform === 'youtube music') return urls.find((url) => /playlist|watch|album/i.test(url)) || urls[0];
    if (platform === 'bandcamp') return urls.find((url) => /\/album\//i.test(url)) || urls[0];
    if (platform === 'apple music') return urls.find((url) => /\/album\//i.test(url)) || urls[0];
    return urls[0];
  }

  function orderedPlatformItems(linksByPlatform) {
    const items = [];
    const used = new Set();

    for (const platform of TELEGRAM_PLATFORM_ORDER) {
      const urls = linksByPlatform[platform];
      if (!urls?.length) continue;
      const url = chooseBestUrl(platform, urls);
      if (url) {
        items.push([platform, url]);
        used.add(platform);
      }
    }

    for (const [platform, urls] of Object.entries(linksByPlatform)) {
      if (used.has(platform)) continue;
      const url = chooseBestUrl(platform, urls);
      if (url) items.push([platform, url]);
    }

    return items;
  }

  function formatPlainFallback(result) {
    const lines = [`${result.artist} – ${result.album} (${result.year})`, ''];

    if (result.hashtags) {
      lines.push(result.hashtags, '');
    }

    const items = orderedPlatformItems(result.linksByPlatform);
    if (items.length) {
      for (const [platform, url] of items) lines.push(`${platform}: ${url}`);
    } else {
      lines.push('no platform links found.');
    }

    return lines.join('\n').trim();
  }

  function formatClipboardRichHtml(result) {
    const lines = [`${escapeHtml(result.artist)} – ${escapeHtml(result.album)} (${escapeHtml(result.year)})`];

    if (result.hashtags) {
      lines.push('', escapeHtml(result.hashtags));
    }

    const items = orderedPlatformItems(result.linksByPlatform);
    lines.push('');
    if (items.length) {
      for (const [platform, url] of items) {
        lines.push(`<a href="${escapeHtml(url)}">${escapeHtml(platform)}</a>`);
      }
    } else {
      lines.push('no platform links found.');
    }

    return lines.join('<br>');
  }

  async function setPendingReleaseAction(url, action) {
    await chrome.storage.local.set({
      rymPendingAction: {
        url,
        action,
        createdAt: Date.now()
      }
    });
  }

  async function runPendingReleaseAction(panel) {
    chrome.storage?.local?.get('rymPendingAction', async ({ rymPendingAction }) => {
      if (!rymPendingAction?.action) return;

      const ageMs = Date.now() - Number(rymPendingAction.createdAt || 0);
      if (ageMs > 5 * 60 * 1000) {
        await chrome.storage.local.remove('rymPendingAction');
        return;
      }

      const expected = normalizeUrlForCompare(rymPendingAction.url || '');
      const actual = normalizeUrlForCompare(location.href);
      if (expected && actual && expected !== actual) return;

      await chrome.storage.local.remove('rymPendingAction');

      setTimeout(() => {
        if (rymPendingAction.action === 'play') runPlay(panel);
      }, 900);
    });
  }

  async function runPlay(_panel) {
    const listeningBtn =
      findVisible(document.querySelectorAll('#listening_btn, .my_catalog_listening .listening_btn, .listening_btn')) ||
      findVisible([nodeByXpath(LISTENING_ROOT_XPATH), ...document.querySelectorAll('button, a, div, span, input[type="button"]')].filter((el) => /set listening/i.test(getNodeText(el))));

    if (!safeClick(listeningBtn)) return;

    const entireAlbumNode = await waitForVisible(() => (
      findVisible(document.querySelectorAll('li.listening_track.track_select_btn, .listening_track.track_select_btn, .listening_entire_album')) ||
      findVisible([nodeByXpath(ENTIRE_ALBUM_XPATH)]) ||
      findVisible([...document.querySelectorAll('li, div, span, button')].filter((el) => /entire album/i.test(getNodeText(el))))
    ), 2500);

    if (!safeClick(getClickableAncestor(entireAlbumNode))) return;

    const saveBtn = await waitForVisible(() => (
      findVisible(document.querySelectorAll('#listening_save_btn, input.review_save_btn[value="Save listening"], input[type="button"][value="Save listening"]')) ||
      findVisible([nodeByXpath(LISTENING_SAVE_XPATH)]) ||
      findVisible([...document.querySelectorAll('input[type="button"], input[type="submit"], button')].filter((el) => /save listening/i.test(getNodeText(el))))
    ), 2500);

    safeClick(saveBtn);
  }

  function parseSearchReleaseLinks() {
    const seen = new Set();
    const items = [];
    const anchors = document.querySelectorAll('a[href*="/release/"]');

    for (const anchor of anchors) {
      const href = anchor.getAttribute('href') || '';
      const url = absolutize(href);
      if (!url || seen.has(url)) continue;

      let pathname = '';
      try {
        pathname = new URL(url).pathname;
      } catch {
        continue;
      }

      if (!RELEASE_RE.test(pathname)) continue;

      const text = cleanText(anchor.innerText || anchor.textContent || '');
      const title = text && text.length > 1 ? text : titleFromUrl(url);

      seen.add(url);
      items.push({ url, title });
    }

    return items;
  }

  function makeSmallButton(text, onClick) {
    const button = document.createElement('button');
    button.className = 'rym-helper-small-btn';
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      await onClick();
    });
    return button;
  }

  function textFromSelectors(selectors) {
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      const text = cleanText(node?.innerText || node?.textContent || node?.getAttribute?.('content') || '');
      if (text) return text;
    }
    return '';
  }

  function metaContent(selector) {
    const node = document.querySelector(selector);
    return cleanText(node?.getAttribute?.('content') || node?.textContent || '');
  }

  function stripRymTitleSuffix(title) {
    return cleanText(title)
      .replace(/\s*[-|]\s*RYM.*$/i, '')
      .replace(/\s*[-|]\s*Rate Your Music.*$/i, '')
      .replace(/\s*[-|]\s*Sonemic.*$/i, '')
      .trim();
  }

  function genreHashtags(genres) {
    const tags = genres.map((genre) => {
      let tag = cleanText(genre).toLowerCase();
      tag = tag.replace(/\s+/g, '_').replace(/-/g, '');
      tag = tag.replace(/[^a-z0-9_а-яё]/gi, '');
      return tag ? `#${tag}` : '';
    }).filter(Boolean);
    return dedupeKeepOrder(tags).join(', ');
  }

  function platformNameForDomain(domain) {
    const normalized = normalizeDomain(domain);
    for (const [known, friendly] of KNOWN_PLATFORM_DOMAINS.entries()) {
      if (normalized === known || normalized.endsWith(`.${known}`)) return friendly;
    }
    return '';
  }

  function isRymInternalDomain(domain) {
    const normalized = normalizeDomain(domain);
    return RYM_INTERNAL_DOMAINS.has(normalized) || normalized.endsWith('.rateyourmusic.com');
  }

  function normalizeDomain(domain) {
    return String(domain || '').toLowerCase().replace(/^www\./, '').trim();
  }

  function findYear(text) {
    const match = String(text || '').match(/\b(19|20)\d{2}\b/);
    return match ? match[0] : '';
  }

  function findVisible(nodes) {
    return [...nodes].find(isVisible) || null;
  }

  function safeClick(el) {
    if (!el || !isVisible(el)) return false;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const common = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
    el.dispatchEvent(new MouseEvent('mouseover', common));
    el.dispatchEvent(new MouseEvent('mousemove', common));
    el.dispatchEvent(new MouseEvent('mousedown', common));
    el.dispatchEvent(new MouseEvent('mouseup', common));
    el.click();
    return true;
  }

  function isVisible(el) {
    if (!el) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getNodeText(el) {
    if (!el) return '';
    return [
      el.innerText,
      el.textContent,
      el.getAttribute?.('aria-label'),
      el.getAttribute?.('title'),
      el.getAttribute?.('value')
    ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  function getClickableAncestor(el) {
    if (!el) return null;
    if (el.matches?.('li, button, a, input, [role="button"], .track_select_btn')) return el;
    return el.closest?.('li, button, a, input, [role="button"], .track_select_btn') || el;
  }

  function nodeByXpath(xpath) {
    try {
      return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
    } catch (_err) {
      return null;
    }
  }

  function waitForVisible(getter, timeoutMs = 2500, intervalMs = 100) {
    const startedAt = Date.now();
    return new Promise((resolve) => {
      const tick = () => {
        const node = getter();
        if (node && isVisible(node)) {
          resolve(node);
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          resolve(null);
          return;
        }
        setTimeout(tick, intervalMs);
      };
      tick();
    });
  }

  function absolutize(href) {
    if (!href) return '';
    if (href.startsWith('//')) return `https:${href}`;
    if (href.startsWith('/')) return `${location.origin}${href}`;
    if (/^https?:\/\//i.test(href)) return href;
    return `${location.origin}/${href.replace(/^\/+/, '')}`;
  }

  function titleFromUrl(url) {
    try {
      const parts = new URL(url).pathname.split('/').filter(Boolean);
      const artist = parts[2] || '';
      const title = parts[3] || '';
      return [artist, title]
        .filter(Boolean)
        .map((s) => decodeURIComponent(s).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
        .join(' — ');
    } catch {
      return url;
    }
  }

  function normalizeUrlForCompare(url) {
    if (!url) return '';
    try {
      const parsed = new URL(url, location.origin);
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
      return '';
    }
  }

  function dedupeKeepOrder(items) {
    const seen = new Set();
    const out = [];
    for (const item of items) {
      const key = cleanText(item).toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(cleanText(item));
    }
    return out;
  }

  function cleanText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeRegExp(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function debounce(fn, delay) {
    let timer = 0;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }
})();

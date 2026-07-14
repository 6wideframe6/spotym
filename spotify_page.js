(function () {
  const PANEL_ID = 'rym-helper-panel';
  const STORAGE_COLLAPSED_KEY = 'rymSpotifyPanelCollapsed';
  const STORAGE_LAST_SEARCH_KEY = 'rymLastSearch';

  let currentRelease = null;
  let lastHref = location.href;

  initSpotifyPanel();

  function initSpotifyPanel() {
    if (document.getElementById(PANEL_ID)) return;

    const panel = document.createElement('aside');
    panel.id = PANEL_ID;
    panel.className = 'rym-helper-spotify-panel';
    panel.innerHTML = `
      <div class="rym-helper-head rym-helper-drag-head">
        <div class="rym-helper-title">spotym</div>
        <button class="rym-helper-toggle" type="button" title="collapse/expand">−</button>
      </div>
      <div class="rym-helper-body">
        <div class="rym-helper-release">reading spotify release...</div>
        <div class="rym-helper-meta" hidden></div>
        <label class="rym-helper-mini-field">
          <span>rym search</span>
          <input class="rym-helper-query" type="text" placeholder="artist album" />
        </label>
        <div class="rym-helper-grid">
          <button class="rym-helper-btn" data-action="search" type="button">find on rym</button>
          <button class="rym-helper-btn secondary" data-action="refresh" type="button">update</button>
        </div>
      </div>
    `;

    document.documentElement.appendChild(panel);

    chrome.storage?.local?.get(STORAGE_COLLAPSED_KEY, (data) => {
      const collapsed = Boolean(data?.[STORAGE_COLLAPSED_KEY]);
      setCollapsed(panel, collapsed, { persist: false });
    });

    panel.querySelector('.rym-helper-toggle').addEventListener('click', () => {
      setCollapsed(panel, !panel.classList.contains('rym-helper-collapsed'), { persist: true });
    });

    panel.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;

      const action = button.dataset.action;
      if (action === 'search') return openCurrentSearch(panel);
      if (action === 'refresh') return refreshPanel(panel, { force: true });
    });

    panel.querySelector('.rym-helper-query').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') openCurrentSearch(panel);
    });

    refreshPanel(panel, { force: true });
    watchSpotifyDom(panel);
  }

  function watchSpotifyDom(panel) {
    const render = debounce(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        refreshPanel(panel, { force: true });
        return;
      }
      refreshPanel(panel, { force: false });
    }, 350);

    const observer = new MutationObserver((mutations) => {
      if (mutations.some((mutation) => !panel.contains(mutation.target))) render();
    });

    const target = document.body || document.documentElement;
    observer.observe(target, { childList: true, subtree: true, characterData: true });

    // Spotify is a SPA; this catches URL changes that do not trigger useful DOM mutations.
    setInterval(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        refreshPanel(panel, { force: true });
      }
    }, 1200);
  }

  function refreshPanel(panel, { force = false } = {}) {
    const info = extractSpotifyReleaseFromDom();
    const previousKey = releaseKey(currentRelease);
    const nextKey = releaseKey(info);

    if (!force && previousKey === nextKey) return;

    currentRelease = info;
    renderRelease(panel, info);
  }

  function renderRelease(panel, info) {
    const releaseEl = panel.querySelector('.rym-helper-release');
    const metaEl = panel.querySelector('.rym-helper-meta');
    const queryEl = panel.querySelector('.rym-helper-query');
    const searchBtn = panel.querySelector('[data-action="search"]');

    if (!info?.title) {
      releaseEl.textContent = '';
      metaEl.hidden = true;
      metaEl.textContent = '';
      searchBtn.disabled = true;
      if (!queryEl.value.trim()) queryEl.placeholder = 'artist album';
      return;
    }

    const artistPart = info.artist ? `${info.artist} — ` : '';
    releaseEl.textContent = `${artistPart}${info.title}`;

    const metaParts = [info.releaseType, info.path].filter(Boolean);
    metaEl.hidden = metaParts.length === 0;
    metaEl.textContent = metaParts.join(' · ');

    const query = makeSpotifyQuery(info);
    queryEl.value = query;
    searchBtn.disabled = !query;
  }

  async function openCurrentSearch(panel) {
    const queryEl = panel.querySelector('.rym-helper-query');
    const query = clean(queryEl.value);

    if (!query) {
      queryEl.focus();
      return;
    }

    const payload = {
      query,
      spotify: currentRelease,
      createdAt: Date.now(),
      source: 'spotify-floating-panel'
    };

    try {
      await chrome.storage.local.set({ [STORAGE_LAST_SEARCH_KEY]: payload });
      chrome.runtime.sendMessage({ type: 'RYM_OPEN_SEARCH', query, spotify: currentRelease }, (response) => {
        const lastError = chrome.runtime.lastError;
        if (lastError || !response?.ok) console.warn('spotym search open failed', lastError?.message || response?.error);
      });
    } catch (err) {
      console.warn('spotym search open failed', err);
    }
  }

  function setCollapsed(panel, collapsed, { persist = true } = {}) {
    panel.classList.toggle('rym-helper-collapsed', collapsed);
    const toggle = panel.querySelector('.rym-helper-toggle');
    if (toggle) {
      toggle.textContent = collapsed ? '+' : '−';
      toggle.title = collapsed ? 'expand' : 'collapse';
    }
    if (persist) chrome.storage?.local?.set({ [STORAGE_COLLAPSED_KEY]: collapsed });
  }

  function extractSpotifyReleaseFromDom() {
    const textOf = (node) => clean(node?.innerText || node?.textContent || '');

    const byXpath = (xpath) => {
      try {
        return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      } catch (_err) {
        return null;
      }
    };

    const pathLooksLikeRelease = /\/(album|track)\//i.test(location.pathname);

    const titleNode =
      byXpath('/html/body/div[4]/div/div[1]/div[6]/div/div[2]/div[1]/div/main/section/div[1]/div[2]/div[2]/span[2]/span/h1') ||
      document.querySelector('main section h1[data-encore-id="text"]') ||
      document.querySelector('main h1[data-encore-id="text"]') ||
      document.querySelector('main h1') ||
      document.querySelector('h1');

    const artistNode =
      byXpath('/html/body/div[4]/div/div[1]/div[6]/div/div[2]/div[1]/div/main/section/div[1]/div[2]/div[2]/div/div[1]/span/a') ||
      document.querySelector('main section a[data-testid="creator-link"]') ||
      document.querySelector('main a[data-testid="creator-link"]') ||
      document.querySelector('main a[href^="/artist/"]') ||
      document.querySelector('a[href^="/artist/"]');

    const releaseTypeNode =
      byXpath('/html/body/div[4]/div/div[1]/div[6]/div/div[2]/div[1]/div/main/section/div[1]/div[2]/div[2]/span[1]') ||
      [...document.querySelectorAll('main section [data-encore-id="text"], main section span')]
        .find((node) => /^(альбом|album|сингл|single|ep|мини-альбом)$/i.test(textOf(node)));

    const title = textOf(titleNode);
    const artist = textOf(artistNode);
    let releaseType = textOf(releaseTypeNode);

    if (releaseType && title && releaseType.toLowerCase() === title.toLowerCase()) releaseType = '';
    if (releaseType && releaseType.length > 40) releaseType = '';

    const isProbablyRelease = pathLooksLikeRelease || Boolean(title && artist);
    if (!isProbablyRelease || !title) return null;

    return {
      title,
      artist,
      releaseType,
      url: location.href,
      path: location.pathname,
      documentTitle: document.title
    };
  }

  function makeSpotifyQuery(info) {
    return [info?.artist, info?.title].map(clean).filter(Boolean).join(' ');
  }

  function releaseKey(info) {
    if (!info) return '';
    return [info.artist, info.title, info.releaseType, info.url].map(clean).join('|');
  }

  function clean(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function debounce(fn, delay) {
    let timer = 0;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }
})();

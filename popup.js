const queryEl = document.getElementById('query');
const searchBtn = document.getElementById('searchBtn');
const openSearchBtn = document.getElementById('openSearchBtn');
const spotifyBtn = document.getElementById('spotifyBtn');
const clearBtn = document.getElementById('clearBtn');
const statusEl = document.getElementById('status');
const resultsEl = document.getElementById('results');
const spotifyInfoEl = document.getElementById('spotifyInfo');

let lastSpotifyInfo = null;

function setStatus(_text) {}

function normalizeQuery(value) {
  return (value || '').replace(/\s+/g, ' ').trim();
}

function searchUrl(query) {
  return `https://rateyourmusic.com/search?searchterm=${encodeURIComponent(query)}`;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function canInject(url) {
  return Boolean(url) && !/^(chrome|edge|brave|opera|vivaldi|about):\/\//i.test(url);
}

function isSpotifyUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'open.spotify.com';
  } catch {
    return false;
  }
}

async function getSelectedText(tab) {
  if (!tab?.id || !canInject(tab.url)) return '';

  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => String(window.getSelection?.() || '').trim()
    });
    return result?.result || '';
  } catch (_err) {
    return '';
  }
}

async function extractSpotifyFromTab(tab) {
  if (!tab?.id || !isSpotifyUrl(tab.url)) return null;

  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractSpotifyReleaseFromDom
    });
    const info = result?.result;
    if (!info?.title) return null;
    return info;
  } catch (_err) {
    return null;
  }
}

async function findSpotifyRelease() {
  const active = await getActiveTab();
  const fromActive = await extractSpotifyFromTab(active);
  if (fromActive) return { ...fromActive, source: 'active' };

  const spotifyTabs = await chrome.tabs.query({ url: 'https://open.spotify.com/*' });
  for (const tab of spotifyTabs) {
    const info = await extractSpotifyFromTab(tab);
    if (info) return { ...info, source: 'background-tab' };
  }

  return null;
}

function makeSpotifyQuery(info) {
  const artist = normalizeQuery(info?.artist || '');
  const title = normalizeQuery(info?.title || '');
  return [artist, title].filter(Boolean).join(' ');
}

function renderSpotifyInfo(info) {
  lastSpotifyInfo = info || null;

  if (!info) {
    spotifyInfoEl.hidden = true;
    spotifyInfoEl.textContent = '';
    return;
  }

  const releaseType = info.releaseType ? `${info.releaseType}: ` : '';
  const artist = info.artist ? `${info.artist} — ` : '';
  spotifyInfoEl.hidden = false;
  spotifyInfoEl.textContent = `Spotify: ${releaseType}${artist}${info.title}`;
}

async function fillFromSpotify({ overwrite = true } = {}) {
  setStatus('trying to read the release from an open Spotify tab…');
  const info = await findSpotifyRelease();

  if (!info) {
    renderSpotifyInfo(null);
    setStatus('could not find an open Spotify tab with a release. open an album/single page in Spotify or select text manually.');
    return null;
  }

  const query = makeSpotifyQuery(info);
  renderSpotifyInfo(info);

  if (overwrite || !normalizeQuery(queryEl.value)) {
    queryEl.value = query;
  }

  const sourceText = info.source === 'active' ? 'the active tab' : 'an open tab';
  setStatus(`loaded from ${sourceText} Spotify. the query is ready.`);
  return info;
}

async function openRymSearch(query, options = {}) {
  const normalized = normalizeQuery(query);
  if (!normalized) {
    setStatus('enter a query, select text, or open a release in Spotify first.');
    queryEl.focus();
    return;
  }

  const payload = {
    query: normalized,
    spotify: lastSpotifyInfo,
    createdAt: Date.now(),
    source: 'popup'
  };

  await chrome.storage.local.set({ rymLastSearch: payload });
  await chrome.tabs.create({ url: searchUrl(normalized), active: true });

  if (!options.silent) {
    setStatus('opened the regular RYM search. if results are available, the spotym panel will appear on the search page.');
  }
}

async function runSearch() {
  const query = normalizeQuery(queryEl.value);
  if (!query) {
    const info = await fillFromSpotify({ overwrite: true });
    if (!info) return;
  }

  searchBtn.disabled = true;
  openSearchBtn.disabled = true;
  spotifyBtn.disabled = true;
  resultsEl.innerHTML = '';

  try {
    // do not fetch RYM directly: RYM often returns 403 for extension/background requests.
    // instead, open the actual search page, where the content script reads the already loaded DOM.
    await openRymSearch(queryEl.value, { silent: true });
  } catch (err) {
    setStatus(`could not open RYM search: ${err.message}`);
  } finally {
    searchBtn.disabled = false;
    openSearchBtn.disabled = false;
    spotifyBtn.disabled = false;
  }
}

searchBtn.addEventListener('click', runSearch);
openSearchBtn.addEventListener('click', async () => openRymSearch(queryEl.value));
spotifyBtn.addEventListener('click', async () => fillFromSpotify({ overwrite: true }));
clearBtn.addEventListener('click', () => {
  queryEl.value = '';
  renderSpotifyInfo(null);
  setStatus('cleared. you can enter a query manually.');
  queryEl.focus();
});

queryEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') runSearch();
});

(async function init() {
  const active = await getActiveTab();

  const spotifyInfo = await extractSpotifyFromTab(active);
  if (spotifyInfo) {
    renderSpotifyInfo({ ...spotifyInfo, source: 'active' });
    queryEl.value = makeSpotifyQuery(spotifyInfo);
    setStatus('automatically loaded the artist + release from the active Spotify tab.');
    return;
  }

  const selected = await getSelectedText(active);
  if (selected) {
    queryEl.value = selected;
    renderSpotifyInfo(null);
    setStatus('loaded the selected text. press Enter to search.');
    return;
  }

  const backgroundSpotifyInfo = await fillFromSpotify({ overwrite: false });
  if (!backgroundSpotifyInfo) {
    setStatus('open a Spotify release, select the album title, or enter a query manually.');
  }
})();

function extractSpotifyReleaseFromDom() {
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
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
    document.querySelector('h1');

  const artistNode =
    byXpath('/html/body/div[4]/div/div[1]/div[6]/div/div[2]/div[1]/div/main/section/div[1]/div[2]/div[2]/div/div[1]/span/a') ||
    document.querySelector('main section a[data-testid="creator-link"]') ||
    document.querySelector('main a[data-testid="creator-link"]') ||
    document.querySelector('main a[href^="/artist/"]') ||
    document.querySelector('a[href^="/artist/"]');

  const releaseTypeNode =
    byXpath('/html/body/div[4]/div/div[1]/div[6]/div/div[2]/div[1]/div/main/section/div[1]/div[2]/div[2]/span[1]') ||
    document.querySelector('main section [data-encore-id="text"]');

  const title = textOf(titleNode);
  const artist = textOf(artistNode);
  let releaseType = textOf(releaseTypeNode);

  // Spotify may return localized release types.
  // if the first text node happens to be the title, do not use it as the release type.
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

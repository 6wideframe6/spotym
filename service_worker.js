const RYM_BASE = 'https://rateyourmusic.com';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'rym-search-selection',
      title: 'search "%s" on RYM',
      contexts: ['selection']
    });

    chrome.contextMenus.create({
      id: 'rym-search-page',
      title: 'search this page on RYM',
      contexts: ['page']
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'rym-search-selection') {
    const query = (info.selectionText || '').trim();
    if (!query) return;
    await openSearch(query, { source: 'selection-context-menu' });
    return;
  }

  if (info.menuItemId === 'rym-search-page') {
    const query = await getQueryFromPage(tab);
    if (!query) return;
    await openSearch(query, { source: 'page-context-menu' });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'open-rym-helper') {
    // Chrome does not expose a reliable universal "open popup" API from every context.
    // Toolbar popup and context-menu activation are the intended entry points here.
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'RYM_OPEN_SEARCH') {
    openSearch(message.query, {
      source: 'spotify-floating-panel',
      spotify: message.spotify || null
    })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === 'RYM_SEARCH') {
    // Kept for backward compatibility with older popup builds.
    // Current popup avoids background fetch because RYM often returns HTTP 403 there.
    openSearch(message.query, { source: 'legacy-message' })
      .then(() => sendResponse({ ok: true, items: [] }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});

async function openSearch(query, meta = {}) {
  const normalized = String(query || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return;

  await chrome.storage.local.set({
    rymLastSearch: {
      query: normalized,
      createdAt: Date.now(),
      ...meta
    }
  });

  await chrome.tabs.create({
    url: `${RYM_BASE}/search?searchterm=${encodeURIComponent(normalized)}`,
    active: true
  });
}

async function getQueryFromPage(tab) {
  if (!tab?.id || !tab.url) return '';

  if (/^https:\/\/open\.spotify\.com\//i.test(tab.url)) {
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
          const title = clean(document.querySelector('main h1')?.innerText || document.querySelector('h1')?.innerText);
          const artist = clean(document.querySelector('main a[data-testid="creator-link"]')?.innerText || document.querySelector('main a[href^="/artist/"]')?.innerText);
          return [artist, title].filter(Boolean).join(' ');
        }
      });
      return result?.result || '';
    } catch (_err) {
      return '';
    }
  }

  return tab.title || '';
}

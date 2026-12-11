(() => {
  'use strict';

  const SETTINGS_KEY = 'html_game_loader_settings_v1';
  const DB_NAME = 'html_game_loader_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'games';

  const DEFAULT_SETTINGS = {
    autoCloseMode: 'ipad-only', // 'ipad-only' | 'all' | 'off'
    autoLaunch: true,
    saveOffline: true,
    parentGuard: true,
    customTitle: ''
  };

  // DOM 要素
  const el = {
    deviceBadge: document.getElementById('deviceBadge'),
    networkBadge: document.getElementById('networkBadge'),
    swBadge: document.getElementById('swBadge'),
    launchFallback: document.getElementById('launchFallback'),
    fallbackMessage: document.getElementById('fallbackMessage'),
    manualLaunchBtn: document.getElementById('manualLaunchBtn'),
    dismissFallbackBtn: document.getElementById('dismissFallbackBtn'),
    tabFileBtn: document.getElementById('tabFileBtn'),
    tabPasteBtn: document.getElementById('tabPasteBtn'),
    fileModePane: document.getElementById('fileModePane'),
    pasteModePane: document.getElementById('pasteModePane'),
    dropZone: document.getElementById('dropZone'),
    htmlFileInput: document.getElementById('htmlFileInput'),
    demoGameBtn: document.getElementById('demoGameBtn'),
    reopenLastBtn: document.getElementById('reopenLastBtn'),
    pasteTitleInput: document.getElementById('pasteTitleInput'),
    pasteHtmlInput: document.getElementById('pasteHtmlInput'),
    launchPasteBtn: document.getElementById('launchPasteBtn'),
    clearPasteBtn: document.getElementById('clearPasteBtn'),
    toastArea: document.getElementById('toastArea'),
    autoCloseMode: document.getElementById('autoCloseMode'),
    autoLaunchToggle: document.getElementById('autoLaunchToggle'),
    saveOfflineToggle: document.getElementById('saveOfflineToggle'),
    parentGuardToggle: document.getElementById('parentGuardToggle'),
    customTitleInput: document.getElementById('customTitleInput'),
    resetSettingsBtn: document.getElementById('resetSettingsBtn'),
    activeWindowBox: document.getElementById('activeWindowBox'),
    activeWindowStatus: document.getElementById('activeWindowStatus'),
    forceCloseChildBtn: document.getElementById('forceCloseChildBtn'),
    librarySearchInput: document.getElementById('librarySearchInput'),
    clearLibraryBtn: document.getElementById('clearLibraryBtn'),
    libraryGrid: document.getElementById('libraryGrid'),
    libraryEmpty: document.getElementById('libraryEmpty')
  };

  let settings = loadSettings();
  let dbInstance = null;
  let cachedGames = [];
  let activeChildWindow = null;
  let activeChildTitle = '';
  let pendingLaunch = null; // { html, title }
  let lastLaunchedGame = null; // { html, title }
  let toastTimer = null;

  /* --------------------------------------------------
   * 初期化
   * -------------------------------------------------- */
  init();

  async function init() {
    applySettingsToUI();
    updateDeviceBadge();
    updateNetworkBadge();
    bindEvents();
    startChildWatcher();

    await registerServiceWorker();
    await initDatabase();
    await refreshLibrary();
  }

  /* --------------------------------------------------
   * 端末判定・環境ステータス
   * -------------------------------------------------- */
  function isIPadOrIOSDevice() {
    const ua = navigator.userAgent || '';
    const platform = navigator.platform || '';
    const touchPoints = navigator.maxTouchPoints || 0;
    return /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && touchPoints > 1);
  }

  function shouldAutoCloseOnThisDevice() {
    if (settings.autoCloseMode === 'off') return false;
    if (settings.autoCloseMode === 'all') return true;
    return isIPadOrIOSDevice();
  }

  function updateDeviceBadge() {
    const isIOS = isIPadOrIOSDevice();
    if (isIOS) {
      el.deviceBadge.textContent = 'iPad / iOS 検出（自動クローズ対象）';
      el.deviceBadge.className = 'badge badge-info';
    } else {
      el.deviceBadge.textContent = '標準ブラウザ（iOS外）';
      el.deviceBadge.className = 'badge badge-neutral';
    }
  }

  function updateNetworkBadge() {
    if (navigator.onLine) {
      el.networkBadge.textContent = 'オンライン';
      el.networkBadge.className = 'badge badge-success';
    } else {
      el.networkBadge.textContent = 'オフライン動作中';
      el.networkBadge.className = 'badge badge-warning';
    }
  }

  async function registerServiceWorker() {
    if (window.location.protocol === 'file:') {
      el.swBadge.textContent = 'file:// モード（SW対象外）';
      el.swBadge.className = 'badge badge-warning';
      return;
    }

    if (!('serviceWorker' in navigator)) {
      el.swBadge.textContent = 'SW 非対応ブラウザ';
      el.swBadge.className = 'badge badge-danger';
      return;
    }

    try {
      const reg = await navigator.serviceWorker.register('./sw.js');
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      el.swBadge.textContent = 'オフラインキャッシュ有効 (SW)';
      el.swBadge.className = 'badge badge-success';
    } catch (err) {
      console.warn('Service Worker registration failed:', err);
      el.swBadge.textContent = 'SW 登録エラー';
      el.swBadge.className = 'badge badge-danger';
    }
  }

  /* --------------------------------------------------
   * 設定管理
   * -------------------------------------------------- */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (err) {
      console.warn('Failed to save settings:', err);
    }
  }

  function applySettingsToUI() {
    el.autoCloseMode.value = settings.autoCloseMode;
    el.autoLaunchToggle.checked = settings.autoLaunch;
    el.saveOfflineToggle.checked = settings.saveOffline;
    el.parentGuardToggle.checked = settings.parentGuard;
    el.customTitleInput.value = settings.customTitle;
  }

  /* --------------------------------------------------
   * イベント登録
   * -------------------------------------------------- */
  function bindEvents() {
    window.addEventListener('online', updateNetworkBadge);
    window.addEventListener('offline', updateNetworkBadge);

    // モード切替タブ
    el.tabFileBtn.addEventListener('click', () => switchInputTab('file'));
    el.tabPasteBtn.addEventListener('click', () => switchInputTab('paste'));

    // ファイル選択（change 内で即座に window.open するため同期起動を優先）
    el.htmlFileInput.addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length > 0) {
        handleUploadedFiles(files, true);
      }
      e.target.value = '';
    });

    // ドラッグ＆ドロップ
    ['dragenter', 'dragover'].forEach((evt) => {
      el.dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.dropZone.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach((evt) => {
      el.dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.dropZone.classList.remove('drag-over');
      });
    });

    el.dropZone.addEventListener('drop', (e) => {
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length > 0) {
        handleUploadedFiles(files, true);
      }
    });

    // サンプル起動＆再起動
    el.demoGameBtn.addEventListener('click', () => {
      const demoHtml = buildDemoGameHtml();
      const title = 'Neon Dodger (テスト用ゲーム)';
      // クリックイベント内で同期的に開く
      const win = openBlankWindow();
      launchHtmlInWindow(demoHtml, title, win);
    });

    el.reopenLastBtn.addEventListener('click', () => {
      if (!lastLaunchedGame) return;
      const win = openBlankWindow();
      launchHtmlInWindow(lastLaunchedGame.html, lastLaunchedGame.title, win);
    });

    // コード貼り付け起動
    el.launchPasteBtn.addEventListener('click', async () => {
      const rawHtml = el.pasteHtmlInput.value.trim();
      if (!rawHtml) {
        showToast('HTMLコードを入力してください。', true);
        return;
      }
      const win = openBlankWindow();
      const title = el.pasteTitleInput.value.trim() || extractHtmlTitle(rawHtml) || 'Pasted HTML Game';

      if (settings.saveOffline) {
        await saveGameRecord({
          id: `paste:${title}`,
          title,
          fileName: `${title}.html`,
          size: new Blob([rawHtml]).size,
          html: rawHtml,
          updatedAt: Date.now()
        });
        await refreshLibrary();
      }

      launchHtmlInWindow(rawHtml, title, win);
    });

    el.clearPasteBtn.addEventListener('click', () => {
      el.pasteTitleInput.value = '';
      el.pasteHtmlInput.value = '';
    });

    // フォールバック手動起動
    el.manualLaunchBtn.addEventListener('click', () => {
      if (!pendingLaunch) return;
      const win = openBlankWindow();
      const target = pendingLaunch;
      hideFallbackBanner();
      launchHtmlInWindow(target.html, target.title, win);
    });

    el.dismissFallbackBtn.addEventListener('click', hideFallbackBanner);

    // 設定変更
    el.autoCloseMode.addEventListener('change', () => {
      settings.autoCloseMode = el.autoCloseMode.value;
      saveSettings();
      showToast('自動クローズ設定を更新しました。');
    });

    el.autoLaunchToggle.addEventListener('change', () => {
      settings.autoLaunch = el.autoLaunchToggle.checked;
      saveSettings();
    });

    el.saveOfflineToggle.addEventListener('change', () => {
      settings.saveOffline = el.saveOfflineToggle.checked;
      saveSettings();
    });

    el.parentGuardToggle.addEventListener('change', () => {
      settings.parentGuard = el.parentGuardToggle.checked;
      saveSettings();
    });

    el.customTitleInput.addEventListener('input', () => {
      settings.customTitle = el.customTitleInput.value.trim();
      saveSettings();
    });

    el.resetSettingsBtn.addEventListener('click', () => {
      settings = { ...DEFAULT_SETTINGS };
      saveSettings();
      applySettingsToUI();
      showToast('設定を初期状態に戻しました。');
    });

    // 強制クローズ
    el.forceCloseChildBtn.addEventListener('click', () => {
      closeActiveChildWindow('手動でゲームタブを閉じました。');
    });

    // ライブラリ検索・全削除
    el.librarySearchInput.addEventListener('input', () => renderLibrary());
    el.clearLibraryBtn.addEventListener('click', async () => {
      if (cachedGames.length === 0) return;
      if (!window.confirm('オフラインライブラリに保存されたすべてのゲームを削除しますか？')) return;
      await clearAllGames();
      await refreshLibrary();
      showToast('ライブラリを空にしました。');
    });

    // 子ウィンドウからの通知 & 親タブ側のバックアップ監視
    window.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'HTML_LOADER_CHILD_HIDDEN') {
        if (settings.parentGuard && shouldAutoCloseOnThisDevice()) {
          closeActiveChildWindow('ホーム戻り/非表示検知によりタブを閉じました。');
        }
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && settings.parentGuard && shouldAutoCloseOnThisDevice()) {
        closeActiveChildWindow();
      }
    });

    window.addEventListener('pagehide', () => {
      if (settings.parentGuard && shouldAutoCloseOnThisDevice()) {
        closeActiveChildWindow();
      }
    });
  }

  function switchInputTab(mode) {
    const isFile = mode === 'file';
    el.tabFileBtn.classList.toggle('active', isFile);
    el.tabPasteBtn.classList.toggle('active', !isFile);
    el.tabFileBtn.setAttribute('aria-selected', String(isFile));
    el.tabPasteBtn.setAttribute('aria-selected', String(!isFile));
    el.fileModePane.classList.toggle('hidden', !isFile);
    el.pasteModePane.classList.toggle('hidden', isFile);
  }

  /* --------------------------------------------------
   * ファイルアップロード & about:blank 起動コア
   * -------------------------------------------------- */
  async function handleUploadedFiles(files, tryImmediateOpen) {
    const htmlFiles = files.filter((f) => /\.(html?|xhtml)$/i.test(f.name) || f.type === 'text/html');
    if (htmlFiles.length === 0) {
      showToast('HTMLファイル（.html / .htm）を選択してください。', true);
      return;
    }

    // ユーザー操作コンテキストを失わないよう、非同期の file.text() 前に同期的に about:blank を開く
    let preOpenedWindow = null;
    if (tryImmediateOpen && settings.autoLaunch) {
      preOpenedWindow = openBlankWindow();
      if (preOpenedWindow) {
        writeLoadingSplash(preOpenedWindow, htmlFiles[0].name);
      }
    }

    try {
      const loadedItems = await Promise.all(
        htmlFiles.map(async (file) => {
          const text = await file.text();
          const title = extractHtmlTitle(text) || stripExtension(file.name);
          return {
            id: `file:${file.name}`,
            title,
            fileName: file.name,
            size: file.size,
            html: text,
            updatedAt: Date.now()
          };
        })
      );

      if (settings.saveOffline) {
        for (const item of loadedItems) {
          await saveGameRecord(item);
        }
        await refreshLibrary();
      }

      const primary = loadedItems[0];
      if (settings.autoLaunch) {
        launchHtmlInWindow(primary.html, primary.title, preOpenedWindow);
      } else {
        if (preOpenedWindow && !preOpenedWindow.closed) preOpenedWindow.close();
        showToast(`${loadedItems.length}件のHTMLをオフラインライブラリに保存しました。`);
      }

      if (loadedItems.length > 1) {
        showToast(`${loadedItems.length}件を読み込み、先頭の「${primary.title}」を起動しました。`);
      }
    } catch (err) {
      console.error('File load failed:', err);
      if (preOpenedWindow && !preOpenedWindow.closed) preOpenedWindow.close();
      showToast('HTMLファイルの読み込みに失敗しました。', true);
    }
  }

  function openBlankWindow() {
    try {
      return window.open('about:blank', '_blank');
    } catch {
      return null;
    }
  }

  function writeLoadingSplash(win, label) {
    try {
      win.document.open();
      win.document.write(
        `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><title>読み込み中...</title></head>` +
        `<body style="margin:0;height:100vh;display:grid;place-items:center;background:#090d16;color:#e2e8f0;font-family:sans-serif;">` +
        `<div style="text-align:center"><p style="font-size:18px;margin:0 0 8px;">HTMLを読み込み中...</p>` +
        `<p style="font-size:13px;color:#94a3b8;margin:0;">${escapeHtml(label)}</p></div></body></html>`
      );
      win.document.close();
    } catch {
      // ignore
    }
  }

  function launchHtmlInWindow(rawHtml, title, targetWin) {
    lastLaunchedGame = { html: rawHtml, title };
    el.reopenLastBtn.classList.remove('hidden');

    // targetWin が渡されていない、またはブロックされて null の場合
    if (!targetWin) {
      showFallbackBanner(rawHtml, title);
      showToast('ポップアップがブロックされました。上のボタンから起動できます。', true);
      return;
    }

    hideFallbackBanner();

    const finalHtml = prepareGameHtml(rawHtml, settings.customTitle || '');

    try {
      targetWin.document.open();
      targetWin.document.write(finalHtml);
      targetWin.document.close();
      try {
        targetWin.focus();
      } catch {
        // ignore
      }

      activeChildWindow = targetWin;
      activeChildTitle = settings.customTitle || title;
      updateActiveWindowUI();
      showToast(`「${title}」を about:blank で起動しました。`);
    } catch (err) {
      console.error('Failed to write HTML into about:blank:', err);
      showFallbackBanner(rawHtml, title);
      showToast('about:blank への書き込みに失敗しました。手動ボタンをお試しください。', true);
    }
  }

  /* --------------------------------------------------
   * HTML加工 & iPad自動クローズスクリプト注入
   * -------------------------------------------------- */
  function prepareGameHtml(rawHtml, customTitle) {
    let html = String(rawHtml || '');

    // カスタムタイトル適用
    if (customTitle) {
      const safeTitle = escapeHtml(customTitle);
      if (/<title[^>]*>[\s\S]*?<\/title>/i.test(html)) {
        html = html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
      } else if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head[^>]*>/i, (match) => `${match}\n<title>${safeTitle}</title>`);
      } else {
        html = `<head><title>${safeTitle}</title></head>\n${html}`;
      }
    }

    if (settings.autoCloseMode === 'off') {
      return html;
    }

    const injectedScript = buildAutoCloseScriptTag(settings.autoCloseMode);

    if (/<\/body>/i.test(html)) {
      return html.replace(/<\/body>/i, `${injectedScript}\n</body>`);
    }
    if (/<\/html>/i.test(html)) {
      return html.replace(/<\/html>/i, `${injectedScript}\n</html>`);
    }
    return `${html}\n${injectedScript}`;
  }

  function buildAutoCloseScriptTag(mode) {
    const modeJson = JSON.stringify(mode);
    const scriptBody = `
(function () {
  var MODE = ${modeJson};
  var ua = navigator.userAgent || "";
  var platform = navigator.platform || "";
  var touchPoints = navigator.maxTouchPoints || 0;
  var isIPadOrIOS = /iPad|iPhone|iPod/.test(ua) || (platform === "MacIntel" && touchPoints > 1);
  if (MODE === "ipad-only" && !isIPadOrIOS) return;

  var armed = false;
  var closed = false;
  setTimeout(function () { armed = true; }, 350);

  function closeGameTab() {
    if (!armed || closed) return;
    closed = true;
    try {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({ type: "HTML_LOADER_CHILD_HIDDEN" }, "*");
      }
    } catch (e) {}
    try {
      window.open("", "_self");
      window.close();
    } catch (e) {}
  }

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") {
      closeGameTab();
    }
  });
  window.addEventListener("pagehide", closeGameTab);
})();
`;
    return `<script data-html-game-loader="auto-close">${scriptBody}<\/script>`;
  }

  /* --------------------------------------------------
   * 子ウィンドウ監視・フォールバックUI
   * -------------------------------------------------- */
  function startChildWatcher() {
    setInterval(() => {
      if (activeChildWindow && activeChildWindow.closed) {
        activeChildWindow = null;
        activeChildTitle = '';
        updateActiveWindowUI();
      }
    }, 900);
  }

  function closeActiveChildWindow(toastMessage) {
    if (!activeChildWindow) return;
    try {
      if (!activeChildWindow.closed) {
        activeChildWindow.close();
      }
    } catch {
      // ignore
    }
    if (activeChildWindow.closed) {
      activeChildWindow = null;
      activeChildTitle = '';
      updateActiveWindowUI();
      if (toastMessage) showToast(toastMessage);
    }
  }

  function updateActiveWindowUI() {
    const isOpen = Boolean(activeChildWindow && !activeChildWindow.closed);
    el.activeWindowBox.classList.toggle('is-open', isOpen);
    el.forceCloseChildBtn.classList.toggle('hidden', !isOpen);
    el.activeWindowStatus.textContent = isOpen
      ? `起動中: ${activeChildTitle}`
      : '起動中のゲームタブはありません';
  }

  function showFallbackBanner(html, title) {
    pendingLaunch = { html, title };
    el.fallbackMessage.innerHTML =
      `「<strong>${escapeHtml(title)}</strong>」の自動オープンがブラウザにブロックされました。下のボタンをタップして <code>about:blank</code> で開いてください。`;
    el.launchFallback.classList.remove('hidden');
  }

  function hideFallbackBanner() {
    pendingLaunch = null;
    el.launchFallback.classList.add('hidden');
  }

  /* --------------------------------------------------
   * IndexedDB オフラインライブラリ
   * -------------------------------------------------- */
  function initDatabase() {
    if (!('indexedDB' in window)) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = (e) => {
        dbInstance = e.target.result;
        resolve(dbInstance);
      };
      req.onerror = () => {
        console.warn('IndexedDB unavailable');
        resolve(null);
      };
    });
  }

  function saveGameRecord(record) {
    if (!dbInstance) return Promise.resolve();
    return new Promise((resolve) => {
      const tx = dbInstance.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  function getAllGames() {
    if (!dbInstance) return Promise.resolve([]);
    return new Promise((resolve) => {
      const tx = dbInstance.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    });
  }

  function deleteGameRecord(id) {
    if (!dbInstance) return Promise.resolve();
    return new Promise((resolve) => {
      const tx = dbInstance.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  function clearAllGames() {
    if (!dbInstance) return Promise.resolve();
    return new Promise((resolve) => {
      const tx = dbInstance.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function refreshLibrary() {
    cachedGames = await getAllGames();
    renderLibrary();
  }

  function renderLibrary() {
    const query = el.librarySearchInput.value.trim().toLowerCase();
    const filtered = cachedGames.filter((g) => {
      if (!query) return true;
      return (g.title || '').toLowerCase().includes(query) ||
             (g.fileName || '').toLowerCase().includes(query);
    });

    el.libraryGrid.innerHTML = '';
    el.libraryEmpty.classList.toggle('hidden', filtered.length > 0);

    for (const game of filtered) {
      const card = document.createElement('article');
      card.className = 'game-card';

      const titleEl = document.createElement('h3');
      titleEl.className = 'game-card-title';
      titleEl.textContent = game.title || game.fileName;

      const metaEl = document.createElement('div');
      metaEl.className = 'game-card-meta';
      metaEl.innerHTML =
        `<span>${escapeHtml(game.fileName)}</span>` +
        `<span>${formatBytes(game.size)}</span>` +
        `<span>${formatDate(game.updatedAt)}</span>`;

      const actionsEl = document.createElement('div');
      actionsEl.className = 'game-card-actions';

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'btn btn-primary btn-sm';
      playBtn.textContent = 'about:blank で起動';
      playBtn.addEventListener('click', () => {
        const win = openBlankWindow();
        launchHtmlInWindow(game.html, game.title || game.fileName, win);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger btn-sm';
      delBtn.textContent = '削除';
      delBtn.addEventListener('click', async () => {
        await deleteGameRecord(game.id);
        await refreshLibrary();
        showToast(`「${game.title || game.fileName}」を削除しました。`);
      });

      actionsEl.append(playBtn, delBtn);
      card.append(titleEl, metaEl, actionsEl);
      el.libraryGrid.appendChild(card);
    }
  }

  /* --------------------------------------------------
   * ユーティリティ & 内蔵サンプルゲーム
   * -------------------------------------------------- */
  function extractHtmlTitle(html) {
    const match = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (!match) return '';
    return match[1].replace(/\s+/g, ' ').trim();
  }

  function stripExtension(name) {
    return name.replace(/\.(html?|xhtml)$/i, '');
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDate(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleString('ja-JP', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return '';
    }
  }

  function showToast(msg, isWarning = false) {
    el.toastArea.textContent = msg;
    el.toastArea.style.color = isWarning ? '#fbbf24' : '#38bdf8';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toastArea.textContent = '';
    }, 4500);
  }

  function buildDemoGameHtml() {
    return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no">
<title>Neon Dodger - テスト用ゲーム</title>
<style>
  html, body { margin: 0; height: 100%; background: #070b14; color: #f8fafc; font-family: sans-serif; overflow: hidden; touch-action: none; }
  canvas { display: block; width: 100%; height: 100%; }
  .hud { position: fixed; top: 14px; left: 16px; right: 16px; display: flex; justify-content: space-between; align-items: center; pointer-events: none; font-weight: 700; }
  .pill { background: rgba(15, 23, 42, 0.78); border: 1px solid rgba(56, 189, 248, 0.4); padding: 8px 14px; border-radius: 999px; font-size: 14px; }
</style>
</head>
<body>
<div class="hud">
  <div class="pill">SCORE: <span id="score">0</span></div>
  <div class="pill">ドラッグ / 矢印キーで移動</div>
</div>
<canvas id="c"></canvas>
<script>
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const scoreEl = document.getElementById('score');
let w, h, px, py, score = 0, over = false, blocks = [], keys = {};
function resize() { w = canvas.width = innerWidth; h = canvas.height = innerHeight; if (!px) { px = w / 2; py = h * 0.8; } }
resize(); addEventListener('resize', resize);
addEventListener('keydown', e => keys[e.key] = true);
addEventListener('keyup', e => keys[e.key] = false);
addEventListener('pointermove', e => { if (e.buttons || e.pointerType === 'touch') { px = e.clientX; py = e.clientY; } });
addEventListener('pointerdown', e => { if (over) { over = false; score = 0; blocks = []; px = w / 2; py = h * 0.8; } else { px = e.clientX; py = e.clientY; } });
function loop() {
  ctx.fillStyle = 'rgba(7, 11, 20, 0.35)';
  ctx.fillRect(0, 0, w, h);
  if (!over) {
    if (keys.ArrowLeft || keys.a) px -= 7;
    if (keys.ArrowRight || keys.d) px += 7;
    if (keys.ArrowUp || keys.w) py -= 7;
    if (keys.ArrowDown || keys.s) py += 7;
    px = Math.max(18, Math.min(w - 18, px));
    py = Math.max(18, Math.min(h - 18, py));
    if (Math.random() < 0.08) blocks.push({ x: Math.random() * w, y: -20, r: 12 + Math.random() * 14, v: 3 + Math.random() * 4 });
    score++; scoreEl.textContent = score;
  }
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath(); ctx.arc(px, py, 14, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f43f5e';
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    if (!over) b.y += b.v;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill();
    if (Math.hypot(b.x - px, b.y - py) < b.r + 12) over = true;
    if (b.y > h + 40) blocks.splice(i, 1);
  }
  if (over) {
    ctx.fillStyle = '#fff'; ctx.font = 'bold 28px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('GAME OVER - タップでリスタート', w / 2, h / 2);
  }
  requestAnimationFrame(loop);
}
loop();
<\/script>
</body>
</html>`;
  }
})();

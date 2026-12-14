// Where the question board is loaded from and saved to.
// - With the Node server (`npm start`): the server's /api/board, saved to data/board.json.
// - Without a server (e.g. GitHub Pages): the built-in default-board.json, and edits are
//   saved in this browser's localStorage.
window.BoardStore = (() => {
  const LOCAL_KEY = 'quizboard.customBoard';
  let mode = null; // 'server' | 'static'

  async function fetchJson(url, options) {
    const res = await fetch(url, { cache: 'no-store', ...options });
    const type = res.headers.get('content-type') || '';
    if (!type.includes('application/json')) throw Object.assign(new Error(`HTTP ${res.status}`), { noApi: true });
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error((data.errors || [`HTTP ${res.status}`]).join(' ')), { errors: data.errors });
    return data;
  }

  async function loadDefault() {
    return { ...(await fetchJson('default-board.json')), isDefault: true };
  }

  function loadLocal() {
    try {
      const b = JSON.parse(localStorage.getItem(LOCAL_KEY));
      if (b && Array.isArray(b.categories)) return { ...b, isDefault: false };
    } catch { /* ignore */ }
    return null;
  }

  // Boards saved before rules could be edited have none: give them the built-in rules.
  async function withRules(board) {
    if (board.rules && Array.isArray(board.rules.items) && board.rules.items.length) return board;
    return { ...board, rules: (await loadDefault()).rules };
  }

  async function getBoard() {
    if (mode !== 'static') {
      try {
        const board = await fetchJson('api/board');
        mode = 'server';
        return withRules(board);
      } catch (err) {
        if (!err.noApi) throw err;
        mode = 'static';
      }
    }
    return withRules(loadLocal() || (await loadDefault()));
  }

  async function getDefaultRules() {
    return (await loadDefault()).rules;
  }

  async function saveBoard(board) {
    if (mode === 'server') {
      return fetchJson('api/board', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(board),
      });
    }
    const saved = { ...board, updatedAt: new Date().toISOString() };
    localStorage.setItem(LOCAL_KEY, JSON.stringify(saved));
    return { ...saved, isDefault: false };
  }

  async function resetBoard() {
    if (mode === 'server') return fetchJson('api/board', { method: 'DELETE' });
    localStorage.removeItem(LOCAL_KEY);
    return loadDefault();
  }

  return { getBoard, getDefaultRules, saveBoard, resetBoard, isStatic: () => mode === 'static' };
})();

// Publishing to GitHub straight from the browser (works on GitHub Pages, which has no server).
//
// Setup stores a GitHub token in the repository *locked with a password*: the token is
// encrypted with AES-GCM using a key derived from the password (PBKDF2-SHA256), so the
// file on GitHub is useless without the password. Publishing unlocks the token with the
// password and writes docs/default-board.json through the GitHub API.
window.GitHubPublish = (() => {
  const KEY_URL = 'publish-key.json';           // served next to the app (docs/)
  const KEY_PATH = 'docs/publish-key.json';     // the same file inside the repository
  const BOARD_PATH = 'docs/default-board.json'; // the questions and rules everyone sees
  const ITERATIONS = 600000;
  const API = 'https://api.github.com';
  const encoder = new TextEncoder();
  let cachedKey = null; // the locked key just created in this browser (before the site updates)

  // ---------- helpers ----------
  function toBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }
  const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  async function deriveKey(password, salt, iterations) {
    const base = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  }

  async function lockToken(token, password, repo, branch) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(password, salt, ITERATIONS);
    const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(token)));
    return {
      version: 1,
      repo,
      branch,
      kdf: 'PBKDF2-SHA256',
      iterations: ITERATIONS,
      salt: toBase64(salt),
      iv: toBase64(iv),
      lockedToken: toBase64(locked),
    };
  }

  async function unlockToken(keyFile, password) {
    try {
      const key = await deriveKey(password, fromBase64(keyFile.salt), keyFile.iterations);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(keyFile.iv) }, key, fromBase64(keyFile.lockedToken));
      return new TextDecoder().decode(plain);
    } catch {
      throw new Error('Wrong password.');
    }
  }

  function explain(status, data) {
    const msg = (data && data.message) || `HTTP ${status}`;
    if (status === 401) {
      return 'GitHub did not accept the token (it may have expired or been deleted). Set up publishing again with a new token.';
    }
    if (status === 403 || status === 404) {
      return `The token is not allowed to change this repository (${msg}). Check that it has access to the repository with "Contents: Read and write".`;
    }
    if (status === 409) return 'Someone else published at the same moment. Please try again.';
    return `GitHub error: ${msg}`;
  }

  async function github(token, method, path, body) {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    } catch {
      throw new Error('Could not reach GitHub. Check your internet connection.');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(explain(res.status, data)), { status: res.status });
    return data;
  }

  const contentsPath = (repo, path) => `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;

  // Creates or replaces a text file in the repository (one commit).
  async function putFile(token, repo, branch, path, text, message) {
    let sha;
    try {
      sha = (await github(token, 'GET', `${contentsPath(repo, path)}?ref=${encodeURIComponent(branch)}`)).sha;
    } catch (err) {
      if (err.status !== 404) throw err; // 404 just means the file doesn't exist yet
    }
    const body = { message, content: toBase64(encoder.encode(text)), branch };
    if (sha) body.sha = sha;
    return github(token, 'PUT', contentsPath(repo, path), body);
  }

  // ---------- public ----------
  async function loadKey() {
    if (cachedKey) return cachedKey;
    try {
      const res = await fetch(KEY_URL, { cache: 'no-store' });
      if (!res.ok) return null;
      const key = await res.json();
      return key && key.lockedToken ? key : null;
    } catch {
      return null;
    }
  }

  // Guess "owner/repo" from a GitHub Pages address like owner.github.io/repo/.
  function guessRepo() {
    const host = location.hostname;
    if (!host.endsWith('.github.io')) return '';
    const owner = host.slice(0, -'.github.io'.length);
    const first = location.pathname.split('/').filter(Boolean)[0];
    return first && !first.includes('.') ? `${owner}/${first}` : `${owner}/${host}`;
  }

  async function setUp({ repo, token, password }) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Repository must look like owner/name.');
    const info = await github(token, 'GET', `/repos/${repo}`);
    const branch = info.default_branch || 'main';
    const keyFile = await lockToken(token, password, repo, branch);
    await putFile(token, repo, branch, KEY_PATH, `${JSON.stringify(keyFile, null, 2)}\n`,
      'Set up publishing from the quiz editor');
    cachedKey = keyFile;
    return keyFile;
  }

  async function publishBoard(password, board) {
    const keyFile = await loadKey();
    if (!keyFile) throw new Error('Publishing is not set up yet.');
    const token = await unlockToken(keyFile, password);
    const data = { title: board.title, rows: board.rows, cols: board.cols, categories: board.categories, rules: board.rules };
    const result = await putFile(token, keyFile.repo, keyFile.branch, BOARD_PATH, `${JSON.stringify(data, null, 2)}\n`,
      'Update questions and rules from the quiz editor');
    return { repo: keyFile.repo, commitUrl: result && result.commit ? result.commit.html_url : null };
  }

  return { loadKey, guessRepo, setUp, publishBoard };
})();

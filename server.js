// Quiz board server: serves the game + editor and stores the question board as JSON.
// No external dependencies — run with `npm start` (or `node server.js`).
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'docs'); // also the folder GitHub Pages publishes
// The built-in board. The tests point this at their own fixed copy.
const DEFAULT_FILE = process.env.DEFAULT_BOARD_FILE || path.join(PUBLIC_DIR, 'default-board.json');
// The board you save in the editor. Can be overridden (the tests use a temp file).
const BOARD_FILE = process.env.BOARD_FILE || path.join(__dirname, 'data', 'board.json');

const MIN_SIZE = 3;
const MAX_SIZE = 5;
const MAX_RULES = 15;
const MAX_BODY = 512 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function loadBoard() {
  if (fs.existsSync(BOARD_FILE)) {
    try {
      return { ...readJson(BOARD_FILE), isDefault: false };
    } catch (err) {
      console.error('Could not read saved board, falling back to the built-in one:', err.message);
    }
  }
  return { ...readJson(DEFAULT_FILE), isDefault: true };
}

function str(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

// Returns { board } on success or { errors: [...] } describing what is wrong.
function validateBoard(input) {
  const errors = [];
  if (!input || typeof input !== 'object') return { errors: ['Board must be a JSON object.'] };

  const rows = Number(input.rows);
  const cols = Number(input.cols);
  if (!Number.isInteger(rows) || rows < MIN_SIZE || rows > MAX_SIZE) {
    errors.push(`Rows must be a whole number from ${MIN_SIZE} to ${MAX_SIZE}.`);
  }
  if (!Number.isInteger(cols) || cols < MIN_SIZE || cols > MAX_SIZE) {
    errors.push(`Columns must be a whole number from ${MIN_SIZE} to ${MAX_SIZE}.`);
  }
  if (!Array.isArray(input.categories) || input.categories.length !== cols) {
    errors.push('There must be exactly one category per column.');
  }
  if (errors.length) return { errors };

  const title = str(input.title, 80) || 'Quiz Board';
  const categories = input.categories.map((cat, c) => {
    const name = str(cat && cat.name, 60);
    if (!name) errors.push(`Category ${c + 1} needs a name.`);
    const qs = Array.isArray(cat && cat.questions) ? cat.questions : [];
    if (qs.length !== rows) {
      errors.push(`Category ${c + 1} must have exactly ${rows} questions.`);
    }
    const questions = [];
    for (let r = 0; r < rows; r++) {
      const q = qs[r] || {};
      const question = str(q.question, 500);
      const answer = str(q.answer, 300);
      if (!question) errors.push(`Category ${c + 1}, ${(r + 1) * 100} points: question is empty.`);
      if (!answer) errors.push(`Category ${c + 1}, ${(r + 1) * 100} points: answer is empty.`);
      questions.push({ question, answer });
    }
    return { name, questions };
  });

  const rules = validateRules(input.rules, errors);

  if (errors.length) return { errors };
  const board = { title, rows, cols, categories, updatedAt: new Date().toISOString() };
  if (rules) board.rules = rules;
  return { board };
}

// Rules are optional: without them the game shows the built-in rules.
function validateRules(input, errors) {
  if (input === undefined || input === null) return null;
  const items = Array.isArray(input.items) ? input.items : [];
  if (items.length < 1 || items.length > MAX_RULES) {
    errors.push(`There must be between 1 and ${MAX_RULES} rules.`);
  }
  return {
    title: str(input.title, 80) || 'Reglas del juego',
    items: items.slice(0, MAX_RULES).map((item, i) => {
      const label = str(item && item.label, 80);
      const text = str(item && item.text, 400);
      if (!text) errors.push(`Rule ${i + 1} needs some text.`);
      return { label, text };
    }),
    tip: str(input.tip, 200),
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request body too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleApi(req, res, pathname) {
  if (pathname === '/api/board') {
    if (req.method === 'GET') return sendJson(res, 200, loadBoard());

    if (req.method === 'PUT') {
      let parsed;
      try {
        parsed = JSON.parse(await readBody(req));
      } catch (err) {
        return sendJson(res, err.status || 400, { errors: [err.status ? err.message : 'Invalid JSON.'] });
      }
      const { board, errors } = validateBoard(parsed);
      if (errors) return sendJson(res, 400, { errors });
      fs.mkdirSync(path.dirname(BOARD_FILE), { recursive: true });
      fs.writeFileSync(BOARD_FILE, JSON.stringify(board, null, 2));
      return sendJson(res, 200, { ...board, isDefault: false });
    }

    if (req.method === 'DELETE') {
      // Restore the built-in board.
      if (fs.existsSync(BOARD_FILE)) fs.unlinkSync(BOARD_FILE);
      return sendJson(res, 200, loadBoard());
    }
    return sendJson(res, 405, { errors: ['Method not allowed.'] });
  }

  if (pathname === '/api/board/default' && req.method === 'GET') {
    return sendJson(res, 200, { ...readJson(DEFAULT_FILE), isDefault: true });
  }

  return sendJson(res, 404, { errors: ['Not found.'] });
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end();
  }
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/editor') pathname = '/editor.html';

  const filePath = pathname === '/default-board.json' ? DEFAULT_FILE : path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400);
    return res.end('Bad request');
  }
  try {
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { errors: ['Server error.'] });
  }
});

server.listen(PORT, () => {
  console.log(`Quiz board running at http://localhost:${PORT}`);
  console.log(`  Game:   http://localhost:${PORT}/`);
  console.log(`  Editor: http://localhost:${PORT}/editor.html`);
});

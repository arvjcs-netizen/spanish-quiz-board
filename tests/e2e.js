// End-to-end test: starts the server on a spare port with a temporary board file,
// drives the app in a real (headless) Edge/Chrome, checks behaviour and saves screenshots
// to tests/screenshots/. Run with `npm test`.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-core');

const PORT = 3123;
const BASE = `http://localhost:${PORT}`;
const SHOTS = path.join(__dirname, 'screenshots');
const BOARD_FILE = path.join(os.tmpdir(), `quizboard-test-${Date.now()}.json`);
// The tests use a fixed sample board, so publishing new questions never breaks them.
const SAMPLE_BOARD = path.join(__dirname, 'sample-board.json');

const BROWSERS = [
  process.env.BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

let passed = 0;
let failed = 0;
function check(cond, label) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}`);
  }
}

async function startServer() {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), BOARD_FILE, DEFAULT_BOARD_FILE: SAMPLE_BOARD },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Server did not start')), 10000);
    proc.stdout.on('data', (d) => {
      if (String(d).includes('running at')) {
        clearTimeout(t);
        resolve();
      }
    });
    proc.on('exit', (code) => reject(new Error(`Server exited with code ${code}`)));
  });
  return proc;
}

// A plain file server for docs/ under /spanish-quiz-board/, like GitHub Pages (no /api).
const STATIC_PORT = 3124;
function startStaticServer() {
  const http = require('http');
  const root = path.join(__dirname, '..', 'docs');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  const srv = http.createServer((req, res) => {
    const prefix = '/spanish-quiz-board/';
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (!url.startsWith(prefix)) { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end('<h1>404</h1>'); }
    const rel = url.slice(prefix.length) || 'index.html';
    // The real repo has a locked key once publishing is set up; the tests start without one.
    if (rel === 'publish-key.json') { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end('<h1>404</h1>'); }
    const file = rel === 'default-board.json' ? SAMPLE_BOARD : path.join(root, rel);
    if ((file !== SAMPLE_BOARD && !file.startsWith(root)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      return res.end('<h1>404</h1>');
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => srv.listen(STATIC_PORT, () => resolve(srv)));
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const executablePath = BROWSERS.find((p) => fs.existsSync(p));
  if (!executablePath) throw new Error('No Edge/Chrome found. Set BROWSER_PATH.');

  const server = await startServer();
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-first-run'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1366, height: 820 });
  // Lets the tests fast-forward the 1-minute answer timer instead of waiting.
  await page.evaluateOnNewDocument(() => {
    const realNow = Date.now.bind(Date);
    let offset = 0;
    Date.now = () => realNow() + offset;
    window.__advanceTime = (ms) => { offset += ms; };
  });
  // A pretend GitHub API inside the page, so publishing can be tested without touching GitHub.
  await page.evaluateOnNewDocument(() => {
    const realFetch = window.fetch.bind(window);
    const gh = { files: { 'docs/default-board.json': { sha: 'sha-board-1' } }, puts: [], token: 'test-token-123' };
    window.__gh = gh;
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    window.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (!u.startsWith('https://api.github.com/')) return realFetch(url, opts);
      if ((opts.headers || {}).Authorization !== `Bearer ${gh.token}`) return reply(401, { message: 'Bad credentials' });
      const m = new URL(u).pathname.match(/^\/repos\/([^/]+\/[^/]+)(?:\/contents\/(.+))?$/);
      if (!m) return reply(404, { message: 'Not Found' });
      if (!m[2]) return reply(200, { full_name: m[1], default_branch: 'main' });
      const path = decodeURIComponent(m[2]);
      if ((opts.method || 'GET') === 'GET') return gh.files[path] ? reply(200, { sha: gh.files[path].sha }) : reply(404, { message: 'Not Found' });
      const body = JSON.parse(opts.body);
      if (gh.files[path] && body.sha !== gh.files[path].sha) return reply(409, { message: 'sha mismatch' });
      gh.puts.push({ repo: m[1], path, ...body });
      gh.files[path] = { sha: `sha-${gh.puts.length}` };
      return reply(200, { content: { sha: gh.files[path].sha }, commit: { html_url: `https://github.com/${m[1]}/commit/c${gh.puts.length}` } });
    };
  });
  page.on('dialog', (d) => d.accept()); // auto-confirm "are you sure?" prompts
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  let n = 0;
  const shot = async (name) => {
    n++;
    const file = path.join(SHOTS, `${String(n).padStart(2, '0')}-${name}.png`);
    await page.screenshot({ path: file });
    console.log(`    📷 ${path.relative(process.cwd(), file)}`);
  };
  const text = (sel) => page.$eval(sel, (el) => el.textContent.trim());
  const score = async (i) => text(`#score-${i}`);
  const click = async (sel) => {
    await page.click(sel);
    await new Promise((r) => setTimeout(r, 120));
  };
  const fill = async (sel, value) => {
    await page.$eval(sel, (el) => { el.value = ''; });
    if (value) await page.type(sel, value);
    else await page.$eval(sel, (el) => el.dispatchEvent(new Event('input', { bubbles: true })));
  };
  const ruleRows = () => page.$$('#rule-list .rule-row');
  const openTile = async (c, r) => {
    await click(`.tile[data-c="${c}"][data-r="${r}"]`);
    await page.waitForSelector('#question-view:not(.hidden)');
    await new Promise((r2) => setTimeout(r2, 300)); // let the zoom animation finish
  };

  try {
    // ---------- 1. Setup ----------
    console.log('\nSetup screen');
    await page.goto(BASE, { waitUntil: 'networkidle0' });
    await page.waitForSelector('#setup:not(.hidden)');
    check((await text('#board-title')) === '¡Español! Quiz Board', 'built-in board title loads');
    check((await text('#board-info')).includes('5 categories × 5 questions'), 'shows 5×5 built-in board info');
    await shot('setup-screen');
    await click('#rules-btn');
    check(await page.$eval('#rules-view', (el) => !el.classList.contains('hidden')), 'rules can be opened from the name screen');
    await click('#rules-close');

    await click('#start-btn');
    check((await text('#setup-error')).includes('both players'), 'requires both player names');
    await shot('setup-validation');

    await page.type('#p1-name', 'Ana');
    await page.type('#p2-name', 'Ben');
    await click('#start-btn');
    await page.waitForSelector('#game:not(.hidden)');

    // ---------- 2. Board ----------
    console.log('\nBoard');
    const tiles = await page.$$('.tile');
    check(tiles.length === 25, '25 tiles on the board');
    const firstColumn = await page.$$eval('.tile[data-c="0"]', (els) => els.map((e) => e.textContent));
    check(firstColumn.join(',') === '100,200,300,400,500', 'column points go 100–500');
    const names = await page.$$eval('.player .name', (els) => els.map((e) => e.textContent));
    check(names.join(',') === 'Ana,Ben', 'player names on the scoreboard');
    check((await score(0)) === '0' && (await score(1)) === '0', 'scores start at 0');
    await shot('board-start');

    // ---------- Rules pop-up (Spanish) ----------
    console.log('\nRules pop-up');
    const rulesOpen = () => page.$eval('#rules-view', (el) => !el.classList.contains('hidden'));
    const actions = await page.$$eval('.topbar .actions > *', (els) => els.map((e) => e.textContent.trim()));
    check(actions.join(',') === 'Reglas,New game,Edit questions & rules', 'Reglas button sits next to New game and Edit questions & rules');
    check(!(await rulesOpen()), 'rules hidden at first');
    await click('#rules-btn');
    check(await rulesOpen(), 'Reglas opens the rules');
    check((await text('#rules-title')) === 'Reglas del juego', 'rules title is in Spanish');
    check((await page.$$('#rules-view .rules li')).length === 9, 'all 9 rules listed');
    check((await text('#rules-view')).includes('Respuesta incorrecta'), 'rules text is in Spanish');
    await shot('rules-open');
    await click('#rules-close');
    check(!(await rulesOpen()), 'Cerrar closes the rules');
    await click('#rules-btn');
    await page.keyboard.press('Escape');
    await new Promise((r) => setTimeout(r, 100));
    check(!(await rulesOpen()), 'Escape closes the rules');
    await click('#rules-btn');
    await page.mouse.click(10, 400); // the dark area outside the card
    await new Promise((r) => setTimeout(r, 100));
    check(!(await rulesOpen()), 'clicking outside closes the rules');
    check(!(await page.$eval('#game', (el) => el.classList.contains('hidden'))) && (await score(0)) === '0', 'game unchanged after viewing rules');

    // ---------- 3. Question: correct ----------
    console.log('\nQuestion flow — correct answer');
    await openTile(0, 0);
    check((await text('#question-text')).includes('perro'), 'question text shown');
    check(await page.$eval('#answer-box', (el) => el.classList.contains('hidden')), 'answer hidden at first');
    await shot('question-open');

    await click('#reveal-btn');
    check(!(await page.$eval('#answer-box', (el) => el.classList.contains('hidden'))), 'answer revealed after click');
    check((await text('#answer-text')) === 'Dog', 'correct answer text');
    await shot('answer-revealed');

    await click('#judge button[data-player="0"][data-verdict="correct"]');
    check((await text('#result-text')).includes('Ana got it right! +100'), 'result message for correct');
    check((await score(0)) === '100', 'Ana +100');
    await shot('marked-correct');

    await click('#back-btn');
    check(await page.$eval('#question-view', (el) => el.classList.contains('hidden')), 'back to board');
    check(await page.$eval('.tile[data-c="0"][data-r="0"]', (el) => el.disabled), 'used tile disabled');
    check((await text('#progress')) === '24 of 25 questions left', 'progress updated');
    await shot('board-after-first');

    // ---------- 4. Question: one wrong, other steals ----------
    console.log('\nQuestion flow — wrong then right');
    await openTile(2, 2);
    await click('#reveal-btn');
    await click('#judge button[data-player="0"][data-verdict="incorrect"]');
    check((await score(0)) === '−200', 'Ana 100 − 300 = −200');
    check(await page.$eval('#judge button[data-player="0"][data-verdict="correct"]', (el) => el.disabled), 'Ana cannot answer twice');
    check(!(await page.$eval('#stage-judge', (el) => el.classList.contains('hidden'))), 'Ben can still answer');
    await shot('one-incorrect');
    await click('#judge button[data-player="1"][data-verdict="correct"]');
    check((await score(1)) === '300', 'Ben +300');
    await shot('steal-correct');
    await click('#back-btn');

    // ---------- 5. Both wrong ----------
    console.log('\nQuestion flow — both wrong');
    await openTile(4, 4);
    await click('#reveal-btn');
    await click('#judge button[data-player="0"][data-verdict="incorrect"]');
    await click('#judge button[data-player="1"][data-verdict="incorrect"]');
    check((await text('#result-text')).includes('Nobody got it right'), 'both-wrong message');
    check((await score(0)) === '−700' && (await score(1)) === '−200', 'both lose 500');
    await click('#back-btn');

    // ---------- 6. Nobody / cancel ----------
    console.log('\nNobody answers / close without answering');
    await openTile(1, 0);
    await click('#cancel-btn');
    check(!(await page.$eval('.tile[data-c="1"][data-r="0"]', (el) => el.disabled)), 'closing without answering keeps tile available');
    await openTile(1, 0);
    await click('#reveal-btn');
    await click('#nobody-btn');
    check((await text('#result-text')).includes('No points change'), 'nobody answered: no change');
    check((await score(0)) === '−700' && (await score(1)) === '−200', 'scores unchanged');
    await click('#back-btn');

    // ---------- 7. Manual adjust + persistence ----------
    console.log('\nManual adjust and reload');
    await click('.player[data-player="1"] .adjust button:last-child');
    check((await score(1)) === '−100', 'manual +100 adjustment');
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('#game:not(.hidden)');
    check((await score(0)) === '−700' && (await score(1)) === '−100', 'scores survive a page reload');
    check((await text('#progress')) === '21 of 25 questions left', 'used tiles survive a page reload');
    await shot('board-after-reload');

    // ---------- 7b. Edit the rules (mid-game) ----------
    console.log('\nEdit the rules');
    await click('#edit-link');
    await page.waitForFunction(() => document.getElementById('cat-0') && document.getElementById('cat-0').value === 'Vocabulario');
    check(!(await page.$eval('#rules-panel', (el) => el.open)), 'rules section starts folded');
    await click('#rules-panel summary');
    check(await page.$eval('#rules-panel', (el) => el.open), 'clicking opens the rules section');
    check((await ruleRows()).length === 9, 'editor shows the 9 built-in rules');
    check((await page.$eval('#rules-title-input', (el) => el.value)) === 'Reglas del juego', 'rules title loaded');
    check((await page.$eval('#rule-label-0', (el) => el.value)) === 'Los jugadores', 'rule heading loaded');

    await fill('#rules-title-input', 'Reglas de la clase');
    await fill('#rule-text-0', 'Juegan dos equipos.');
    await click('#rule-list .rule-row:nth-child(9) .remove');
    check((await ruleRows()).length === 8, 'delete a rule');
    await click('#rule-list .rule-row:nth-child(2) .up');
    check((await page.$eval('#rule-label-0', (el) => el.value)) === 'El tablero', 'move a rule up');
    check((await page.$eval('#rule-text-1', (el) => el.value)) === 'Juegan dos equipos.', 'moved rules keep their text');
    check(await page.$eval('#rule-list .rule-row:nth-child(1) .up', (el) => el.disabled), 'first rule cannot move up');
    await click('#add-rule-btn');
    check((await ruleRows()).length === 9, 'add a rule');
    await page.type('#rule-label-8', 'Premio');
    await page.type('#rule-text-8', 'El ganador elige la música.');

    await click('#add-rule-btn');
    await page.type('#rule-label-9', 'Sin texto');
    await click('#save-btn');
    check((await text('#status')).includes('highlighted'), 'rule with a heading but no text is refused');
    check(await page.$eval('#rule-text-9', (el) => el.classList.contains('invalid')), 'the incomplete rule is highlighted');
    await click('#rule-list .rule-row:nth-child(10) .remove');
    await click('#add-rule-btn'); // left completely empty: should just be dropped on save
    await fill('#rules-tip-input', '');
    await shot('editor-rules');

    await click('#save-btn');
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('Saved'));
    check((await text('#status')).includes('9 rules'), 'rules saved (empty row dropped)');
    check((await ruleRows()).length === 9, 'editor shows the rules as saved');
    const savedRules = JSON.parse(fs.readFileSync(BOARD_FILE, 'utf8')).rules;
    check(savedRules.title === 'Reglas de la clase' && savedRules.items.length === 9 && savedRules.tip === '', 'rules written to disk');

    await click('#back-link');
    await page.waitForSelector('#game:not(.hidden)');
    check((await score(0)) === '−700' && (await score(1)) === '−100' && (await text('#progress')) === '21 of 25 questions left',
      'editing only the rules keeps the game in progress');
    await click('#rules-btn');
    check((await text('#rules-title')) === 'Reglas de la clase', 'game shows the new rules title');
    const shown = await page.$$eval('#rules-list li', (els) => els.map((e) => e.textContent));
    check(shown.length === 9, 'game shows 9 rules');
    check(shown[0].startsWith('El tablero:') && shown[1] === 'Los jugadores: Juegan dos equipos.', 'game shows edited and reordered rules');
    check(shown[8] === 'Premio: El ganador elige la música.', 'game shows the added rule');
    check(await page.$eval('#rules-tip', (el) => el.classList.contains('hidden')), 'empty tip is hidden');
    await shot('rules-edited');
    await click('#rules-close');

    // ---------- 8. Editor ----------
    console.log('\nEditor');
    await click('#edit-link');
    await page.waitForSelector('#cat-0');
    await page.waitForFunction(() => document.getElementById('cat-0').value === 'Vocabulario');
    check((await page.$$('.edit-col')).length === 5, 'editor shows 5 columns');
    check((await page.$$('#edit-grid textarea')).length === 25, 'editor shows 25 questions');
    await shot('editor-builtin');

    await page.select('#cols', '3');
    await page.select('#rows', '3');
    check((await page.$$('.edit-col')).length === 3, 'columns changed to 3');
    check((await page.$$('#edit-grid textarea')).length === 9, 'rows changed to 3 (9 questions)');

    await click('#clear-btn');
    await click('#save-btn');
    check((await text('#status')).includes('highlighted field'), 'saving empty board is refused');
    check((await page.$$('#edit-grid .invalid')).length === 21, 'all 21 empty fields highlighted');
    await shot('editor-validation');

    const setField = async (sel, value) => {
      await page.$eval(sel, (el) => { el.value = ''; });
      await page.type(sel, value);
    };
    await setField('#title', 'Math Night');
    const cats = ['Add', 'Multiply', 'Square'];
    for (let c = 0; c < 3; c++) {
      await setField(`#cat-${c}`, cats[c]);
      for (let r = 0; r < 3; r++) {
        const x = r + 2;
        const q = c === 0 ? `${x} + ${x}` : c === 1 ? `${x} × 3` : `${x} squared`;
        const a = String(c === 0 ? x + x : c === 1 ? x * 3 : x * x);
        await setField(`#q-${c}-${r}`, `What is ${q}?`);
        await setField(`#a-${c}-${r}`, a);
      }
    }
    await click('#save-btn');
    await page.waitForFunction(() => document.getElementById('status').textContent.includes('Saved'));
    check((await text('#status')).includes('3×3'), 'custom 3×3 board saved');
    const saved = JSON.parse(fs.readFileSync(BOARD_FILE, 'utf8'));
    check(saved.cols === 3 && saved.rows === 3 && saved.categories[2].questions[2].answer === '16', 'board written to disk correctly');
    await shot('editor-custom-saved');

    // Resizing keeps the text already typed into the visible cells.
    await page.select('#cols', '4');
    check((await page.$$('.edit-col')).length === 4, 'can grow to 4 columns');
    await page.select('#cols', '3');
    check((await page.$eval('#a-2-2', (el) => el.value)) === '16', 'resizing keeps typed answers');

    // ---------- 9. Play the custom board to the end ----------
    console.log('\nPlay custom 3×3 board to the end');
    await click('#back-link');
    await page.waitForSelector('#setup:not(.hidden)');
    check((await text('#board-title')) === 'Math Night', 'new title shown');
    check((await page.$eval('#p1-name', (el) => el.value)) === 'Ana', 'player names kept after board change');
    await click('#start-btn');
    await page.waitForSelector('#game:not(.hidden)');
    check((await page.$$('.tile')).length === 9, '9 tiles on the 3×3 board');
    const col = await page.$$eval('.tile[data-c="1"]', (els) => els.map((e) => e.textContent));
    check(col.join(',') === '100,200,300', '3-row column goes 100–300');
    check((await score(0)) === '0' && (await score(1)) === '0', 'scores reset for the new board');
    await shot('custom-board');

    await openTile(2, 2);
    check((await text('#question-text')) === 'What is 4 squared?', 'custom question shown');
    await click('#reveal-btn');
    check((await text('#answer-text')) === '16', 'custom answer shown');
    await shot('custom-question-answer');
    await click('#judge button[data-player="1"][data-verdict="correct"]');
    await click('#back-btn');

    for (let c = 0; c < 3; c++) {
      for (let r = 0; r < 3; r++) {
        if (c === 2 && r === 2) continue;
        await openTile(c, r);
        await click('#reveal-btn');
        await click(`#judge button[data-player="${(c + r) % 2}"][data-verdict="correct"]`);
        await click('#back-btn');
      }
    }
    await page.waitForSelector('#final-view:not(.hidden)');
    await new Promise((r) => setTimeout(r, 400)); // let the zoom animation finish
    // Ana: (0,0)100 (0,2)300 (1,1)200 (2,0)100 = 700; Ben: 300 + (0,1)200 (1,0)100 (1,2)300 (2,1)200 = 1100
    check((await score(0)) === '700' && (await score(1)) === '1100', 'final scores add up');
    check((await text('#final-title')) === 'Ben wins!', 'winner announced');
    await shot('game-over');

    await click('#rematch-btn');
    check((await score(0)) === '0' && (await page.$$('.tile:disabled')).length === 0, 'play again resets the board');

    // ---------- 9b. 1-minute answer timer ----------
    console.log('\nAnswer timer');
    const advance = async (sec) => {
      await page.evaluate((ms) => window.__advanceTime(ms), sec * 1000);
      await new Promise((r) => setTimeout(r, 450));
    };
    const secsLeft = async () => {
      const [m, sec] = (await text('#timer-text')).split(':').map(Number);
      return m * 60 + sec;
    };
    const isHidden = (sel) => page.$eval(sel, (el) => el.classList.contains('hidden'));
    await openTile(0, 0);
    check(!(await isHidden('#timer')), 'timer shows when a question opens');
    check((await secsLeft()) >= 59, 'timer starts at 1:00');
    await shot('timer-running');
    await advance(15);
    let left = await secsLeft();
    check(left >= 44 && left <= 45, `timer counts down (15 s later: ${left} s left)`);
    await click('#timer-pause');
    const pausedAt = await text('#timer-text');
    await advance(20);
    check((await text('#timer-text')) === pausedAt && (await text('#timer-pause')) === 'Resume', 'Pause stops the clock');
    await click('#timer-pause');
    await advance(5);
    left = await secsLeft();
    check(left >= 38 && left <= 40, `Resume continues where it stopped (${left} s left)`);
    check(!(await page.$eval('#timer', (el) => el.classList.contains('warning'))), 'no warning with lots of time left');
    await advance(32);
    check(await page.$eval('#timer', (el) => el.classList.contains('warning')), 'turns red in the last 10 seconds');
    await shot('timer-warning');
    await advance(10);
    check((await text('#timer-text')) === '0:00', 'timer stops at 0:00');
    check(!(await isHidden('#timer-up')) && (await text('#timer-up')) === '¡Se acabó el tiempo!', "shows ¡Se acabó el tiempo! when time is up");
    check(await isHidden('#timer-pause'), 'Pause button hidden after time is up');
    await shot('timer-up');
    await click('#reveal-btn');
    check(!(await isHidden('#answer-box')) && (await isHidden('#timer')), 'answer can still be shown after time is up');
    await click('#nobody-btn');
    await click('#back-btn');

    await openTile(0, 1);
    check((await secsLeft()) >= 59, 'timer restarts at 1:00 for the next question');
    await advance(10);
    await click('#reveal-btn');
    await advance(70);
    check(await isHidden('#timer-up'), 'showing the answer stops the timer');
    await click('#nobody-btn');
    await click('#back-btn');

    await openTile(0, 2);
    await advance(30);
    await click('#cancel-btn');
    await advance(40);
    await openTile(0, 2);
    left = await secsLeft();
    check(left >= 59 && (await isHidden('#timer-up')), 'closing a question stops the timer; reopening starts fresh');
    await click('#cancel-btn');

    // ---------- 9c. Hand raised: 5 seconds to respond ----------
    console.log('\nHand raised');
    await openTile(0, 2);
    check(await isHidden('#hand'), 'no hand countdown until someone raises their hand');
    check(!(await isHidden('#hand-btn')), 'Hand raised button shows with the question');
    await advance(10);
    await click('#hand-btn');
    await new Promise((r) => setTimeout(r, 250));
    check(!(await isHidden('#hand')) && (await text('#hand-count')) === '5', 'Hand raised starts a 5-second countdown');
    check((await text('#hand-msg')) === '¡Responde ya!', 'tells the player to answer');
    const minuteAtHand = await secsLeft();
    check(await page.$eval('#timer-pause', (el) => el.disabled), 'Pause is disabled during the 5 seconds');
    await shot('hand-raised');
    await advance(3);
    check((await text('#hand-count')) === '2', `counts down (3 s later: ${await text('#hand-count')})`);
    check((await secsLeft()) === minuteAtHand, 'the 1-minute clock waits while the player responds');
    await advance(3);
    check((await text('#hand-count')) === '0' && (await text('#hand-msg')) === '¡Se acabaron los 5 segundos!', 'shows when the 5 seconds are up');
    check(await page.$eval('#hand', (el) => el.classList.contains('expired')), 'countdown turns red when it runs out');
    await shot('hand-up');
    await advance(5);
    left = await secsLeft();
    check(left < minuteAtHand && left >= minuteAtHand - 6, `the 1-minute clock carries on afterwards (${minuteAtHand} → ${left} s)`);
    await click('#hand-btn');
    await new Promise((r) => setTimeout(r, 250));
    check((await text('#hand-count')) === '5' && !(await page.$eval('#hand', (el) => el.classList.contains('expired'))),
      'the other player can raise their hand for a fresh 5 seconds');
    await click('#reveal-btn');
    check(await isHidden('#hand'), 'showing the answer hides the hand countdown');
    await click('#nobody-btn');
    await click('#back-btn');

    await openTile(1, 0);
    await click('#timer-pause');
    await click('#hand-btn');
    await advance(6);
    check((await text('#timer-pause')) === 'Resume', 'if the minute was paused, it stays paused after the 5 seconds');
    await click('#timer-pause');
    await advance(60);
    check(await page.$eval('#hand-btn', (el) => el.disabled), 'Hand raised is disabled once the minute is up');
    await click('#cancel-btn');
    await openTile(1, 0);
    check(await isHidden('#hand') && !(await page.$eval('#hand-btn', (el) => el.disabled)), 'next question starts with no hand countdown');
    await click('#cancel-btn');

    // ---------- 10. Restore built-in ----------
    console.log('\nRestore built-in questions');
    await page.goto(`${BASE}/editor.html`, { waitUntil: 'networkidle0' });
    await click('#restore-btn');
    await page.waitForFunction(() => document.getElementById('cat-0').value === 'Vocabulario');
    check(!fs.existsSync(BOARD_FILE), 'saved board removed');
    check((await page.$$('.edit-col')).length === 5, 'back to 5×5');
    check((await page.$eval('#rules-title-input', (el) => el.value)) === 'Reglas del juego' && (await ruleRows()).length === 9,
      'built-in rules restored too');

    // ---------- 11. API validation ----------
    console.log('\nAPI validation');
    const bad = await page.evaluate(async () => {
      const res = await fetch('/api/board', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: 6, cols: 2, categories: [] }) });
      return { status: res.status, body: await res.json() };
    });
    const msgs = bad.status === 400 ? bad.body.errors.join(' ') : '';
    check(msgs.includes('Rows must be') && msgs.includes('Columns must be'), 'server rejects out-of-range grid sizes');
    const ruleErr = await page.evaluate(async () => {
      const b = await (await fetch('/api/board')).json();
      b.rules = { title: 'x', items: [{ label: 'a', text: '' }] };
      const res = await fetch('/api/board', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
      return { status: res.status, body: await res.json() };
    });
    check(ruleErr.status === 400 && ruleErr.body.errors.some((e) => e.includes('Rule 1')), 'server rejects a rule with no text');
    const trav = await page.evaluate(async () => (await fetch('/..%2fserver.js')).status);
    check(trav === 403 || trav === 404, 'cannot read files outside public/');

    // ---------- 12. Static hosting (GitHub Pages): no API, served from a sub-path ----------
    console.log('\nStatic hosting (GitHub Pages mode)');
    const staticServer = await startStaticServer();
    try {
      const S = `http://localhost:${STATIC_PORT}/spanish-quiz-board/`;
      await page.goto(S, { waitUntil: 'networkidle0' });
      await page.evaluate(() => localStorage.clear());
      await page.goto(S, { waitUntil: 'networkidle0' });
      await page.waitForSelector('#setup:not(.hidden)');
      check((await text('#board-title')) === '¡Español! Quiz Board', 'static: built-in board loads without the server');
      await page.type('#p1-name', 'Cy');
      await page.type('#p2-name', 'Di');
      await click('#start-btn');
      await page.waitForSelector('#game:not(.hidden)');
      check((await page.$$('.tile')).length === 25, 'static: 25 tiles');
      await openTile(3, 1);
      await click('#reveal-btn');
      await click('#judge button[data-player="1"][data-verdict="correct"]');
      check((await score(1)) === '200', 'static: scoring works');
      await click('#back-btn');
      await shot('static-board');

      await click('#edit-link');
      await page.waitForFunction(() => document.getElementById('cat-0') && document.getElementById('cat-0').value === 'Vocabulario');
      check((await text('#status')).includes('this browser only'), 'static: editor explains questions are saved in the browser');
      await page.select('#cols', '3');
      await page.select('#rows', '3');
      await page.$eval('#title', (el) => { el.value = ''; });
      await page.type('#title', 'Pages Test');
      await click('#rules-panel summary');
      await fill('#rules-title-input', 'Reglas en GitHub');
      await click('#save-btn');
      await page.waitForFunction(() => document.getElementById('status').textContent.includes('Saved'));
      check((await text('#status')).includes('saved in this browser'), 'static: custom board saved');
      await shot('static-editor-saved');
      await click('#back-link');
      await page.waitForSelector('#setup:not(.hidden)');
      check((await text('#board-title')) === 'Pages Test', 'static: custom board used by the game');
      check((await text('#rules-title')) === 'Reglas en GitHub', 'static: edited rules used by the game');
      await click('#start-btn');
      await page.waitForSelector('#game:not(.hidden)');
      check((await page.$$('.tile')).length === 9, 'static: 3×3 board');

      await page.goto(`${S}editor.html`, { waitUntil: 'networkidle0' });
      await click('#restore-btn');
      await page.waitForFunction(() => document.getElementById('title').value === '¡Español! Quiz Board');
      check((await page.$$('.edit-col')).length === 5, 'static: restore built-in works');

      // A board saved before rules existed still gets the built-in rules.
      await page.evaluate(async () => {
        const b = await (await fetch('default-board.json')).json();
        delete b.rules;
        b.title = 'Old Save';
        localStorage.setItem('quizboard.customBoard', JSON.stringify(b));
      });
      await page.goto(S, { waitUntil: 'networkidle0' });
      check((await text('#board-title')) === 'Old Save' && (await page.$$('#rules-list li')).length === 9,
        'static: old saved board without rules shows the built-in rules');

      // ---------- 13. Publish to GitHub (against the pretend GitHub) ----------
      console.log('\nPublish to GitHub');
      await page.goto(`${S}editor.html`, { waitUntil: 'networkidle0' });
      await page.waitForFunction(() => document.getElementById('publish-status').textContent.length > 0);
      check((await text('#publish-status')).includes('not set up'), 'publishing starts out not set up');
      check(await page.$eval('#publish-btn', (el) => el.disabled), 'Publish button disabled until set up');
      await click('#gh-setup summary');
      await fill('#gh-repo', 'test-owner/quiz');
      await fill('#gh-token', 'test-token-123');
      await fill('#gh-password', 'short');
      await fill('#gh-password2', 'short');
      await click('#gh-setup-btn');
      check((await text('#gh-setup-status')).includes('at least 10'), 'setup refuses a short password');
      const PASSWORD = 'correct horse 42';
      await fill('#gh-password', PASSWORD);
      await fill('#gh-password2', 'something else');
      await click('#gh-setup-btn');
      check((await text('#gh-setup-status')).includes("don't match"), "setup refuses passwords that don't match");
      await fill('#gh-password2', PASSWORD);
      await click('#gh-setup-btn');
      await page.waitForFunction(() => /set up!|error|not/i.test(document.getElementById('gh-setup-status').textContent) && !document.getElementById('gh-setup-btn').disabled);
      check((await text('#gh-setup-status')).includes('Publishing is set up'), 'setup succeeds');
      let gh = await page.evaluate(() => window.__gh);
      const keyPut = gh.puts[0];
      check(gh.puts.length === 1 && keyPut.path === 'docs/publish-key.json' && keyPut.repo === 'test-owner/quiz', 'locked key saved to the repository');
      const keyText = Buffer.from(keyPut.content, 'base64').toString('utf8');
      check(!keyText.includes('test-token-123'), 'the token is not stored in plain text');
      const keyFile = JSON.parse(keyText);
      const { subtle } = require('crypto').webcrypto;
      const unlock = async (password) => {
        const base = await subtle.importKey('raw', Buffer.from(password), 'PBKDF2', false, ['deriveKey']);
        const key = await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(keyFile.salt, 'base64'), iterations: keyFile.iterations },
          base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
        return Buffer.from(await subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(keyFile.iv, 'base64') }, key, Buffer.from(keyFile.lockedToken, 'base64'))).toString();
      };
      check((await unlock(PASSWORD)) === 'test-token-123', 'the right password unlocks the token');
      check(await unlock('wrong password!').then(() => false, () => true), 'a wrong password cannot unlock the token');
      check((await page.$eval('#gh-token', (el) => el.value)) === '' && !(await page.$eval('#publish-btn', (el) => el.disabled)),
        'token field cleared and Publish enabled after setup');

      await fill('#title', 'Publicado');
      await fill('#publish-password', 'not the password');
      await click('#publish-btn');
      await page.waitForFunction(() => !document.getElementById('publish-btn').disabled);
      check((await text('#publish-status')) === 'Wrong password.', 'wrong password is refused');
      gh = await page.evaluate(() => window.__gh);
      check(gh.puts.length === 1, 'nothing published with a wrong password');

      await fill('#publish-password', PASSWORD);
      await click('#publish-btn');
      await page.waitForFunction(() => !document.getElementById('publish-btn').disabled);
      check((await text('#publish-status')).includes('Published to GitHub'), 'publishing with the right password succeeds');
      check((await page.$eval('#publish-status a', (el) => el.href)) === 'https://github.com/test-owner/quiz/commit/c2', 'link to the change on GitHub');
      gh = await page.evaluate(() => window.__gh);
      const boardPut = gh.puts[1];
      const published = JSON.parse(Buffer.from(boardPut.content, 'base64').toString('utf8'));
      check(boardPut.path === 'docs/default-board.json' && boardPut.sha === 'sha-board-1' && boardPut.branch === 'main', 'questions written to docs/default-board.json');
      check(published.title === 'Publicado' && published.categories.length === 5 && published.rules.items.length === 9
        && published.categories[0].questions[0].answer === 'Dog' && published.updatedAt === undefined, 'published file has the questions and rules');
      check((await page.$eval('#publish-password', (el) => el.value)) === '', 'password field cleared after publishing');
      check((await page.evaluate(() => JSON.parse(localStorage.getItem('quizboard.customBoard')).title)) === 'Publicado', 'publishing also saves in the browser');
      await page.$eval('#publish-panel', (el) => el.scrollIntoView());
      await shot('publish-done');

      await page.evaluate(() => { window.__gh.token = 'revoked'; });
      await fill('#publish-password', PASSWORD);
      await click('#publish-btn');
      await page.waitForFunction(() => !document.getElementById('publish-btn').disabled);
      check((await text('#publish-status')).includes('did not accept the token'), 'explains an expired or deleted token');

      await click('#rules-panel summary');
      await fill('#rule-text-0', '');
      await fill('#rule-label-0', 'Solo título');
      await fill('#publish-password', PASSWORD);
      await click('#publish-btn');
      check((await text('#publish-status')).includes('highlighted'), 'incomplete questions/rules are not published');
    } finally {
      staticServer.close();
    }

    check(pageErrors.length === 0, `no JavaScript errors in the page${pageErrors.length ? ': ' + pageErrors.join('; ') : ''}`);
  } finally {
    await browser.close();
    server.kill();
    if (fs.existsSync(BOARD_FILE)) fs.unlinkSync(BOARD_FILE);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

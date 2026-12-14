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
    env: { ...process.env, PORT: String(PORT), BOARD_FILE },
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
    const file = path.join(root, url.slice(prefix.length) || 'index.html');
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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

// Game page logic: player setup, board, question flow and scoring.
(() => {
  const STORAGE_KEY = 'quizboard.game';
  const $ = (id) => document.getElementById(id);

  let board = null;   // { title, rows, cols, categories: [{ name, questions: [{question, answer}] }] }
  let game = null;    // { boardStamp, players: [{name, score}], used: ['c-r', ...] }
  let current = null; // the open question: { c, r, points, judged: [null|'correct'|'incorrect', ...] }

  // ---------- helpers ----------
  const pointsFor = (r) => (r + 1) * 100;
  const keyFor = (c, r) => `${c}-${r}`;
  // Identifies the questions (not the title or rules), so editing only the rules
  // doesn't wipe out a game in progress.
  function boardStamp(b) {
    const text = JSON.stringify([b.rows, b.cols, b.categories]);
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return `q${h.toString(36)}`;
  }
  const fmt = (n) => (n < 0 ? `−${Math.abs(n)}` : String(n));
  const totalTiles = () => board.rows * board.cols;

  function show(el, visible) {
    el.classList.toggle('hidden', !visible);
  }

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(game));
  }

  function loadSaved() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved && Array.isArray(saved.players) && saved.players.length === 2 && Array.isArray(saved.used)) {
        return saved;
      }
    } catch { /* ignore broken saves */ }
    return null;
  }

  // ---------- setup ----------
  function showSetup(prefill) {
    show($('game'), false);
    show($('final-view'), false);
    show($('new-game-btn'), false);
    show($('setup'), true);
    $('board-info').textContent =
      `${board.cols} categories × ${board.rows} questions (${board.categories.map((c) => c.name).join(', ')})`;
    if (prefill) {
      $('p1-name').value = prefill[0] || '';
      $('p2-name').value = prefill[1] || '';
    }
    $('p1-name').focus();
  }

  $('setup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const names = [$('p1-name').value.trim(), $('p2-name').value.trim()];
    $('p1-name').classList.toggle('invalid', !names[0]);
    $('p2-name').classList.toggle('invalid', !names[1]);
    if (!names[0] || !names[1]) {
      $('setup-error').textContent = 'Please enter a name for both players.';
      return;
    }
    if (names[0].toLowerCase() === names[1].toLowerCase()) {
      $('setup-error').textContent = 'The two players need different names.';
      $('p2-name').classList.add('invalid');
      return;
    }
    $('setup-error').textContent = '';
    startGame(names);
  });

  function startGame(names) {
    game = {
      boardStamp: boardStamp(board),
      players: names.map((name) => ({ name, score: 0 })),
      used: [],
    };
    save();
    showGame();
  }

  // ---------- board ----------
  function showGame() {
    show($('setup'), false);
    show($('final-view'), false);
    show($('game'), true);
    show($('new-game-btn'), true);
    renderScores();
    renderBoard();
  }

  function renderScores() {
    const wrap = $('scoreboard');
    wrap.textContent = '';
    const top = Math.max(...game.players.map((p) => p.score));
    game.players.forEach((p, i) => {
      const card = document.createElement('div');
      card.className = 'player' + (p.score === top && p.score > 0 ? ' leader' : '');
      card.dataset.player = i;

      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = p.name;

      const score = document.createElement('div');
      score.className = 'score' + (p.score < 0 ? ' negative' : '');
      score.id = `score-${i}`;
      score.textContent = fmt(p.score);

      // Small manual correction buttons, in case a mistake is made.
      const adjust = document.createElement('div');
      adjust.className = 'adjust';
      [-100, 100].forEach((delta) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn-small';
        b.textContent = delta > 0 ? '+100' : '−100';
        b.title = `Adjust ${p.name}'s score by ${delta}`;
        b.addEventListener('click', () => {
          p.score += delta;
          save();
          renderScores();
        });
        adjust.appendChild(b);
      });

      card.append(name, score, adjust);
      wrap.appendChild(card);
    });
  }

  function renderBoard() {
    const grid = $('board');
    grid.textContent = '';
    grid.style.gridTemplateColumns = `repeat(${board.cols}, minmax(0, 1fr))`;

    board.categories.forEach((cat) => {
      const head = document.createElement('div');
      head.className = 'cat';
      head.setAttribute('role', 'columnheader');
      head.textContent = cat.name;
      grid.appendChild(head);
    });

    for (let r = 0; r < board.rows; r++) {
      for (let c = 0; c < board.cols; c++) {
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'tile';
        tile.dataset.c = c;
        tile.dataset.r = r;
        const used = game.used.includes(keyFor(c, r));
        tile.disabled = used;
        tile.textContent = pointsFor(r);
        tile.setAttribute('aria-label', `${board.categories[c].name} for ${pointsFor(r)}${used ? ' (done)' : ''}`);
        tile.addEventListener('click', () => openQuestion(c, r));
        grid.appendChild(tile);
      }
    }
    const left = totalTiles() - game.used.length;
    $('progress').textContent = `${left} of ${totalTiles()} questions left`;
  }

  // ---------- answer timer ----------
  const ANSWER_SECONDS = 60;
  const timer = { endsAt: 0, left: ANSWER_SECONDS, id: null, paused: false };
  let audio = null;

  const fmtTime = (sec) => {
    const s = Math.max(0, Math.ceil(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  function timeLeft() {
    return timer.paused ? timer.left : Math.max(0, (timer.endsAt - Date.now()) / 1000);
  }

  function drawTimer() {
    const left = timeLeft();
    $('timer-text').textContent = fmtTime(left);
    $('timer-fill').style.width = `${(left / ANSWER_SECONDS) * 100}%`;
    $('timer').classList.toggle('warning', left <= 10);
    return left;
  }

  function startTimer() {
    stopTimer();
    timer.paused = false;
    timer.endsAt = Date.now() + ANSWER_SECONDS * 1000;
    $('timer').classList.remove('expired', 'paused');
    $('timer-pause').textContent = 'Pause';
    show($('timer-pause'), true);
    show($('timer-up'), false);
    show($('timer'), true);
    hideHand();
    $('hand-btn').disabled = false;
    drawTimer();
    timer.id = setInterval(() => {
      if (!timer.paused && drawTimer() <= 0) timeUp();
    }, 200);
  }

  function stopTimer() {
    clearInterval(timer.id);
    timer.id = null;
  }

  function timeUp() {
    stopTimer();
    $('timer').classList.add('expired');
    show($('timer-pause'), false);
    show($('timer-up'), true);
    $('hand-btn').disabled = true; // the minute is over: no more answers
    beep();
  }

  function setPaused(paused) {
    if (!timer.id || timer.paused === paused) return;
    if (paused) {
      timer.left = timeLeft();
      timer.paused = true;
    } else {
      timer.endsAt = Date.now() + timer.left * 1000;
      timer.paused = false;
    }
    $('timer-pause').textContent = timer.paused ? 'Resume' : 'Pause';
    $('timer').classList.toggle('paused', timer.paused);
    drawTimer();
  }

  $('timer-pause').addEventListener('click', () => {
    if (!timer.id || hand.id) return;
    setPaused(!timer.paused);
  });

  // ---------- hand raised: 5 seconds to respond ----------
  // The 1-minute clock waits while the player responds, then carries on
  // (so the other player can still raise their hand if the answer was wrong).
  const HAND_SECONDS = 5;
  const hand = { id: null, endsAt: 0, resume: false };

  function drawHand() {
    const left = Math.max(0, (hand.endsAt - Date.now()) / 1000);
    $('hand-count').textContent = Math.ceil(left);
    $('hand-fill').style.width = `${(left / HAND_SECONDS) * 100}%`;
    return left;
  }

  function raiseHand() {
    if (!timer.id) return; // time is up
    if (!hand.id) hand.resume = !timer.paused; // remember whether the minute was running
    stopHand();
    setPaused(true);
    $('timer-pause').disabled = true;
    hand.endsAt = Date.now() + HAND_SECONDS * 1000;
    $('hand').classList.remove('expired');
    $('hand-msg').textContent = '¡Responde ya!';
    show($('hand'), true);
    drawHand();
    hand.id = setInterval(() => {
      if (drawHand() <= 0) handUp();
    }, 100);
  }

  function handUp() {
    stopHand();
    $('hand').classList.add('expired');
    $('hand-msg').textContent = '¡Se acabaron los 5 segundos!';
    beep();
    if (hand.resume) setPaused(false);
  }

  function stopHand() {
    clearInterval(hand.id);
    hand.id = null;
    $('timer-pause').disabled = false;
  }

  function hideHand() {
    stopHand();
    show($('hand'), false);
  }

  $('hand-btn').addEventListener('click', raiseHand);

  // Browsers only allow sound after a click, so the audio is unlocked when a tile is clicked.
  function unlockAudio() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
    } catch { audio = null; }
  }

  function beep() {
    if (!audio) return;
    try {
      const t = audio.currentTime;
      [0, 0.25, 0.5].forEach((delay, i) => {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.frequency.value = i === 2 ? 523 : 784;
        osc.connect(gain);
        gain.connect(audio.destination);
        gain.gain.setValueAtTime(0.0001, t + delay);
        gain.gain.exponentialRampToValueAtTime(0.3, t + delay + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + (i === 2 ? 0.45 : 0.2));
        osc.start(t + delay);
        osc.stop(t + delay + 0.5);
      });
    } catch { /* sound is optional */ }
  }

  // ---------- question flow ----------
  function setStage(stage) {
    show($('stage-question'), stage === 'question');
    show($('stage-judge'), stage === 'judge');
    show($('stage-done'), stage === 'done');
    show($('answer-box'), stage !== 'question');
  }

  function openQuestion(c, r) {
    if (game.used.includes(keyFor(c, r))) return;
    const q = board.categories[c].questions[r];
    current = { c, r, points: pointsFor(r), judged: game.players.map(() => null) };
    $('q-category').textContent = board.categories[c].name;
    $('q-points').textContent = current.points;
    $('question-text').textContent = q.question;
    $('answer-text').textContent = q.answer;
    setStage('question');
    show($('question-view'), true);
    unlockAudio();
    startTimer();
    $('hand-btn').focus();
  }

  $('reveal-btn').addEventListener('click', () => {
    stopTimer();
    hideHand();
    show($('timer'), false);
    renderJudge();
    setStage('judge');
  });

  $('cancel-btn').addEventListener('click', () => {
    stopTimer();
    hideHand();
    current = null;
    show($('question-view'), false);
  });

  function renderJudge() {
    const wrap = $('judge');
    wrap.textContent = '';
    game.players.forEach((p, i) => {
      const box = document.createElement('div');
      box.className = 'judge-player';

      const who = document.createElement('div');
      who.className = 'who';
      who.textContent = p.name;

      const row = document.createElement('div');
      row.className = 'row';
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'btn-good';
      ok.dataset.player = i;
      ok.dataset.verdict = 'correct';
      ok.textContent = '✓ Correct';
      const no = document.createElement('button');
      no.type = 'button';
      no.className = 'btn-bad';
      no.dataset.player = i;
      no.dataset.verdict = 'incorrect';
      no.textContent = '✗ Incorrect';
      ok.addEventListener('click', () => judge(i, true));
      no.addEventListener('click', () => judge(i, false));
      row.append(ok, no);

      const verdict = document.createElement('div');
      verdict.className = 'verdict';
      verdict.id = `verdict-${i}`;

      const done = current.judged[i] !== null;
      ok.disabled = done;
      no.disabled = done;
      if (current.judged[i] === 'incorrect') {
        verdict.classList.add('bad');
        verdict.textContent = `Incorrect: ${fmt(-current.points)}`;
      }

      box.append(who, row, verdict);
      wrap.appendChild(box);
    });
  }

  function judge(i, correct) {
    if (!current || current.judged[i] !== null) return;
    const p = game.players[i];
    current.judged[i] = correct ? 'correct' : 'incorrect';
    p.score += correct ? current.points : -current.points;
    save();
    renderScores();

    if (correct) {
      finishQuestion(`${p.name} got it right! +${current.points}`);
    } else if (current.judged.every((v) => v !== null)) {
      finishQuestion(`Nobody got it right. Both players lose ${current.points}.`);
    } else {
      renderJudge(); // the other player can still try
    }
  }

  $('nobody-btn').addEventListener('click', () => {
    if (!current) return;
    const wrong = current.judged.some((v) => v === 'incorrect');
    finishQuestion(wrong ? 'Nobody else got it right.' : 'Nobody answered. No points change.');
  });

  function finishQuestion(message) {
    game.used.push(keyFor(current.c, current.r));
    save();
    $('result-text').textContent = message;
    setStage('done');
    $('back-btn').focus();
  }

  $('back-btn').addEventListener('click', () => {
    current = null;
    show($('question-view'), false);
    renderBoard();
    renderScores();
    if (game.used.length >= totalTiles()) showFinal();
  });

  // ---------- game over ----------
  function showFinal() {
    const [a, b] = game.players;
    let title;
    if (a.score === b.score) title = "It's a tie!";
    else title = `${(a.score > b.score ? a : b).name} wins!`;
    $('final-title').textContent = title;
    const standings = $('standings');
    standings.textContent = '';
    [...game.players].sort((x, y) => y.score - x.score).forEach((p) => {
      const line = document.createElement('div');
      line.textContent = `${p.name}: ${fmt(p.score)}`;
      standings.appendChild(line);
    });
    show($('final-view'), true);
  }

  $('rematch-btn').addEventListener('click', () => {
    startGame(game.players.map((p) => p.name));
  });

  $('new-players-btn').addEventListener('click', () => {
    showSetup(['', '']);
  });

  $('new-game-btn').addEventListener('click', () => {
    if (!confirm('Start a new game? Current scores will be lost.')) return;
    showSetup(game.players.map((p) => p.name));
  });

  // ---------- rules pop-up ----------
  function renderRules(rules) {
    $('rules-title').textContent = rules.title || 'Reglas del juego';
    const list = $('rules-list');
    list.textContent = '';
    rules.items.forEach((item) => {
      const li = document.createElement('li');
      if (item.label) {
        const strong = document.createElement('strong');
        strong.textContent = `${item.label}:`;
        li.append(strong, ' ');
      }
      li.append(item.text);
      list.appendChild(li);
    });
    $('rules-tip').textContent = rules.tip || '';
    show($('rules-tip'), Boolean(rules.tip));
  }

  function setRulesOpen(open) {
    show($('rules-view'), open);
    (open ? $('rules-close') : $('rules-btn')).focus();
  }
  $('rules-btn').addEventListener('click', () => setRulesOpen(true));
  $('rules-close').addEventListener('click', () => setRulesOpen(false));
  $('rules-view').addEventListener('click', (e) => {
    if (e.target === $('rules-view')) setRulesOpen(false); // click outside the card
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('rules-view').classList.contains('hidden')) setRulesOpen(false);
  });

  // ---------- start ----------
  async function init() {
    try {
      board = await BoardStore.getBoard();
    } catch (err) {
      $('board-info').textContent = `Could not load the questions (${err.message}). Is the server running?`;
      show($('setup'), true);
      return;
    }
    document.title = board.title;
    $('board-title').textContent = board.title;
    renderRules(board.rules);

    const saved = loadSaved();
    if (saved && saved.boardStamp === boardStamp(board)) {
      game = saved;
      showGame();
      if (game.used.length >= totalTiles()) showFinal();
    } else {
      // No game yet, or the questions were edited since: start fresh but keep the names.
      showSetup(saved ? saved.players.map((p) => p.name) : null);
    }
  }

  init();
})();

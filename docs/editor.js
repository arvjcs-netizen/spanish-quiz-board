// Editor page logic: choose the grid size and write every category, question and answer.
(() => {
  const MAX = 5;
  const $ = (id) => document.getElementById(id);

  // A full 5×5 buffer is kept so shrinking the grid and growing it again doesn't lose text.
  const draft = {
    title: '',
    rows: 5,
    cols: 5,
    names: Array(MAX).fill(''),
    cells: Array.from({ length: MAX }, () => Array.from({ length: MAX }, () => ({ question: '', answer: '' }))),
  };
  let dirty = false;

  function setStatus(kind, message, list) {
    const el = $('status');
    el.className = 'status' + (kind ? ` ${kind}` : '');
    el.textContent = message;
    if (list && list.length) {
      const ul = document.createElement('ul');
      list.forEach((item) => {
        const li = document.createElement('li');
        li.textContent = item;
        ul.appendChild(li);
      });
      el.appendChild(ul);
    }
  }

  function loadIntoDraft(board) {
    draft.title = board.title || '';
    draft.rows = board.rows;
    draft.cols = board.cols;
    for (let c = 0; c < MAX; c++) {
      const cat = board.categories[c];
      draft.names[c] = cat ? cat.name : '';
      for (let r = 0; r < MAX; r++) {
        const q = cat && cat.questions[r];
        draft.cells[c][r] = { question: q ? q.question : '', answer: q ? q.answer : '' };
      }
    }
    dirty = false;
    render();
  }

  function markDirty() {
    dirty = true;
  }

  function render() {
    $('title').value = draft.title;
    $('cols').value = String(draft.cols);
    $('rows').value = String(draft.rows);

    const grid = $('edit-grid');
    grid.textContent = '';
    grid.style.gridTemplateColumns = `repeat(${draft.cols}, minmax(200px, 1fr))`;

    for (let c = 0; c < draft.cols; c++) {
      const col = document.createElement('div');
      col.className = 'edit-col';

      const head = document.createElement('div');
      head.className = 'col-head';
      const lbl = document.createElement('label');
      lbl.htmlFor = `cat-${c}`;
      lbl.textContent = `Category ${c + 1}`;
      const name = document.createElement('input');
      name.id = `cat-${c}`;
      name.maxLength = 60;
      name.placeholder = 'Category name';
      name.value = draft.names[c];
      name.addEventListener('input', () => {
        draft.names[c] = name.value;
        name.classList.remove('invalid');
        markDirty();
      });
      head.append(lbl, name);
      col.appendChild(head);

      for (let r = 0; r < draft.rows; r++) {
        const cell = document.createElement('div');
        cell.className = 'edit-cell';

        const pts = document.createElement('div');
        pts.className = 'pts';
        pts.textContent = `${(r + 1) * 100} points`;

        const qLabel = document.createElement('label');
        qLabel.htmlFor = `q-${c}-${r}`;
        qLabel.textContent = 'Question';
        const q = document.createElement('textarea');
        q.id = `q-${c}-${r}`;
        q.maxLength = 500;
        q.placeholder = 'Type the question…';
        q.value = draft.cells[c][r].question;
        q.addEventListener('input', () => {
          draft.cells[c][r].question = q.value;
          q.classList.remove('invalid');
          markDirty();
        });

        const aLabel = document.createElement('label');
        aLabel.htmlFor = `a-${c}-${r}`;
        aLabel.textContent = 'Correct answer';
        const a = document.createElement('input');
        a.id = `a-${c}-${r}`;
        a.maxLength = 300;
        a.placeholder = 'Type the answer…';
        a.value = draft.cells[c][r].answer;
        a.addEventListener('input', () => {
          draft.cells[c][r].answer = a.value;
          a.classList.remove('invalid');
          markDirty();
        });

        cell.append(pts, qLabel, q, aLabel, a);
        col.appendChild(cell);
      }
      grid.appendChild(col);
    }
  }

  function buildBoard() {
    return {
      title: draft.title.trim(),
      rows: draft.rows,
      cols: draft.cols,
      categories: draft.names.slice(0, draft.cols).map((name, c) => ({
        name: name.trim(),
        questions: draft.cells[c].slice(0, draft.rows).map((cell) => ({
          question: cell.question.trim(),
          answer: cell.answer.trim(),
        })),
      })),
    };
  }

  // Highlights empty fields; returns how many are missing.
  function highlightMissing() {
    let missing = 0;
    let first = null;
    const flag = (el, bad) => {
      el.classList.toggle('invalid', bad);
      if (bad) {
        missing++;
        if (!first) first = el;
      }
    };
    for (let c = 0; c < draft.cols; c++) {
      flag($(`cat-${c}`), !draft.names[c].trim());
      for (let r = 0; r < draft.rows; r++) {
        flag($(`q-${c}-${r}`), !draft.cells[c][r].question.trim());
        flag($(`a-${c}-${r}`), !draft.cells[c][r].answer.trim());
      }
    }
    if (first) first.focus();
    return missing;
  }

  $('title').addEventListener('input', (e) => {
    draft.title = e.target.value;
    markDirty();
  });
  $('cols').addEventListener('change', (e) => {
    draft.cols = Number(e.target.value);
    markDirty();
    render();
  });
  $('rows').addEventListener('change', (e) => {
    draft.rows = Number(e.target.value);
    markDirty();
    render();
  });

  $('save-btn').addEventListener('click', async () => {
    const missing = highlightMissing();
    if (missing) {
      setStatus('err', `Please fill in the ${missing} highlighted field${missing === 1 ? '' : 's'} before saving.`);
      return;
    }
    setStatus('', 'Saving…');
    try {
      const data = await BoardStore.saveBoard(buildBoard());
      dirty = false;
      const where = BoardStore.isStatic() ? ' (saved in this browser)' : '';
      setStatus('ok', `Saved${where}! Your ${data.cols}×${data.rows} board is ready. Go back to the game to play it (a new game will start).`);
    } catch (err) {
      if (err.errors) setStatus('err', 'The questions could not be saved:', err.errors);
      else setStatus('err', `Could not save: ${err.message}`);
    }
  });

  $('restore-btn').addEventListener('click', async () => {
    if (!confirm('Replace your questions with the built-in Spanish set? Your saved questions will be deleted.')) return;
    try {
      loadIntoDraft(await BoardStore.resetBoard());
      setStatus('ok', 'Built-in questions restored.');
    } catch (err) {
      setStatus('err', `Could not restore: ${err.message}`);
    }
  });

  $('clear-btn').addEventListener('click', () => {
    if (!confirm('Clear every category, question and answer? (Nothing is saved until you press Save.)')) return;
    draft.names.fill('');
    draft.cells.forEach((col) => col.forEach((cell) => { cell.question = ''; cell.answer = ''; }));
    markDirty();
    render();
    setStatus('', 'All fields cleared. Fill them in and press Save.');
  });

  window.addEventListener('beforeunload', (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  (async () => {
    try {
      const board = await BoardStore.getBoard();
      loadIntoDraft(board);
      const note = BoardStore.isStatic() ? ' Questions you save are kept in this browser only.' : '';
      setStatus('', (board.isDefault ? 'Showing the built-in questions. Edit anything and press Save.' : 'Showing your saved questions.') + note);
    } catch (err) {
      setStatus('err', `Could not load the questions: ${err.message}`);
    }
  })();
})();

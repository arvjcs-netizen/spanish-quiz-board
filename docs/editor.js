// Editor page logic: choose the grid size, write every category, question and answer,
// and edit the rules shown by the game's "Reglas" button.
(() => {
  const MAX = 5;
  const MAX_RULES = 15;
  const $ = (id) => document.getElementById(id);

  // A full 5×5 buffer is kept so shrinking the grid and growing it again doesn't lose text.
  const draft = {
    title: '',
    rows: 5,
    cols: 5,
    names: Array(MAX).fill(''),
    cells: Array.from({ length: MAX }, () => Array.from({ length: MAX }, () => ({ question: '', answer: '' }))),
    rules: { title: '', items: [], tip: '' },
  };
  let dirty = false;

  function setStatus(kind, message, list) {
    statusIn('status', kind, message, list);
  }

  function statusIn(id, kind, message, list) {
    const el = $(id);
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
    setDraftRules(board.rules);
    dirty = false;
    render();
  }

  function setDraftRules(rules) {
    const r = rules || { items: [] };
    draft.rules = {
      title: r.title || '',
      items: (r.items || []).map((item) => ({ label: item.label || '', text: item.text || '' })),
      tip: r.tip || '',
    };
    renderRules();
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

  // ---------- rules ----------
  function renderRules() {
    $('rules-title-input').value = draft.rules.title;
    $('rules-tip-input').value = draft.rules.tip;
    const list = $('rule-list');
    list.textContent = '';
    const items = draft.rules.items;

    items.forEach((item, i) => {
      const row = document.createElement('li');
      row.className = 'rule-row';

      const num = document.createElement('span');
      num.className = 'rule-num';
      num.textContent = `${i + 1}.`;

      const label = document.createElement('input');
      label.id = `rule-label-${i}`;
      label.maxLength = 80;
      label.placeholder = 'Heading (optional)';
      label.setAttribute('aria-label', `Rule ${i + 1} heading`);
      label.value = item.label;
      label.addEventListener('input', () => {
        item.label = label.value;
        markDirty();
      });

      const text = document.createElement('textarea');
      text.id = `rule-text-${i}`;
      text.maxLength = 400;
      text.rows = 2;
      text.placeholder = 'Rule text';
      text.setAttribute('aria-label', `Rule ${i + 1} text`);
      text.value = item.text;
      text.addEventListener('input', () => {
        item.text = text.value;
        text.classList.remove('invalid');
        markDirty();
      });

      const btns = document.createElement('div');
      btns.className = 'rule-btns';
      const addBtn = (symbol, title, cls, disabled, action) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = symbol;
        b.title = title;
        b.setAttribute('aria-label', `${title} (rule ${i + 1})`);
        if (cls) b.className = cls;
        b.disabled = disabled;
        b.addEventListener('click', () => {
          action();
          markDirty();
          renderRules();
        });
        btns.appendChild(b);
      };
      addBtn('↑', 'Move up', 'up', i === 0, () => items.splice(i - 1, 0, items.splice(i, 1)[0]));
      addBtn('↓', 'Move down', 'down', i === items.length - 1, () => items.splice(i + 1, 0, items.splice(i, 1)[0]));
      addBtn('✕', 'Delete', 'remove', items.length <= 1, () => items.splice(i, 1));

      row.append(num, label, text, btns);
      list.appendChild(row);
    });
    $('add-rule-btn').disabled = items.length >= MAX_RULES;
  }

  $('rules-title-input').addEventListener('input', (e) => {
    draft.rules.title = e.target.value;
    markDirty();
  });
  $('rules-tip-input').addEventListener('input', (e) => {
    draft.rules.tip = e.target.value;
    markDirty();
  });
  $('add-rule-btn').addEventListener('click', () => {
    if (draft.rules.items.length >= MAX_RULES) return;
    draft.rules.items.push({ label: '', text: '' });
    markDirty();
    renderRules();
    $(`rule-label-${draft.rules.items.length - 1}`).focus();
  });
  $('restore-rules-btn').addEventListener('click', async () => {
    if (!confirm('Replace the rules with the built-in Spanish rules? (Nothing is saved until you press Save.)')) return;
    try {
      setDraftRules(await BoardStore.getDefaultRules());
      markDirty();
      setStatus('', 'Built-in rules restored. Press Save all changes to keep them.');
    } catch (err) {
      setStatus('err', `Could not load the built-in rules: ${err.message}`);
    }
  });

  function buildRules() {
    return {
      title: draft.rules.title.trim(),
      // Rows left completely empty are simply dropped.
      items: draft.rules.items
        .map((item) => ({ label: item.label.trim(), text: item.text.trim() }))
        .filter((item) => item.label || item.text),
      tip: draft.rules.tip.trim(),
    };
  }

  function buildBoard() {
    return {
      rules: buildRules(),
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
    // A rule with a heading but no text is incomplete.
    let ruleMissing = false;
    draft.rules.items.forEach((item, i) => {
      const bad = Boolean(item.label.trim()) && !item.text.trim();
      if (bad) ruleMissing = true;
      flag($(`rule-text-${i}`), bad);
    });
    if (ruleMissing) $('rules-panel').open = true;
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

  // Returns an error message if something must be filled in first, otherwise null.
  function checkDraft() {
    const missing = highlightMissing();
    if (missing) return `Please fill in the ${missing} highlighted field${missing === 1 ? '' : 's'} first.`;
    if (!buildRules().items.length) {
      $('rules-panel').open = true;
      return 'Please write at least one rule first.';
    }
    return null;
  }

  // Saves the draft (to the server, or to this browser on GitHub Pages).
  async function saveDraft() {
    const data = await BoardStore.saveBoard(buildBoard());
    dirty = false;
    setDraftRules(data.rules); // show the rules as saved (empty rows removed)
    return data;
  }

  $('save-btn').addEventListener('click', async () => {
    const problem = checkDraft();
    if (problem) {
      setStatus('err', problem.replace('first.', 'before saving.'));
      return;
    }
    setStatus('', 'Saving…');
    try {
      const data = await saveDraft();
      const where = BoardStore.isStatic() ? ' (saved in this browser)' : '';
      const share = BoardStore.isStatic() ? ' To show them to everyone, use Publish to GitHub below.' : '';
      setStatus('ok', `Saved${where}! Your ${data.cols}×${data.rows} board and ${data.rules.items.length} rules are ready. Changing questions starts a new game; changing only the title or rules does not.${share}`);
    } catch (err) {
      if (err.errors) setStatus('err', 'Your changes could not be saved:', err.errors);
      else setStatus('err', `Could not save: ${err.message}`);
    }
  });

  // ---------- publish to GitHub ----------
  async function refreshPublishState() {
    const key = await GitHubPublish.loadKey();
    $('publish-btn').disabled = !key;
    $('publish-password').disabled = !key;
    if (key) {
      $('gh-repo').value = $('gh-repo').value || key.repo;
      statusIn('publish-status', '', `Publishes to github.com/${key.repo}.`);
    } else {
      statusIn('publish-status', '', 'Publishing is not set up yet. Open “Set up publishing” below (needs a GitHub token, one time only).');
    }
    return key;
  }

  $('publish-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = $('publish-password').value;
    if (!password) {
      statusIn('publish-status', 'err', 'Type the publishing password first.');
      $('publish-password').focus();
      return;
    }
    const problem = checkDraft();
    if (problem) {
      statusIn('publish-status', 'err', problem);
      return;
    }
    $('publish-btn').disabled = true;
    try {
      statusIn('publish-status', '', 'Saving…');
      await saveDraft();
      statusIn('publish-status', '', 'Checking the password and publishing to GitHub…');
      const result = await GitHubPublish.publishBoard(password, buildBoard());
      $('publish-password').value = '';
      statusIn('publish-status', 'ok', 'Published to GitHub! Everyone will see these questions and rules on the website in about a minute. ');
      if (result.commitUrl) {
        const link = document.createElement('a');
        link.href = result.commitUrl;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = 'See the change on GitHub';
        $('publish-status').appendChild(link);
      }
    } catch (err) {
      statusIn('publish-status', 'err', err.errors ? 'Your changes could not be saved:' : err.message, err.errors);
      if (err.message === 'Wrong password.') $('publish-password').select();
    } finally {
      $('publish-btn').disabled = false;
    }
  });

  $('gh-setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const repo = $('gh-repo').value.trim();
    const token = $('gh-token').value.trim();
    const password = $('gh-password').value;
    const fail = (msg, field) => {
      statusIn('gh-setup-status', 'err', msg);
      if (field) $(field).focus();
    };
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return fail('Type the repository as owner/name, e.g. your-name/spanish-quiz-board.', 'gh-repo');
    if (!token) return fail('Paste the GitHub token.', 'gh-token');
    if (password.length < 10) return fail('The password must be at least 10 characters long.', 'gh-password');
    if (password !== $('gh-password2').value) return fail("The two passwords don't match.", 'gh-password2');

    $('gh-setup-btn').disabled = true;
    statusIn('gh-setup-status', '', 'Locking the token and saving it to GitHub…');
    try {
      await GitHubPublish.setUp({ repo, token, password });
      ['gh-token', 'gh-password', 'gh-password2'].forEach((id) => { $(id).value = ''; });
      statusIn('gh-setup-status', 'ok', 'Publishing is set up! From now on, type the password above and press Publish to GitHub.');
      await refreshPublishState();
      statusIn('publish-status', 'ok', 'Publishing is set up! Type the password and press Publish to GitHub.');
      $('gh-setup').open = false;
      $('publish-password').focus();
    } catch (err) {
      statusIn('gh-setup-status', 'err', err.message);
    } finally {
      $('gh-setup-btn').disabled = false;
    }
  });

  $('restore-btn').addEventListener('click', async () => {
    if (!confirm('Replace your questions and rules with the built-in Spanish set? Your saved questions and rules will be deleted.')) return;
    try {
      loadIntoDraft(await BoardStore.resetBoard());
      setStatus('ok', 'Built-in questions and rules restored.');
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
      const note = BoardStore.isStatic() ? ' Questions and rules you save are kept in this browser only.' : '';
      setStatus('', (board.isDefault ? 'Showing the built-in questions. Edit anything and press Save.' : 'Showing your saved questions.') + note);
    } catch (err) {
      setStatus('err', `Could not load the questions: ${err.message}`);
    }
    $('gh-repo').value = GitHubPublish.guessRepo();
    await refreshPublishState();
  })();
})();

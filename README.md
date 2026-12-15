# ¡Español! Quiz Board

A two-player quiz board game (Jeopardy-style) that runs on your own computer with Node.js.

## Run it

```
npm start
```

Then open **http://localhost:3000** in your browser. (No install is needed to play; the app uses only Node's built-in modules. To use another port: `$env:PORT=8080; npm start` in PowerShell.)

## How to play

1. Type the names of the two players and press **Start game**.
2. Click any tile on the board to open that question.
   - A **1-minute timer** starts right away. It turns red in the last 10 seconds, and when it reaches 0:00 it beeps and shows **¡Se acabó el tiempo!** Use **Pause / Resume** if you need to stop the clock. Showing the answer or closing the question stops the timer.
   - When a player raises their hand, click **✋ Hand raised**. They get **5 seconds** to respond, shown as a big green countdown that beeps and shows **¡Se acabaron los 5 segundos!** when it runs out. The 1-minute clock waits during those 5 seconds, then carries on, so the other player can still raise their hand. Click it again for the next player. It can't be used once the minute is up.
3. Click **Show answer** to reveal the answer.
4. Click **✓ Correct** or **✗ Incorrect** under the player who answered:
   - Correct adds the tile's points; incorrect subtracts them.
   - After one player answers incorrectly, the other player can still answer.
   - **Nobody got it** closes the question with no further changes.
5. Click **Back to board**. That tile is now used up.
6. When every tile is used, the winner is shown. Choose **Play again** or **New players**.

Other controls:
- **Reglas** (top bar) shows the rules of the game in Spanish. You can change them in the editor.
- The small **−100 / +100** buttons under each score let you fix a scoring mistake.
- **Close without answering** puts a question back if you opened the wrong tile.
- **New game** starts over.

The game is saved in the browser, so reloading the page won't lose the scores.

## Make your own questions and rules

Click **Edit questions & rules** (or go to http://localhost:3000/editor.html):

- Choose **3, 4 or 5 columns** (categories) and **3, 4 or 5 rows** (worth 100–300, 100–400 or 100–500 points).
- Fill in the game title, each category name, and every question and correct answer.
- Open the **Rules (Reglas)** section to change the rules shown by the Reglas button: the pop-up title, each rule's bold heading and text, and the tip at the bottom. Use **+ Add rule**, ↑ ↓ to reorder and ✕ to delete. **Restore built-in rules** brings back the Spanish rules.
- Press **Save all changes**. Empty fields are highlighted and must be filled in first.
- Changing the questions starts a new game; changing only the title or rules keeps the game in progress.
- **Restore built-in questions & rules** brings back the whole Spanish set.

Saved questions and rules are stored in `data/board.json`. The built-in set (questions and rules) is in `docs/default-board.json`.

## Publish to GitHub (so everyone sees your questions)

On the editor page, the **Publish to GitHub** section writes the questions and rules to `docs/default-board.json` in the repository. The website shows them to everyone about a minute later.

**One-time setup** (open *Set up publishing / change the password*):
1. Create a fine-grained token at https://github.com/settings/personal-access-tokens/new. Under *Repository access* choose *Only select repositories* and pick this repository. Under *Repository permissions* set *Contents* to *Read and write*.
2. Paste the token, choose a publishing password (at least 10 characters) and press **Lock the token and save it to GitHub**.

The token is encrypted with the password (AES-GCM, key from PBKDF2-SHA256) and saved as `docs/publish-key.json`. That file is public, so use a strong password you don't use anywhere else. The token can only change this one repository. To stop publishing, delete the token on GitHub. To change the password, run setup again.

**Publishing:** edit, then type the password and press **Publish to GitHub**. A wrong password publishes nothing.

Note: a browser that has its own saved questions keeps showing those. Press **Restore built-in questions & rules** in that browser to see the published set.

## GitHub Pages

The whole app is in the `docs/` folder, which GitHub Pages publishes as a static site. There is no Node server on Pages, so the game loads the built-in questions from `docs/default-board.json`, and questions and rules saved in the editor are kept **in that browser only** (localStorage). To change the built-in questions or rules everyone sees, edit `docs/default-board.json` and push.

## Tests

```
npm install
npm test
```

The test starts the app on port 3123 with a temporary question file (so your questions are never touched). It plays the game in a headless Edge/Chrome browser, checks scoring, the editor and the end of the game, and saves screenshots to `tests/screenshots/`.

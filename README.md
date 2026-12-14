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
3. Click **Show answer** to reveal the answer.
4. Click **✓ Correct** or **✗ Incorrect** under the player who answered:
   - Correct adds the tile's points; incorrect subtracts them.
   - After one player answers incorrectly, the other player can still answer.
   - **Nobody got it** closes the question with no further changes.
5. Click **Back to board**. That tile is now used up.
6. When every tile is used, the winner is shown. Choose **Play again** or **New players**.

Other controls:
- **Reglas** (top bar) shows the rules of the game in Spanish.
- The small **−100 / +100** buttons under each score let you fix a scoring mistake.
- **Close without answering** puts a question back if you opened the wrong tile.
- **New game** starts over.

The game is saved in the browser, so reloading the page won't lose the scores.

## Make your own questions

Click **Edit questions** (or go to http://localhost:3000/editor.html):

- Choose **3, 4 or 5 columns** (categories) and **3, 4 or 5 rows** (worth 100–300, 100–400 or 100–500 points).
- Fill in the game title, each category name, and every question and correct answer.
- Press **Save questions**. Empty fields are highlighted and must be filled in first.
- **Restore built-in questions** brings back the Spanish set.

Saved questions are stored in `data/board.json`. The built-in set is in `docs/default-board.json`.

## GitHub Pages

The whole app is in the `docs/` folder, which GitHub Pages publishes as a static site. There is no Node server on Pages, so the game loads the built-in questions from `docs/default-board.json`, and questions saved in the editor are kept **in that browser only** (localStorage). To change the built-in questions everyone sees, edit `docs/default-board.json` and push.

## Tests

```
npm install
npm test
```

The test starts the app on port 3123 with a temporary question file (so your questions are never touched). It plays the game in a headless Edge/Chrome browser, checks scoring, the editor and the end of the game, and saves screenshots to `tests/screenshots/`.

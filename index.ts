import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { createBunWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import {
  getAllCards,
  setCardTaken,
  resetAllCards,
  getLayout,
  setLayout,
} from "./src/db";
import { addClient, removeClient, broadcast } from "./src/ws";

const { upgradeWebSocket, websocket } = createBunWebSocket();

const app = new Hono();

// 絵札画像の配信（/cards/00.png など）
app.use("/cards/*", serveStatic({ root: "./" }));

// ============================================================
// WebSocket エンドポイント
// ============================================================
app.get(
  "/ws",
  upgradeWebSocket(() => ({
    onOpen(_evt: Event, ws: WSContext) {
      addClient(ws);
      ws.send(
        JSON.stringify({
          type: "state",
          cards: getAllCards(),
          layout: getLayout(),
        })
      );
    },
    onClose(_evt: Event, ws: WSContext) {
      removeClient(ws);
    },
    onMessage(evt: MessageEvent, _ws: WSContext) {
      console.log("ws message:", evt.data);
    },
  }))
);

// ============================================================
// REST API
// ============================================================

// 全カード取得
app.get("/api/cards", (c) => c.json(getAllCards()));

// 1枚の取得状態を変更: POST /api/cards/:id/taken  body: { taken: bool }
app.post("/api/cards/:id/taken", async (c) => {
  const id = Number(c.req.param("id"));
  const { taken } = await c.req.json<{ taken: boolean }>();
  setCardTaken(id, taken);
  const cards = getAllCards();
  // 残り札をシャッフルしてブロードキャスト（OBS表示用画面の順序をランダムにする）
  const remaining = cards.filter((card) => !card.taken);
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }
  const takenCards = cards.filter((card) => card.taken);
  broadcast({ type: "state", cards: [...remaining, ...takenCards], layout: getLayout() });
  return c.json({ ok: true, cards });
});

// 全カードをリセット
app.post("/api/cards/reset", (c) => {
  resetAllCards();
  const cards = getAllCards();
  broadcast({ type: "state", cards, layout: getLayout() });
  return c.json({ ok: true, cards });
});

// シャッフル（ランダム順をDBに保存せず、ブロードキャストだけで済ます）
app.post("/api/cards/shuffle", (c) => {
  const cards = getAllCards();
  // 残り札をシャッフルしてブロードキャスト
  const remaining = cards.filter((card) => !card.taken);
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }
  const taken = cards.filter((card) => card.taken);
  broadcast({ type: "state", cards: [...remaining, ...taken], layout: getLayout() });
  return c.json({ ok: true });
});

// レイアウト設定取得
app.get("/api/layout", (c) => c.json(getLayout()));

// レイアウト設定更新
app.post("/api/layout", async (c) => {
  const body = await c.req.json();
  const layout = setLayout(body);
  broadcast({ type: "state", cards: getAllCards(), layout });
  return c.json({ ok: true, layout });
});

// ============================================================
// HTML ページ
// ============================================================

// OBS表示用画面
app.get("/", (c) => c.html(obsDisplayHtml()));

// 配信者操作画面
app.get("/operator", (c) => c.html(operatorHtml()));

// ============================================================
// HTML テンプレート
// ============================================================

function obsDisplayHtml(): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>かるた 絵札表示</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; background: transparent; overflow: hidden; }
    #board { position: relative; }
    .card { position: absolute; overflow: hidden; }
    .card img { width: 100%; height: 100%; object-fit: contain; display: block; }
  </style>
</head>
<body>
  <div id="board"></div>
  <script>
    const board = document.getElementById('board');
    let currentCards = [];
    let currentLayout = {};

    function render(cards, layout) {
      currentCards = cards;
      currentLayout = layout;

      const cols = layout.columns;
      const rows = layout.rows;
      const px   = layout.padding;
      const mx   = layout.margin_x;
      const my   = layout.margin_y;
      const cw   = layout.canvas_width;
      const ch   = layout.canvas_height;

      const cellW = Math.floor((cw - mx * 2 - px * (cols - 1)) / cols);
      const cellH = Math.floor((ch - my * 2 - px * (rows - 1)) / rows);

      const scaleX = window.innerWidth  / cw;
      const scaleY = window.innerHeight / ch;
      const scale  = Math.min(scaleX, scaleY);
      board.style.width           = cw + 'px';
      board.style.height          = ch + 'px';
      board.style.transform       = 'scale(' + scale + ')';
      board.style.transformOrigin = 'top left';

      const remaining = cards.filter(c => !c.taken);
      const slots = Math.min(remaining.length, cols * rows);

      board.innerHTML = '';
      for (let i = 0; i < slots; i++) {
        const card = remaining[i];
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = mx + col * (cellW + px);
        const y = my + row * (cellH + px);

        const div = document.createElement('div');
        div.className = 'card';
        div.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + cellW + 'px;height:' + cellH + 'px;';

        const img = document.createElement('img');
        img.src = '/cards/' + card.filename;
        img.alt = card.kana;
        div.appendChild(img);
        board.appendChild(div);
      }
    }

    function connect() {
      const ws = new WebSocket('ws://' + location.host + '/ws');
      ws.onmessage = (evt) => {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'state') render(msg.cards, msg.layout);
      };
      ws.onclose = () => setTimeout(connect, 2000);
    }
    connect();
    window.addEventListener('resize', () => {
      if (currentLayout.canvas_width) render(currentCards, currentLayout);
    });
  </script>
</body>
</html>`;
}

function operatorHtml(): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>かるた 配信者操作画面</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: sans-serif; background: #1a1a2e; color: #eee; margin: 0; padding: 16px; }
    h1 { font-size: 1.2rem; margin-bottom: 12px; color: #a9d4ff; }
    h2 { font-size: 1rem; margin: 16px 0 8px; color: #c0c0c0; }

    #status-bar { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
    #remaining-count { font-size: 1.4rem; font-weight: bold; color: #ffde7d; }
    #ws-status { font-size: 0.75rem; color: #888; }

    button { padding: 8px 16px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.9rem; }
    #btn-shuffle { background: #4a90e2; color: #fff; }
    #btn-reset   { background: #e24a4a; color: #fff; }
    #btn-save-layout { background: #5cb85c; color: #fff; }

    #card-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
      gap: 8px;
      margin-bottom: 24px;
    }
    .card-cell {
      display: flex; flex-direction: column; align-items: center; gap: 4px;
      cursor: pointer; border: 2px solid transparent; border-radius: 8px;
      padding: 4px; transition: background 0.15s; user-select: none;
    }
    .card-cell:hover { background: rgba(255,255,255,0.08); }
    .card-cell img { width: 64px; height: 86px; object-fit: contain; border-radius: 4px; transition: opacity 0.2s; }
    .card-cell .kana { font-size: 0.75rem; color: #ccc; }
    .card-cell.taken img   { opacity: 0.2; filter: grayscale(1); }
    .card-cell.taken .kana { text-decoration: line-through; color: #666; }
    .card-cell.taken { border-color: #555; }
    .card-cell.on-obs { border-color: #4a90e2; }
    .card-cell.on-obs .kana { color: #4a90e2; }
    .obs-badge {
      font-size: 0.6rem; background: #4a90e2; color: #fff;
      border-radius: 3px; padding: 1px 4px; margin-top: 2px;
    }

    #layout-form {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: 8px;
      align-items: end;
    }
    .layout-field { display: flex; flex-direction: column; gap: 2px; }
    .layout-field label { font-size: 0.75rem; color: #aaa; }
    .layout-field input {
      padding: 6px 8px; border-radius: 4px; border: 1px solid #444;
      background: #2a2a3e; color: #eee; font-size: 0.9rem; width: 100%;
    }
  </style>
</head>
<body>
  <h1>かるた 配信者操作画面</h1>

  <div id="status-bar">
    <div>残り: <span id="remaining-count">--</span> 枚</div>
    <button id="btn-shuffle">シャッフル</button>
    <button id="btn-reset">全リセット</button>
    <span id="ws-status">接続中...</span>
  </div>

  <h2>札一覧（クリックで取得 / 戻す）</h2>
  <div id="card-grid"></div>

  <h2>レイアウト設定</h2>
  <div id="layout-form">
    <div class="layout-field"><label>列数</label><input id="lf-columns"       type="number" min="1" max="20"></div>
    <div class="layout-field"><label>行数</label><input id="lf-rows"          type="number" min="1" max="20"></div>
    <div class="layout-field"><label>余白(px)</label><input id="lf-padding"   type="number" min="0" max="100"></div>
    <div class="layout-field"><label>左右マージン</label><input id="lf-margin_x"     type="number" min="0" max="500"></div>
    <div class="layout-field"><label>上下マージン</label><input id="lf-margin_y"     type="number" min="0" max="500"></div>
    <div class="layout-field"><label>キャンバス幅</label><input id="lf-canvas_width"  type="number" min="640" max="7680"></div>
    <div class="layout-field"><label>キャンバス高さ</label><input id="lf-canvas_height" type="number" min="360" max="4320"></div>
    <button id="btn-save-layout">保存</button>
  </div>

  <script>
    const LAYOUT_KEYS = ['columns','rows','padding','margin_x','margin_y','canvas_width','canvas_height'];
    let allCards = [];

    function renderGrid(cards, layout) {
      allCards = cards;
      const remaining = cards.filter(c => !c.taken).length;
      document.getElementById('remaining-count').textContent = remaining;

      // レイアウトフォーム（手動編集中でなければ反映）
      LAYOUT_KEYS.forEach(k => {
        const el = document.getElementById('lf-' + k);
        if (el && !el.dataset.dirty) el.value = layout[k];
      });

      // OBSに表示されている札のIDセット（未取得の先頭 columns×rows 枚）
      const slots = layout.columns * layout.rows;
      const obsIds = new Set(
        cards.filter(c => !c.taken).slice(0, slots).map(c => c.id)
      );

      const grid = document.getElementById('card-grid');
      grid.innerHTML = '';
      cards.forEach(card => {
        const isOnObs = obsIds.has(card.id);
        const cell = document.createElement('div');
        cell.className = 'card-cell' + (card.taken ? ' taken' : '') + (isOnObs ? ' on-obs' : '');

        const img = document.createElement('img');
        img.src = '/cards/' + card.filename;
        img.alt = card.kana;

        const kana = document.createElement('div');
        kana.className = 'kana';
        kana.textContent = card.kana;

        cell.appendChild(img);
        cell.appendChild(kana);

        if (isOnObs) {
          const badge = document.createElement('div');
          badge.className = 'obs-badge';
          badge.textContent = 'OBS表示中';
          cell.appendChild(badge);
        }

        cell.addEventListener('click', () => toggleCard(card.id, card.taken));
        grid.appendChild(cell);
      });
    }

    async function toggleCard(id, currentTaken) {
      await fetch('/api/cards/' + id + '/taken', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taken: !currentTaken }),
      });
    }

    document.getElementById('btn-shuffle').addEventListener('click', () =>
      fetch('/api/cards/shuffle', { method: 'POST' })
    );

    document.getElementById('btn-reset').addEventListener('click', async () => {
      if (!confirm('全カードを未取得状態に戻しますか？')) return;
      await fetch('/api/cards/reset', { method: 'POST' });
    });

    document.getElementById('btn-save-layout').addEventListener('click', async () => {
      const body = {};
      LAYOUT_KEYS.forEach(k => { body[k] = Number(document.getElementById('lf-' + k).value); });
      await fetch('/api/layout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      LAYOUT_KEYS.forEach(k => { delete document.getElementById('lf-' + k).dataset.dirty; });
    });

    LAYOUT_KEYS.forEach(k => {
      document.getElementById('lf-' + k).addEventListener('input', function() { this.dataset.dirty = '1'; });
    });

    const wsStatus = document.getElementById('ws-status');
    function connect() {
      const ws = new WebSocket('ws://' + location.host + '/ws');
      ws.onopen  = () => { wsStatus.textContent = '接続済み'; wsStatus.style.color = '#5cb85c'; };
      ws.onclose = () => {
        wsStatus.textContent = '切断（再接続中...）';
        wsStatus.style.color = '#e24a4a';
        setTimeout(connect, 2000);
      };
      ws.onmessage = (evt) => {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'state') renderGrid(msg.cards, msg.layout);
      };
    }
    connect();
  </script>
</body>
</html>`;
}

// ============================================================
// サーバー起動
// ============================================================
const PORT = Number(process.env.PORT ?? 3000);

console.log(`かるたサーバー起動: http://localhost:${PORT}`);
console.log(`  OBS表示用画面:    http://localhost:${PORT}/`);
console.log(`  配信者操作画面:   http://localhost:${PORT}/operator`);

export default {
  port: PORT,
  // Bun は fetch(req, server) の第2引数に server インスタンスを渡す。
  // Hono の upgradeWebSocket が c.env.server を参照するためラップが必要。
  fetch(req: Request, server: unknown) {
    return app.fetch(req, { server });
  },
  websocket,
};

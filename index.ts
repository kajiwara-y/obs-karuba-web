import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { createBunWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import {
  getAllCards,
  setCardTaken,
  setCardFeaturing,
  clearFeaturing,
  resetAllCards,
  getLayout,
  setLayout,
  getFeatureEnabled,
  setFeatureEnabled,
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
          feature_enabled: getFeatureEnabled(),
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

// 1枚を除外: POST /api/cards/:id/exclude
// フィーチャーON時: featuring状態に移行してシャッフル待機
// フィーチャーOFF時: 即座に除外してシャッフル
app.post("/api/cards/:id/exclude", async (c) => {
  const id = Number(c.req.param("id"));
  const featureEnabled = getFeatureEnabled();

  if (featureEnabled) {
    // 他の featuring 中の札があれば操作を拒否
    const cards = getAllCards();
    const hasFeaturing = cards.some((card) => card.featuring);
    if (hasFeaturing) {
      return c.json({ ok: false, reason: "featuring_in_progress" }, 409);
    }
    // featuring 状態に移行
    setCardFeaturing(id);
    const updatedCards = getAllCards();
    broadcast({ type: "state", cards: updatedCards, layout: getLayout(), feature_enabled: featureEnabled });
    return c.json({ ok: true, cards: updatedCards });
  } else {
    // フィーチャーOFF: 即座に除外してシャッフル
    setCardTaken(id, true);
    const cards = getAllCards();
    const remaining = shuffled(cards.filter((card) => !card.taken));
    const takenCards = cards.filter((card) => card.taken);
    broadcast({ type: "state", cards: [...remaining, ...takenCards], layout: getLayout(), feature_enabled: featureEnabled });
    return c.json({ ok: true, cards });
  }
});

// featuring 中の札を除外してシャッフル: POST /api/cards/complete-featuring
app.post("/api/cards/complete-featuring", (c) => {
  const cards = getAllCards();
  const featuringCard = cards.find((card) => card.featuring);
  if (!featuringCard) {
    return c.json({ ok: false, reason: "no_featuring_card" }, 400);
  }
  setCardTaken(featuringCard.id, true); // featuring=0 もクリアされる
  const updatedCards = getAllCards();
  const remaining = shuffled(updatedCards.filter((card) => !card.taken));
  const takenCards = updatedCards.filter((card) => card.taken);
  const featureEnabled = getFeatureEnabled();
  broadcast({ type: "state", cards: [...remaining, ...takenCards], layout: getLayout(), feature_enabled: featureEnabled });
  return c.json({ ok: true, cards: updatedCards });
});

// 全カードをリセット
app.post("/api/cards/reset", (c) => {
  resetAllCards();
  const cards = getAllCards();
  const featureEnabled = getFeatureEnabled();
  broadcast({ type: "state", cards, layout: getLayout(), feature_enabled: featureEnabled });
  return c.json({ ok: true, cards });
});

// シャッフル（ランダム順をDBに保存せず、ブロードキャストだけで済ます）
app.post("/api/cards/shuffle", (c) => {
  const cards = getAllCards();
  const remaining = shuffled(cards.filter((card) => !card.taken));
  const taken = cards.filter((card) => card.taken);
  const featureEnabled = getFeatureEnabled();
  broadcast({ type: "state", cards: [...remaining, ...taken], layout: getLayout(), feature_enabled: featureEnabled });
  return c.json({ ok: true });
});

// フィーチャー設定取得
app.get("/api/settings/feature", (c) => c.json({ feature_enabled: getFeatureEnabled() }));

// フィーチャー設定更新: POST /api/settings/feature  body: { enabled: bool }
app.post("/api/settings/feature", async (c) => {
  const { enabled } = await c.req.json<{ enabled: boolean }>();
  setFeatureEnabled(enabled);
  const cards = getAllCards();
  const featureEnabled = getFeatureEnabled();
  broadcast({ type: "state", cards, layout: getLayout(), feature_enabled: featureEnabled });
  return c.json({ ok: true, feature_enabled: featureEnabled });
});

// ============================================================
// ユーティリティ
// ============================================================

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i]!;
    a[i] = a[j]!;
    a[j] = tmp;
  }
  return a;
}

// ============================================================
// レイアウト設定
// ============================================================

// レイアウト設定取得
app.get("/api/layout", (c) => c.json(getLayout()));

// レイアウト設定更新
app.post("/api/layout", async (c) => {
  const body = await c.req.json();
  const layout = setLayout(body);
  const featureEnabled = getFeatureEnabled();
  broadcast({ type: "state", cards: getAllCards(), layout, feature_enabled: featureEnabled });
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

    /* フィーチャー中: 1枚フルスクリーン */
    #feature-overlay {
      display: none;
      position: fixed; inset: 0;
      background: #000;
      align-items: center;
      justify-content: center;
      z-index: 100;
    }
    #feature-overlay.active { display: flex; }
    #feature-overlay img {
      max-width: 100%; max-height: 100%;
      object-fit: contain;
    }
  </style>
</head>
<body>
  <div id="board"></div>
  <div id="feature-overlay"><img id="feature-img" src="" alt=""></div>
  <script>
    const board = document.getElementById('board');
    const featureOverlay = document.getElementById('feature-overlay');
    const featureImg = document.getElementById('feature-img');
    let currentCards = [];
    let currentLayout = {};

    function render(cards, layout) {
      currentCards = cards;
      currentLayout = layout;

      const featuringCard = cards.find(c => c.featuring);

      // フィーチャー中はオーバーレイを表示してグリッドを隠す
      if (featuringCard) {
        featureImg.src = '/cards/' + featuringCard.filename;
        featureImg.alt = featuringCard.kana;
        featureOverlay.classList.add('active');
        return;
      }
      featureOverlay.classList.remove('active');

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
    #btn-shuffle         { background: #4a90e2; color: #fff; }
    #btn-shuffle:disabled { background: #2a4a6e; color: #888; cursor: not-allowed; }
    #btn-reset           { background: #e24a4a; color: #fff; }
    #btn-save-layout     { background: #5cb85c; color: #fff; }

    /* フィーチャー中バナー */
    #featuring-banner {
      display: none;
      background: #7b3f00; border: 2px solid #ffb347; border-radius: 8px;
      padding: 12px 16px; margin-bottom: 16px;
      align-items: center; gap: 12px; flex-wrap: wrap;
    }
    #featuring-banner.active { display: flex; }
    #featuring-banner .banner-text { font-size: 0.95rem; flex: 1; }
    #featuring-banner .featuring-kana { font-size: 1.4rem; font-weight: bold; color: #ffb347; }
    #btn-complete-featuring {
      background: #ffb347; color: #1a1a1a; font-weight: bold;
      padding: 10px 20px;
    }

    /* フィーチャー設定トグル */
    #feature-toggle-row {
      display: flex; align-items: center; gap: 10px; margin-bottom: 16px;
    }
    .toggle-label { font-size: 0.9rem; color: #ccc; }
    .toggle-switch {
      position: relative; display: inline-block; width: 44px; height: 24px;
    }
    .toggle-switch input { opacity: 0; width: 0; height: 0; }
    .toggle-slider {
      position: absolute; cursor: pointer; inset: 0;
      background: #444; border-radius: 24px; transition: background 0.2s;
    }
    .toggle-slider:before {
      content: ''; position: absolute;
      width: 18px; height: 18px; left: 3px; bottom: 3px;
      background: #fff; border-radius: 50%; transition: transform 0.2s;
    }
    .toggle-switch input:checked + .toggle-slider { background: #4a90e2; }
    .toggle-switch input:checked + .toggle-slider:before { transform: translateX(20px); }
    #feature-status-text { font-size: 0.8rem; color: #888; }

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
    .card-cell.taken { border-color: #555; cursor: default; }
    .card-cell.featuring { border-color: #ffb347; background: rgba(255,179,71,0.1); cursor: default; }
    .card-cell.featuring .kana { color: #ffb347; }
    .card-cell.on-obs { border-color: #4a90e2; }
    .card-cell.on-obs .kana { color: #4a90e2; }
    .obs-badge {
      font-size: 0.6rem; background: #4a90e2; color: #fff;
      border-radius: 3px; padding: 1px 4px; margin-top: 2px;
    }
    .featuring-badge {
      font-size: 0.6rem; background: #ffb347; color: #1a1a1a;
      border-radius: 3px; padding: 1px 4px; margin-top: 2px; font-weight: bold;
    }

    /* フィーチャー中は未取得札のクリックを無効化 */
    body.featuring-lock .card-cell:not(.taken):not(.featuring) {
      opacity: 0.5; cursor: not-allowed; pointer-events: none;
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

  <!-- フィーチャー中バナー -->
  <div id="featuring-banner">
    <div class="banner-text">
      フィーチャー中: <span class="featuring-kana" id="featuring-kana-text">--</span>
      &nbsp; OBSにフルスクリーン表示中。シャッフルしてグリッドに戻します。
    </div>
    <button id="btn-complete-featuring">シャッフルしてグリッドに戻す</button>
  </div>

  <div id="status-bar">
    <div>残り: <span id="remaining-count">--</span> 枚</div>
    <button id="btn-shuffle">シャッフル</button>
    <button id="btn-reset">全リセット</button>
    <span id="ws-status">接続中...</span>
  </div>

  <!-- フィーチャー設定トグル -->
  <div id="feature-toggle-row">
    <span class="toggle-label">フィーチャー演出</span>
    <label class="toggle-switch">
      <input type="checkbox" id="feature-toggle">
      <span class="toggle-slider"></span>
    </label>
    <span id="feature-status-text">OFF</span>
  </div>

  <h2>札一覧（クリックで除外）</h2>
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
    let featureEnabled = false;

    function renderGrid(cards, layout, featEnabled) {
      allCards = cards;
      featureEnabled = featEnabled;

      const remaining = cards.filter(c => !c.taken && !c.featuring).length;
      document.getElementById('remaining-count').textContent = remaining;

      // レイアウトフォーム（手動編集中でなければ反映）
      LAYOUT_KEYS.forEach(k => {
        const el = document.getElementById('lf-' + k);
        if (el && !el.dataset.dirty) el.value = layout[k];
      });

      // フィーチャー設定トグル更新
      const toggle = document.getElementById('feature-toggle');
      if (!toggle._userEditing) {
        toggle.checked = featEnabled;
        document.getElementById('feature-status-text').textContent = featEnabled ? 'ON' : 'OFF';
      }

      // フィーチャー中バナー
      const featuringCard = cards.find(c => c.featuring);
      const banner = document.getElementById('featuring-banner');
      const btnShuffle = document.getElementById('btn-shuffle');
      if (featuringCard) {
        document.getElementById('featuring-kana-text').textContent = featuringCard.kana;
        banner.classList.add('active');
        document.body.classList.add('featuring-lock');
        btnShuffle.disabled = true;
      } else {
        banner.classList.remove('active');
        document.body.classList.remove('featuring-lock');
        btnShuffle.disabled = false;
      }

      // OBSに表示されている札のIDセット（未取得の先頭 columns×rows 枚）
      const slots = layout.columns * layout.rows;
      const obsIds = new Set(
        cards.filter(c => !c.taken && !c.featuring).slice(0, slots).map(c => c.id)
      );

      const grid = document.getElementById('card-grid');
      grid.innerHTML = '';
      cards.forEach(card => {
        const isOnObs = obsIds.has(card.id);
        const cell = document.createElement('div');
        let cls = 'card-cell';
        if (card.taken)     cls += ' taken';
        if (card.featuring) cls += ' featuring';
        if (isOnObs)        cls += ' on-obs';
        cell.className = cls;

        const img = document.createElement('img');
        img.src = '/cards/' + card.filename;
        img.alt = card.kana;

        const kana = document.createElement('div');
        kana.className = 'kana';
        kana.textContent = card.kana;

        cell.appendChild(img);
        cell.appendChild(kana);

        if (card.featuring) {
          const badge = document.createElement('div');
          badge.className = 'featuring-badge';
          badge.textContent = 'フィーチャー中';
          cell.appendChild(badge);
        } else if (isOnObs) {
          const badge = document.createElement('div');
          badge.className = 'obs-badge';
          badge.textContent = 'OBS表示中';
          cell.appendChild(badge);
        }

        if (!card.taken && !card.featuring) {
          cell.addEventListener('click', () => excludeCard(card.id));
        }
        grid.appendChild(cell);
      });
    }

    async function excludeCard(id) {
      const res = await fetch('/api/cards/' + id + '/exclude', { method: 'POST' });
      if (!res.ok) {
        const body = await res.json();
        if (body.reason === 'featuring_in_progress') {
          alert('フィーチャー中です。先にシャッフルしてグリッドに戻してください。');
        }
      }
    }

    document.getElementById('btn-complete-featuring').addEventListener('click', () =>
      fetch('/api/cards/complete-featuring', { method: 'POST' })
    );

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

    // フィーチャートグル
    const featureToggle = document.getElementById('feature-toggle');
    featureToggle.addEventListener('change', async function() {
      this._userEditing = true;
      const enabled = this.checked;
      document.getElementById('feature-status-text').textContent = enabled ? 'ON' : 'OFF';
      await fetch('/api/settings/feature', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      this._userEditing = false;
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
        if (msg.type === 'state') renderGrid(msg.cards, msg.layout, msg.feature_enabled ?? false);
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

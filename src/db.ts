import { Database } from "bun:sqlite";

// 44枚の絵札（00〜43: あ〜ん、ゐゑ除く）の読み仮名マッピング
const KANA_MAP: Record<number, string> = {
  0: "あ", 1: "い", 2: "う", 3: "え", 4: "お",
  5: "か", 6: "き", 7: "く", 8: "け", 9: "こ",
  10: "さ", 11: "し", 12: "す", 13: "せ", 14: "そ",
  15: "た", 16: "ち", 17: "つ", 18: "て", 19: "と",
  20: "な", 21: "に", 22: "ぬ", 23: "ね", 24: "の",
  25: "は", 26: "ひ", 27: "ふ", 28: "へ", 29: "ほ",
  30: "ま", 31: "み", 32: "む", 33: "め", 34: "も",
  35: "や", 36: "ゆ", 37: "よ",
  38: "ら", 39: "り", 40: "る", 41: "れ", 42: "ろ",
  43: "わ", 44: "を",
};

export type Card = {
  id: number;
  filename: string;
  kana: string;
  taken: boolean;
  featuring: boolean;
};

export type LayoutConfig = {
  columns: number;
  rows: number;
  padding: number;
  margin_x: number;
  margin_y: number;
  canvas_width: number;
  canvas_height: number;
};

let _db: Database | null = null;

export function getDb(): Database {
  if (_db) return _db;

  _db = new Database("karuta.db");
  _db.exec("PRAGMA journal_mode = WAL;");

  _db.exec(`
    CREATE TABLE IF NOT EXISTS cards (
      id        INTEGER PRIMARY KEY,
      filename  TEXT NOT NULL,
      kana      TEXT NOT NULL,
      taken     INTEGER NOT NULL DEFAULT 0,
      featuring INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS layout (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS game_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // 既存テーブルへの featuring カラム追加（マイグレーション）
  try {
    _db.exec("ALTER TABLE cards ADD COLUMN featuring INTEGER NOT NULL DEFAULT 0");
  } catch {
    // 既にカラムが存在する場合は無視
  }

  // 初回のみ全カードをINSERT
  const count = (_db.query("SELECT COUNT(*) as c FROM cards").get() as { c: number }).c;
  if (count === 0) {
    const insert = _db.prepare("INSERT INTO cards (id, filename, kana, taken) VALUES (?, ?, ?, 0)");
    const insertMany = _db.transaction(() => {
      for (const [id, kana] of Object.entries(KANA_MAP)) {
        const numId = Number(id);
        insert.run(numId, `${String(numId).padStart(2, "0")}.png`, kana);
      }
    });
    insertMany();
  }

  // デフォルトレイアウト設定（存在しない場合のみ）
  const defaults: LayoutConfig = {
    columns: 8,
    rows: 6,
    padding: 4,
    margin_x: 10,
    margin_y: 10,
    canvas_width: 1920,
    canvas_height: 1080,
  };
  const upsertLayout = _db.prepare(
    "INSERT OR IGNORE INTO layout (key, value) VALUES (?, ?)"
  );
  for (const [k, v] of Object.entries(defaults)) {
    upsertLayout.run(k, String(v));
  }

  // game_settings デフォルト値
  _db.prepare("INSERT OR IGNORE INTO game_settings (key, value) VALUES (?, ?)").run(
    "feature_enabled", "0"
  );

  return _db;
}

export function getAllCards(): Card[] {
  const db = getDb();
  return (db.query("SELECT id, filename, kana, taken, featuring FROM cards ORDER BY id").all() as any[]).map(
    (row) => ({ ...row, taken: row.taken === 1, featuring: row.featuring === 1 })
  );
}

export function getRemainingCards(): Card[] {
  const db = getDb();
  return (db.query("SELECT id, filename, kana, taken, featuring FROM cards WHERE taken = 0 ORDER BY id").all() as any[]).map(
    (row) => ({ ...row, taken: false, featuring: row.featuring === 1 })
  );
}

export function setCardTaken(id: number, taken: boolean): void {
  const db = getDb();
  db.prepare("UPDATE cards SET taken = ?, featuring = 0 WHERE id = ?").run(taken ? 1 : 0, id);
}

export function setCardFeaturing(id: number): void {
  const db = getDb();
  // 他の featuring をクリアしてから対象をセット
  db.exec("UPDATE cards SET featuring = 0");
  db.prepare("UPDATE cards SET featuring = 1 WHERE id = ?").run(id);
}

export function clearFeaturing(): void {
  const db = getDb();
  db.exec("UPDATE cards SET featuring = 0");
}

export function resetAllCards(): void {
  const db = getDb();
  db.exec("UPDATE cards SET taken = 0, featuring = 0");
}

export function getFeatureEnabled(): boolean {
  const db = getDb();
  const row = db.query("SELECT value FROM game_settings WHERE key = 'feature_enabled'").get() as { value: string } | null;
  return row?.value === "1";
}

export function setFeatureEnabled(enabled: boolean): void {
  const db = getDb();
  db.prepare("INSERT OR REPLACE INTO game_settings (key, value) VALUES ('feature_enabled', ?)").run(
    enabled ? "1" : "0"
  );
}

export function getLayout(): LayoutConfig {
  const db = getDb();
  const rows = db.query("SELECT key, value FROM layout").all() as { key: string; value: string }[];
  const map = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  return map as unknown as LayoutConfig;
}

export function setLayout(config: Partial<LayoutConfig>): LayoutConfig {
  const db = getDb();
  const update = db.prepare("INSERT OR REPLACE INTO layout (key, value) VALUES (?, ?)");
  for (const [k, v] of Object.entries(config)) {
    update.run(k, String(v));
  }
  return getLayout();
}

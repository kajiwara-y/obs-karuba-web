# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## プロジェクト概要

OBS配信上でリスナー参加型カルタ大会を行うためのWebアプリケーション。OBSのブラウザソースとして絵札を表示し、配信者が操作画面から札の除外・シャッフルを行う。

## アーキテクチャ

### 技術スタック
- ランタイム: Bun
- Webフレームワーク: Hono
- フロントエンド: バニラJS
- DB: SQLite（Bunビルトイン）
- リアルタイム通信: WebSocket

### 画面構成
- **OBS表示用画面**: 絵札をグリッド表示。OBSブラウザソースとして読み込む
- **配信者操作画面**: 札の除外・シャッフル操作。配信者が別ブラウザで開く

### レイアウトパラメータ
`sample/setup.py` のOBSスクリプトから引き継いだ設定項目：
- グリッド列数・行数
- 画像間の余白（padding）
- 左右・上下マージン（margin_x, margin_y）
- キャンバスサイズ（デフォルト: 1920x1080）

### 絵札画像
- 44枚（あ〜ん、「ゐ」「ゑ」除く）
- `fuda/karuta_cards/` で生成した画像をHonoのstatic file servingで配信
- ファイル名は連番（`00.png`〜`43.png`）、五十音順マッピング（対応表: `fuda/karuta_cards/index.txt`）

### 関連コンポーネント
- `sample/setup.py`: OBSスクリプトによる参考実装（ADR-0001により不採用）
- `fuda/`: 取札画像生成ツール（Pillow使用、uv管理、Python 3.11）

## ADR

アーキテクチャ決定記録は `ADR/` ディレクトリに格納。フォーマットは `ADR/format.md` に従う。

- [ADR-0001](ADR/0001-web-app-for-efuda-display.md): 絵札表示をWebアプリで実装する

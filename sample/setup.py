import obspython as obs
import os

# ============================================================
# 設定値（スクリプトプロパティから変更可能）
# ============================================================
image_folder = ""          # 画像フォルダパス
scene_name = "かるた読み札"  # 作成するシーン名
canvas_width = 1920        # キャンバス幅
canvas_height = 1080       # キャンバス高さ
columns = 3                # 列数
rows = 6                   # 行数
padding = 4                # 画像間の余白（px）
margin_x = 10              # 左右の外側マージン（px）
margin_y = 10              # 上下の外側マージン（px）

# ============================================================
# スクリプト情報
# ============================================================
def script_description():
    return (
        "かるた読み札画像（00.png～45.png）を\n"
        "8列×6行のグリッドで配置したシーンを自動生成します。"
    )

# ============================================================
# プロパティ（UI）定義
# ============================================================
def script_properties():
    props = obs.obs_properties_create()

    obs.obs_properties_add_path(
        props, "image_folder", "画像フォルダ",
        obs.OBS_PATH_DIRECTORY, "", None
    )
    obs.obs_properties_add_text(
        props, "scene_name", "シーン名", obs.OBS_TEXT_DEFAULT
    )
    obs.obs_properties_add_int(
        props, "columns", "列数", 1, 20, 1
    )
    obs.obs_properties_add_int(
        props, "rows", "行数", 1, 20, 1
    )
    obs.obs_properties_add_int(
        props, "padding", "画像間の余白(px)", 0, 50, 1
    )
    obs.obs_properties_add_int(
        props, "margin_x", "左右マージン(px)", 0, 200, 1
    )
    obs.obs_properties_add_int(
        props, "margin_y", "上下マージン(px)", 0, 200, 1
    )
    obs.obs_properties_add_button(
        props, "generate_btn", "シーンを生成", on_generate_clicked
    )

    return props

# ============================================================
# プロパティ値の読み込み
# ============================================================
def script_update(settings):
    global image_folder, scene_name, columns, rows
    global padding, margin_x, margin_y

    image_folder = obs.obs_data_get_string(settings, "image_folder")
    scene_name   = obs.obs_data_get_string(settings, "scene_name")
    columns      = obs.obs_data_get_int(settings, "columns")
    rows         = obs.obs_data_get_int(settings, "rows")
    padding      = obs.obs_data_get_int(settings, "padding")
    margin_x     = obs.obs_data_get_int(settings, "margin_x")
    margin_y     = obs.obs_data_get_int(settings, "margin_y")

# ============================================================
# デフォルト値
# ============================================================
def script_defaults(settings):
    obs.obs_data_set_default_string(settings, "scene_name", "かるた読み札")
    obs.obs_data_set_default_int(settings, "columns", 8)
    obs.obs_data_set_default_int(settings, "rows", 6)
    obs.obs_data_set_default_int(settings, "padding", 4)
    obs.obs_data_set_default_int(settings, "margin_x", 10)
    obs.obs_data_set_default_int(settings, "margin_y", 10)

# ============================================================
# シーン生成メイン処理
# ============================================================
def on_generate_clicked(props, prop):
    generate_scene()
    return True

def generate_scene():
    global image_folder, scene_name, columns, rows
    global padding, margin_x, margin_y, canvas_width, canvas_height

    # --- バリデーション ---
    if not image_folder or not os.path.isdir(image_folder):
        obs.script_log(obs.LOG_ERROR, "画像フォルダが指定されていないか、存在しません。")
        return

    # --- 画像ファイル一覧を取得（00.png～45.png） ---
    image_files = []
    for i in range(46):
        filename = f"{i:02d}.png"
        filepath = os.path.join(image_folder, filename)
        if os.path.isfile(filepath):
            image_files.append((filename, filepath))
        else:
            obs.script_log(obs.LOG_WARNING, f"ファイルが見つかりません: {filepath}")

    if not image_files:
        obs.script_log(obs.LOG_ERROR, "画像ファイルが1枚も見つかりませんでした。")
        return

    obs.script_log(obs.LOG_INFO, f"{len(image_files)}枚の画像を検出しました。")

    # --- キャンバスサイズ取得 ---
    video_info = obs.obs_video_info()
    if obs.obs_get_video_info(video_info):
        canvas_width = video_info.base_width
        canvas_height = video_info.base_height

    # --- セルサイズ計算 ---
    usable_width  = canvas_width  - (margin_x * 2) - (padding * (columns - 1))
    usable_height = canvas_height - (margin_y * 2) - (padding * (rows - 1))
    cell_width  = usable_width  // columns
    cell_height = usable_height // rows

    obs.script_log(
        obs.LOG_INFO,
        f"セルサイズ: {cell_width}x{cell_height}px "
        f"(キャンバス: {canvas_width}x{canvas_height})"
    )

    # --- シーン作成（既存なら取得） ---
    scene_source = obs.obs_get_source_by_name(scene_name)
    if scene_source:
        # 既存シーンを使う場合はソースをクリアしたいが、
        # 安全のため既存シーンがあればスキップ
        obs.obs_source_release(scene_source)
        obs.script_log(
            obs.LOG_WARNING,
            f"シーン「{scene_name}」は既に存在します。"
            "別の名前を指定するか、既存シーンを削除してください。"
        )
        return

    new_scene = obs.obs_scene_create(scene_name)
    if not new_scene:
        obs.script_log(obs.LOG_ERROR, "シーンの作成に失敗しました。")
        return

    # --- 画像ソースを配置 ---
    for idx, (filename, filepath) in enumerate(image_files):
        col = idx % columns
        row = idx // columns

        if row >= rows:
            obs.script_log(
                obs.LOG_WARNING,
                f"行数上限({rows}行)を超えたため {filename} はスキップされました。"
            )
            continue

        # X, Y 座標
        pos_x = margin_x + col * (cell_width + padding)
        pos_y = margin_y + row * (cell_height + padding)

        # ソース名
        source_name = f"読み札_{filename}"

        # 画像ソース設定
        source_settings = obs.obs_data_create()
        obs.obs_data_set_string(source_settings, "file", filepath)
        obs.obs_data_set_bool(source_settings, "unload", False)

        # ソース作成
        source = obs.obs_source_create(
            "image_source", source_name, source_settings, None
        )
        obs.obs_data_release(source_settings)

        if not source:
            obs.script_log(obs.LOG_ERROR, f"ソース作成失敗: {source_name}")
            continue

        # シーンに追加
        scene_item = obs.obs_scene_add(new_scene, source)

        # --- 位置設定 ---
        pos = obs.vec2()
        pos.x = pos_x
        pos.y = pos_y
        obs.obs_sceneitem_set_pos(scene_item, pos)

        # --- バウンド（セル内にフィット）設定 ---
        bounds = obs.vec2()
        bounds.x = cell_width
        bounds.y = cell_height
        obs.obs_sceneitem_set_bounds_type(
            scene_item, obs.OBS_BOUNDS_SCALE_INNER
        )
        obs.obs_sceneitem_set_bounds(scene_item, bounds)

        # ソース解放
        obs.obs_source_release(source)

        obs.script_log(
            obs.LOG_INFO,
            f"配置: {source_name} → ({pos_x}, {pos_y})"
        )

    # シーン解放
    obs.obs_scene_release(new_scene)

    obs.script_log(obs.LOG_INFO, f"シーン「{scene_name}」の生成が完了しました。")

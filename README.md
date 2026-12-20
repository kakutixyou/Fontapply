# WebForge AI Desktop

フォント編集用のデスクトップアプリです。画面は React + Vite、デスクトップ機能は Electron、フォント処理/API は Python + FastAPI で構成する想定です。

## 起動方式

### 開発中

ブラウザー版は FastAPI と Vite で動作します。Electron は別途セットアップが必要です。

| プロセス | 役割 | 開発時の接続先 |
| --- | --- | --- |
| FastAPI | プロジェクト/グリフAPI | `http://127.0.0.1:8000` |
| Vite | React画面とホットリロード | `http://localhost:5173` |
| Electron | デスクトップウィンドウ | Viteの画面を表示 |

起動用batはこれらをまとめて立ち上げるための**開発用ランチャー**です。batを閉じてもプロセスが残る構成にしないこと、他の作業のPythonまで終了させるコマンドを使わないことが重要です。終了するときは、それぞれの起動したターミナルで `Ctrl+C` を押してください。

### バックエンドのIPアドレス設定

`0.0.0.0` はサーバーが「どのネットワークインターフェースで待ち受けるか」を指定する値です。クライアントが接続する宛先として `http://0.0.0.0:8000` を指定するものではありません。

- 同じPC上のブラウザー/Electronから使う場合: バックエンドは既定の `127.0.0.1:8000` で待ち受け、接続先も `http://127.0.0.1:8000` にします。
- 別のPCやコンテナから接続する場合: サーバー側で `FONT_API_HOST=0.0.0.0` を設定して待ち受け、クライアント側はサーバーの実際のLAN IP（例: `http://192.168.1.20:8000`）に接続します。

WindowsのコマンドプロンプトでLAN向けにバックエンドを起動する例:

```bat
set FONT_API_HOST=0.0.0.0
set FONT_API_PORT=8000
set FONT_API_CORS_ORIGINS=http://192.168.1.30:5173
python python_backend\main.py
```

この例では `192.168.1.30:5173` がフロントエンドを配信するPCのアドレスです。フロントエンドのAPI接続先も起動前に `VITE_FONT_API_BASE_URL` と `VITE_DESIGN_API_BASE_URL` に `http://192.168.1.20:8000` を設定してください。Electronから接続する場合は `FONT_API_BASE_URL` を同じ宛先に設定します。ホスト側ファイアウォールで必要な接続元だけを許可してください。`0.0.0.0` で待ち受けると、他の端末からも到達可能になるためです。

`FONT_API_HOST` の既定値は `127.0.0.1` です。LAN向け設定は開発用であり、インターネットへ直接公開しないでください。

### 配布するとき

配布版では、利用者にPythonやNode.jsを別途起動させず、Electronアプリが画面とPythonバックエンドを起動・終了管理する形を目指します。Pythonバックエンドは実行可能ファイル等として同梱し、Electronのアプリ終了時にバックエンドも停止させます。開発用batを配布版の起動方法として流用しないでください。

## ブラウザー版の起動と混植連携

Node.js 22.12 以降の LTS と Python 3.10 以降を使用します。リポジトリのルートで二つのターミナルを開きます。

1. 一つ目で `python -m pip install fastapi "pydantic>=2" uvicorn "fonttools>=4.61" "python-multipart>=0.0.22"` を実行し、`python -m uvicorn python_backend.main:app --host 127.0.0.1 --port 8000` で API を起動します。
2. 二つ目で `cd frontend`、`npm ci`、`npm run dev` を順に実行します。
3. [FontStudio](http://localhost:5173/#/font-studio) で制御点を動かして保存し、「最新の字形で開く」で [Moji Studio](moji_effects/README.md) に進みます。プロジェクト別の編集にはダッシュボードから対象を開いてください。

`frontend` で `npm run build` を実行するとブラウザー版をビルドできます。Electron の起動処理は含みません。

連携テストはルートで `python -m pip install playwright` と `python -m playwright install chromium` の後、`python -m tests.fontapply_handoff` を実行します。一時 DB と専用ポートを使用し、React 画面からの字形編集、保存、混植、再開を検証します。

## 現在の実装範囲と注意点

- FastAPIは `python_backend/main.py` から起動し、`/health`、プロジェクトCRUD、`/api/glyphs` 系のルートを登録します。ローカルDBは `database/font_studio.db` に作成されます。初回起動時に `database` フォルダーがなくても作成します。
- グリフ編集画面の「保存」はプロジェクト単位でグリフ形状をSQLiteに保存します。プロジェクトを開かない `/font-studio` の編集は共通領域（project_id=0）に保存されます。既存の共通グリフ保存データは初回起動時に共通領域へ移行されます。DBを削除するとプロジェクトと保存した編集内容も失われるため、定期的にバックアップしてください。
- Moji Studio のフォント合成は同じ端末の FastAPI で `/api/moji/font/ttf` と `/api/moji/font/otf` を使用します。旧 export・import・analytics ルーターは無効のままです。
- Electronの `main.ts` は開発時にVite (`localhost:5173`) を表示し、フォントIPCは既定でFastAPI (`127.0.0.1:8000`) を呼び出します。接続先は `FONT_API_BASE_URL` で変更できます。
- ElectronのプロジェクトIPCやPythonステータスの一部はTODO/仮実装です。Electron画面から使うときは、各ボタンがFastAPIへ接続されているか個別に確認してください。
- `start.bat` は会話で共有されたファイルであり、現リポジトリ内にはありません。READMEの記述と手元のbatが異なる場合は、batの内容を確認してから使ってください。

## 開発を再開するときの確認順

1. ブラウザー版の連携テストを実行し、Electron の起動構成を別途整備する。
2. Python依存関係を `requirements.txt` 等に固定し、新しい仮想環境からFastAPIを起動できるようにする。
3. FastAPIの `/health` を確認してから、プロジェクト一覧と `GET /api/glyphs/0041` を確認する。
4. Vite単体で画面を確認し、その後Electronを加えて、プロジェクト作成・グリフ読み込み・終了時の各プロセス停止を確認する。
5. 最後に、batを何度起動しても多重起動にならず、関係のないPythonプロセスを終了しないことを確認する。

### Electron 開発版での混植

上の手順で FastAPI と Vite を起動したまま、別のターミナルでリポジトリ直下から
`npx --yes electron@39.8.10 electron/main.js` を実行します。
接続先を変更する場合は Vite の `VITE_FONT_API_BASE_URL` と Electron の
`FONT_API_BASE_URL` を同じ値にします。混植リンクはこの接続先の
`/moji/` に限定し、親画面の preload を持たない専用ウィンドウで開きます。
作品の保存領域は通常のブラウザーと別です。

画面のある環境では `npx --yes electron@39.8.10 tests/electron-handoff.cjs`
で、テスト用の一時プロファイルから「最新の字形で開く」と画面遷移制限を確認できます。ローカルの API でテスト用の書体を2つ生成し、「作品を再開」で復元後に TTF・OTF を一時フォルダーに保存して文字幅を検証します。

Electron の Moji Studio で未保存のまま閉じると、確認画面が開きます。
Enter または Esc では編集に戻ります。「保存せずに閉じる」を選ぶと最後の端末保存後の変更を破棄します。

# 誰でも開けるデモURLの作り方（Render.com・無料）

このアプリを「ダミーAIモード」（課金なし・SE部の誰が触ってもコストゼロ）のまま、
インターネット上のURLとして公開する手順です。所要時間は10〜15分程度です。

前提：ANTHROPIC_API_KEYはあえて設定しません。設定しなければ自動的にダミーAIモードで
動作するので、公開後に「勝手にClaude APIが呼ばれて課金される」心配はありません。

※このZIPは、GitHubへのアップロード時にフォルダ構造が壊れる問題を避けるため、
　あえて全ファイルをフォルダ分けせず1階層に並べた構成にしています。
　そのため今回は「フォルダごとドラッグする」といった作業は不要で、
　**このZIPを展開してできる全ファイルを、まとめて1回でドラッグ＆ドロップするだけ**で大丈夫です。

---

## STEP 1. GitHubにコードを置く

すでに `pop-pitch-demo` というリポジトリを作っている場合は、中身を一度空にしてください
（リポジトリを開いて、全ファイルにチェックを入れて削除する。または一番簡単なのは
リポジトリごと削除して、同じ手順でもう一度作り直すことです）。

1. https://github.com にアクセスし、アカウントがなければ「Sign up」で作成（無料）
2. 右上の「＋」→「New repository」
3. Repository name に `pop-pitch-demo` と入力し、Public のまま「Create repository」
4. 作成された画面で「uploading an existing file」というリンクをクリック
5. このZIPを展開してできたフォルダの中身（`.env.example` や `.gitignore` のような隠しファイルは無くてOK）を、**全部まとめて選択して**GitHubのアップロード画面にドラッグ＆ドロップ
   - `index.html`、`app.js`、`styles.css`、`server.js`、`aiClient.js`、`aiPipeline.js`、`mediaProfiles.js`、`extractText.js`、`package.json`、`package-lock.json`、`render.yaml` の11個が並んでいればOKです
6. 一番下の「Commit changes」を押す
7. リポジトリのトップページで、これら11個のファイルが**フォルダに入らず直接**並んでいることを確認してください

## STEP 2. Renderでホスティングする

1. https://render.com にアクセスし、「Get Started」からアカウントを作成（無料。GitHubアカウントでのログインが簡単です）
2. ダッシュボードで「New +」→「Web Service」
3. 「Build and deploy from a Git repository」を選び、先ほど作った `pop-pitch-demo` リポジトリを選択（GitHubとの連携を求められたら許可してください）
4. 設定はほぼ自動入力されますが、念のため以下を確認してください
   - Name: 任意（例：`pop-pitch-demo`）
   - Root Directory: **空欄のまま**（何も入力しない）
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free** を選択
5. 環境変数（Environment Variables）は**何も追加しないでください**（＝ANTHROPIC_API_KEYを設定しない＝ダミーAIモードのまま公開されます）
6. 「Create Web Service」をクリック

## STEP 3. 完成

- 数分待つとビルドが完了し、画面上部に `https://pop-pitch-demo-xxxx.onrender.com` のようなURLが表示されます
- これがそのまま、Slackで共有できる「誰でも開けるデモURL」です
- 開いた画面右上に「AIモード：ダミー」と表示されていれば、意図通り課金なしで動いています

### 補足・注意点

- Render無料プランは、しばらくアクセスがないと自動的にスリープします。スリープ中に誰かがURLを開くと、再起動に30秒〜1分ほどかかることがあります（エラーではないので、少し待てば表示されます）。
- 入力したメディアリストや過去記事はすべてサンプルデータで、実際のクライアント情報は一切含まれていません。
- サーバー側のソースコード（`server.js` や `aiClient.js` など）は、URLで直接アクセスしても見られないようになっています（`/server.js` などにアクセスすると404になります）。
- もし将来「実際のAI応答も見せたい」となった場合は、Renderの環境変数にANTHROPIC_API_KEYを追加すれば切り替えられますが、その際は必ず利用人数・想定コストを横山さん・早川さんに確認してから行ってください（$5無料枠はすぐに消費される可能性があります）。

// ============================================================================
// server.js — MRM Compass ローカル実行版（MRM連携前・AI実行ベース）
// -----------------------------------------------------------------------------
// 起動: npm install && npm start → http://localhost:3131 をブラウザで開く
// ANTHROPIC_API_KEY を .env に設定すると実際のAI呼び出しに切り替わる（未設定時はダミー動作）。
// ============================================================================

require('dotenv').config();

const path = require('path');
const express = require('express');
const multer = require('multer');

const { MEDIA_PROFILES, AUDIENCE_CONFIGS, addMediaProfile } = require('./mediaProfiles');
const { isAiEnabled } = require('./aiClient');
const {
  angleAnalysis,
  decodeJargon,
  originalityCheck,
  generateOutputs,
  generateProposalDocument,
  computePlacement,
} = require('./aiPipeline');
const { extractText } = require('./extractText');

const app = express();
const PORT = process.env.PORT || 3131;

app.use(express.json({ limit: '2mb' }));

// フォルダ構成なし（デプロイ簡略化のためサーバー側スクリプトと同じ階層に置いている）の
// クライアント側3ファイルだけを明示的に配信する。express.static(__dirname) は使わない
// （それだとサーバー側のソースコードまでHTTP経由で誰でも閲覧できてしまうため）。
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/app.js', (req, res) => res.type('application/javascript').sendFile(path.join(__dirname, 'app.js')));
app.get('/styles.css', (req, res) => res.type('text/css').sendFile(path.join(__dirname, 'styles.css')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

// ---------------------------------------------------------------------------
// GET /api/config — フロントの初期描画に必要な設定一式
// ---------------------------------------------------------------------------
app.get('/api/config', (req, res) => {
  res.json({
    aiEnabled: isAiEnabled(),
    audiences: AUDIENCE_CONFIGS,
  });
});

// ---------------------------------------------------------------------------
// POST /api/media — 任意のメディアを配信先として追加（暫定・非永続）
// body: { name: string, segment?: string, keywords?: string }
// ---------------------------------------------------------------------------
app.post('/api/media', (req, res) => {
  const { name, segment, keywords } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: '媒体名を入力してください。' });
  }
  const profile = addMediaProfile({ name, segment, keywords });
  res.json({ profile });
});

// ---------------------------------------------------------------------------
// POST /api/upload — ファイルからテキスト抽出（.txt/.md/.pdf/.docx）
// ---------------------------------------------------------------------------
app.post('/api/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'ファイルが指定されていません。' });
  try {
    const text = await extractText(req.file);
    res.json({ text });
  } catch (err) {
    res.status(400).json({ error: err.message || String(err) });
  }
});

// ---------------------------------------------------------------------------
// POST /api/pitch — 4バディ・パイプライン実行
// body: { text: string, mediaId: string }
// ---------------------------------------------------------------------------
app.post('/api/pitch', async (req, res) => {
  const { text, mediaId } = req.body || {};
  if (!text || !text.trim()) {
    return res.status(400).json({ error: '入力テキストが空です。' });
  }
  const profile = MEDIA_PROFILES.find((p) => p.id === mediaId);
  if (!profile) {
    return res.status(400).json({ error: `未知のメディアID: ${mediaId}` });
  }

  try {
    // ① MRM Intelligence と ② Decode は互いに依存関係が無いため並列実行して高速化
    const [angle, decode] = await Promise.all([
      angleAnalysis(text, profile),
      decodeJargon(text, profile),
    ]);
    // ④ Format Builder（見出し生成含む） — ③より先に走らせて候補見出しを作る
    const outputs = await generateOutputs(text, profile, angle, decode);
    // ③ Originality Guard（生成された見出しを過去記事と比較）
    const originality = await originalityCheck(outputs.headline, profile);
    // プレースメント判定（ルールベース、AI呼び出しではない）
    const placement = computePlacement(angle.level, originality.level);

    res.json({
      profile: { id: profile.id, name: profile.name, segment: profile.segment },
      angle,
      decode,
      originality,
      outputs,
      placement,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || String(err) });
  }
});

// ---------------------------------------------------------------------------
// POST /api/proposal — ⑤ Proposal Builder: メディア向け企画書の生成
// body: { text: string, mediaId: string }
// ---------------------------------------------------------------------------
app.post('/api/proposal', async (req, res) => {
  const { text, mediaId } = req.body || {};
  if (!text || !text.trim()) {
    return res.status(400).json({ error: '入力テキストが空です。' });
  }
  const profile = MEDIA_PROFILES.find((p) => p.id === mediaId);
  if (!profile) {
    return res.status(400).json({ error: `未知のメディアID: ${mediaId}` });
  }

  try {
    const [angle, decode] = await Promise.all([
      angleAnalysis(text, profile),
      decodeJargon(text, profile),
    ]);
    const proposal = await generateProposalDocument(text, profile, angle, decode);

    res.json({
      profile: { id: profile.id, name: profile.name, segment: profile.segment },
      angle,
      proposal,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || String(err) });
  }
});

app.listen(PORT, () => {
  console.log(`MRM Compass ローカル実行版 起動: http://localhost:${PORT}`);
  console.log(`AIモード: ${isAiEnabled() ? '実際のClaude API呼び出し' : 'ダミー（.envにANTHROPIC_API_KEYを設定すると切替）'}`);
});

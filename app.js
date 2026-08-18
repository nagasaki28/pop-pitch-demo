/* ============================================================================
 * MRM Compass ― ローカル実行版フロントエンド（AI実行ベース／MRM連携前）
 *
 * v2デモ（クライアント側のみで動く mrmcompass_demo_v2.html）からの変更点:
 *   1. 4バディの処理（角度分析／専門用語デコード／独自性チェック／出力生成）は
 *      すべてサーバー側 API (/api/pitch) に移動し、実際にAnthropic Claude API を
 *      呼び出す構成にした（.env未設定時はサーバー側でダミー応答にフォールグレード）。
 *   2. ファイルアップロードもサーバー側 (/api/upload) でテキスト抽出するようになり、
 *      .txt/.md に加えて .pdf/.docx にも対応。
 *   3. オーディエンス設定（AUDIENCE_CONFIGS）はサーバーの正本（server/mediaProfiles.js）
 *      から /api/config で取得する。フロント側にはハードコードしない。
 * ========================================================================== */

const SAMPLE_TEXT = `PTCジャパン株式会社は、PLMソリューション「Windchill」の最新版において、トレーサビリティ機能を強化したと発表した。本アップデートにより、設計変更の履歴を一元管理し、手戻りによる設計工数の増加を抑制する。製造業のDXを推進する企業向けに、Digital Threadの考え方に基づき、設計から製造・保守までの情報を一気通貫で管理できる点が特長。国内製造業の生産性向上・意思決定の迅速化に寄与することが期待される。`;

// --- DOM refs ---
const aiModeBadge = document.getElementById('aiModeBadge');
const audienceGridEl = document.getElementById('audienceGrid');
const outletListEl = document.getElementById('outletList');
const formatTabsEl = document.getElementById('formatTabs');
const addrBar = document.getElementById('addrBar');
const eyebrowText = document.getElementById('eyebrowText');
const placementBadge = document.getElementById('placementBadge');
const decodeTextEl = document.getElementById('decodeText');
const headlineEl = document.getElementById('headline');
const subEl = document.getElementById('sub');
const mrmNoteEl = document.getElementById('mrmNote');
const simRowsEl = document.getElementById('simRows');
const procLogEl = document.getElementById('procLog');
const pitchFootnoteEl = document.getElementById('pitchFootnote');
const pipelineStatusEl = document.getElementById('pipelineStatus');

const nlTo = document.getElementById('nlTo');
const nlSubject = document.getElementById('nlSubject');
const nlPreview = document.getElementById('nlPreview');
const nlBody = document.getElementById('nlBody');

const vidCaption = document.getElementById('vidCaption');
const vidDuration = document.getElementById('vidDuration');
const vidNote = document.getElementById('vidNote');
const scriptLinesEl = document.getElementById('scriptLines');
const videoPromptTextEl = document.getElementById('videoPromptText');
const copyVideoPromptBtn = document.getElementById('copyVideoPromptBtn');

const inputTextEl = document.getElementById('inputText');
const sampleBtn = document.getElementById('sampleBtn');
const tabText = document.getElementById('tabText');
const tabFile = document.getElementById('tabFile');
const paneText = document.getElementById('paneText');
const paneFile = document.getElementById('paneFile');
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const fileChip = document.getElementById('fileChip');
const fileChipName = document.getElementById('fileChipName');
const fileChipRemove = document.getElementById('fileChipRemove');
const fileUploadNote = document.getElementById('fileUploadNote');

const addMediaBtn = document.getElementById('addMediaBtn');
const addMediaForm = document.getElementById('addMediaForm');
const newMediaName = document.getElementById('newMediaName');
const newMediaSegment = document.getElementById('newMediaSegment');
const newMediaKeywords = document.getElementById('newMediaKeywords');
const addMediaSubmit = document.getElementById('addMediaSubmit');
const addMediaCancel = document.getElementById('addMediaCancel');
const addMediaNote = document.getElementById('addMediaNote');

let AUDIENCE_CONFIGS = {};
let AI_ENABLED = false;
let currentAudience = 'media';
let currentOutlet = null;
let currentFmt = null;
let debounceTimer = null;
let requestSeq = 0; // 古いレスポンスが後から返ってきて上書きしないようにするためのシーケンス番号
let lastResult = null; // 直近の生成結果（資料ダウンロード用に保持）

// ---------------------------------------------------------------------------
// 初期化: /api/config から設定を取得
// ---------------------------------------------------------------------------
async function init() {
  try {
    const res = await fetch('/api/config');
    const cfg = await res.json();
    AUDIENCE_CONFIGS = cfg.audiences;
    AI_ENABLED = cfg.aiEnabled;
  } catch (err) {
    aiModeBadge.textContent = 'サーバーに接続できません';
    procLogEl.innerHTML = `<div class="log-item"><span class="t">接続エラー</span><span class="v">${escapeHtml(String(err))}</span></div>`;
    return;
  }

  aiModeBadge.textContent = AI_ENABLED ? 'AIモード: 実際のClaude API呼び出し' : 'AIモード: ダミー（.envにキー未設定）';
  aiModeBadge.className = 'build-badge ' + (AI_ENABLED ? 'real' : 'mock');

  const mediaCfg = AUDIENCE_CONFIGS.media;
  currentOutlet = mediaCfg.profiles[0] ? mediaCfg.profiles[0].id : null;
  currentFmt = mediaCfg.formats[0] ? mediaCfg.formats[0].id : null;

  inputTextEl.value = SAMPLE_TEXT;
  buildAudienceGrid();
  buildOutletList();
  buildFormatTabs();
  run();
}

// --- 0. オーディエンス選択UI ---
function buildAudienceGrid() {
  audienceGridEl.innerHTML = Object.entries(AUDIENCE_CONFIGS).map(([key, cfg]) => `
    <button class="aud-btn ${cfg.enabled ? '' : 'disabled'} ${key === currentAudience ? 'active' : ''}" data-key="${key}" ${cfg.enabled ? '' : 'disabled'}>
      ${cfg.enabled ? '' : '<span class="aud-soon">近日対応</span>'}
      <div class="ic">${cfg.icon}</div>
      <div class="lbl">${cfg.label}</div>
    </button>
  `).join('');
  audienceGridEl.querySelectorAll('.aud-btn').forEach((btn) => {
    if (btn.disabled) return;
    btn.addEventListener('click', () => { currentAudience = btn.dataset.key; onAudienceChange(); });
  });
}

function onAudienceChange() {
  const cfg = AUDIENCE_CONFIGS[currentAudience];
  currentOutlet = cfg.profiles[0] ? cfg.profiles[0].id : null;
  currentFmt = cfg.formats[0] ? cfg.formats[0].id : null;
  buildAudienceGrid();
  buildOutletList();
  buildFormatTabs();
  run();
}

// --- 1. 配信先／ターゲット一覧 ---
function buildOutletList() {
  const cfg = AUDIENCE_CONFIGS[currentAudience];
  if (!cfg.profiles.length) {
    outletListEl.innerHTML = `<div class="file-note">「${cfg.label}」向けのプロファイルは未実装です（server/mediaProfiles.js の拡張ポイント参照）。</div>`;
    return;
  }
  outletListEl.innerHTML = cfg.profiles.map((o) => `
    <button class="outlet-btn ${o.id === currentOutlet ? 'active' : ''}" data-id="${o.id}">
      <div><div class="name">${o.name}</div><div class="beat">${o.segment}</div></div>
    </button>
  `).join('');
  outletListEl.querySelectorAll('.outlet-btn').forEach((btn) => {
    btn.addEventListener('click', () => { currentOutlet = btn.dataset.id; run(); });
  });
}

function buildFormatTabs() {
  const cfg = AUDIENCE_CONFIGS[currentAudience];
  formatTabsEl.innerHTML = cfg.formats.map((f) => `
    <button class="fmt-btn ${f.id === currentFmt ? 'active' : ''}" data-fmt="${f.id}"><span class="fmt-icon">${f.icon}</span>${f.label}</button>
  `).join('');
  formatTabsEl.querySelectorAll('.fmt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentFmt = btn.dataset.fmt;
      formatTabsEl.querySelectorAll('.fmt-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.format-panel').forEach((p) => p.classList.remove('active'));
      const panel = document.getElementById('panel-' + currentFmt);
      if (panel) panel.classList.add('active');
      updateAddr();
    });
  });
}

function updateAddr() {
  const cfg = AUDIENCE_CONFIGS[currentAudience];
  addrBar.innerHTML = `poppitch.ptc-japan.pitch/${cfg.urlSegment}/<b>${currentOutlet || '―'}</b>/${currentFmt || '―'}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function modeTag(aiMode) {
  return `<span class="mode-tag ${aiMode === 'real' ? 'real' : 'mock'}">${aiMode === 'real' ? 'AI実行' : 'ダミー'}</span>`;
}

async function animatePipeline(untilStep) {
  const steps = document.querySelectorAll('.pm-step');
  steps.forEach((s) => s.classList.remove('active', 'err'));
  for (const s of steps) {
    s.classList.add('active');
    if (Number(s.dataset.step) >= untilStep) break;
    await new Promise((r) => setTimeout(r, 90));
  }
}

// ---------------------------------------------------------------------------
// メイン処理: /api/pitch を呼び出し、4バディの結果を画面に反映する
// ---------------------------------------------------------------------------
function run() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(doRun, 350);
}

async function doRun() {
  const mySeq = ++requestSeq;
  const cfg = AUDIENCE_CONFIGS[currentAudience];

  if (!cfg.profiles.length) {
    procLogEl.innerHTML = `<div class="log-item"><span class="t">未実装</span><span class="v">「${cfg.label}」向けのパイプラインはまだ実装されていません。</span></div>`;
    pipelineStatusEl.textContent = '';
    return;
  }

  const rawText = inputTextEl.value.trim();
  if (!rawText) {
    procLogEl.innerHTML = `<div class="log-item"><span class="t">入力なし</span><span class="v">入力ドキュメントを入力してください。</span></div>`;
    return;
  }

  animatePipeline(4);
  pipelineStatusEl.textContent = AI_ENABLED ? 'Claude APIに問い合わせ中…' : 'ダミーAIモードで処理中…';
  procLogEl.innerHTML = `<div class="log-item loading-note">処理中…（① → ② → ③ → ④ の順に実行）</div>`;

  let data;
  try {
    const res = await fetch('/api/pitch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: rawText, mediaId: currentOutlet }),
    });
    data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  } catch (err) {
    if (mySeq !== requestSeq) return; // 古いリクエストの結果は無視
    document.querySelectorAll('.pm-step').forEach((s) => s.classList.add('err'));
    pipelineStatusEl.textContent = '';
    procLogEl.innerHTML = `<div class="log-item"><span class="t">エラー</span><span class="v">${escapeHtml(String(err.message || err))}</span></div>`;
    return;
  }

  if (mySeq !== requestSeq) return; // 入力中に新しいリクエストが発行済みなら古い結果は捨てる
  pipelineStatusEl.textContent = '';
  currentOutlet = data.profile.id;
  renderResult(data);
  buildOutletList();
}

function renderResult(data) {
  const { profile, angle, decode, originality, outputs, placement } = data;
  lastResult = data;

  updateAddr();
  eyebrowText.textContent = `${profile.name} 御中 ／ 専用ピッチページ`;

  const placementCls = placement.level === '中' ? 'mid' : placement.level === '低' ? 'low' : '';
  placementBadge.className = 'placement-badge ' + placementCls;
  placementBadge.innerHTML = `<div class="num">${placement.level}</div><div class="lbl">想定掲載確度</div>`;

  const decodeLine = decode.terms && decode.terms.length
    ? decode.terms.map((t) => `${t.term}＝「${t.explanation}」`).join('　／　')
    : '（入力文中に専門用語の検出なし）';
  decodeTextEl.textContent = decodeLine;

  headlineEl.style.opacity = 0;
  setTimeout(() => {
    headlineEl.innerHTML = escapeHtml(outputs.headline);
    subEl.textContent = outputs.subhead;
    headlineEl.style.opacity = 1;
  }, 80);

  mrmNoteEl.innerHTML = `${escapeHtml(angle.reasoning)} ${modeTag(angle.aiMode)}`;

  const simLevelCls = originality.level === '高' ? 'sim-high' : originality.level === '中' ? 'sim-mid' : 'sim-low';
  simRowsEl.innerHTML = `
    <div class="sim-row"><span class="txt">最も近い過去見出し：「${escapeHtml(originality.closestPast || 'なし')}」</span><span class="sim-badge ${simLevelCls}">類似度 ${originality.level}（${Math.round((originality.similarity || 0) * 100)}%）</span></div>
    <div class="sim-row"><span class="txt" style="font-size:10.5px;">${escapeHtml(originality.reasoning)} ${modeTag(originality.aiMode)}</span></div>
  `;

  pitchFootnoteEl.innerHTML = `<b>このアプリについて：</b> 4バディ（MRM Intelligence／Decode／Originality Guard／Format Builder）は server/aiPipeline.js を経由してClaude APIを呼び出しています（.env に ANTHROPIC_API_KEY 未設定の間はダミー応答）。メディアプロファイルは現在サンプルのスタブ（server/mediaProfiles.js）で、MRM本番データへの接続は開発チームとの連携後に差し替え予定です。`;

  procLogEl.innerHTML = `
    <div class="log-item"><span class="t">① MRM Intelligence ${modeTag(angle.aiMode)}</span><span class="v">一致キーワード: ${angle.matchedKeywords.length ? angle.matchedKeywords.map((k) => `<code>${escapeHtml(k)}</code>`).join(' ') : 'なし'}（一致度: ${angle.level}）</span></div>
    <div class="log-item"><span class="t">② Decode ${modeTag(decode.aiMode)}</span><span class="v">検出用語: ${decode.terms.length ? decode.terms.map((t) => `<code>${escapeHtml(t.term)}</code>`).join(' ') : 'なし'}</span></div>
    <div class="log-item"><span class="t">③ Originality Guard ${modeTag(originality.aiMode)}</span><span class="v">最大類似度 ${Math.round((originality.similarity || 0) * 100)}%（<span class="sim-badge ${simLevelCls}">${originality.level}</span>）</span></div>
    <div class="log-item"><span class="t">④ Format Builder ${modeTag(outputs.aiMode)}</span><span class="v">${AUDIENCE_CONFIGS[currentAudience].formats.map((f) => f.label).join('／')}を生成完了</span></div>
  `;

  nlTo.textContent = `To: ${profile.name} 編集部 御中`;
  nlSubject.textContent = outputs.newsletterSubject;
  nlPreview.textContent = outputs.subhead;
  nlBody.textContent = outputs.newsletterBody;

  vidCaption.textContent = `${profile.name}向け ／ ${profile.segment}向けショートピッチ`;
  vidDuration.textContent = '0:30';
  vidNote.textContent = `想定尺30秒。④ Format Builder Buddy が生成した台本です。`;
  scriptLinesEl.innerHTML = `<div class="script-line">${escapeHtml(outputs.videoScript).replace(/\n/g, '<br>')}</div>`;
  videoPromptTextEl.textContent = outputs.videoPrompt || '';
}

// --- 任意メディアの追加（MRM本番連携前の暫定機能） ---
addMediaBtn.addEventListener('click', () => {
  const showing = addMediaForm.style.display !== 'none';
  addMediaForm.style.display = showing ? 'none' : '';
  if (!showing) newMediaName.focus();
});
addMediaCancel.addEventListener('click', () => {
  addMediaForm.style.display = 'none';
  newMediaName.value = '';
  newMediaSegment.value = '';
  newMediaKeywords.value = '';
});
addMediaSubmit.addEventListener('click', async () => {
  const name = newMediaName.value.trim();
  if (!name) {
    addMediaNote.textContent = '媒体名は必須です。';
    addMediaNote.classList.add('err');
    return;
  }
  addMediaNote.classList.remove('err');
  addMediaNote.textContent = '追加中…';
  try {
    const res = await fetch('/api/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, segment: newMediaSegment.value.trim(), keywords: newMediaKeywords.value.trim() }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    // サーバー側の最新状態(追加後のMEDIA_PROFILES)を取り直してからUIを更新する
    const cfgRes = await fetch('/api/config');
    const cfg = await cfgRes.json();
    AUDIENCE_CONFIGS = cfg.audiences;

    currentOutlet = data.profile.id;
    buildOutletList();
    addMediaForm.style.display = 'none';
    addMediaNote.classList.remove('err');
    addMediaNote.textContent = 'キーワード未入力でも追加できますが、アングル分析・独自性チェックの精度は下がります（過去記事データが無いため）。MRM本番連携後は、ここが全メディアDBからの選択に置き換わる想定です。';
    newMediaName.value = '';
    newMediaSegment.value = '';
    newMediaKeywords.value = '';
    run();
  } catch (err) {
    addMediaNote.textContent = String(err.message || err);
    addMediaNote.classList.add('err');
  }
});

// --- 入力タブ切り替え（テキスト / ファイル） ---
tabText.addEventListener('click', () => {
  tabText.classList.add('active'); tabFile.classList.remove('active');
  paneText.style.display = ''; paneFile.style.display = 'none';
});
tabFile.addEventListener('click', () => {
  tabFile.classList.add('active'); tabText.classList.remove('active');
  paneFile.style.display = ''; paneText.style.display = 'none';
});

// --- ファイル格納（クリック選択 / ドラッグ&ドロップ） --- サーバー側で本文抽出
async function handleFile(file) {
  if (!file) return;
  const ok = /\.(txt|md|pdf|docx)$/i.test(file.name);
  fileChipName.textContent = ok ? `${file.name}（抽出中…）` : `未対応の形式：${file.name}`;
  fileChip.classList.add('show');
  fileUploadNote.classList.remove('err');
  if (!ok) {
    fileUploadNote.textContent = '対応形式：.txt / .md / .pdf / .docx のいずれかを指定してください。';
    fileUploadNote.classList.add('err');
    return;
  }

  const form = new FormData();
  form.append('file', file);
  try {
    const res = await fetch('/api/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    inputTextEl.value = String(data.text || '').trim();
    fileChipName.textContent = file.name;
    fileUploadNote.textContent = '本文抽出が完了しました。テキスト入力タブで内容を確認・編集できます。';
    tabText.click();
    run();
  } catch (err) {
    fileChipName.textContent = `${file.name}（抽出失敗）`;
    fileUploadNote.textContent = String(err.message || err);
    fileUploadNote.classList.add('err');
  }
}
dropZone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => handleFile(e.target.files[0]));
['dragover', 'dragenter'].forEach((ev) => dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.add('hover'); }));
['dragleave', 'drop'].forEach((ev) => dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.remove('hover'); }));
dropZone.addEventListener('drop', (e) => { handleFile(e.dataTransfer.files[0]); });
fileChipRemove.addEventListener('click', () => { fileChip.classList.remove('show'); fileInput.value = ''; });

inputTextEl.addEventListener('input', run);
sampleBtn.addEventListener('click', () => { inputTextEl.value = SAMPLE_TEXT; run(); });

// --- 資料一式のダウンロード（ブラウザ内でテキストファイルを生成） ---
function downloadPitchDocument(data) {
  const { profile, angle, decode, originality, outputs, placement } = data;
  const decodeLine = decode.terms && decode.terms.length
    ? decode.terms.map((t) => `${t.term}＝「${t.explanation}」`).join('／')
    : '（専門用語の検出なし）';

  const lines = [
    'Pop Pitch 資料一式',
    `配信先メディア: ${profile.name}（${profile.segment}）`,
    '',
    `【想定掲載確度】${placement.level}`,
    placement.reasoning,
    '',
    '【アングル分析】',
    `一致度: ${angle.level}`,
    angle.reasoning,
    `推奨アングル: ${angle.suggestedAngle}`,
    '',
    '【専門用語デコード】',
    decodeLine,
    '',
    '【ピッチページ】',
    `見出し: ${outputs.headline}`,
    `サブ見出し: ${outputs.subhead}`,
    '',
    outputs.pitchBody,
    '',
    '【ニュースレター】',
    `件名: ${outputs.newsletterSubject}`,
    '',
    outputs.newsletterBody,
    '',
    '【動画台本（想定30秒）】',
    outputs.videoScript,
    '',
    '【Gemini（Veo）用 動画生成プロンプト】',
    outputs.videoPrompt || '（未生成）',
    '',
    '【独自性チェック】',
    `類似度: ${originality.level}（${Math.round((originality.similarity || 0) * 100)}%）`,
    originality.reasoning,
    '',
    '※本資料はローカル実行版（AI試行ベース／MRM連携前）のプロトタイプによる自動生成です。配信前に必ず内容を確認・調整してください。',
  ].join('\n');

  const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `PopPitch_${profile.name}_資料.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
const downloadBtn = document.getElementById('downloadBtn');
if (downloadBtn) {
  downloadBtn.addEventListener('click', (e) => {
    e.preventDefault();
    if (!lastResult) return;
    downloadPitchDocument(lastResult);
  });
}

// --- Gemini（Veo）用 動画生成プロンプトのコピー ---
if (copyVideoPromptBtn) {
  copyVideoPromptBtn.addEventListener('click', async () => {
    const text = videoPromptTextEl.textContent || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      const original = copyVideoPromptBtn.textContent;
      copyVideoPromptBtn.textContent = '✅ コピーしました';
      setTimeout(() => { copyVideoPromptBtn.textContent = original; }, 1800);
    } catch (err) {
      // クリップボードAPIが使えない環境向けのフォールバック
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      copyVideoPromptBtn.textContent = '✅ コピーしました';
      setTimeout(() => { copyVideoPromptBtn.textContent = '📋 コピー'; }, 1800);
    }
  });
}

// --- ⑤ Proposal Builder: 企画書PDF作成（ブラウザの印刷機能でPDF化する方式） ---
const proposalBtn = document.getElementById('proposalBtn');
if (proposalBtn) {
  proposalBtn.addEventListener('click', async () => {
    const rawText = inputTextEl.value.trim();
    if (!rawText || !currentOutlet) return;
    const originalLabel = proposalBtn.textContent;
    proposalBtn.textContent = '生成中…';
    proposalBtn.disabled = true;
    try {
      const res = await fetch('/api/proposal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: rawText, mediaId: currentOutlet }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      openProposalWindow(data);
    } catch (err) {
      alert('企画書の生成に失敗しました: ' + (err.message || err));
    } finally {
      proposalBtn.textContent = originalLabel;
      proposalBtn.disabled = false;
    }
  });
}

function openProposalWindow(data) {
  const { profile, proposal } = data;
  const win = window.open('', '_blank');
  if (!win) {
    alert('ポップアップがブロックされました。ブラウザのポップアップ許可設定をご確認ください。');
    return;
  }
  const materials = (proposal.availableMaterials || []).map((m) => `<li>${escapeHtml(m)}</li>`).join('');
  const headlines = (proposal.headlineIdeas || []).map((h) => `<li>${escapeHtml(h)}</li>`).join('');
  const elements = (proposal.newsElements || []).map((e) => `<span class="tag">${escapeHtml(e)}</span>`).join('');
  const sources = (proposal.sources || []).map((s) => `<li><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.title || s.url)}</a></li>`).join('');
  const sourcesSection = sources
    ? `<section><h3>参考情報（Web検索の出典）</h3><ul>${sources}</ul></section>`
    : '';

  win.document.write(`
<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<title>企画書｜${escapeHtml(profile.name)}向け</title>
<style>
  body { font-family: "Yu Gothic","Hiragino Kaku Gothic ProN",sans-serif; color:#222; max-width:760px; margin:40px auto; padding:0 24px; line-height:1.7; }
  .brand { display:flex; align-items:center; gap:10px; border-bottom:4px solid #E00000; padding-bottom:12px; margin-bottom:24px; }
  .brand .sq { width:14px; height:14px; background:#E00000; display:inline-block; }
  .brand h1 { font-size:15px; color:#404040; margin:0; letter-spacing:.05em; }
  h2.title { font-size:22px; color:#111; margin:6px 0 4px; }
  .meta { font-size:12px; color:#666; margin-bottom:18px; }
  .tag { display:inline-block; background:#404040; color:#fff; font-size:11px; padding:2px 8px; border-radius:10px; margin-right:6px; }
  section { margin: 22px 0; }
  section h3 { font-size:13px; color:#E00000; border-left:4px solid #E00000; padding-left:8px; margin-bottom:8px; }
  section p, section li { font-size:13.5px; }
  ul { margin:0; padding-left:20px; }
  .footnote { margin-top:36px; font-size:10.5px; color:#999; border-top:1px solid #ddd; padding-top:10px; }
  @media print { body { margin:0; padding:20px; } }
</style>
</head>
<body>
  <div class="brand"><span class="sq"></span><h1>BILCOM PR PROPOSAL ／ Pop Pitch 自動生成</h1></div>
  <div class="meta">配信予定メディア: ${escapeHtml(profile.name)}（${escapeHtml(profile.segment)}） ／ ${modeTag(proposal.aiMode).replace(/<[^>]+>/g, '')}</div>
  <div>${elements}</div>
  <h2 class="title">${escapeHtml(proposal.title)}</h2>

  <section><h3>① 概要</h3><p>${escapeHtml(proposal.summary).replace(/\n/g, '<br>')}</p></section>
  <section><h3>② 背景・時流</h3><p>${escapeHtml(proposal.background).replace(/\n/g, '<br>')}</p></section>
  <section><h3>③ クライアントの優位性</h3><p>${escapeHtml(proposal.clientStrength).replace(/\n/g, '<br>')}</p></section>
  <section><h3>④ 取材可能な素材</h3><ul>${materials || '<li>(要確認)</li>'}</ul></section>
  <section><h3>⑤ 提案する切り口</h3><p>${escapeHtml(proposal.proposedAngle).replace(/\n/g, '<br>')}</p></section>
  <section><h3>⑥ 想定見出し案</h3><ul>${headlines || '<li>(なし)</li>'}</ul></section>
  <section><h3>⑦ スケジュール</h3><p>${escapeHtml(proposal.scheduleNote)}</p></section>
  ${sourcesSection}

  <div class="footnote">
    本企画書はPop Pitch（AI試行ベース／MRM連携前）により自動生成されたドラフトです。配信前に必ず事実関係・数値・スケジュールを確認し、担当者による編集・承認を経てからご使用ください。<br>
    PDF化するには、この画面で「Ctrl+P」（Macは「Cmd+P」）を押し、出力先を「PDFに保存」にして保存してください。
  </div>
  <script>window.onload = () => setTimeout(() => window.print(), 300);</script>
</body>
</html>`);
  win.document.close();
}

init();

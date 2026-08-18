// ============================================================================
// aiPipeline.js
// -----------------------------------------------------------------------------
// 4バディの実処理。ANTHROPIC_API_KEY が設定されていれば実際にClaude APIを呼び出し、
// 未設定または呼び出し失敗時は「ダミーAIモード」の簡易ロジックにフォールバックする。
//
// 開発チーム向け注記:
// - 各関数は必ず { aiMode: 'real' | 'mock', ...結果 } を返す。フロントはこの aiMode を
//   見てバナー表示を切り替える（「実際のAI呼び出し」か「ダミー動作」かを常に明示する）。
// - MRM本番連携時は originalityCheck の pastMessages 取得元と、mediaProfiles.js の
//   プロファイル取得を差し替えるだけでよく、この4関数のインターフェースは変えない想定。
// ============================================================================

const { isAiEnabled, callClaudeJson, callClaudeWebSearch } = require('./aiClient');

// ---------------------------------------------------------------------------
// ダミーAIモード用の軽量辞書・ユーティリティ（APIキー未設定時のフォールバック）
// ---------------------------------------------------------------------------
const JARGON_DICT = [
  { term: 'Windchill', phrase: '製品の生まれてから引退までを全記録する管理システム（PLM）', short: 'デジタル母子手帳' },
  { term: 'PLM', phrase: '製品の一生を記録・管理する仕組み', short: 'PLM基盤' },
  { term: 'Codebeamer', phrase: 'ソフトウェア開発の変更履歴を一瞬で追跡できる管理基盤（ALM）', short: '開発履歴の捜査官' },
  { term: 'ALM', phrase: 'ソフト開発の工程を管理する仕組み', short: 'ALM基盤' },
  { term: 'ThingWorx', phrase: '工場やモノをつないでリアルタイムに状態を見える化する基盤（IIoT）', short: '現場の見える化基盤' },
  { term: 'IIoT', phrase: 'モノをネットにつないで稼働状況を見える化する仕組み', short: '見える化の仕組み' },
  { term: 'Vuforia', phrase: '現実の風景にデジタル情報を重ねて見せる拡張現実（AR）技術', short: 'AR技術' },
  { term: 'Digital Thread', phrase: '設計から製造・保守までの情報を一本の糸のようにつなぐ考え方', short: 'デジタルの一本の糸' },
  { term: 'デジタルスレッド', phrase: '設計から保守までの情報をつなぐ仕組み', short: 'デジタルの一本の糸' },
  { term: 'Creo', phrase: '設計図面を作るためのCADソフト', short: '設計ソフト' },
  { term: 'CAD', phrase: '設計図面を作るソフト', short: '設計ソフト' },
  { term: 'トレーサビリティ', phrase: '後から履歴をたどれること', short: 'トレーサビリティ' },
];

function bigrams(str) {
  const s = String(str || '').replace(/\s/g, '');
  const set = new Set();
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}
function jaccardSimilarity(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}

// ---------------------------------------------------------------------------
// 各AI呼び出しのJSON Schema（Claudeのツール呼び出しで構造を強制するため使用）
// ---------------------------------------------------------------------------
const ANGLE_SCHEMA = {
  type: 'object',
  properties: {
    matchedKeywords: { type: 'array', items: { type: 'string' } },
    level: { type: 'string', enum: ['high', 'mid', 'low'] },
    reasoning: { type: 'string' },
    suggestedAngle: { type: 'string' },
  },
  required: ['matchedKeywords', 'level', 'reasoning', 'suggestedAngle'],
};

const DECODE_SCHEMA = {
  type: 'object',
  properties: {
    terms: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          term: { type: 'string' },
          explanation: { type: 'string' },
          shortLabel: { type: 'string' },
        },
        required: ['term', 'explanation', 'shortLabel'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['terms', 'summary'],
};

const ORIGINALITY_SCHEMA = {
  type: 'object',
  properties: {
    similarity: { type: 'number' },
    closestPast: { type: 'string' },
    level: { type: 'string', enum: ['高', '中', '低'] },
    reasoning: { type: 'string' },
  },
  required: ['similarity', 'closestPast', 'level', 'reasoning'],
};

const OUTPUTS_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    subhead: { type: 'string' },
    pitchBody: { type: 'string' },
    newsletterSubject: { type: 'string' },
    newsletterBody: { type: 'string' },
    videoScript: { type: 'string' },
    videoPrompt: { type: 'string' },
  },
  required: ['headline', 'subhead', 'pitchBody', 'newsletterSubject', 'newsletterBody', 'videoScript', 'videoPrompt'],
};

const PROPOSAL_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    newsElements: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    background: { type: 'string' },
    clientStrength: { type: 'string' },
    availableMaterials: { type: 'array', items: { type: 'string' } },
    proposedAngle: { type: 'string' },
    headlineIdeas: { type: 'array', items: { type: 'string' } },
    scheduleNote: { type: 'string' },
  },
  required: [
    'title', 'newsElements', 'summary', 'background', 'clientStrength',
    'availableMaterials', 'proposedAngle', 'headlineIdeas', 'scheduleNote',
  ],
};

// ---------------------------------------------------------------------------
// ① MRM Intelligence: アングル分析
// ---------------------------------------------------------------------------
async function angleAnalysis(rawText, profile) {
  if (isAiEnabled()) {
    const result = await callClaudeJson({
      system:
        'あなたはPR/メディアピッチの専門アナリストです。入力された企業発表文と、対象メディアの関心キーワード・トーンを照合し、' +
        'そのメディアが興味を持ちそうな「アングル（切り口）」を分析してください。',
      prompt:
        `【対象メディア】${profile.name}（${profile.segment}）\n` +
        `【メディアの関心キーワード】${profile.keywords.join('、')}\n` +
        `【メディアのトーン】${profile.tone}\n\n` +
        `【入力文】\n${rawText}\n\n` +
        '上記を分析してください。',
      maxTokens: 4096,
      schema: ANGLE_SCHEMA,
      toolName: 'submit_angle_analysis',
    });
    if (!result.__error) {
      return { aiMode: 'real', ...normalizeAngle(result) };
    }
  }
  return { aiMode: 'mock', ...mockAngleAnalysis(rawText, profile) };
}

function normalizeAngle(r) {
  const level = ['high', 'mid', 'low'].includes(r.level) ? r.level : 'mid';
  return {
    matchedKeywords: Array.isArray(r.matchedKeywords) ? r.matchedKeywords : [],
    level,
    reasoning: r.reasoning || '',
    suggestedAngle: r.suggestedAngle || '',
  };
}

function mockAngleAnalysis(rawText, profile) {
  const matched = profile.keywords.filter((k) => rawText.includes(k));
  const level = matched.length >= 3 ? 'high' : matched.length >= 1 ? 'mid' : 'low';
  return {
    matchedKeywords: matched,
    level,
    reasoning:
      `[ダミーAI応答] 入力文中から「${matched.join('」「') || '該当なし'}」を検出。` +
      `${profile.name}の重点キーワードと${matched.length}件一致（一致度: ${level}）。`,
    suggestedAngle: matched.length
      ? `${matched[0]}を起点にした実務者向けアングル`
      : '直接の関心キーワード一致なし。関連づけの再検討が必要。',
  };
}

// ---------------------------------------------------------------------------
// ② Decode: 専門用語のかみ砕き
// ---------------------------------------------------------------------------
async function decodeJargon(rawText, profile) {
  if (isAiEnabled()) {
    const result = await callClaudeJson({
      system:
        'あなたは技術広報のライティング専門家です。入力文に含まれる専門用語・製品名を検出し、' +
        '一般の記者にも分かる平易な言葉に言い換えてください。実際に入力文に登場する用語のみを対象にし、' +
        '存在しない用語を創作しないでください。',
      prompt: `【入力文】\n${rawText}\n\n上記に含まれる専門用語を検出してください。`,
      maxTokens: 4096,
      schema: DECODE_SCHEMA,
      toolName: 'submit_decode',
    });
    if (!result.__error) {
      return { aiMode: 'real', ...normalizeDecode(result) };
    }
  }
  return { aiMode: 'mock', ...mockDecodeJargon(rawText) };
}

function normalizeDecode(r) {
  return {
    terms: Array.isArray(r.terms) ? r.terms : [],
    summary: r.summary || '',
  };
}

function mockDecodeJargon(rawText) {
  const hits = [];
  for (const entry of JARGON_DICT) {
    if (rawText.includes(entry.term) && !hits.find((h) => h.term === entry.term)) {
      hits.push({ term: entry.term, explanation: entry.phrase, shortLabel: entry.short });
    }
  }
  return {
    terms: hits,
    summary: hits.length
      ? `[ダミーAI応答] ${hits.map((h) => h.term).join('／')} を検出し、平易な言葉に言い換えました。`
      : '[ダミーAI応答] 既知の専門用語は検出されませんでした。',
  };
}

// ---------------------------------------------------------------------------
// ③ Originality Guard: 過去見出しとの類似度チェック
// ---------------------------------------------------------------------------
async function originalityCheck(candidateHeadline, profile) {
  if (isAiEnabled()) {
    const result = await callClaudeJson({
      system:
        'あなたはメディアピッチの品質管理担当です。新しい見出し案が、過去に同メディアへ送付した見出し・記事と' +
        '内容的に似すぎていないか（＝「同じネタの繰り返し」になっていないか）を評価してください。' +
        '完全一致でなくても、切り口やテーマが実質的に同じ場合は類似度を高く評価してください。similarityは0.0〜1.0の数値で示してください。',
      prompt:
        `【新しい見出し案】\n${candidateHeadline}\n\n` +
        `【このメディアへの過去の見出し・記事一覧】\n${(profile.pastMessages || []).map((m) => `- ${m}`).join('\n')}\n\n` +
        '上記を比較してください。',
      maxTokens: 4096,
      schema: ORIGINALITY_SCHEMA,
      toolName: 'submit_originality_check',
    });
    if (!result.__error) {
      return { aiMode: 'real', ...normalizeOriginality(result) };
    }
  }
  return { aiMode: 'mock', ...mockOriginalityCheck(candidateHeadline, profile) };
}

function normalizeOriginality(r) {
  const level = ['高', '中', '低'].includes(r.level) ? r.level : '中';
  const similarity = typeof r.similarity === 'number' ? r.similarity : 0;
  return {
    similarity,
    closestPast: r.closestPast || '',
    level,
    reasoning: r.reasoning || '',
  };
}

function mockOriginalityCheck(candidateHeadline, profile) {
  let best = { sim: 0, text: '' };
  for (const past of profile.pastMessages || []) {
    const sim = jaccardSimilarity(candidateHeadline, past);
    if (sim > best.sim) best = { sim, text: past };
  }
  const level = best.sim >= 0.35 ? '高' : best.sim >= 0.15 ? '中' : '低';
  return {
    similarity: best.sim,
    closestPast: best.text,
    level,
    reasoning: `[ダミーAI応答] 文字bigramジャカード係数による簡易算出（本番ではMRMの全記事DBと形態素解析ベースの比較に置き換え予定）。最大類似度 ${(best.sim * 100).toFixed(0)}%。`,
  };
}

// ---------------------------------------------------------------------------
// ④ Format Builder: 出力生成（ピッチページ／ニュースレター／動画台本）
// ---------------------------------------------------------------------------
async function generateOutputs(rawText, profile, angle, decode) {
  if (isAiEnabled()) {
    const result = await callClaudeJson({
      system:
        'あなたはBtoB技術広報のシニアPRライターです。企業の技術発表文を、指定メディアの記者が' +
        '実際に「掲載したくなる」形に変換してください。誇張・未確認の数値（存在しない統計等）は' +
        '絶対に創作しないでください。数値が根拠不明な場合は定性的な表現にとどめてください。' +
        'プレースメント（掲載確度）の判定はここでは行いません。\n\n' +
        '"videoPrompt"については、動画そのものではなく、Googleの動画生成AI「Gemini（Veo）」に' +
        'そのまま貼り付けて動画を生成させるための「動画生成プロンプト」を英語で作成してください。' +
        '台本（セリフ・ナレーション）ではなく、Veoが解釈できる映像指示（画面に映る具体的な情景・' +
        'カメラワーク／アングル／ショットサイズ・映像スタイル（実写風／シネマティック等）・' +
        '雰囲気やトーン・所要時間の目安（例: 8 seconds）を1つの簡潔な段落で記述してください。' +
        '存在しない人物や未確認の数値・実績を映像内のテキストとして描写しないでください。',
      prompt:
        `【対象メディア】${profile.name}（${profile.segment}）\n【トーン】${profile.tone}\n\n` +
        `【元の入力文】\n${rawText}\n\n` +
        `【アングル分析結果】${angle.reasoning}\n【推奨アングル】${angle.suggestedAngle}\n\n` +
        `【デコードされた専門用語】${(decode.terms || []).map((t) => `${t.term}=${t.shortLabel}`).join('、') || 'なし'}\n\n` +
        '上記を踏まえ、ピッチページ本文・ニュースレター・動画台本（30秒程度、videoScript）に加えて、' +
        'Gemini（Veo）に貼り付けて使う動画生成プロンプト（英語、videoPrompt）を生成してください。',
      maxTokens: 32000,
      schema: OUTPUTS_SCHEMA,
      toolName: 'submit_outputs',
    });
    if (!result.__error) {
      return { aiMode: 'real', ...normalizeOutputs(result) };
    }
  }
  return { aiMode: 'mock', ...mockGenerateOutputs(rawText, profile, angle, decode) };
}

function normalizeOutputs(r) {
  return {
    headline: r.headline || '',
    subhead: r.subhead || '',
    pitchBody: r.pitchBody || '',
    newsletterSubject: r.newsletterSubject || '',
    newsletterBody: r.newsletterBody || '',
    videoScript: r.videoScript || '',
    videoPrompt: r.videoPrompt || '',
  };
}

function mockGenerateOutputs(rawText, profile, angle, decode) {
  const shortTerm = decode.terms && decode.terms[0] ? decode.terms[0].shortLabel : '新機能';
  const headline = `${angle.matchedKeywords[0] || '現場'}の裏側。開発現場の「${shortTerm}」とは`;
  const subhead = `${profile.name}向けに、一次情報＋現場目線で構成。検出キーワード「${angle.matchedKeywords.join('／') || 'なし'}」を軸にアングルを設計。`;
  return {
    headline,
    subhead,
    pitchBody: `[ダミーAI応答]\n${rawText}\n\n${subhead}`,
    newsletterSubject: `【ご案内】${headline}`,
    newsletterBody: `[ダミーAI応答] ${profile.name} ご担当者様\n\n${subhead}\n\n詳細はピッチページをご覧ください。`,
    videoScript: `[ダミーAI応答]\n0:00-0:05 フック: 「${headline}」\n0:05-0:20 課題提示: 現場の${angle.matchedKeywords[0] || '課題'}\n0:20-0:28 解決の要点を提示\n0:28-0:30 CTA: 詳細はピッチページへ`,
    videoPrompt: `[Dummy AI response] A clean, cinematic 8-second product-announcement style shot related to "${headline}". Modern office/tech setting, soft natural lighting, slow push-in camera movement, professional and trustworthy tone, no on-screen text with unverified numbers.`,
  };
}

// ---------------------------------------------------------------------------
// ⑤ Proposal Builder: メディア向け企画書の生成
// -----------------------------------------------------------------------------
// ビルコム新卒研修資料「メディア向け企画書の構成と作り方」に準拠した7ブロック構成
// （①タイトル ②概要 ③背景・時流 ④クライアントの優位性 ⑤取材可能な素材
//   ⑥提案する切り口 ⑦想定見出し案）に、ビルコム独自の「ニュース7つの要素」
// （時流・実利・実績・大成・技術・新規・季節）をタイトル・見出し案の判断軸として
// 明示的に組み込む。（社内資料調査に基づく仕様。2026年8月時点の調査結果を反映）
// ---------------------------------------------------------------------------
async function generateProposalDocument(rawText, profile, angle, decode) {
  if (isAiEnabled()) {
    // 事前調査ステップ: Web検索で時流・関連ニュース・業界動向などの補足情報を集める。
    // （Web検索はClaude本体のトークン課金とは別に、検索1回ごとに追加課金が発生する点に注意）
    const research = await callClaudeWebSearch({
      system:
        'あなたはPR会社のリサーチャーです。与えられたクライアント発表内容と配信予定メディアの傾向をもとに、' +
        'Web検索を使って、企画書の「社会背景・時流」「記事化の意義」を補強できる最新の関連情報' +
        '（業界動向・関連ニュース・統計・競合の動き等）を調べてください。' +
        '見つけた情報は必ず出典（サイト名・URL）とセットで簡潔にまとめてください。' +
        '検索しても関連情報が見つからない場合は、無理に情報を作らず「関連する最新情報は見つからなかった」と' +
        '正直に報告してください。',
      prompt:
        `【配信予定メディア】${profile.name}（${profile.segment}）\n` +
        `【元の入力文（クライアント発表内容）】\n${rawText}\n\n` +
        'この発表内容が「なぜ今、このメディアの読者にとって記事化する意味があるのか」を補強する' +
        '最新の時流・業界動向・関連ニュースを検索し、要点を箇条書きでまとめてください。',
      maxTokens: 2048,
      maxUses: 5,
    });
    const researchNotes = research.__error
      ? '（Web検索は今回利用できませんでした。エラー: ' + research.__error + '）'
      : (research.text || '（関連する最新情報は見つかりませんでした）');
    const researchSources = research.__error ? [] : (research.sources || []);

    const result = await callClaudeJson({
      system:
        'あなたはビルコム株式会社のシニアPRプランナーです。以下のビルコム独自メソッドに厳密に従って、' +
        '「メディア向け企画書」を作成してください。\n\n' +
        '【ビルコム独自メソッド：ニュース7つの要素】\n' +
        '①時流要素＝世の中で起こっている出来事・事柄に関するニュース\n' +
        '②実利要素＝読者の実利に基づくニュース\n' +
        '③実績要素＝成功実績に基づくニュース\n' +
        '④大成要素＝将来の効果・発展・成長が見込めるニュース\n' +
        '⑤技術要素＝優れた技術に関するニュース\n' +
        '⑥新規要素＝今までにない新しいニュース\n' +
        '⑦季節要素＝四季・時節を汲んだニュース\n' +
        'タイトル・見出し案を作る際は、上記7要素のうち2つ以上を意識的に組み合わせ、' +
        'どの要素を使ったかを"newsElements"に明記してください。\n\n' +
        '【メディア向け企画書の定義（ビルコム新卒研修資料より）】\n' +
        '「メディア向け企画書＝キャラバンやメールなど、個別に提案する際に使用する企画書' +
        '（特定のメディア・記者向けにカスタマイズされているもの）。メディアの先にいる『読者』を' +
        '想定した企画作りが重要」\n\n' +
        '下記の【Web調査メモ】は事前にWeb検索で調べた最新の時流・関連情報です。' +
        '「③背景・時流」「⑥提案する切り口」に、関連する内容があれば積極的に活用し、' +
        'なぜ今このメディアで記事化する意味があるのかを具体的に補強してください。' +
        'Web調査メモに無い事実は創作しないでください。\n\n' +
        '誇張・未確認の数値（存在しない統計・実績等）は絶対に創作しないでください。入力文に無い事実は' +
        '「要確認」「クライアントに要ヒアリング」等と明記し、断定しないでください。',
      prompt:
        `【配信予定メディア】${profile.name}（${profile.segment}）\n【メディアのトーン】${profile.tone}\n\n` +
        `【元の入力文（クライアント発表内容）】\n${rawText}\n\n` +
        `【アングル分析結果】${angle.reasoning}\n【推奨アングル】${angle.suggestedAngle}\n` +
        `【一致キーワード】${(angle.matchedKeywords || []).join('、') || 'なし'}\n\n` +
        `【デコードされた専門用語】${(decode.terms || []).map((t) => `${t.term}=${t.shortLabel}`).join('、') || 'なし'}\n\n` +
        `【Web調査メモ（事前のWeb検索結果）】\n${researchNotes}\n\n` +
        '上記を踏まえ、「①タイトル ②概要 ③背景・時流 ④クライアントの優位性 ' +
        '⑤取材可能な素材 ⑥提案する切り口 ⑦想定見出し案」に相当する企画書の内容を生成してください。' +
        'scheduleNoteには「配信スケジュールはクライアント・広報事務局と別途調整が必要」という趣旨を記載してください。',
      maxTokens: 32000,
      schema: PROPOSAL_SCHEMA,
      toolName: 'submit_proposal',
    });
    if (!result.__error) {
      return {
        aiMode: 'real',
        ...normalizeProposal(result),
        researchNotes,
        sources: researchSources,
      };
    }
  }
  return { aiMode: 'mock', ...mockProposalDocument(rawText, profile, angle, decode), sources: [] };
}

function normalizeProposal(r) {
  return {
    title: r.title || '',
    newsElements: Array.isArray(r.newsElements) ? r.newsElements : [],
    summary: r.summary || '',
    background: r.background || '',
    clientStrength: r.clientStrength || '',
    availableMaterials: Array.isArray(r.availableMaterials) ? r.availableMaterials : [],
    proposedAngle: r.proposedAngle || '',
    headlineIdeas: Array.isArray(r.headlineIdeas) ? r.headlineIdeas : [],
    scheduleNote: r.scheduleNote || '配信スケジュールはクライアント・広報事務局と別途調整が必要です。',
  };
}

function mockProposalDocument(rawText, profile, angle, decode) {
  const kw = angle.matchedKeywords && angle.matchedKeywords[0] ? angle.matchedKeywords[0] : '新発表';
  return {
    title: `[ダミーAI応答] ${kw}が拓く、${profile.segment}の新しいかたち`,
    newsElements: ['新規要素', '時流要素'],
    summary: `[ダミーAI応答] ${profile.name}向けの企画概要（3〜4行想定）。${rawText.slice(0, 60)}...`,
    background: '[ダミーAI応答] 社会背景・時流（ダミー）。本番ではAIが入力文と最新動向を踏まえて生成します。',
    clientStrength: '[ダミーAI応答] クライアントの独自優位性（ダミー）。',
    availableMaterials: ['[ダミーAI応答] 担当者インタビュー（要確認）', '[ダミーAI応答] 現場写真・資料（要確認）'],
    proposedAngle: angle.suggestedAngle || '[ダミーAI応答] 提案する切り口（ダミー）',
    headlineIdeas: [
      `[ダミーAI応答] ${kw}の裏側、${profile.segment}の現場から`,
      `[ダミーAI応答] いま${profile.segment}で起きていること`,
    ],
    scheduleNote: '配信スケジュールはクライアント・広報事務局と別途調整が必要です。（ダミー）',
  };
}

// ---------------------------------------------------------------------------
// プレースメント（掲載確度）判定 — AIではなく決定的なルールベース処理。
// アングル一致度と独自性チェックの結果を組み合わせた参考指標（本番では要検証・調整）。
// ---------------------------------------------------------------------------
function computePlacement(angleLevel, originalityLevel) {
  if (angleLevel === 'high' && originalityLevel !== '高') {
    return { level: '高', reasoning: 'アングル一致度が高く、過去記事との類似度も低いため掲載確度は高いと推定。' };
  }
  if (angleLevel === 'low' && originalityLevel === '高') {
    return { level: '低', reasoning: 'アングル一致度が低く、かつ過去記事と類似度が高いため掲載確度は低いと推定。' };
  }
  return { level: '中', reasoning: 'アングル一致度・独自性のいずれかに課題があるため、掲載確度は中程度と推定。' };
}

module.exports = {
  angleAnalysis,
  decodeJargon,
  originalityCheck,
  generateOutputs,
  generateProposalDocument,
  computePlacement,
};

// ============================================================================
// mediaProfiles.js
// -----------------------------------------------------------------------------
// このファイルが「MRM本番連携」に置き換わる場所です（開発チーム向け注記）。
//
// 現在: PTCジャパン向けのサンプルメディア4媒体をハードコードしたスタブデータ。
// 将来: MRM APIから対象メディアの segment / keywords / pastMessages（過去掲載見出し・
//       過去のリジェクト理由ログなど）を動的取得する関数に差し替える。
//       想定シグネチャ: async function getMediaProfiles(clientId) -> MediaProfile[]
//
// AUDIENCE_CONFIGS は「メディア以外の対象（CXO／採用候補者／代理店・SIer）」を
// 将来追加するための拡張ポイントです。現在は media のみ enabled:true。
// 新しいオーディエンスを追加する場合、下記のように profiles + formats を
// 定義するだけでよく、server/aiPipeline.js のロジック変更は不要な設計です。
// ============================================================================

const MEDIA_PROFILES = [
  {
    id: 'monoist',
    name: 'MONOist／日経クロステック',
    segment: '製造業DX担当',
    keywords: ['工数', 'トレーサビリティ', '設計', '製造業', 'DX', '現場'],
    tone: '実務者向け・一次情報＋数字を重視。専門用語は噛み砕きつつも技術的信頼性を保つ。',
    pastMessages: [
      '設計工数を削減する「デジタル母子手帳」とは',
      '製造業のDXが進まない本当の理由、現場のリアル',
      'CADデータの散在問題、どう解決するか',
    ],
  },
  {
    id: 'nikkeibiz',
    name: '日経ビジネス',
    segment: '経営・産業部',
    keywords: ['経営', '投資', '競争力', 'グローバル', '事業戦略', '生産性'],
    tone: '経営層の意思決定に資する視点。数字・比較・業界動向を重視。',
    pastMessages: [
      '製造業DX投資、失敗する企業の共通点',
      '日本企業の競争力を左右する「見えない設計データ」',
      'サプライチェーン混乱、対応できた企業の差',
    ],
  },
  {
    id: 'candriver',
    name: 'Car and Driver',
    segment: '自動車担当',
    keywords: ['自動車', '車両開発', '設計変更', 'サプライヤー', '品質'],
    tone: '製品・技術トレンドに強い関心。エンドユーザー視点も交える。',
    pastMessages: [
      '車両開発の裏側、設計変更はどう管理されているか',
      '自動車業界のソフトウェア化がもたらす開発の変化',
    ],
  },
  {
    id: 'nikkan',
    name: '日刊工業新聞',
    segment: '製造業担当',
    keywords: ['製造業', '設備', '生産性', 'IoT', '中堅企業', 'DX投資'],
    tone: '業界専門紙。具体的な導入事例・数値・企業名を重視。',
    pastMessages: [
      '中堅製造業のDX投資、費用対効果の見極め方',
      '設計変更履歴の一元管理、現場の負担はどう減るか',
    ],
  },
];

// 将来追加予定のオーディエンス（現在は無効化・スキーマのみ）
const AUDIENCE_CONFIGS = {
  media: {
    label: 'メディア',
    icon: '📰',
    enabled: true,
    profiles: MEDIA_PROFILES,
    formats: [
      { id: 'pitch', icon: '📄', label: 'ピッチページ' },
      { id: 'newsletter', icon: '✉️', label: 'ニュースレター' },
      { id: 'video', icon: '🎬', label: '動画ピッチ' },
    ],
    urlSegment: 'media',
  },
  cxo: {
    label: 'CXO',
    icon: '💼',
    enabled: false,
    profiles: [],
    formats: [],
    urlSegment: 'cxo',
    // TODO(dev): 想定キーワード軸 = 経営インパクト／投資対効果／競合優位性
    // TODO(dev): 想定フォーマット = エグゼクティブ・ワンページ／投資対効果サマリー
  },
  talent: {
    label: '採用候補者',
    icon: '🎓',
    enabled: false,
    profiles: [],
    formats: [],
    urlSegment: 'talent',
    // TODO(dev): 想定キーワード軸 = 働き方／カルチャー／成長機会
    // TODO(dev): 想定フォーマット = カルチャーストーリー／募集職種ティーザー
  },
  partner: {
    label: '代理店・SIer',
    icon: '🤝',
    enabled: false,
    profiles: [],
    formats: [],
    urlSegment: 'partner',
    // TODO(dev): 想定キーワード軸 = 販売しやすさ／顧客提案力／導入支援体制
    // TODO(dev): 想定フォーマット = セールスシート／パートナー向けデッキ
  },
};

// ---------------------------------------------------------------------------
// メディアの動的追加（暫定機能）
// -----------------------------------------------------------------------------
// MRM本番連携までの間、「登録済み4媒体」に縛られず任意のメディアを配信先として
// 選べるようにするための暫定機能。ユーザーがUI上で媒体名・分野・関心キーワードを
// 入力すると、この関数でMEDIA_PROFILES配列に追加する（プロセスメモリ上のみ・
// サーバー再起動で消える。永続化やMRM全media DBとの連携は本番実装で対応）。
// pastMessages（過去掲載実績）が無いため、Originality Guardの精度は落ちる。
// ---------------------------------------------------------------------------
function addMediaProfile({ name, segment, keywords }) {
  const id = 'custom_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const profile = {
    id,
    name: String(name || '').trim() || '（媒体名未入力）',
    segment: String(segment || '').trim() || '未分類',
    keywords: Array.isArray(keywords)
      ? keywords
      : String(keywords || '').split(/[,、,\s]+/).filter(Boolean),
    tone: 'ユーザー追加媒体（過去実績データなし）。汎用的なトーンで生成します。',
    pastMessages: [],
  };
  MEDIA_PROFILES.push(profile);
  return profile;
}

module.exports = { MEDIA_PROFILES, AUDIENCE_CONFIGS, addMediaProfile };

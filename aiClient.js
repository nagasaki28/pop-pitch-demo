// ============================================================================
// aiClient.js
// -----------------------------------------------------------------------------
// Anthropic Claude API の薄いラッパー。
//
// - .env に ANTHROPIC_API_KEY が設定されていれば実際にAPIを呼び出す（本番AIモード）。
// - 未設定の場合は isAiEnabled() が false を返し、呼び出し側（aiPipeline.js）が
//   ダミーAIモードにフォールバックする。
//
// モデル名は .env の ANTHROPIC_MODEL で上書き可能（既定値は下記 DEFAULT_MODEL）。
// ============================================================================

const DEFAULT_MODEL = 'claude-sonnet-5';

let Anthropic = null;
let client = null;

function isAiEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

function getClient() {
  if (!isAiEnabled()) return null;
  if (!client) {
    // 遅延require: APIキーが無い環境（ダミーモードのみで動かす場合）でも
    // パッケージ未使用時にエラーで落ちないようにする。
    Anthropic = require('@anthropic-ai/sdk');
    client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return client;
}

/**
 * Claudeの「ツール呼び出し（Tool Use）」機能を使い、指定したJSONスキーマに厳密に従う
 * 構造化データを取得する。テキストとしてJSONを書かせて後からパースする方式（旧実装）は、
 * 出力が長くなるとフェンス（```json）の付け忘れや、途中で応答が切れて壊れたJSONになる
 * 問題が頻発したため、より確実なTool Use方式に切り替えている。
 * 失敗時は { __error: string } を返す（呼び出し側でダミーへのフォールバック判断に使う）。
 *
 * @param {object} params
 * @param {string} params.system - システムプロンプト（振る舞いの指示。JSON形式の指示は不要）
 * @param {string} params.prompt - ユーザープロンプト
 * @param {number} [params.maxTokens=1024]
 * @param {object} params.schema - JSON Schema（tools[].input_schema として渡す）
 * @param {string} [params.toolName='submit_result']
 */
async function callClaudeJson({ system, prompt, maxTokens = 1024, schema, toolName = 'submit_result' }) {
  const c = getClient();
  if (!c) return { __error: 'AI_DISABLED' };

  try {
    const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
    const res = await c.messages.create({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: prompt }],
      tools: [
        {
          name: toolName,
          description: '分析・生成結果を指定のスキーマ通りに返すためのツール。必ずこのツールを呼び出すこと。',
          input_schema: schema,
        },
      ],
      tool_choice: { type: 'tool', name: toolName },
    });

    if (res.stop_reason === 'max_tokens') {
      // eslint-disable-next-line no-console
      console.error('[aiClient] 警告: max_tokensで応答が途中で切れました（ツール呼び出し自体が途中で切れています）。maxTokensを増やしてください。');
    }

    const toolUse = (res.content || []).find((b) => b.type === 'tool_use' && b.name === toolName);
    if (!toolUse) {
      return { __error: 'ツール呼び出しが見つかりませんでした（stop_reason: ' + res.stop_reason + '）。' };
    }
    // SDKがtool_use.inputを構造化済みオブジェクトとして返すため、JSON.parseは不要。
    return toolUse.input;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[aiClient] Claude API呼び出しエラー:', err && err.status, err && err.message, err && err.error ? JSON.stringify(err.error) : '');
    return { __error: err.message || String(err) };
  }
}

/**
 * Claudeの組み込みWebサーチツール（web_search）を使い、ネット上の補足情報（時流・関連ニュース等）
 * を調べさせ、根拠となった参照元URLとともにテキストで受け取る。
 * 検索の実行自体はAnthropic側がAPI呼び出し内で行うため、こちらでfetch等を実装する必要はない。
 * 注意: Web検索はClaude本体のトークン課金とは別に、検索1回ごとに追加課金が発生する
 * （max_usesで1リクエストあたりの検索回数上限を設定）。
 * 失敗時は { __error: string } を返す。
 *
 * @param {object} params
 * @param {string} params.system
 * @param {string} params.prompt
 * @param {number} [params.maxTokens=2048]
 * @param {number} [params.maxUses=5] - 1回のリクエストで許容する検索回数の上限
 */
async function callClaudeWebSearch({ system, prompt, maxTokens = 2048, maxUses = 5 }) {
  const c = getClient();
  if (!c) return { __error: 'AI_DISABLED' };

  try {
    const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
    const messages = [{ role: 'user', content: prompt }];
    let res = await c.messages.create({
      model,
      max_tokens: maxTokens,
      system,
      messages,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: maxUses }],
    });

    // 検索に時間がかかり pause_turn で返ってきた場合は、そのまま続きを取得する（最大2回まで）。
    let continuations = 0;
    while (res.stop_reason === 'pause_turn' && continuations < 2) {
      messages.push({ role: 'assistant', content: res.content });
      res = await c.messages.create({
        model,
        max_tokens: maxTokens,
        system,
        messages,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: maxUses }],
      });
      continuations += 1;
    }

    const text = (res.content || [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();

    // 引用元URLを収集（textブロックのcitationsと、web_search_tool_resultブロックの両方から）。
    const sources = [];
    const seen = new Set();
    const addSource = (url, title) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      sources.push({ url, title: title || url });
    };
    for (const block of res.content || []) {
      if (block.type === 'text' && Array.isArray(block.citations)) {
        for (const c2 of block.citations) {
          if (c2 && c2.url) addSource(c2.url, c2.title);
        }
      }
      if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
        for (const item of block.content) {
          if (item && item.url) addSource(item.url, item.title);
        }
      }
    }

    return { text, sources };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[aiClient] Web検索エラー:', err && err.status, err && err.message, err && err.error ? JSON.stringify(err.error) : '');
    return { __error: err.message || String(err) };
  }
}

module.exports = { isAiEnabled, callClaudeJson, callClaudeWebSearch, DEFAULT_MODEL };

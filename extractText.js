// ============================================================================
// extractText.js
// -----------------------------------------------------------------------------
// アップロードされたファイルからテキストを抽出する。
// サーバーサイドで動くようになったため、v2デモ（クライアント側 .txt/.md のみ）から
// 拡張し、.pdf / .docx にも対応済み。
// ============================================================================

const path = require('path');

async function extractText(file) {
  const ext = path.extname(file.originalname).toLowerCase();

  if (ext === '.txt' || ext === '.md') {
    return file.buffer.toString('utf-8');
  }

  if (ext === '.pdf') {
    const pdfParse = require('pdf-parse');
    const data = await pdfParse(file.buffer);
    return data.text;
  }

  if (ext === '.docx') {
    const mammoth = require('mammoth');
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    return result.value;
  }

  throw new Error(`未対応のファイル形式です: ${ext}（対応形式: .txt / .md / .pdf / .docx）`);
}

module.exports = { extractText };

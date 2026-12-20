#!/usr/bin/env node
/**
 * 可选独立生图辅助脚本（供非 Antigravity 宿主如 Claude Code / Codex / Cursor / DSH 在无内置生图工具时使用）
 * Antigravity 用户无需本脚本：直接由内置 image-generator 子代理走 Antigravity 额度零配置完成。
 *
 * 用法：
 *   GEMINI_API_KEY=xxx node scripts/generate-image.mjs \
 *     --prompt="保持人物五官和背景不变，换上参考图中的外套" \
 *     --image="path/to/person.jpg" \
 *     --image="path/to/garment.jpg" \
 *     --out="data/generated/outfit_01.png"
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const images = [];
let prompt = '';
let outPath = '';
let model = process.env.STYLE_STUDIO_IMAGE_MODEL || 'gemini-2.5-flash-image';

for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a.startsWith('--prompt=')) prompt = a.slice('--prompt='.length);
  else if (a === '--prompt' && args[i + 1]) prompt = args[++i];
  else if (a.startsWith('--image=')) images.push(a.slice('--image='.length));
  else if (a === '--image' && args[i + 1]) images.push(args[++i]);
  else if (a.startsWith('--out=')) outPath = a.slice('--out='.length);
  else if (a === '--out' && args[i + 1]) outPath = args[++i];
  else if (a.startsWith('--model=')) model = a.slice('--model='.length);
}

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error('[style-studio] 缺少 GEMINI_API_KEY 环境变量。如果你在 Antigravity 内运行，请直接使用内置 image-generator 无需本脚本。');
  process.exit(1);
}
if (!prompt || !outPath) {
  console.error('用法: node scripts/generate-image.mjs --prompt="..." --image="a.jpg" [--image="b.jpg"] --out="out.png"');
  process.exit(1);
}

function guessMime(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

const parts = [{ text: prompt }];
for (const imgPath of images) {
  const buf = fs.readFileSync(imgPath);
  parts.push({
    inlineData: {
      mimeType: guessMime(imgPath),
      data: buf.toString('base64'),
    },
  });
}

const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
const resp = await fetch(endpoint, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    contents: [{ parts }],
    generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
  }),
});

if (!resp.ok) {
  const errText = await resp.text();
  console.error(`[style-studio] Gemini API 请求失败 (${resp.status}): ${errText.slice(0, 500)}`);
  process.exit(1);
}

const json = await resp.json();
const candidateParts = json?.candidates?.[0]?.content?.parts || [];
const imgPart = candidateParts.find((p) => p?.inlineData?.data);
if (!imgPart) {
  console.error('[style-studio] 响应中未返回图片数据:', JSON.stringify(json).slice(0, 500));
  process.exit(1);
}

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, Buffer.from(imgPart.inlineData.data, 'base64'));
console.log(JSON.stringify({ ok: true, outPath: path.resolve(outPath), mimeType: imgPart.inlineData.mimeType }));

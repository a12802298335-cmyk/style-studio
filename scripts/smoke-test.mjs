#!/usr/bin/env node
/**
 * 端到端真实链路冒烟测试：
 * 1) 验证 StyleStudioStore（档案、上传图片、分析报告、换装/发型/眼镜对比项、导出离线 HTML）
 * 2) 验证 MCP Server stdio 握手、listTools、listResources、readResource(ui://)、open_style_studio
 * 3) 验证 --web-only 本地 HTTP 工作台可访问并返回完整 HTML 与 JSON API
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StyleStudioStore } from '../src/store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'style-studio-smoke-'));

// 1x1 像素透明 PNG
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function runStoreTest() {
  const store = new StyleStudioStore(tmpDir);
  const ws0 = store.getWorkspace();
  assert.equal(ws0.profiles.length, 1);

  const uploadedBody = store.saveBase64Asset({
    role: 'body',
    filename: 'body_front.png',
    dataUrl: TINY_PNG_DATA_URL,
  });
  const uploadedBodySide = store.saveBase64Asset({
    role: 'body',
    filename: 'body_side.png',
    dataUrl: TINY_PNG_DATA_URL,
  });
  assert.ok(fs.existsSync(uploadedBody.path));
  assert.ok(fs.existsSync(uploadedBodySide.path));
  const wsAfterMulti = store.getWorkspace();
  assert.equal(wsAfterMulti.profiles[0].bodyPhotoPaths.length, 2);
  assert.equal(wsAfterMulti.profiles[0].bodyPhotoPath, uploadedBody.path);

  store.saveProfile({ profileId: ws0.activeProfileId, setPrimaryBodyPhoto: uploadedBodySide.path });
  assert.equal(store.getProfile(ws0.activeProfileId).bodyPhotoPath, uploadedBodySide.path);

  const uploadedFace = store.saveBase64Asset({
    role: 'face',
    filename: 'face.png',
    dataUrl: TINY_PNG_DATA_URL,
  });
  assert.ok(fs.existsSync(uploadedFace.path));

  store.saveAnalysis(ws0.activeProfileId, {
    summary: '测试造型总结：利落简约通勤风',
    body: {
      bodyType: 'H型/直筒',
      proportions: '肩胯基本同宽，腰线偏高',
      recommendOutfits: ['高腰直筒裤', '微落肩西装外套'],
      avoidOutfits: ['过于宽松无腰线的直筒长裙'],
      styleKeywords: ['极简通勤', 'Clean Fit'],
    },
    face: {
      faceShape: '鹅蛋脸',
      facialRatios: '三庭均衡',
      recommendHairstyles: [{ name: '高颅顶锁骨发', reason: '修饰轮廓', promptHint: '自然微卷锁骨发' }],
      recommendGlasses: [{ name: '细钛金多边形框', frameStyle: '金属细框', reason: '轻盈提气场' }],
    },
  });

  const variant = store.addVariant(ws0.activeProfileId, {
    kind: 'outfit',
    title: '卡其色风衣换装测试',
    sourceImagePath: uploadedBody.path,
    resultImagePath: uploadedBody.path,
    notes: '测试点评',
    evaluation: {
      score: 6.5,
      verdict: '慎买需改搭',
      pros: ['肩线利落，袖长合适'],
      cons: ['卡其偏黄略显暗沉', '下摆偏长轻度压身高'],
      suggestions: ['改搭高腰浅色内搭拉高腰线'],
    },
  });
  assert.ok(variant.id);
  assert.equal(variant.evaluation.score, 6.5);
  assert.equal(variant.evaluation.cons.length, 2);

  const imgRead = store.readImageAsDataUrl(uploadedBody.path);
  assert.ok(imgRead.dataUrl.startsWith('data:image/png;base64,'));

  const exported = store.exportStandaloneReport(ws0.activeProfileId);
  assert.ok(fs.existsSync(exported.path));
  assert.ok(exported.bytes > 1000);
  console.log('[PASS] 1/3 Store 持久化、图片安全读取与离线 HTML 导出测试通过');
}

async function runMcpTest() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(PROJECT_ROOT, 'src', 'server.mjs'), `--data_dir=${tmpDir}`],
  });
  const client = new Client({ name: 'smoke-client', version: '1.0.0' }, { capabilities: {} });
  await client.connect(transport);

  const tools = await client.listTools();
  const toolNames = tools.tools.map((t) => t.name);
  assert.ok(toolNames.includes('open_style_studio'));
  assert.ok(toolNames.includes('style_query_knowledge'));
  assert.ok(toolNames.includes('style_save_analysis'));
  assert.ok(toolNames.includes('style_add_variant'));
  assert.ok(toolNames.includes('style_open_web_workbench'));

  const kbRes = await client.callTool({ name: 'style_query_knowledge', arguments: { domain: 'color', keyword: '深冬' } });
  assert.ok(kbRes.structuredContent?.seasons?.length >= 1);

  const hairKb = await client.callTool({ name: 'style_query_knowledge', arguments: { domain: 'hairstyles', gender: '男' } });
  assert.equal(hairKb.structuredContent?.hairstyles?.length, 18);

  const eyeKb = await client.callTool({ name: 'style_query_knowledge', arguments: { domain: 'eyewear' } });
  assert.equal(eyeKb.structuredContent?.frames?.length, 20);

  const resources = await client.listResources();
  assert.ok(resources.resources.some((r) => r.uri === 'ui://style-studio/workbench.html'));

  const htmlRes = await client.readResource({ uri: 'ui://style-studio/workbench.html' });
  const htmlText = htmlRes.contents?.[0]?.text || '';
  assert.ok(htmlText.includes('AI 形象顾问') && htmlText.length > 5000);

  const openRes = await client.callTool({ name: 'open_style_studio', arguments: {} });
  assert.ok(openRes.structuredContent?.workspace?.profiles?.length === 1);

  await client.close();
  console.log(`[PASS] 2/3 MCP stdio 握手、${toolNames.length} 个工具及 MCP App ui:// 资源测试通过`);
}

async function runWebServerTest() {
  const port = 18988;
  const child = spawn(
    process.execPath,
    [path.join(PROJECT_ROOT, 'src', 'server.mjs'), '--web-only', `--port=${port}`, `--data_dir=${tmpDir}`],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Web 服务启动超时')), 5000);
      child.stdout.on('data', (chunk) => {
        if (chunk.toString().includes(`127.0.0.1:${port}`)) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Web 服务提前退出: ${code}`));
      });
    });

    const pageRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(pageRes.status, 200);
    const pageHtml = await pageRes.text();
    assert.ok(pageHtml.includes('AI 形象顾问'));

    const stateRes = await fetch(`http://127.0.0.1:${port}/api/state`);
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    assert.equal(stateJson.profiles.length, 1);

    console.log('[PASS] 3/3 跨 Agent 独立 Web 工作台 HTTP 接口测试通过');
  } finally {
    child.kill();
  }
}

try {
  await runStoreTest();
  await runMcpTest();
  await runWebServerTest();
  console.log('[ALL PASS] Style Studio 端到端冒烟测试全部通过！');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

#!/usr/bin/env node
/**
 * AI 形象顾问（Style Studio）统一入口：
 * 1) 标准 MCP Server（stdio）+ MCP App（Antigravity 侧边栏 aux_pane + 左侧全局 global）
 * 2) 轻量本地 Web 工作台 HTTP 桥接（供 Claude Code / Codex / Cursor / DSH / Cline 浏览器直连）
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { StyleStudioStore } from './store.mjs';
import { getSeasonByIdOrName, queryStyleKnowledge } from './knowledge.mjs';
import {
  getEngineCapabilities,
  runAnalysisInPlace,
  runBatchStyleInPlace,
  runOutfitInPlace,
  saveLocalEngineConfig,
} from './in_app_engine.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const DATA_DIR = parseArg('data_dir', process.env.STYLE_STUDIO_DATA_DIR || path.join(PROJECT_ROOT, 'data'));
const BASE_PORT = Number(parseArg('port', process.env.STYLE_STUDIO_PORT || '18930'));
const WEB_ONLY = process.argv.includes('--web-only');
const WORKBENCH_HTML_PATH =
  process.env.STYLE_STUDIO_APP_HTML || path.join(PROJECT_ROOT, 'dist', 'workbench.html');
const APP_URI = 'ui://style-studio/workbench.html';

const store = new StyleStudioStore(DATA_DIR);

let webServer = null;
let webServerUrl = '';

function loadWorkbenchHtml() {
  if (fs.existsSync(WORKBENCH_HTML_PATH)) {
    return fs.readFileSync(WORKBENCH_HTML_PATH, 'utf8');
  }
  return `<!doctype html><html lang="zh-CN"><body style="font-family:sans-serif;padding:24px;">
  <h2>Style Studio 前端尚未构建</h2>
  <p>请在项目目录执行 <code>npm run build:web</code> 后重试。</p>
  </body></html>`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 28 * 1024 * 1024) {
        reject(new Error('请求体超过 28MB 限制'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function ensureWebServer() {
  if (webServer && webServerUrl) return webServerUrl;

  const handler = async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/workbench.html')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(loadWorkbenchHtml());
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/state') {
        sendJson(res, 200, store.getWorkspace());
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/profile') {
        const body = await readJsonBody(req);
        if (body.action === 'activate') {
          store.setActiveProfile(body.profileId);
        } else if (body.action === 'delete') {
          store.deleteProfile(body.profileId);
        } else {
          store.saveProfile(body);
        }
        sendJson(res, 200, store.getWorkspace());
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/upload') {
        const body = await readJsonBody(req);
        const saved = store.saveBase64Asset(body);
        sendJson(res, 200, { saved, workspace: store.getWorkspace() });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/image') {
        const body = await readJsonBody(req);
        const img = store.readImageAsDataUrl(body.path);
        sendJson(res, 200, img);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/variant/favorite') {
        const body = await readJsonBody(req);
        store.toggleFavorite(body.profileId, body.variantId);
        sendJson(res, 200, store.getWorkspace());
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/variant/delete') {
        const body = await readJsonBody(req);
        store.deleteVariant(body.profileId, body.variantId);
        sendJson(res, 200, store.getWorkspace());
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/export') {
        const body = await readJsonBody(req);
        const exported = store.exportStandaloneReport(body.profileId);
        sendJson(res, 200, exported);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/run/analysis') {
        const body = await readJsonBody(req);
        const result = await runAnalysisInPlace(store, body.profileId);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/run/outfit') {
        const body = await readJsonBody(req);
        const result = await runOutfitInPlace(store, body);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/run/batch') {
        const body = await readJsonBody(req);
        const result = await runBatchStyleInPlace(store, body);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/knowledge') {
        const body = await readJsonBody(req);
        sendJson(res, 200, queryStyleKnowledge(body));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/engine-config') {
        sendJson(res, 200, getEngineCapabilities(store.dataDir));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/engine-config') {
        const body = await readJsonBody(req);
        sendJson(res, 200, saveLocalEngineConfig(store.dataDir, body));
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      sendJson(res, 400, { error: err?.message || String(err) });
    }
  };

  const server = http.createServer(handler);
  let port = BASE_PORT;
  for (let i = 0; i < 15; i += 1) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
      webServer = server;
      webServerUrl = `http://127.0.0.1:${port}`;
      return webServerUrl;
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        port += 1;
        continue;
      }
      throw err;
    }
  }
  throw new Error('无法找到可用本地端口启动 Web 工作台');
}

function createMcpServer() {
  const server = new McpServer({
    name: 'style-studio',
    version: '1.0.0',
  });

  // 1. 注册 MCP App UI 资源
  server.resource(
    'style-studio-workbench',
    APP_URI,
    {
      mimeType: 'text/html;profile=mcp-app',
      description: 'AI 形象顾问交互工作台（形体分析、一键换装、发型实验室、眼镜试戴间）',
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: APP_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: loadWorkbenchHtml(),
        },
      ],
    }),
  );

  // 2. 打开 MCP App 侧边栏/全局入口
  server.registerTool(
    'open_style_studio',
    {
      title: 'AI 形象顾问',
      description:
        '打开或刷新「AI 形象顾问（Style Studio）」侧边栏交互工作台，查看人物档案、形体/脸型分析报告、换装滑块对比、多发型与眼镜四宫格对比。',
      inputSchema: {
        tab: z
          .enum(['profile', 'outfit', 'hairstyle', 'glasses'])
          .optional()
          .describe('默认定位的标签页'),
      },
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'AI 形象顾问', hideFloatingComposer: true },
          ],
        },
      },
    },
    async (args = {}) => {
      const ws = store.getWorkspace();
      const active = ws.profiles.find((p) => p.id === ws.activeProfileId) || ws.profiles[0];
      return {
        content: [
          {
            type: 'text',
            text: `已打开 AI 形象顾问工作台。当前档案：「${active.name}」（体型：${active.analysis?.body?.bodyType || '待分析'}，脸型：${active.analysis?.face?.faceShape || '待分析'}，试穿对比记录：${active.variants.length} 条）。`,
          },
        ],
        structuredContent: {
          initialTab: args.tab || 'profile',
          workspace: ws,
        },
      };
    },
  );

  // 3. 启动本地 Web 工作台（兼容 Claude Code / Cursor / Codex / DSH）
  server.registerTool(
    'style_open_web_workbench',
    {
      title: '打开浏览器版形象工作台',
      description:
        '启动本地 HTTP 版 AI 形象顾问工作台并返回 URL（适用于 Claude Code、Cursor、Codex、DSH 等非 MCP App 宿主）。',
      inputSchema: {},
    },
    async () => {
      const url = await ensureWebServer();
      return {
        content: [
          {
            type: 'text',
            text: `本地 Web 工作台已就绪：${url}\n你可以在浏览器中打开该地址上传照片、查看分析报告与对比效果。`,
          },
        ],
        structuredContent: { url, dataDir: DATA_DIR },
      };
    },
  );

  // 4. 获取工作区状态（模型与 App 均可调用）
  server.registerTool(
    'style_get_workspace',
    {
      title: '读取形象档案与对比记录',
      description: '读取所有人物形象档案、照片绝对路径、已存形体/脸型分析报告及试穿/发型/眼镜对比记录。',
      inputSchema: {},
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async () => {
      const ws = store.getWorkspace();
      return {
        content: [{ type: 'text', text: JSON.stringify(ws, null, 2) }],
        structuredContent: ws,
      };
    },
  );

  // 5. 创建或更新人物档案
  server.registerTool(
    'style_save_profile',
    {
      title: '保存或更新人物形象档案',
      description: '保存人物基础信息、全身照路径、正面人脸照路径或衣服素材图路径。',
      inputSchema: {
        profileId: z.string().optional(),
        createNew: z.boolean().optional(),
        activateOnly: z.boolean().optional(),
        deleteProfile: z.boolean().optional(),
        name: z.string().optional(),
        gender: z.string().optional(),
        heightCm: z.union([z.string(), z.number()]).optional(),
        weightKg: z.union([z.string(), z.number()]).optional(),
        styleNote: z.string().optional(),
        bodyPhotoPath: z.string().optional(),
        bodyPhotoPaths: z.array(z.string()).optional(),
        setPrimaryBodyPhoto: z.string().optional(),
        removeBodyPhotoPath: z.string().optional(),
        facePhotoPath: z.string().optional(),
        facePhotoPaths: z.array(z.string()).optional(),
        setPrimaryFacePhoto: z.string().optional(),
        removeFacePhotoPath: z.string().optional(),
        garmentPaths: z.array(z.string()).optional(),
        addGarmentPath: z.string().optional(),
        removeGarmentPath: z.string().optional(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      if (args.activateOnly && args.profileId) {
        store.setActiveProfile(args.profileId);
      } else if (args.deleteProfile && args.profileId) {
        store.deleteProfile(args.profileId);
      } else {
        store.saveProfile(args);
      }
      const ws = store.getWorkspace();
      return {
        content: [{ type: 'text', text: `形象档案已更新，当前激活档案 ID: ${ws.activeProfileId}` }],
        structuredContent: ws,
      };
    },
  );

  // 6. 保存形体与五官脸型分析报告（支持骨格诊断 / 12季型色卡 / 8大颜类型 / 场合穿搭公式）
  const colorSwatchSchema = z.object({
    name: z.string(),
    hex: z.string(),
  });
  const hairstyleRecSchema = z.object({
    name: z.string(),
    reason: z.string(),
    promptHint: z.string().optional(),
  });
  const glassesRecSchema = z.object({
    name: z.string(),
    frameStyle: z.string().optional(),
    reason: z.string(),
    promptHint: z.string().optional(),
  });

  server.registerTool(
    'style_save_analysis',
    {
      title: '保存形体与五官脸型专业诊断报告',
      description:
        '将结合专业知识库分析后的形体/骨格诊断、12季型个人色彩（含HEX色卡）、五官脸型/颜类型、推荐发型、推荐镜框与场合穿搭公式保存到当前档案。',
      inputSchema: {
        profileId: z.string().optional(),
        summary: z.string().optional().describe('一句话整体形象定位总结'),
        seasonalColor: z
          .object({
            seasonId: z.string().optional(),
            seasonName: z.string().optional(),
            undertone: z.string().optional(),
            reason: z.string().optional(),
            bestColors: z.array(colorSwatchSchema).optional(),
            avoidColors: z.array(colorSwatchSchema).optional(),
            metalsAndFrames: z.array(z.string()).optional(),
          })
          .optional(),
        body: z
          .object({
            bodyType: z.string().optional(),
            skeletalType: z.string().optional().describe('日本三大骨格：直线型 Straight / 波浪型 Wave / 自然型 Natural'),
            proportions: z.string().optional(),
            shoulderLine: z.string().optional(),
            necklines: z.array(z.string()).optional(),
            fabrics: z.array(z.string()).optional(),
            strengths: z.array(z.string()).optional(),
            recommendOutfits: z.array(z.string()).optional(),
            avoidOutfits: z.array(z.string()).optional(),
            styleKeywords: z.array(z.string()).optional(),
            outfitFormulas: z.array(z.string()).optional(),
          })
          .optional(),
        face: z
          .object({
            faceShape: z.string().optional(),
            faceType8: z.string().optional().describe('日本 8 大颜类型（如 清新自然型 / 柔和知性型 / 酷感休闲型 等）'),
            curveAndScale: z.string().optional().describe('曲直与五官量感判定'),
            facialRatios: z.string().optional(),
            features: z.array(z.string()).optional(),
            recommendHairstyles: z.array(hairstyleRecSchema).optional(),
            avoidHairstyles: z.array(z.string()).optional(),
            recommendGlasses: z.array(glassesRecSchema).optional(),
            avoidGlasses: z.array(z.string()).optional(),
          })
          .optional(),
      },
    },
    async (args) => {
      const { profileId, ...analysis } = args;
      // 如果传入了 seasonId/seasonName 但未填全 HEX 色卡，自动从专业色彩库补齐
      if (analysis.seasonalColor && (!analysis.seasonalColor.bestColors || analysis.seasonalColor.bestColors.length === 0)) {
        const hit = getSeasonByIdOrName(analysis.seasonalColor.seasonId || analysis.seasonalColor.seasonName);
        if (hit) {
          analysis.seasonalColor = {
            ...hit,
            seasonId: hit.id,
            seasonName: hit.name,
            ...analysis.seasonalColor,
            bestColors: hit.bestColors,
            avoidColors: hit.avoidColors,
            metalsAndFrames: hit.metalsAndFrames,
          };
        }
      }
      const profile = store.saveAnalysis(profileId, analysis);
      return {
        content: [
          {
            type: 'text',
            text: `已保存「${profile.name}」的专业形象诊断报告（骨格：${profile.analysis?.body?.skeletalType || '未填'}，体型：${profile.analysis?.body?.bodyType || '未填'}，季型：${profile.analysis?.seasonalColor?.seasonName || '未填'}，脸型：${profile.analysis?.face?.faceShape || '未填'}）。`,
          },
        ],
        structuredContent: store.getWorkspace(),
      };
    },
  );

  // 6B. 查询内置 6 大专业造型知识库（骨格 / 12季型色彩 / 8大颜类型 / 穿搭公式 / 36款发型库 / 20款镜框库）
  server.registerTool(
    'style_query_knowledge',
    {
      title: '查询专业形象造型知识库',
      description:
        '查询内置 6 大专业结构化造型数据库：日本三大骨格与几何体型(body)、12季型个人色彩与HEX色卡(color)、脸型与8大颜类型(face)、场合穿搭公式(formulas)、36款男女专业发型库含理发师话术(hairstyles)、20款专业镜框库含尺寸与鼻梁参数(eyewear)。',
      inputSchema: {
        domain: z.enum(['all', 'body', 'color', 'face', 'formulas', 'hairstyles', 'eyewear']).optional(),
        keyword: z.string().optional().describe('可选关键词，如 梨形 / 深冬 / 圆脸 / 前刺 / 威灵顿 / 高度数'),
        gender: z.enum(['男', '女', '']).optional().describe('可选按性别筛选发型与镜框库'),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args = {}) => {
      const data = queryStyleKnowledge(args);
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        structuredContent: data,
      };
    },
  );

  // 7. 新增换装/发型/眼镜对比效果图
  server.registerTool(
    'style_add_variant',
    {
      title: '登记换装/发型/眼镜对比效果图',
      description: '将生成的一键换装、换发型或眼镜试戴效果图写入工作台对比墙。',
      inputSchema: {
        profileId: z.string().optional(),
        kind: z.enum(['outfit', 'hairstyle', 'glasses', 'combo']),
        title: z.string(),
        subtitle: z.string().optional(),
        tags: z.array(z.string()).optional(),
        prompt: z.string().optional(),
        sourceImagePath: z.string().optional(),
        garmentImagePath: z.string().optional(),
        resultImagePath: z.string(),
        notes: z.string().optional(),
        evaluation: z
          .object({
            score: z.number().min(0).max(10).optional().describe('客观匹配评分（0-10分，严禁虚高）'),
            verdict: z.string().optional().describe('客观结论：值得入手 / 慎买需改搭 / 建议放弃'),
            pros: z.array(z.string()).optional().describe('客观优点（2-4条，具体到版型/色彩/比例）'),
            cons: z.array(z.string()).optional().describe('真实缺点与短板（2-4条，直指痛点，禁止谄媚）'),
            suggestions: z.array(z.string()).optional().describe('可执行改进建议（1-3条）'),
          })
          .optional(),
        favorite: z.boolean().optional(),
      },
    },
    async (args) => {
      const { profileId, ...variant } = args;
      const item = store.addVariant(profileId, variant);
      return {
        content: [
          {
            type: 'text',
            text: `已登记对比方案「${item.title}」(${item.kind}) -> ${item.resultImagePath}`,
          },
        ],
        structuredContent: { item, workspace: store.getWorkspace() },
      };
    },
  );

  // 8. 收藏/取消收藏方案
  server.registerTool(
    'style_toggle_favorite',
    {
      title: '收藏或取消收藏试穿方案',
      description: '切换某张换装/发型/眼镜对比图的收藏状态。',
      inputSchema: {
        profileId: z.string().optional(),
        variantId: z.string(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      store.toggleFavorite(args.profileId, args.variantId);
      const ws = store.getWorkspace();
      return {
        content: [{ type: 'text', text: `已切换方案 ${args.variantId} 的收藏状态。` }],
        structuredContent: ws,
      };
    },
  );

  // 9. 删除试穿方案
  server.registerTool(
    'style_delete_item',
    {
      title: '删除试穿对比方案',
      description: '从当前形象档案中移除指定的对比记录。',
      inputSchema: {
        profileId: z.string().optional(),
        variantId: z.string(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args) => {
      store.deleteVariant(args.profileId, args.variantId);
      const ws = store.getWorkspace();
      return {
        content: [{ type: 'text', text: `已删除对比方案 ${args.variantId}。` }],
        structuredContent: ws,
      };
    },
  );

  // 10. 导出独立 HTML 形象报告
  server.registerTool(
    'style_export_report',
    {
      title: '导出离线 HTML 形象顾问报告',
      description: '将当前档案的形体/脸型分析与所有对比图打包为单个可离线打开的 HTML 报告。',
      inputSchema: {
        profileId: z.string().optional(),
      },
      _meta: { ui: { visibility: ['model', 'app'] } },
    },
    async (args = {}) => {
      const exported = store.exportStandaloneReport(args.profileId);
      return {
        content: [
          {
            type: 'text',
            text: `已导出离线形象报告：${exported.path} (${(exported.bytes / 1024).toFixed(1)} KB)`,
          },
        ],
        structuredContent: exported,
      };
    },
  );

  // 11. App-only：侧边栏工作台直接上传本地照片
  server.registerTool(
    'style_app_upload_image',
    {
      title: '工作台上传图片',
      description: '内部工具：将工作台拖入的图片落盘到本地 data/uploads/。',
      inputSchema: {
        profileId: z.string().optional(),
        role: z.enum(['body', 'face', 'garment', 'reference']),
        filename: z.string().optional(),
        dataUrl: z.string(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      const saved = store.saveBase64Asset(args);
      return {
        content: [{ type: 'text', text: `已上传 ${saved.path}` }],
        structuredContent: { saved, workspace: store.getWorkspace() },
      };
    },
  );

  // 12. App-only：按需读取本地图片为 Data URL（规避 1 MiB 轨迹限制）
  server.registerTool(
    'style_app_read_image',
    {
      title: '工作台读取本地图片',
      description: '内部工具：将已登记在档案中的本地图片转换为 Data URL 供工作台展示。',
      inputSchema: {
        path: z.string(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      const img = store.readImageAsDataUrl(args.path);
      return {
        content: [{ type: 'text', text: `ok (${img.bytes} bytes)` }],
        structuredContent: img,
      };
    },
  );

  // 13. App-only：插件内一键直接分析形体与五官脸型（零复制粘贴）
  server.registerTool(
    'style_app_run_analysis',
    {
      title: '插件内一键分析形体与脸型',
      description: '内部工具：在插件后台直接完成形体与五官脸型分析并落盘，返回最新工作区。',
      inputSchema: {
        profileId: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args = {}) => {
      const result = await runAnalysisInPlace(store, args.profileId);
      return {
        content: [{ type: 'text', text: result.ok ? `分析完成 (${result.engine})` : `需宿主桥接 (${result.reason})` }],
        structuredContent: { ...result, capabilities: getEngineCapabilities(store.dataDir) },
      };
    },
  );

  // 14. App-only：插件内一键直接虚拟换装（零复制粘贴）
  server.registerTool(
    'style_app_run_outfit',
    {
      title: '插件内一键虚拟换装',
      description: '内部工具：在插件后台直接完成一键虚拟换装并落盘。',
      inputSchema: {
        profileId: z.string().optional(),
        garmentPath: z.string(),
        note: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      const result = await runOutfitInPlace(store, args);
      return {
        content: [{ type: 'text', text: result.ok ? `换装完成 (${result.engine})` : `需宿主桥接 (${result.reason})` }],
        structuredContent: { ...result, capabilities: getEngineCapabilities(store.dataDir) },
      };
    },
  );

  // 15. App-only：插件内一键批量换发型 / 试戴眼镜（零复制粘贴）
  server.registerTool(
    'style_app_run_batch',
    {
      title: '插件内一键换发型或试戴眼镜',
      description: '内部工具：在插件后台直接批量生成发型或镜框试戴对比图并落盘。',
      inputSchema: {
        profileId: z.string().optional(),
        kind: z.enum(['hairstyle', 'glasses', 'combo']),
        basePath: z.string().optional(),
        items: z.array(z.string()),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args) => {
      const result = await runBatchStyleInPlace(store, args);
      return {
        content: [{ type: 'text', text: result.ok ? `生成完成 (${result.engine})` : `需宿主桥接 (${result.reason})` }],
        structuredContent: { ...result, capabilities: getEngineCapabilities(store.dataDir) },
      };
    },
  );

  // 16. App-only：读取/保存本地可选直连引擎配置（全屏页 & 独立浏览器模式用）
  server.registerTool(
    'style_app_engine_config',
    {
      title: '工作台直连引擎配置',
      description: '内部工具：读取或保存本地可选 GEMINI_API_KEY 配置（仅存本地 data/engine.json，不回传明文 Key）。',
      inputSchema: {
        action: z.enum(['get', 'save']).optional(),
        geminiApiKey: z.string().optional(),
        visionModel: z.string().optional(),
        imageModel: z.string().optional(),
      },
      _meta: { ui: { visibility: ['app'] } },
    },
    async (args = {}) => {
      const caps =
        args.action === 'save'
          ? saveLocalEngineConfig(store.dataDir, args)
          : getEngineCapabilities(store.dataDir);
      return {
        content: [{ type: 'text', text: `hasGeminiKey=${caps.hasGeminiKey}` }],
        structuredContent: caps,
      };
    },
  );

  return server;
}

if (WEB_ONLY) {
  const url = await ensureWebServer();
  console.log(`[style-studio] 本地 Web 工作台运行中: ${url}`);
  console.log(`[style-studio] 数据目录: ${DATA_DIR}`);
} else {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

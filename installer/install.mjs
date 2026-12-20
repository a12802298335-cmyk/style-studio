#!/usr/bin/env node
/**
 * Style Studio 跨 Agent 一键安装器
 * 支持：Antigravity / Claude Code / Codex / Cursor / DeepSeek Harness (DSH) / Windsurf / Cline
 *
 * 用法：
 *   node installer/install.mjs --target antigravity
 *   node installer/install.mjs --target claude-code,cursor,codex
 *   node installer/install.mjs --target all [--dry-run]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const HOME = os.homedir();
const SERVER_PATH = path.join(PROJECT_ROOT, 'src', 'server.mjs');
const DATA_DIR = path.join(PROJECT_ROOT, 'data');
const SKILL_SRC = path.join(PROJECT_ROOT, 'skills', 'style-studio', 'SKILL.md');
const LOGO_SRC = path.join(PROJECT_ROOT, 'assets', 'logo.svg');
const SNIPPETS_DIR = path.join(PROJECT_ROOT, 'installer', 'snippets');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const targetArg = (() => {
  const idx = args.indexOf('--target');
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find((a) => a.startsWith('--target='));
  return eq ? eq.slice('--target='.length) : 'antigravity';
})();

const ALL_TARGETS = ['antigravity', 'claude-code', 'codex', 'cursor', 'dsh', 'windsurf', 'cline'];
const targets =
  targetArg === 'all'
    ? ALL_TARGETS
    : targetArg
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

function writeFileSafe(filePath, content) {
  if (dryRun) {
    console.log(`[dry-run] 将写入: ${filePath}`);
    return;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  console.log(`[OK] 已写入: ${filePath}`);
}

function copyFileSafe(src, dst) {
  if (dryRun) {
    console.log(`[dry-run] 将复制: ${src} -> ${dst}`);
    return;
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log(`[OK] 已复制: ${dst}`);
}

function installAntigravity() {
  const pluginDir = path.join(HOME, '.gemini', 'config', 'plugins', 'style-studio');
  const pluginJson = {
    name: 'style-studio',
    displayName: 'AI 形象顾问',
    version: '1.0.0',
    description:
      'AI 形象顾问（Style Studio）：形体分析与穿搭红黑榜、一键虚拟换装滑动对比、五官脸型分析与多发型/眼镜框型四宫格试戴对比。直连 Antigravity 内置额度零配置使用。',
    logo: 'assets/logo.svg',
    suggestedPrompts: [
      '打开 AI 形象顾问工作台，帮我分析形体和五官脸型',
      '帮我用这张全身照和衣服图做一键虚拟换装对比',
      '根据我的正面照推荐 4 款适合的发型和眼镜并生成对比图',
    ],
  };
  const mcpConfig = {
    mcpServers: {
      studio: {
        command: 'node',
        args: [SERVER_PATH, `--data_dir=${DATA_DIR}`],
      },
    },
  };

  writeFileSafe(path.join(pluginDir, 'plugin.json'), JSON.stringify(pluginJson, null, 2));
  writeFileSafe(path.join(pluginDir, 'mcp_config.json'), JSON.stringify(mcpConfig, null, 2));
  copyFileSafe(SKILL_SRC, path.join(pluginDir, 'skills', 'style-studio', 'SKILL.md'));
  copyFileSafe(LOGO_SRC, path.join(pluginDir, 'assets', 'logo.svg'));
  console.log('-> Antigravity 插件已注册！左侧边栏与右侧 "+" 面板将出现「AI 形象顾问」入口。');
}

function installClaudeCode() {
  copyFileSafe(SKILL_SRC, path.join(HOME, '.claude', 'skills', 'style-studio', 'SKILL.md'));
  const cmd = `claude mcp add style-studio -- node "${SERVER_PATH}" "--data_dir=${DATA_DIR}"`;
  writeFileSafe(path.join(SNIPPETS_DIR, 'claude-code-install.txt'), `${cmd}\n`);
  console.log('-> Claude Code 技能已安装至 ~/.claude/skills/style-studio/。');
  console.log(`-> 在终端执行以下命令注册 MCP：\n   ${cmd}`);
}

function installCodex() {
  copyFileSafe(SKILL_SRC, path.join(HOME, '.codex', 'skills', 'style-studio', 'SKILL.md'));
  const toml = [
    '[mcp_servers.style_studio]',
    'command = "node"',
    `args = [${JSON.stringify(SERVER_PATH)}, ${JSON.stringify(`--data_dir=${DATA_DIR}`)}]`,
    '',
  ].join('\n');
  writeFileSafe(path.join(SNIPPETS_DIR, 'codex-mcp.toml'), toml);
  console.log('-> Codex 技能已安装至 ~/.codex/skills/style-studio/，MCP 片段已输出至 installer/snippets/codex-mcp.toml。');
}

function installCursor() {
  const mcpSnippet = {
    mcpServers: {
      'style-studio': {
        command: 'node',
        args: [SERVER_PATH, `--data_dir=${DATA_DIR}`],
      },
    },
  };
  writeFileSafe(path.join(SNIPPETS_DIR, 'cursor-mcp.json'), JSON.stringify(mcpSnippet, null, 2));
  console.log('-> Cursor MCP 片段已生成至 installer/snippets/cursor-mcp.json（合并至 ~/.cursor/mcp.json 即可）。');
}

function installDsh() {
  copyFileSafe(SKILL_SRC, path.join(HOME, '.dsh', 'skills', 'style-studio', 'SKILL.md'));
  const snippet = {
    name: 'style-studio',
    transport: 'stdio',
    command: 'node',
    args: [SERVER_PATH, `--data_dir=${DATA_DIR}`],
  };
  writeFileSafe(path.join(SNIPPETS_DIR, 'dsh-mcp.json'), JSON.stringify(snippet, null, 2));
  console.log('-> DeepSeek Harness (DSH) 技能已安装至 ~/.dsh/skills/style-studio/，MCP 片段已输出至 installer/snippets/dsh-mcp.json。');
}

function installWindsurf() {
  const snippet = {
    mcpServers: {
      'style-studio': {
        command: 'node',
        args: [SERVER_PATH, `--data_dir=${DATA_DIR}`],
      },
    },
  };
  writeFileSafe(path.join(SNIPPETS_DIR, 'windsurf-mcp.json'), JSON.stringify(snippet, null, 2));
  console.log('-> Windsurf MCP 片段已生成至 installer/snippets/windsurf-mcp.json（合并至 ~/.codeium/windsurf/mcp_config.json）。');
}

function installCline() {
  const snippet = {
    mcpServers: {
      'style-studio': {
        command: 'node',
        args: [SERVER_PATH, `--data_dir=${DATA_DIR}`],
        disabled: false,
      },
    },
  };
  writeFileSafe(path.join(SNIPPETS_DIR, 'cline-mcp.json'), JSON.stringify(snippet, null, 2));
  console.log('-> Cline / Roo Code 通用 MCP 片段已生成至 installer/snippets/cline-mcp.json。');
}

console.log(`[style-studio-install] 项目目录: ${PROJECT_ROOT}`);
console.log(`[style-studio-install] 目标 Agent: ${targets.join(', ')}${dryRun ? ' (DRY-RUN)' : ''}`);

for (const t of targets) {
  if (t === 'antigravity' || t === 'agy') installAntigravity();
  else if (t === 'claude-code' || t === 'claude') installClaudeCode();
  else if (t === 'codex') installCodex();
  else if (t === 'cursor') installCursor();
  else if (t === 'dsh') installDsh();
  else if (t === 'windsurf') installWindsurf();
  else if (t === 'cline') installCline();
  else console.warn(`[warn] 未知目标 Agent: ${t}`);
}

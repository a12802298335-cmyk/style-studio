import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KNOWLEDGE_DIR = path.resolve(__dirname, '..', 'knowledge');

function readJson(filename) {
  const full = path.join(KNOWLEDGE_DIR, filename);
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

let cached = null;

export function loadKnowledgeBase() {
  if (cached) return cached;
  cached = {
    body: readJson('body-systems.json'),
    color: readJson('seasonal-colors.json'),
    face: readJson('face-hair-eyewear.json'),
    formulas: readJson('outfit-formulas.json'),
  };
  return cached;
}

export function queryStyleKnowledge({ domain = 'all', keyword = '' } = {}) {
  const kb = loadKnowledgeBase();
  const kw = String(keyword || '').trim().toLowerCase();

  const filterList = (arr) => {
    if (!kw) return arr;
    return arr.filter((item) => JSON.stringify(item).toLowerCase().includes(kw));
  };

  if (domain === 'body') {
    return {
      skeletalTypes: filterList(kb.body.skeletalTypes),
      geometricBodyShapes: filterList(kb.body.geometricBodyShapes),
    };
  }
  if (domain === 'color') {
    return { seasons: filterList(kb.color.seasons) };
  }
  if (domain === 'face') {
    return {
      faceShapes: filterList(kb.face.faceShapes),
      faceTypes8: filterList(kb.face.faceTypes8),
      ratioCorrections: filterList(kb.face.ratioCorrections),
    };
  }
  if (domain === 'formulas') {
    return { formulas: filterList(kb.formulas.formulas) };
  }

  return {
    summary: {
      skeletalTypes: kb.body.skeletalTypes.map((x) => `${x.id}:${x.name}`),
      geometricBodyShapes: kb.body.geometricBodyShapes.map((x) => `${x.id}:${x.name}`),
      seasons12: kb.color.seasons.map((x) => `${x.id}:${x.name}`),
      faceShapes: kb.face.faceShapes.map((x) => `${x.id}:${x.name}`),
      faceTypes8: kb.face.faceTypes8.map((x) => `${x.id}:${x.name}`),
      formulasCount: kb.formulas.formulas.length,
    },
    ...(kw
      ? {
          matches: {
            skeletalTypes: filterList(kb.body.skeletalTypes),
            geometricBodyShapes: filterList(kb.body.geometricBodyShapes),
            seasons: filterList(kb.color.seasons),
            faceShapes: filterList(kb.face.faceShapes),
            faceTypes8: filterList(kb.face.faceTypes8),
            formulas: filterList(kb.formulas.formulas),
          },
        }
      : {}),
  };
}

export function getSeasonByIdOrName(query) {
  if (!query) return null;
  const kb = loadKnowledgeBase();
  const q = String(query).toLowerCase();
  return (
    kb.color.seasons.find(
      (s) => s.id === q || s.name.toLowerCase().includes(q) || q.includes(s.id),
    ) || null
  );
}

export function buildCompactKnowledgeBrief() {
  const kb = loadKnowledgeBase();
  return [
    '【内置专业造型知识库标准分类（必须从中选择精准体系并交叉推导）】',
    `- 日本三大骨格：${kb.body.skeletalTypes.map((x) => x.name).join(' / ')}`,
    `- 几何体型：${kb.body.geometricBodyShapes.map((x) => x.name).join(' / ')}`,
    `- 12 季型个人色彩：${kb.color.seasons.map((x) => `${x.id}(${x.name})`).join('、')}`,
    `- 日本 8 大颜类型：${kb.face.faceTypes8.map((x) => x.name).join(' / ')}`,
    `- 场合穿搭公式：${kb.formulas.formulas.map((x) => x.name).join(' / ')}`,
  ].join('\n');
}

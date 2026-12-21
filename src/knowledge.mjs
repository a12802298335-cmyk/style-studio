import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KNOWLEDGE_DIR = path.resolve(__dirname, '..', 'knowledge');
const CATALOG_DIR = path.resolve(__dirname, '..', 'assets', 'catalog');

function resolveCatalogImage(subdir, id) {
  const full = path.join(CATALOG_DIR, subdir, `${id}.webp`);
  return fs.existsSync(full) ? full : '';
}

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
    hairstyles: readJson('hairstyles.json'),
    eyewear: readJson('eyewear-frames.json'),
  };
  return cached;
}

export function queryStyleKnowledge({ domain = 'all', keyword = '', gender = '' } = {}) {
  const kb = loadKnowledgeBase();
  const kw = String(keyword || '').trim().toLowerCase();
  const g = String(gender || '').trim();

  const filterList = (arr) => {
    let out = arr;
    if (g === '男' || g === '女') {
      out = out.filter((item) => {
        if (!item.gender) return true;
        return item.gender === '通用' || item.gender === g || item.gender === `偏${g}`;
      });
    }
    if (!kw) return out;
    return out.filter((item) => JSON.stringify(item).toLowerCase().includes(kw));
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
  if (domain === 'hairstyles') {
    return {
      hairstyles: filterList(kb.hairstyles.hairstyles).map((h) => ({
        ...h,
        imagePath: resolveCatalogImage('hairstyles', h.id),
      })),
    };
  }
  if (domain === 'eyewear') {
    return {
      frames: filterList(kb.eyewear.frames).map((g) => ({
        ...g,
        imagePath: resolveCatalogImage('eyewear', g.id),
      })),
    };
  }

  return {
    summary: {
      skeletalTypes: kb.body.skeletalTypes.map((x) => `${x.id}:${x.name}`),
      geometricBodyShapes: kb.body.geometricBodyShapes.map((x) => `${x.id}:${x.name}`),
      seasons12: kb.color.seasons.map((x) => `${x.id}:${x.name}`),
      faceShapes: kb.face.faceShapes.map((x) => `${x.id}:${x.name}`),
      faceTypes8: kb.face.faceTypes8.map((x) => `${x.id}:${x.name}`),
      formulasCount: kb.formulas.formulas.length,
      hairstylesCount: kb.hairstyles.hairstyles.length,
      eyewearCount: kb.eyewear.frames.length,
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
            hairstyles: filterList(kb.hairstyles.hairstyles),
            eyewear: filterList(kb.eyewear.frames),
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

export function buildCompactKnowledgeBrief(gender = '') {
  const kb = loadKnowledgeBase();
  const hairPool =
    gender === '男' || gender === '女'
      ? kb.hairstyles.hairstyles.filter((h) => h.gender === gender)
      : kb.hairstyles.hairstyles;
  return [
    '【内置 6 大专业造型知识库标准分类（必须从中选择精准体系并交叉推导）】',
    `- 日本三大骨格：${kb.body.skeletalTypes.map((x) => x.name).join(' / ')}`,
    `- 几何体型：${kb.body.geometricBodyShapes.map((x) => x.name).join(' / ')}`,
    `- 12 季型个人色彩：${kb.color.seasons.map((x) => `${x.id}(${x.name})`).join('、')}`,
    `- 日本 8 大颜类型：${kb.face.faceTypes8.map((x) => x.name).join(' / ')}`,
    `- 场合穿搭公式：${kb.formulas.formulas.map((x) => x.name).join(' / ')}`,
    `- 专业发型库（优先从中挑选并附理发师话术）：${hairPool.map((x) => x.name).join('、')}`,
    `- 专业镜框库（优先从中挑选并附尺寸参数）：${kb.eyewear.frames.map((x) => x.name).join('、')}`,
  ].join('\n');
}

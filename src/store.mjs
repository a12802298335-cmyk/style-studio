import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_ASSETS_DIR = path.resolve(__dirname, '..', 'assets', 'catalog');

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

const EXT_BY_MIME = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

export class StyleStudioStore {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.uploadsDir = path.join(this.dataDir, 'uploads');
    this.generatedDir = path.join(this.dataDir, 'generated');
    this.exportsDir = path.join(this.dataDir, 'exports');
    this.dbFile = path.join(this.dataDir, 'workspace.json');

    fs.mkdirSync(this.uploadsDir, { recursive: true });
    fs.mkdirSync(this.generatedDir, { recursive: true });
    fs.mkdirSync(this.exportsDir, { recursive: true });
    this._ensureLoaded();
  }

  _defaultState() {
    const defaultId = 'profile_default';
    return {
      version: 1,
      activeProfileId: defaultId,
      profiles: [
        {
          id: defaultId,
          name: '我的形象档案',
          gender: '未指定',
          heightCm: '',
          weightKg: '',
          styleNote: '',
          bodyPhotoPath: '',
          bodyPhotoPaths: [],
          facePhotoPath: '',
          facePhotoPaths: [],
          garmentPaths: [],
          analysis: null,
          variants: [],
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
      ],
    };
  }

  _normalizeProfile(p) {
    if (!p) return p;
    const bodyList = Array.isArray(p.bodyPhotoPaths) ? [...p.bodyPhotoPaths] : [];
    if (p.bodyPhotoPath && !bodyList.includes(p.bodyPhotoPath)) {
      bodyList.unshift(p.bodyPhotoPath);
    }
    p.bodyPhotoPaths = [...new Set(bodyList.map((x) => String(x || '').trim()).filter(Boolean))];
    p.bodyPhotoPath =
      p.bodyPhotoPath && p.bodyPhotoPaths.includes(p.bodyPhotoPath)
        ? p.bodyPhotoPath
        : p.bodyPhotoPaths[0] || '';

    const faceList = Array.isArray(p.facePhotoPaths) ? [...p.facePhotoPaths] : [];
    if (p.facePhotoPath && !faceList.includes(p.facePhotoPath)) {
      faceList.unshift(p.facePhotoPath);
    }
    p.facePhotoPaths = [...new Set(faceList.map((x) => String(x || '').trim()).filter(Boolean))];
    p.facePhotoPath =
      p.facePhotoPath && p.facePhotoPaths.includes(p.facePhotoPath)
        ? p.facePhotoPath
        : p.facePhotoPaths[0] || '';

    if (!Array.isArray(p.garmentPaths)) p.garmentPaths = [];
    if (!Array.isArray(p.variants)) p.variants = [];
    return p;
  }

  _ensureLoaded() {
    if (!fs.existsSync(this.dbFile)) {
      this.state = this._defaultState();
      this._persist();
      return;
    }
    try {
      const raw = fs.readFileSync(this.dbFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.profiles) || parsed.profiles.length === 0) {
        this.state = this._defaultState();
        this._persist();
      } else {
        this.state = parsed;
        this.state.profiles.forEach((p) => this._normalizeProfile(p));
      }
    } catch {
      this.state = this._defaultState();
      this._persist();
    }
  }

  _persist() {
    const tmp = `${this.dbFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.dbFile);
  }

  reload() {
    this._ensureLoaded();
    return this.getWorkspace();
  }

  getWorkspace() {
    this._ensureLoaded();
    const active =
      this.state.profiles.find((p) => p.id === this.state.activeProfileId) ||
      this.state.profiles[0];

    return {
      dataDir: this.dataDir,
      uploadsDir: this.uploadsDir,
      generatedDir: this.generatedDir,
      exportsDir: this.exportsDir,
      activeProfileId: active.id,
      profiles: this.state.profiles.map((raw) => {
        const p = this._normalizeProfile(raw);
        return {
          ...p,
          bodyPhotoExists: Boolean(p.bodyPhotoPath && fs.existsSync(p.bodyPhotoPath)),
          facePhotoExists: Boolean(p.facePhotoPath && fs.existsSync(p.facePhotoPath)),
          bodyPhotoItems: p.bodyPhotoPaths.map((bp) => ({
            path: bp,
            name: path.basename(bp),
            exists: fs.existsSync(bp),
            isPrimary: bp === p.bodyPhotoPath,
          })),
          facePhotoItems: p.facePhotoPaths.map((fp) => ({
            path: fp,
            name: path.basename(fp),
            exists: fs.existsSync(fp),
            isPrimary: fp === p.facePhotoPath,
          })),
          garmentItems: (p.garmentPaths || []).map((gp) => ({
            path: gp,
            name: path.basename(gp),
            exists: fs.existsSync(gp),
          })),
          variants: (p.variants || []).map((v) => ({
            ...v,
            exists: Boolean(v.resultImagePath && fs.existsSync(v.resultImagePath)),
          })),
        };
      }),
    };
  }

  getProfile(profileId) {
    this._ensureLoaded();
    const id = profileId || this.state.activeProfileId;
    return this.state.profiles.find((p) => p.id === id) || this.state.profiles[0];
  }

  setActiveProfile(profileId) {
    this._ensureLoaded();
    const target = this.state.profiles.find((p) => p.id === profileId);
    if (!target) throw new Error(`未找到档案: ${profileId}`);
    this.state.activeProfileId = target.id;
    this._persist();
    return target;
  }

  saveProfile(input = {}) {
    this._ensureLoaded();
    let profile = input.profileId
      ? this.state.profiles.find((p) => p.id === input.profileId)
      : null;

    if (!profile && input.createNew) {
      profile = {
        id: makeId('profile'),
        name: input.name || `形象档案 ${this.state.profiles.length + 1}`,
        gender: input.gender || '未指定',
        heightCm: input.heightCm || '',
        weightKg: input.weightKg || '',
        styleNote: input.styleNote || '',
        bodyPhotoPath: '',
        bodyPhotoPaths: [],
        facePhotoPath: '',
        facePhotoPaths: [],
        garmentPaths: [],
        analysis: null,
        variants: [],
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      this.state.profiles.unshift(profile);
      this.state.activeProfileId = profile.id;
    } else if (!profile) {
      profile = this.getProfile(this.state.activeProfileId);
    }
    this._normalizeProfile(profile);

    if (typeof input.name === 'string' && input.name.trim()) profile.name = input.name.trim();
    if (typeof input.gender === 'string') profile.gender = input.gender;
    if (input.heightCm !== undefined) profile.heightCm = String(input.heightCm);
    if (input.weightKg !== undefined) profile.weightKg = String(input.weightKg);
    if (typeof input.styleNote === 'string') profile.styleNote = input.styleNote;

    if (Array.isArray(input.bodyPhotoPaths)) {
      profile.bodyPhotoPaths = [...new Set(input.bodyPhotoPaths.map((x) => String(x).trim()).filter(Boolean))];
      if (!profile.bodyPhotoPaths.includes(profile.bodyPhotoPath)) {
        profile.bodyPhotoPath = profile.bodyPhotoPaths[0] || '';
      }
    }
    if (typeof input.bodyPhotoPath === 'string') {
      const bp = input.bodyPhotoPath.trim();
      profile.bodyPhotoPath = bp;
      if (bp && !profile.bodyPhotoPaths.includes(bp)) profile.bodyPhotoPaths.unshift(bp);
    }
    if (typeof input.setPrimaryBodyPhoto === 'string' && input.setPrimaryBodyPhoto.trim()) {
      const bp = input.setPrimaryBodyPhoto.trim();
      profile.bodyPhotoPaths = [bp, ...profile.bodyPhotoPaths.filter((x) => x !== bp)];
      profile.bodyPhotoPath = bp;
    }
    if (typeof input.removeBodyPhotoPath === 'string' && input.removeBodyPhotoPath.trim()) {
      const rm = input.removeBodyPhotoPath.trim();
      profile.bodyPhotoPaths = profile.bodyPhotoPaths.filter((x) => x !== rm);
      if (profile.bodyPhotoPath === rm) profile.bodyPhotoPath = profile.bodyPhotoPaths[0] || '';
    }

    if (Array.isArray(input.facePhotoPaths)) {
      profile.facePhotoPaths = [...new Set(input.facePhotoPaths.map((x) => String(x).trim()).filter(Boolean))];
      if (!profile.facePhotoPaths.includes(profile.facePhotoPath)) {
        profile.facePhotoPath = profile.facePhotoPaths[0] || '';
      }
    }
    if (typeof input.facePhotoPath === 'string') {
      const fp = input.facePhotoPath.trim();
      profile.facePhotoPath = fp;
      if (fp && !profile.facePhotoPaths.includes(fp)) profile.facePhotoPaths.unshift(fp);
    }
    if (typeof input.setPrimaryFacePhoto === 'string' && input.setPrimaryFacePhoto.trim()) {
      const fp = input.setPrimaryFacePhoto.trim();
      profile.facePhotoPaths = [fp, ...profile.facePhotoPaths.filter((x) => x !== fp)];
      profile.facePhotoPath = fp;
    }
    if (typeof input.removeFacePhotoPath === 'string' && input.removeFacePhotoPath.trim()) {
      const rm = input.removeFacePhotoPath.trim();
      profile.facePhotoPaths = profile.facePhotoPaths.filter((x) => x !== rm);
      if (profile.facePhotoPath === rm) profile.facePhotoPath = profile.facePhotoPaths[0] || '';
    }

    if (Array.isArray(input.garmentPaths)) {
      profile.garmentPaths = [...new Set(input.garmentPaths.map((x) => String(x).trim()).filter(Boolean))];
    }
    if (typeof input.addGarmentPath === 'string' && input.addGarmentPath.trim()) {
      const gp = input.addGarmentPath.trim();
      if (!profile.garmentPaths.includes(gp)) {
        profile.garmentPaths.unshift(gp);
      }
    }
    if (typeof input.removeGarmentPath === 'string' && input.removeGarmentPath.trim()) {
      profile.garmentPaths = profile.garmentPaths.filter((x) => x !== input.removeGarmentPath.trim());
    }

    this._normalizeProfile(profile);
    profile.updatedAt = nowIso();
    this._persist();
    return profile;
  }

  deleteProfile(profileId) {
    this._ensureLoaded();
    if (this.state.profiles.length <= 1) {
      throw new Error('至少保留一个形象档案');
    }
    this.state.profiles = this.state.profiles.filter((p) => p.id !== profileId);
    if (this.state.activeProfileId === profileId) {
      this.state.activeProfileId = this.state.profiles[0].id;
    }
    this._persist();
    return this.getWorkspace();
  }

  saveBase64Asset({ profileId, role, filename, dataUrl }) {
    this._ensureLoaded();
    const profile = this.getProfile(profileId);
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(String(dataUrl || ''));
    if (!match) {
      throw new Error('无效的图片 Base64 Data URL');
    }
    const mime = match[1].toLowerCase();
    const ext = EXT_BY_MIME[mime] || path.extname(filename || '') || '.png';
    const safeRole = ['body', 'face', 'garment', 'reference'].includes(role) ? role : 'asset';
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length === 0 || buf.length > 20 * 1024 * 1024) {
      throw new Error('图片大小须在 1B ~ 20MB 之间');
    }

    this._normalizeProfile(profile);
    const outName = `${profile.id}_${safeRole}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`;
    const outPath = path.join(this.uploadsDir, outName);
    fs.writeFileSync(outPath, buf);

    if (safeRole === 'body') {
      if (!profile.bodyPhotoPaths.includes(outPath)) {
        profile.bodyPhotoPaths.push(outPath);
      }
      if (!profile.bodyPhotoPath) {
        profile.bodyPhotoPath = outPath;
      }
    } else if (safeRole === 'face') {
      if (!profile.facePhotoPaths.includes(outPath)) {
        profile.facePhotoPaths.push(outPath);
      }
      if (!profile.facePhotoPath) {
        profile.facePhotoPath = outPath;
      }
    } else if (safeRole === 'garment') {
      if (!profile.garmentPaths.includes(outPath)) {
        profile.garmentPaths.unshift(outPath);
      }
    }
    profile.updatedAt = nowIso();
    this._persist();
    return { path: outPath, role: safeRole, bytes: buf.length, profileId: profile.id };
  }

  saveAnalysis(profileId, analysisPayload) {
    this._ensureLoaded();
    const profile = this.getProfile(profileId);
    profile.analysis = {
      ...(profile.analysis || {}),
      ...analysisPayload,
      updatedAt: nowIso(),
    };
    profile.updatedAt = nowIso();
    this._persist();
    return profile;
  }

  addVariant(profileId, variant) {
    this._ensureLoaded();
    const profile = this.getProfile(profileId);
    const item = {
      id: makeId('var'),
      kind: variant.kind || 'outfit', // outfit | hairstyle | glasses | combo
      title: variant.title || '未命名试穿方案',
      subtitle: variant.subtitle || '',
      tags: Array.isArray(variant.tags) ? variant.tags : [],
      prompt: variant.prompt || '',
      sourceImagePath: variant.sourceImagePath || '',
      garmentImagePath: variant.garmentImagePath || '',
      resultImagePath: variant.resultImagePath || '',
      notes: variant.notes || '',
      evaluation:
        variant.evaluation && typeof variant.evaluation === 'object'
          ? {
              score:
                typeof variant.evaluation.score === 'number'
                  ? Math.max(0, Math.min(10, Number(variant.evaluation.score)))
                  : null,
              verdict: String(variant.evaluation.verdict || '').trim(),
              pros: Array.isArray(variant.evaluation.pros)
                ? variant.evaluation.pros.map((x) => String(x).trim()).filter(Boolean)
                : [],
              cons: Array.isArray(variant.evaluation.cons)
                ? variant.evaluation.cons.map((x) => String(x).trim()).filter(Boolean)
                : [],
              suggestions: Array.isArray(variant.evaluation.suggestions)
                ? variant.evaluation.suggestions.map((x) => String(x).trim()).filter(Boolean)
                : [],
            }
          : null,
      favorite: Boolean(variant.favorite),
      createdAt: nowIso(),
    };
    profile.variants.unshift(item);
    profile.updatedAt = nowIso();
    this._persist();
    return item;
  }

  toggleFavorite(profileId, variantId) {
    this._ensureLoaded();
    const profile = this.getProfile(profileId);
    const hit = profile.variants.find((v) => v.id === variantId);
    if (!hit) throw new Error(`未找到方案: ${variantId}`);
    hit.favorite = !hit.favorite;
    profile.updatedAt = nowIso();
    this._persist();
    return hit;
  }

  deleteVariant(profileId, variantId) {
    this._ensureLoaded();
    const profile = this.getProfile(profileId);
    const before = profile.variants.length;
    profile.variants = profile.variants.filter((v) => v.id !== variantId);
    if (profile.variants.length === before) {
      throw new Error(`未找到方案: ${variantId}`);
    }
    profile.updatedAt = nowIso();
    this._persist();
    return { deleted: true, variantId };
  }

  _isRegisteredOrManagedPath(targetPath) {
    const resolved = path.resolve(targetPath);
    if (resolved.startsWith(this.dataDir + path.sep) || resolved === this.dataDir) {
      return true;
    }
    if (resolved.startsWith(CATALOG_ASSETS_DIR + path.sep)) {
      return true;
    }
    for (const p of this.state.profiles) {
      if (p.bodyPhotoPath && path.resolve(p.bodyPhotoPath) === resolved) return true;
      if (p.facePhotoPath && path.resolve(p.facePhotoPath) === resolved) return true;
      for (const bp of p.bodyPhotoPaths || []) {
        if (bp && path.resolve(bp) === resolved) return true;
      }
      for (const fp of p.facePhotoPaths || []) {
        if (fp && path.resolve(fp) === resolved) return true;
      }
      for (const g of p.garmentPaths || []) {
        if (g && path.resolve(g) === resolved) return true;
      }
      for (const v of p.variants || []) {
        if (v.sourceImagePath && path.resolve(v.sourceImagePath) === resolved) return true;
        if (v.garmentImagePath && path.resolve(v.garmentImagePath) === resolved) return true;
        if (v.resultImagePath && path.resolve(v.resultImagePath) === resolved) return true;
      }
    }
    return false;
  }

  readImageAsDataUrl(targetPath) {
    this._ensureLoaded();
    if (!targetPath) throw new Error('图片路径为空');
    const resolved = path.resolve(targetPath);
    if (!this._isRegisteredOrManagedPath(resolved)) {
      throw new Error('拒绝读取未登记在工作台中的本地路径');
    }
    if (!fs.existsSync(resolved)) {
      throw new Error(`文件不存在: ${resolved}`);
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_BY_EXT[ext] || 'image/png';
    const buf = fs.readFileSync(resolved);
    return {
      path: resolved,
      mime,
      bytes: buf.length,
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    };
  }

  exportStandaloneReport(profileId) {
    this._ensureLoaded();
    const profile = this.getProfile(profileId);
    const safeImg = (p) => {
      if (!p || !fs.existsSync(p)) return '';
      try {
        return this.readImageAsDataUrl(p).dataUrl;
      } catch {
        return '';
      }
    };
    const esc = (s) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const analysis = profile.analysis || {};
    const body = analysis.body || {};
    const face = analysis.face || {};
    const color = analysis.seasonalColor || {};
    const swatchesHtml = (list = []) =>
      list
        .map(
          (c) =>
            `<span style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:#f5f2ed;font-size:12px;margin:0 6px 6px 0;"><span style="width:14px;height:14px;border-radius:50%;background:${esc(c.hex)};border:1px solid rgba(0,0,0,.18);display:inline-block;"></span>${esc(c.name)}</span>`,
        )
        .join('');
    const variantsHtml = (profile.variants || [])
      .map((v) => {
        const img = safeImg(v.resultImagePath);
        return `
        <div class="card">
          ${img ? `<img src="${img}" alt="${esc(v.title)}" />` : '<div class="empty-img">图片文件已移动</div>'}
          <div class="card-body">
            <div class="badge">${esc(v.kind)}</div>
            <h4>${esc(v.title)}${v.favorite ? ' ★' : ''}</h4>
            <p>${esc(v.notes || v.subtitle || '')}</p>
          </div>
        </div>`;
      })
      .join('\n');

    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(profile.name)} · AI 形象顾问报告</title>
<style>
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#f7f5f2;color:#1f1c1a;line-height:1.6}
  .wrap{max-width:1040px;margin:0 auto;padding:32px 20px 64px}
  header{background:linear-gradient(135deg,#1e1b2e,#352b4a);color:#fff8eb;padding:28px 32px;border-radius:18px;margin-bottom:24px}
  header h1{margin:0 0 8px;font-size:26px}
  header .meta{opacity:.85;font-size:14px}
  .grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px;margin-bottom:24px}
  .panel{background:#fff;border-radius:14px;padding:20px;box-shadow:0 4px 18px rgba(0,0,0,.05)}
  .panel h2{margin:0 0 12px;font-size:18px;border-bottom:1px solid #eee;padding-bottom:8px}
  .pill{display:inline-block;background:#f3ede4;color:#5a4228;padding:3px 10px;border-radius:999px;font-size:12px;margin:0 6px 6px 0}
  ul{padding-left:18px;margin:8px 0}
  .gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px}
  .card{background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,.06)}
  .card img{width:100%;height:300px;object-fit:cover;display:block}
  .card-body{padding:14px}
  .card-body h4{margin:6px 0 4px;font-size:15px}
  .card-body p{margin:0;font-size:13px;color:#5f5852}
  .badge{display:inline-block;font-size:11px;text-transform:uppercase;background:#1e1b2e;color:#f6d365;padding:2px 8px;border-radius:6px}
  .empty-img{height:220px;display:flex;align-items:center;justify-content:center;background:#eee;color:#888}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>${esc(profile.name)} · AI 形象顾问专属报告</h1>
    <div class="meta">性别：${esc(profile.gender)} · 身高：${esc(profile.heightCm || '未填')} cm · 体重：${esc(profile.weightKg || '未填')} kg · 生成时间：${esc(new Date().toLocaleString('zh-CN'))}</div>
  </header>

  ${
    color.seasonName
      ? `<section class="panel" style="margin-bottom:20px;">
      <h2>12 季型个人色彩诊断：${esc(color.seasonName)}</h2>
      <p><strong>冷暖调与依据：</strong>${esc(color.undertone || '')} ${esc(color.reason || '')}</p>
      <div style="margin:8px 0;"><strong>专属推荐色卡：</strong><div style="margin-top:6px;">${swatchesHtml(color.bestColors)}</div></div>
      <div style="margin:8px 0;"><strong>避雷色卡：</strong><div style="margin-top:6px;">${swatchesHtml(color.avoidColors)}</div></div>
      ${(color.metalsAndFrames || []).length ? `<p><strong>镜框与金属配饰建议：</strong>${esc(color.metalsAndFrames.join(' / '))}</p>` : ''}
    </section>`
      : ''
  }

  <div class="grid-2">
    <section class="panel">
      <h2>形体 × 骨格诊断与穿搭策略</h2>
      <p><strong>几何体型：</strong>${esc(body.bodyType || '待分析')} ${body.skeletalType ? `｜<strong>日本骨格：</strong>${esc(body.skeletalType)}` : ''}</p>
      <p><strong>比例特征：</strong>${esc(body.proportions || '待分析')}</p>
      ${body.shoulderLine ? `<p><strong>肩线落点：</strong>${esc(body.shoulderLine)}</p>` : ''}
      <div>${(body.styleKeywords || []).map((k) => `<span class="pill">${esc(k)}</span>`).join('')}</div>
      <h4>推荐穿搭</h4>
      <ul>${(body.recommendOutfits || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li>暂无</li>'}</ul>
      <h4>穿搭避雷</h4>
      <ul>${(body.avoidOutfits || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li>暂无</li>'}</ul>
    </section>

    <section class="panel">
      <h2>五官脸型 × 颜类型 · 发型与眼镜参考</h2>
      <p><strong>脸型判定：</strong>${esc(face.faceShape || '待分析')} ${face.faceType8 ? `｜<strong>颜类型：</strong>${esc(face.faceType8)}` : ''}</p>
      <p><strong>三庭五眼：</strong>${esc(face.facialRatios || '待分析')}</p>
      <h4>推荐发型</h4>
      <ul>${(face.recommendHairstyles || []).map((h) => `<li><strong>${esc(h.name)}</strong>：${esc(h.reason)}</li>`).join('') || '<li>暂无</li>'}</ul>
      <h4>推荐眼镜框型</h4>
      <ul>${(face.recommendGlasses || []).map((g) => `<li><strong>${esc(g.name)}</strong>（${esc(g.frameStyle || '')}）：${esc(g.reason)}</li>`).join('') || '<li>暂无</li>'}</ul>
    </section>
  </div>

  <section class="panel">
    <h2>虚拟换装 / 发型 / 眼镜试戴对比墙（共 ${(profile.variants || []).length} 款）</h2>
    <div class="gallery">${variantsHtml || '<p>暂无试穿对比记录。</p>'}</div>
  </section>
</div>
</body>
</html>`;

    const outPath = path.join(this.exportsDir, `${profile.id}_report_${Date.now()}.html`);
    fs.writeFileSync(outPath, html, 'utf8');
    return { path: outPath, bytes: Buffer.byteLength(html, 'utf8') };
  }
}

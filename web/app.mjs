import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const state = {
  mode: 'web', // 'mcp' | 'web'
  canMessage: false,
  workspace: null,
  activeTab: 'profile',
  selectedGarmentPath: '',
  selectedOutfitVariantId: '',
  comparePercent: 50,
  selectedHairstyles: new Set(),
  customHairstyle: '',
  selectedGlasses: new Set(),
  customGlasses: '',
  glassesBasePath: '',
  imageCache: new Map(),
  pendingUploadRole: 'body',
  uploadNotice: null, // { role, status: 'loading'|'success'|'error', text }
  recentUploadedPaths: new Set(),
  hairCatalog: [],
  eyewearCatalog: [],
  hairFilterGender: '', // ''=按档案 | '全部' | '男' | '女'
  hairFilterMaint: '全部',
  hairSearch: '',
  eyewearFilterCat: '全部',
  eyewearSearch: '',
  showHairCatalog: false,
  showEyewearCatalog: false,
  busy: false,
};

let mcpApp = null;

const $ = (id) => document.getElementById(id);

function showToast(msg, duration = 2800) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('show'), duration);
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getActiveProfile() {
  if (!state.workspace || !state.workspace.profiles?.length) return null;
  return (
    state.workspace.profiles.find((p) => p.id === state.workspace.activeProfileId) ||
    state.workspace.profiles[0]
  );
}

async function callBackend(toolName, args = {}) {
  if (state.mode === 'mcp' && mcpApp) {
    const res = await mcpApp.callServerTool({ name: toolName, arguments: args });
    if (res?.isError) {
      throw new Error(res.content?.[0]?.text || '工具调用失败');
    }
    return res?.structuredContent ?? res;
  }

  // Web standalone mode
  if (toolName === 'style_get_workspace') {
    const r = await fetch('/api/state');
    return r.json();
  }
  if (toolName === 'style_save_profile') {
    const payload = { ...args };
    if (args.activateOnly) payload.action = 'activate';
    if (args.deleteProfile) payload.action = 'delete';
    const r = await fetch('/api/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return r.json();
  }
  if (toolName === 'style_app_upload_image') {
    const r = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_app_read_image') {
    const r = await fetch('/api/image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_toggle_favorite') {
    const r = await fetch('/api/variant/favorite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_delete_item') {
    const r = await fetch('/api/variant/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_export_report') {
    const r = await fetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_app_run_analysis') {
    const r = await fetch('/api/run/analysis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_app_run_outfit') {
    const r = await fetch('/api/run/outfit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_app_run_batch') {
    const r = await fetch('/api/run/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_query_knowledge') {
    const r = await fetch('/api/knowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    return r.json();
  }
  if (toolName === 'style_app_engine_config') {
    const r = await fetch(
      '/api/engine-config',
      args.action === 'save'
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) }
        : { method: 'GET' },
    );
    return r.json();
  }
  throw new Error(`未知接口: ${toolName}`);
}

async function resolveImageUrl(filePath) {
  if (!filePath) return '';
  if (state.imageCache.has(filePath)) return state.imageCache.get(filePath);
  try {
    const res = await callBackend('style_app_read_image', { path: filePath });
    if (res?.dataUrl) {
      state.imageCache.set(filePath, res.dataUrl);
      return res.dataUrl;
    }
  } catch {
    return '';
  }
  return '';
}

async function hydrateImagesInDom() {
  const imgs = document.querySelectorAll('img[data-src-path]');
  await Promise.all(
    Array.from(imgs).map(async (img) => {
      const p = img.getAttribute('data-src-path');
      if (!p) return;
      const url = await resolveImageUrl(p);
      if (url) {
        img.src = url;
        img.removeAttribute('data-src-path');
      }
    }),
  );
}

function setRunBanner({ show, loading = true, title = '', sub = '', showConfigBtn = false }) {
  const banner = $('runBanner');
  if (!show) {
    banner.classList.remove('show');
    return;
  }
  $('runTitle').textContent = title;
  $('runSub').textContent = sub;
  $('runSpinner').classList.toggle('hidden', !loading);
  $('btnBannerConfig').classList.toggle('hidden', !showConfigBtn);
  $('btnDismissBanner').classList.toggle('hidden', loading);
  banner.classList.add('show');
}

async function runInAppTask({ label, backendTool, backendArgs, checkDoneFn }) {
  if (state.busy) {
    showToast('当前已有任务正在插件内运行，请稍候...');
    return;
  }
  state.busy = true;
  setRunBanner({
    show: true,
    loading: true,
    title: `正在插件内执行：${label}`,
    sub: 'AI 正在后台直连分析/生成，完成后将自动原地更新页面...',
  });
  render();

  try {
    const res = await callBackend(backendTool, backendArgs);
    if (res?.ok && res?.workspace) {
      state.workspace = res.workspace;
      setRunBanner({ show: false });
      showToast(`✅ ${label}已完成（${res.engine || '插件内直连'}）`, 3600);
      return;
    }

    // 后端未直接拿到 Antigravity LS 凭证时，如果当前处于支持 message 的侧边栏，直接发给当前绑定的专属对话并自动轮询原地刷新
    if (res?.needHostBridge && state.mode === 'mcp' && state.canMessage && mcpApp && res.promptText) {
      setRunBanner({
        show: true,
        loading: true,
        title: `正在绑定对话中执行：${label}`,
        sub: '已自动将指令发送至当前绑定的专属对话（走 Antigravity 内置额度），结果完成后将自动回填到此面板...',
      });
      await mcpApp.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: res.promptText }],
      });

      const deadline = Date.now() + 180000;
      let done = false;
      let lastSig = JSON.stringify(state.workspace?.profiles?.map((p) => [p.id, p.analysis?.updatedAt, p.variants?.length]));
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        const latestWs = await callBackend('style_get_workspace', {});
        if (latestWs?.profiles) {
          state.workspace = latestWs;
          const sig = JSON.stringify(latestWs.profiles.map((p) => [p.id, p.analysis?.updatedAt, p.variants?.length]));
          if (sig !== lastSig) {
            lastSig = sig;
            render();
          }
          if (checkDoneFn(latestWs)) {
            done = true;
            break;
          }
        }
      }
      if (done) {
        setRunBanner({ show: false });
        showToast(`✅ ${label}已完成并已自动刷新！`, 3600);
      } else {
        setRunBanner({
          show: true,
          loading: false,
          title: `后台任务仍在处理中：${label}`,
          sub: '结果落盘后点击右上角「刷新」即可查看。',
        });
      }
      return;
    }

    // 无直连引擎且非侧边栏（如全屏页未配 Key，或独立浏览器未配 Key）
    setRunBanner({
      show: true,
      loading: false,
      showConfigBtn: true,
      title: `全屏页/独立模式需二选一启动 AI 引擎`,
      sub:
        state.mode === 'mcp'
          ? '① 零配置用内置额度：点右侧边栏「+」打开「AI 形象顾问」（或在对话中说“打开 AI 形象顾问”）；② 或点右侧按钮填一次 Gemini Key 即可在左上角全屏页直接跑。'
          : '点击右侧「⚙️ 配置直连 Key」填入 Gemini API Key 后即可一键直连分析与生图。',
    });
  } catch (err) {
    setRunBanner({
      show: true,
      loading: false,
      title: `${label}执行失败`,
      sub: err?.message || String(err),
    });
  } finally {
    state.busy = false;
    render();
  }
}

function triggerFileUpload(role) {
  state.pendingUploadRole = role;
  const input = $('fileInput');
  input.value = '';
  input.click();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`读取文件失败: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function handleFilesSelected(fileList) {
  const files = Array.from(fileList || []).filter(
    (f) => f && ((f.type && f.type.startsWith('image/')) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name || '')),
  );
  const role = state.pendingUploadRole;
  const roleLabel = role === 'body' ? '全身/半身照' : role === 'face' ? '人脸照' : '衣服照片';
  if (!files.length) {
    state.uploadNotice = { role, status: 'error', text: `未检测到有效图片文件，请选择 JPG / PNG / WebP 格式。` };
    render();
    return;
  }
  const profile = getActiveProfile();
  if (!profile) return;
  let uploaded = 0;
  let totalKb = 0;
  const uploadedNames = [];
  try {
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      state.uploadNotice = {
        role,
        status: 'loading',
        text: `正在上传${roleLabel}（${i + 1}/${files.length}）：${file.name}...`,
      };
      render();
      const dataUrl = await readFileAsDataUrl(file);
      const res = await callBackend('style_app_upload_image', {
        profileId: profile.id,
        role,
        filename: file.name,
        dataUrl,
      });
      if (res?.workspace) state.workspace = res.workspace;
      if (res?.saved?.path) {
        state.imageCache.set(res.saved.path, dataUrl);
        state.recentUploadedPaths.add(res.saved.path);
        totalKb += Math.round((res.saved.bytes || file.size || 0) / 1024);
        uploadedNames.push(file.name);
        if (role === 'garment') state.selectedGarmentPath = res.saved.path;
      }
      uploaded += 1;
    }
    const updatedProfile = getActiveProfile();
    const countNow =
      role === 'body'
        ? (updatedProfile?.bodyPhotoItems?.length || updatedProfile?.bodyPhotoPaths?.length || 1)
        : role === 'face'
          ? (updatedProfile?.facePhotoItems?.length || updatedProfile?.facePhotoPaths?.length || 1)
          : (updatedProfile?.garmentItems?.length || updatedProfile?.garmentPaths?.length || 1);
    const previewNames = uploadedNames.slice(0, 2).join('、') + (uploadedNames.length > 2 ? ` 等 ${uploadedNames.length} 张` : '');
    state.uploadNotice = {
      role,
      status: 'success',
      text: `✅ 上传成功！已保存 ${uploaded} 张${roleLabel}（${previewNames}，共 ${totalKb} KB），当前共 ${countNow} 张（新上传已标绿高亮）。`,
    };
    render();
    showToast(`✅ 已成功上传 ${uploaded} 张${roleLabel}`);
  } catch (err) {
    state.uploadNotice = {
      role,
      status: 'error',
      text: `❌ 上传失败：${err.message || err}`,
    };
    render();
    showToast(`上传失败: ${err.message}`);
  }
}

function renderUploadNotice(allowedRoles) {
  const n = state.uploadNotice;
  if (!n || !allowedRoles.includes(n.role)) return '';
  return `
    <div class="upload-status ${esc(n.status)}">
      <span style="flex:1;">${esc(n.text)}</span>
      <button class="btn btn-sm" id="btnDismissUploadNotice" style="padding:2px 7px;font-size:11px;">知道了</button>
    </div>`;
}

function renderProfileTab(profile) {
  const analysis = profile.analysis || {};
  const body = analysis.body || {};
  const face = analysis.face || {};
  const color = analysis.seasonalColor || {};
  const bodyPhotos = profile.bodyPhotoItems || (profile.bodyPhotoPath ? [{ path: profile.bodyPhotoPath, isPrimary: true }] : []);
  const facePhotos = profile.facePhotoItems || (profile.facePhotoPath ? [{ path: profile.facePhotoPath, isPrimary: true }] : []);
  const hasAnyPhoto = Boolean(bodyPhotos.length || facePhotos.length);

  const renderPhotoStrip = (items, kind) =>
    items.length
      ? `<div class="photo-strip-head">
          <span>✓ 已保存 <strong>${items.length}</strong> 张（点击缩略图切换主图）</span>
        </div>
        <div class="photo-strip">
          ${items
            .map(
              (item, idx) => {
                const isNew = state.recentUploadedPaths.has(item.path);
                return `
            <div class="photo-thumb ${item.isPrimary ? 'primary' : ''} ${isNew ? 'just-uploaded' : ''}" data-set-primary="${kind}" data-photo-path="${esc(item.path)}" title="点击设为主图（第 ${idx + 1} 张）">
              <img data-src-path="${esc(item.path)}" alt="角度 ${idx + 1}" />
              ${isNew ? '<span class="new-tag">✓ 新上传</span>' : ''}
              <span class="primary-tag">${item.isPrimary ? '主图' : `角度${idx + 1}`}</span>
              <button class="del-photo" data-del-photo="${kind}" data-photo-path="${esc(item.path)}" title="移除此角度">×</button>
            </div>`;
              },
            )
            .join('')}
        </div>`
      : '';

  const renderSwatches = (list = []) =>
    `<div class="swatch-row">${list
      .map(
        (c) =>
          `<span class="swatch"><span class="swatch-dot" style="background:${esc(c.hex)}"></span>${esc(c.name)}</span>`,
      )
      .join('')}</div>`;

  return `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">基础档案与多角度照片素材</h3>
        <button class="btn btn-primary btn-sm" id="btnRunAnalysis" ${hasAnyPhoto ? '' : 'disabled'}>
          ✨ 一键多角度诊断（骨格 + 12季型 + 颜型）
        </button>
      </div>
      ${renderUploadNotice(['body', 'face'])}
      <div class="row" style="margin-bottom:12px;">
        <input type="text" id="inName" placeholder="档案名称" value="${esc(profile.name)}" style="width:140px" />
        <select id="inGender">
          ${['未指定', '女', '男'].map((g) => `<option value="${g}" ${profile.gender === g ? 'selected' : ''}>${g}</option>`).join('')}
        </select>
        <input type="number" id="inHeight" placeholder="身高 cm" value="${esc(profile.heightCm)}" style="width:92px" />
        <input type="number" id="inWeight" placeholder="体重 kg" value="${esc(profile.weightKg)}" style="width:92px" />
        <input type="text" id="inNote" placeholder="风格偏好（如通勤/极简/显高）" value="${esc(profile.styleNote)}" style="flex:1;min-width:160px" />
        <button class="btn btn-sm" id="btnSaveMeta">保存资料</button>
      </div>
      <div class="grid-2" style="margin-bottom:0">
        <div>
          <div class="row" style="margin-bottom:6px;">
            <strong>全身 / 半身照（支持多角度）</strong>
            ${bodyPhotos.length ? `<span class="pill" style="margin:0;">${bodyPhotos.length} 张</span>` : ''}
            <span class="spacer"></span>
            <button class="btn btn-sm" data-upload="body">+ 多选上传</button>
          </div>
          <div class="upload-slot" data-upload="body">
            ${
              profile.bodyPhotoPath
                ? `<img data-src-path="${esc(profile.bodyPhotoPath)}" alt="全身主图" /><div class="slot-overlay">点击继续加传正面/侧面/背面多角度（点下方缩略图可切换主图）</div>`
                : `<div><strong>点击上传全身/半身照（可一次多选）</strong><div class="slot-overlay">建议上传正面 + 侧面 + 背面，体态与厚度分析更准</div></div>`
            }
          </div>
          ${renderPhotoStrip(bodyPhotos, 'body')}
        </div>
        <div>
          <div class="row" style="margin-bottom:6px;">
            <strong>人脸照（正脸 / 45° / 侧脸多角度）</strong>
            ${facePhotos.length ? `<span class="pill" style="margin:0;">${facePhotos.length} 张</span>` : ''}
            <span class="spacer"></span>
            <button class="btn btn-sm" data-upload="face">+ 多选上传</button>
          </div>
          <div class="upload-slot" data-upload="face">
            ${
              profile.facePhotoPath
                ? `<img data-src-path="${esc(profile.facePhotoPath)}" alt="人脸主图" /><div class="slot-overlay">点击继续加传 45° 半侧 / 侧脸照（点下方缩略图可切换主图）</div>`
                : `<div><strong>点击上传人脸照（可一次多选）</strong><div class="slot-overlay">建议正面 + 45°半侧 + 侧脸，下颌与立体度分析更准</div></div>`
            }
          </div>
          ${renderPhotoStrip(facePhotos, 'face')}
        </div>
      </div>
    </div>

    ${
      analysis.summary
        ? `<div class="card"><div class="card-title" style="margin-bottom:4px;">专业形象总评</div><div>${esc(analysis.summary)}</div></div>`
        : ''
    }

    ${
      color.seasonName
        ? `<div class="card">
            <div class="card-head">
              <h3 class="card-title">12 季型个人色彩与专属色卡</h3>
              <span class="pill">${esc(color.seasonName)}</span>
            </div>
            <p class="muted" style="margin:0 0 8px;">${esc(color.undertone || '')}${color.reason ? ` · ${esc(color.reason)}` : ''}</p>
            ${color.bestColors?.length ? `<div><strong>本命推荐色卡</strong>${renderSwatches(color.bestColors)}</div>` : ''}
            ${color.avoidColors?.length ? `<div style="margin-top:8px;"><strong>慎用避雷色</strong>${renderSwatches(color.avoidColors)}</div>` : ''}
            ${color.metalsAndFrames?.length ? `<div style="margin-top:8px;"><strong>推荐镜框/金属材质色：</strong>${color.metalsAndFrames.map((m) => `<span class="pill">${esc(m)}</span>`).join('')}</div>` : ''}
          </div>`
        : ''
    }

    <div class="grid-2">
      <div class="card" style="margin-bottom:0">
        <div class="card-head">
          <h3 class="card-title">形体 × 日本骨格诊断</h3>
          <div>
            ${body.skeletalType ? `<span class="pill">${esc(body.skeletalType)}</span>` : ''}
            <span class="pill">${esc(body.bodyType || '待分析')}</span>
          </div>
        </div>
        ${
          body.bodyType
            ? `
            <p class="muted" style="margin-top:0;">${esc(body.proportions || '')}</p>
            ${body.shoulderLine ? `<p class="muted" style="margin:4px 0;"><strong>肩线处方：</strong>${esc(body.shoulderLine)}</p>` : ''}
            <div>${(body.styleKeywords || []).map((k) => `<span class="pill">${esc(k)}</span>`).join('')}</div>
            ${body.necklines?.length ? `<div style="margin-top:6px;"><strong>推荐领口：</strong>${body.necklines.map((x) => `<span class="pill">${esc(x)}</span>`).join('')}</div>` : ''}
            ${body.fabrics?.length ? `<div style="margin-top:6px;"><strong>推荐面料：</strong>${body.fabrics.map((x) => `<span class="pill">${esc(x)}</span>`).join('')}</div>` : ''}
            <div style="margin-top:8px;"><strong>推荐穿搭策略</strong>
              <ul class="list-clean">${(body.recommendOutfits || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>
            ${body.outfitFormulas?.length ? `<div style="margin-top:8px;"><strong>场合穿搭公式</strong><ul class="list-clean">${body.outfitFormulas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
            <div style="margin-top:8px;"><strong>避雷指南</strong>
              <ul class="list-clean">${(body.avoidOutfits || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
            </div>`
            : `<p class="muted">上传全身/半身照后点击上方「一键专业诊断」，将基于日本三大骨格 + 几何体型知识库输出面料、领口、肩线与场合公式。</p>`
        }
      </div>

      <div class="card" style="margin-bottom:0">
        <div class="card-head">
          <h3 class="card-title">五官脸型 × 日本 8 大颜类型</h3>
          <div>
            ${face.faceType8 ? `<span class="pill">${esc(face.faceType8)}</span>` : ''}
            <span class="pill">${esc(face.faceShape || '待分析')}</span>
          </div>
        </div>
        ${
          face.faceShape
            ? `
            ${face.curveAndScale ? `<p class="muted" style="margin:0 0 4px;"><strong>曲直与量感：</strong>${esc(face.curveAndScale)}</p>` : ''}
            <p class="muted" style="margin-top:0;">${esc(face.facialRatios || '')}</p>
            <div style="margin-top:8px;"><strong>推荐发型（可去「发型对比」一键试戴）</strong>
              <ul class="list-clean">${(face.recommendHairstyles || []).map((h) => `<li><strong>${esc(h.name)}</strong>：${esc(h.reason)}</li>`).join('')}</ul>
            </div>
            <div style="margin-top:8px;"><strong>推荐镜框（可去「眼镜试戴」一键对比）</strong>
              <ul class="list-clean">${(face.recommendGlasses || []).map((g) => `<li><strong>${esc(g.name)}</strong>：${esc(g.reason)}</li>`).join('')}</ul>
            </div>
            ${
              (face.avoidGlasses || []).length
                ? `<div style="margin-top:8px;">${face.avoidGlasses.map((x) => `<span class="pill pill-bad">避雷: ${esc(x)}</span>`).join('')}</div>`
                : ''
            }`
            : `<p class="muted">上传正面人脸照后点击分析，将结合 12 季型色彩 + 8 大颜类型库输出专属发型、镜框与色卡。</p>`
        }
      </div>
    </div>
  `;
}

function renderOutfitTab(profile) {
  const garments = profile.garmentItems || [];
  if (!state.selectedGarmentPath && garments.length > 0) {
    state.selectedGarmentPath = garments[0].path;
  }
  const outfitVariants = (profile.variants || []).filter((v) => v.kind === 'outfit');
  const activeVar =
    outfitVariants.find((v) => v.id === state.selectedOutfitVariantId) || outfitVariants[0] || null;

  return `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">选择衣服照片 · 一键虚拟换装</h3>
        <button class="btn btn-sm" data-upload="garment">+ 上传衣服图</button>
      </div>
      ${renderUploadNotice(['garment'])}
      ${
        garments.length
          ? `<div class="garment-strip">
              ${garments
                .map(
                  (g) => `
                <div class="garment-chip ${state.selectedGarmentPath === g.path ? 'selected' : ''}" data-select-garment="${esc(g.path)}">
                  <button class="del-garment" data-del-garment="${esc(g.path)}" title="删除此衣服">×</button>
                  <img data-src-path="${esc(g.path)}" alt="${esc(g.name)}" />
                  <span>${esc(g.name)}</span>
                </div>`,
                )
                .join('')}
            </div>`
          : `<div class="upload-slot" style="min-height:110px;" data-upload="garment">
              <div><strong>点击上传想试穿的衣服照片</strong><div class="slot-overlay">平铺图、商品白底图、模特穿搭图均可</div></div>
            </div>`
      }
      <div class="row" style="margin-top:10px;">
        <input type="text" id="inOutfitNote" placeholder="可选微调：如「扎进裤腰」「搭配白色阔腿裤」" style="flex:1;min-width:180px;" />
        <button class="btn btn-primary" id="btnRunOutfit" ${profile.bodyPhotoPath && state.selectedGarmentPath ? '' : 'disabled'}>
          👔 一键虚拟换装
        </button>
      </div>
      ${
        !profile.bodyPhotoPath
          ? `<p class="muted" style="margin:6px 0 0;">请先在「1. 档案与诊断」上传人物全身/半身照。</p>`
          : ''
      }
    </div>

    ${
      activeVar
        ? `
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">换装前后滑动对比：${esc(activeVar.title)}</h3>
          <span class="muted">拖动下方滑块对比原图与换装效果</span>
        </div>
        <div class="compare-stage" id="compareStage">
          <img data-src-path="${esc(activeVar.sourceImagePath || profile.bodyPhotoPath)}" alt="原图" />
          <div class="compare-after-wrap" id="compareAfterWrap" style="clip-path: inset(0 0 0 ${state.comparePercent}%);">
            <img data-src-path="${esc(activeVar.resultImagePath)}" alt="换装效果" />
          </div>
          <div class="compare-divider" id="compareDivider" style="left:${state.comparePercent}%;"></div>
          <div class="compare-handle" id="compareHandle" style="left:${state.comparePercent}%;">⇄</div>
          <span class="compare-tag left">原图</span>
          <span class="compare-tag right">换装效果</span>
        </div>
        <input type="range" min="0" max="100" value="${state.comparePercent}" class="compare-range" id="compareRange" />
        ${activeVar.notes ? `<p class="muted" style="text-align:center;margin:4px 0 0;">${esc(activeVar.notes)}</p>` : ''}
        ${
          activeVar.evaluation
            ? (() => {
                const ev = activeVar.evaluation;
                const sc = typeof ev.score === 'number' ? ev.score : null;
                const scClass = sc === null ? 'score-mid' : sc >= 8 ? 'score-high' : sc >= 6 ? 'score-mid' : 'score-low';
                return `
                  <div class="eval-box">
                    <div class="row">
                      <strong>客观试穿评审（拒绝谄媚 · 优缺点直说）</strong>
                      <span class="spacer"></span>
                      ${sc !== null ? `<span class="score-badge ${scClass}">匹配分 ${sc} / 10</span>` : ''}
                      ${ev.verdict ? `<span class="pill ${sc !== null && sc < 6 ? 'pill-bad' : ''}" style="margin:0;">${esc(ev.verdict)}</span>` : ''}
                    </div>
                    <div class="eval-cols">
                      <div class="eval-col">
                        <strong>✅ 真实优点</strong>
                        <ul class="list-clean">${(ev.pros || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li>暂无明显加分项</li>'}</ul>
                      </div>
                      <div class="eval-col">
                        <strong style="color:var(--danger);">⚠️ 明显缺点 / 翻车点</strong>
                        <ul class="list-clean">${(ev.cons || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li>暂未发现明显短板</li>'}</ul>
                      </div>
                    </div>
                    ${
                      (ev.suggestions || []).length
                        ? `<div style="margin-top:8px;"><strong>🔧 客观改进建议</strong><ul class="list-clean">${ev.suggestions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
                        : ''
                    }
                  </div>`;
              })()
            : ''
        }
      </div>`
        : ''
    }

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">历史换装记录（${outfitVariants.length}）</h3>
      </div>
      ${renderVariantGallery(outfitVariants, 'outfit')}
    </div>
  `;
}

function renderHairstyleTab(profile) {
  const recs = profile.analysis?.face?.recommendHairstyles || [
    { name: '蓬松高颅顶锁骨发', reason: '修饰下颌与颧骨，百搭显脸小', promptHint: '自然深棕色锁骨发，高颅顶微卷，空气感八字刘海' },
    { name: '清爽微分碎盖', reason: '弱化额头比例，自然减龄', promptHint: '自然黑色微分碎盖，头顶蓬松有层次，两侧清爽收边' },
    { name: '利落侧分纹理烫', reason: '提升面部立体感与精致度', promptHint: '三七侧分微卷纹理烫，发丝柔顺蓬松，自然光泽' },
    { name: '法式慵懒波浪长卷发', reason: '增加柔和度与氛围感', promptHint: '法式大波浪长卷发，轻薄法式刘海，自然黑茶色' },
  ];
  const hairVariants = (profile.variants || []).filter((v) => v.kind === 'hairstyle');

  return `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">勾选 2–4 款发型 · 一键批量对比</h3>
        <button class="btn btn-primary btn-sm" id="btnRunHair" ${profile.facePhotoPath ? '' : 'disabled'}>
          💇 一键生成所选发型对比
        </button>
      </div>
      <div class="rec-grid">
        ${recs
          .map((h) => {
            const label = `${h.name}${h.promptHint ? `（${h.promptHint}）` : ''}`;
            const checked = state.selectedHairstyles.has(label);
            return `
              <div class="rec-item ${checked ? 'selected' : ''}" data-toggle-hair="${esc(label)}">
                <div class="rec-item-head">
                  <span>${esc(h.name)}</span>
                  <span>${checked ? '✓ 已选' : '+ 选择'}</span>
                </div>
                <div class="muted">${esc(h.reason || '')}</div>
              </div>`;
          })
          .join('')}
      </div>
      <div class="row" style="margin-top:10px;">
        <input type="text" id="inCustomHair" placeholder="自定义发型（多个用逗号分隔，如：日系狼尾短发, 黑长直齐刘海）" value="${esc(state.customHairstyle)}" style="flex:1;" />
      </div>
      ${
        !profile.facePhotoPath
          ? `<p class="muted" style="margin:6px 0 0;">请先在「1. 档案与诊断」上传正面清晰人脸照。</p>`
          : ''
      }
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">📚 专业发型数据库（${state.hairCatalog.length || 36} 款 · 含发质/头型/理发师话术）</h3>
        <button class="btn btn-sm" id="btnToggleHairCatalog">${state.showHairCatalog ? '收起款式库' : '展开浏览与速选'}</button>
      </div>
      ${
        state.showHairCatalog
          ? (() => {
              const effGender =
                state.hairFilterGender ||
                (profile.gender === '男' || profile.gender === '女' ? profile.gender : '全部');
              const kw = state.hairSearch.trim().toLowerCase();
              const filtered = state.hairCatalog.filter((h) => {
                if (effGender !== '全部' && h.gender !== effGender) return false;
                if (state.hairFilterMaint !== '全部' && !(h.maintenance || '').includes(state.hairFilterMaint)) return false;
                if (kw && !JSON.stringify(h).toLowerCase().includes(kw)) return false;
                return true;
              });
              return `
                <div class="row" style="margin-bottom:10px;">
                  <select id="selHairGender">
                    ${['全部', '男', '女'].map((g) => `<option value="${g}" ${effGender === g ? 'selected' : ''}>性别：${g}</option>`).join('')}
                  </select>
                  <select id="selHairMaint">
                    ${['全部', '免打理', '低', '中', '高'].map((m) => `<option value="${m}" ${state.hairFilterMaint === m ? 'selected' : ''}>打理：${m}</option>`).join('')}
                  </select>
                  <input type="text" id="inHairSearch" placeholder="搜索脸型/发质/发型（如 圆脸 / 细软 / 扁头 / 碎盖）" value="${esc(state.hairSearch)}" style="flex:1;min-width:160px;" />
                  <span class="muted">共 ${filtered.length} 款</span>
                </div>
                <div class="rec-grid">
                  ${filtered
                    .map((h) => {
                      const label = `${h.name}${h.promptHint ? `（${h.promptHint}）` : ''}`;
                      const checked = state.selectedHairstyles.has(label);
                      return `
                        <div class="rec-item ${checked ? 'selected' : ''}" data-toggle-hair="${esc(label)}">
                          ${h.imagePath ? `<img class="catalog-thumb" data-src-path="${esc(h.imagePath)}" alt="${esc(h.name)}" />` : ''}
                          <div class="rec-item-head">
                            <span>${esc(h.name)}</span>
                            <span>${checked ? '✓ 已选' : '+ 选择'}</span>
                          </div>
                          <div style="margin-bottom:4px;">
                            <span class="pill">${esc(h.gender)}·${esc(h.category)}</span>
                            <span class="pill">${esc(h.maintenance)}</span>
                          </div>
                          <div class="muted"><strong>适配：</strong>${esc((h.bestFaceShapes || []).join(' / '))}｜${esc(h.hairTexture)}</div>
                          <div class="muted" style="margin-top:3px;"><strong>修饰：</strong>${esc(h.skullFix)}</div>
                          <div class="muted" style="margin-top:3px;"><strong>理发师话术：</strong>${esc(h.barberScript)}</div>
                        </div>`;
                    })
                    .join('')}
                </div>`;
            })()
          : `<p class="muted" style="margin:0;">内置男女共 36 款结构化发型，支持按性别、打理难度、发质与脸型筛选并直接勾选试戴，附理发店剪裁话术。</p>`
      }
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">发型同屏对比墙（${hairVariants.length}）</h3>
        <span class="muted">点击任意卡片放大查看细节</span>
      </div>
      ${renderVariantGallery(hairVariants, 'hairstyle')}
    </div>
  `;
}

function renderGlassesTab(profile) {
  const recs = profile.analysis?.face?.recommendGlasses || [
    { name: '细钛金多边形框', frameStyle: '多边形/轻盈金属', reason: '拉长线条、修饰颧骨且不压眉眼', promptHint: '极细香槟金色钛金属多边形光学眼镜' },
    { name: '琥珀玳瑁眉线半框', frameStyle: '眉线半框', reason: '强调眉眼重心，适合长脸与鹅蛋脸', promptHint: '复古琥珀玳瑁色眉线半框光学眼镜，银色细下框' },
    { name: '透明冷灰圆润方框', frameStyle: '透色板材', reason: '存在感柔和，修饰硬朗下颌线', promptHint: '半透明冷灰色板材圆润微方框光学眼镜' },
    { name: '极简无框钛丝镜', frameStyle: '无框轻盈', reason: '最大程度保留原生五官辨识度', promptHint: '极简银色钛金属无框矩形光学眼镜' },
  ];
  const hairVariants = (profile.variants || []).filter((v) => v.kind === 'hairstyle');
  const glassesVariants = (profile.variants || []).filter((v) => v.kind === 'glasses' || v.kind === 'combo');

  if (!state.glassesBasePath) {
    state.glassesBasePath = profile.facePhotoPath || '';
  }

  return `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">勾选 2–4 款镜框 · 试戴与联动对比</h3>
        <button class="btn btn-primary btn-sm" id="btnRunGlasses" ${state.glassesBasePath ? '' : 'disabled'}>
          👓 一键试戴所选眼镜
        </button>
      </div>
      <div class="row" style="margin-bottom:10px;">
        <span class="muted">试戴底图：</span>
        <select id="glassesBaseSelect" style="flex:1;max-width:340px;">
          <option value="${esc(profile.facePhotoPath)}" ${state.glassesBasePath === profile.facePhotoPath ? 'selected' : ''}>
            原生正面人脸照
          </option>
          ${hairVariants
            .map(
              (hv) => `<option value="${esc(hv.resultImagePath)}" ${state.glassesBasePath === hv.resultImagePath ? 'selected' : ''}>
                联动发型：${esc(hv.title)}
              </option>`,
            )
            .join('')}
        </select>
      </div>
      <div class="rec-grid">
        ${recs
          .map((g) => {
            const label = `${g.name}${g.promptHint ? `（${g.promptHint}）` : ''}`;
            const checked = state.selectedGlasses.has(label);
            return `
              <div class="rec-item ${checked ? 'selected' : ''}" data-toggle-glasses="${esc(label)}">
                <div class="rec-item-head">
                  <span>${esc(g.name)}</span>
                  <span>${checked ? '✓ 已选' : '+ 选择'}</span>
                </div>
                <div class="muted">${esc(g.reason || '')}</div>
              </div>`;
          })
          .join('')}
      </div>
      <div class="row" style="margin-top:10px;">
        <input type="text" id="inCustomGlasses" placeholder="自定义镜框（如：复古黑框威灵顿, 细黑丝圆框）" value="${esc(state.customGlasses)}" style="flex:1;" />
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">📚 专业镜框数据库（${state.eyewearCatalog.length || 20} 款 · 含毫米尺寸与鼻梁参数）</h3>
        <button class="btn btn-sm" id="btnToggleEyewearCatalog">${state.showEyewearCatalog ? '收起镜框库' : '展开浏览与速选'}</button>
      </div>
      ${
        state.showEyewearCatalog
          ? (() => {
              const kw = state.eyewearSearch.trim().toLowerCase();
              const filtered = state.eyewearCatalog.filter((g) => {
                if (state.eyewearFilterCat !== '全部' && g.frameCategory !== state.eyewearFilterCat) return false;
                if (kw && !JSON.stringify(g).toLowerCase().includes(kw)) return false;
                return true;
              });
              return `
                <div class="row" style="margin-bottom:10px;">
                  <select id="selEyewearCat">
                    ${['全部', '全框板材', '眉线半框', '钛金属全框', '复合材质', '无框/半框'].map((c) => `<option value="${c}" ${state.eyewearFilterCat === c ? 'selected' : ''}>材质：${c}</option>`).join('')}
                  </select>
                  <input type="text" id="inEyewearSearch" placeholder="搜索脸型/需求（如 圆脸 / 高度数 / 宽眼距 / 皇冠潘托）" value="${esc(state.eyewearSearch)}" style="flex:1;min-width:160px;" />
                  <span class="muted">共 ${filtered.length} 款</span>
                </div>
                <div class="rec-grid">
                  ${filtered
                    .map((g) => {
                      const label = `${g.name}${g.promptHint ? `（${g.promptHint}）` : ''}`;
                      const checked = state.selectedGlasses.has(label);
                      return `
                        <div class="rec-item ${checked ? 'selected' : ''}" data-toggle-glasses="${esc(label)}">
                          ${g.imagePath ? `<img class="catalog-thumb" data-src-path="${esc(g.imagePath)}" alt="${esc(g.name)}" />` : ''}
                          <div class="rec-item-head">
                            <span>${esc(g.name)}</span>
                            <span>${checked ? '✓ 已选' : '+ 选择'}</span>
                          </div>
                          <div style="margin-bottom:4px;">
                            <span class="pill">${esc(g.frameCategory)}</span>
                            <span class="pill">${esc(g.bridgeType)}</span>
                          </div>
                          <div class="muted"><strong>适配脸型：</strong>${esc((g.bestFaceShapes || []).join(' / '))}</div>
                          <div class="muted" style="margin-top:3px;"><strong>修饰效果：</strong>${esc(g.pdAndBridgeFix)}</div>
                          <div class="muted" style="margin-top:3px;"><strong>度数友好：</strong>${esc(g.prescriptionFriendly)}</div>
                          <div class="muted" style="margin-top:3px;"><strong>选购尺寸：</strong>${esc(g.buyingSpecs)}</div>
                        </div>`;
                    })
                    .join('')}
                </div>`;
            })()
          : `<p class="muted" style="margin:0;">内置 20 款主流专业镜框，含脸型适配、眼距鼻梁修饰、高度数友好度与毫米级选购参数，点击即可勾选试戴。</p>`
      }
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">眼镜试戴对比墙（${glassesVariants.length}）</h3>
      </div>
      ${renderVariantGallery(glassesVariants, 'glasses')}
    </div>
  `;
}

function renderVariantGallery(list, kind) {
  if (!list.length) {
    return `<p class="muted" style="margin:4px 0;">暂无对比效果图，点击上方按钮一键生成后将自动呈现于此。</p>`;
  }
  return `
    <div class="gallery-grid">
      ${list
        .map(
          (v) => `
        <div class="var-card ${kind === 'outfit' && state.selectedOutfitVariantId === v.id ? 'active' : ''}">
          <div class="var-thumb" data-preview-var="${esc(v.id)}">
            <img data-src-path="${esc(v.resultImagePath)}" alt="${esc(v.title)}" />
          </div>
          <div class="var-meta">
            <div class="var-title">
              <span>${esc(v.title)}</span>
              <span>
                ${typeof v.evaluation?.score === 'number' ? `<span class="pill" style="margin:0 4px 0 0;">${v.evaluation.score}/10</span>` : ''}
                ${v.favorite ? '<span style="color:var(--accent)">★</span>' : ''}
              </span>
            </div>
            ${v.evaluation?.verdict ? `<div style="font-size:12px;font-weight:600;margin-bottom:2px;">${esc(v.evaluation.verdict)}</div>` : ''}
            ${v.notes ? `<div class="muted">${esc(v.notes)}</div>` : ''}
            <div class="var-actions">
              ${kind === 'outfit' ? `<button class="btn btn-sm btn-soft" data-compare-var="${esc(v.id)}">滑动对比</button>` : ''}
              <button class="btn btn-sm" data-fav-var="${esc(v.id)}">${v.favorite ? '取消收藏' : '收藏'}</button>
              <button class="btn btn-sm btn-danger" data-del-var="${esc(v.id)}">删</button>
            </div>
          </div>
        </div>`,
        )
        .join('')}
    </div>`;
}

function render() {
  const profile = getActiveProfile();
  if (!profile) {
    $('tabContent').innerHTML = '<div class="card">正在加载形象工作台数据...</div>';
    return;
  }

  // Host status badge
  $('hostBadge').textContent =
    state.mode === 'mcp'
      ? state.canMessage
        ? 'Antigravity 插件内直连 · 复用内置额度（零复制）'
        : 'Antigravity 全屏工作台 · 后台静默直连引擎'
      : '本地 Web 工作台 · 直连多模态/生图引擎';

  // Profile selector
  $('profileSelect').innerHTML = state.workspace.profiles
    .map((p) => `<option value="${esc(p.id)}" ${p.id === profile.id ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');

  // Tabs active state
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });

  if (state.activeTab === 'profile') $('tabContent').innerHTML = renderProfileTab(profile);
  else if (state.activeTab === 'outfit') $('tabContent').innerHTML = renderOutfitTab(profile);
  else if (state.activeTab === 'hairstyle') $('tabContent').innerHTML = renderHairstyleTab(profile);
  else $('tabContent').innerHTML = renderGlassesTab(profile);

  bindDynamicEvents(profile);
  hydrateImagesInDom();
}

function bindDynamicEvents(profile) {
  document.querySelectorAll('[data-upload]').forEach((el) => {
    el.onclick = () => triggerFileUpload(el.getAttribute('data-upload'));
  });

  const btnDismissUploadNotice = $('btnDismissUploadNotice');
  if (btnDismissUploadNotice) {
    btnDismissUploadNotice.onclick = () => {
      state.uploadNotice = null;
      render();
    };
  }

  document.querySelectorAll('[data-set-primary]').forEach((el) => {
    el.onclick = async () => {
      const kind = el.getAttribute('data-set-primary');
      const photoPath = el.getAttribute('data-photo-path');
      try {
        const payload =
          kind === 'body'
            ? { profileId: profile.id, setPrimaryBodyPhoto: photoPath }
            : { profileId: profile.id, setPrimaryFacePhoto: photoPath };
        state.workspace = await callBackend('style_save_profile', payload);
        render();
        showToast('已切换为主图');
      } catch (err) {
        showToast(`切换失败: ${err.message}`);
      }
    };
  });

  document.querySelectorAll('[data-del-photo]').forEach((el) => {
    el.onclick = async (e) => {
      e.stopPropagation();
      const kind = el.getAttribute('data-del-photo');
      const photoPath = el.getAttribute('data-photo-path');
      try {
        const payload =
          kind === 'body'
            ? { profileId: profile.id, removeBodyPhotoPath: photoPath }
            : { profileId: profile.id, removeFacePhotoPath: photoPath };
        state.workspace = await callBackend('style_save_profile', payload);
        render();
        showToast('已移除该角度照片');
      } catch (err) {
        showToast(`移除失败: ${err.message}`);
      }
    };
  });

  const btnSaveMeta = $('btnSaveMeta');
  if (btnSaveMeta) {
    btnSaveMeta.onclick = async () => {
      try {
        const ws = await callBackend('style_save_profile', {
          profileId: profile.id,
          name: $('inName').value.trim(),
          gender: $('inGender').value,
          heightCm: $('inHeight').value.trim(),
          weightKg: $('inWeight').value.trim(),
          styleNote: $('inNote').value.trim(),
        });
        state.workspace = ws;
        render();
        showToast('基础资料已保存');
      } catch (err) {
        showToast(`保存失败: ${err.message}`);
      }
    };
  }

  const btnRunAnalysis = $('btnRunAnalysis');
  if (btnRunAnalysis) {
    btnRunAnalysis.disabled = state.busy || !(profile.bodyPhotoPath || profile.facePhotoPath);
    btnRunAnalysis.onclick = () => {
      const prevTs = profile.analysis?.updatedAt || '';
      runInAppTask({
        label: '形体与五官脸型分析',
        backendTool: 'style_app_run_analysis',
        backendArgs: { profileId: profile.id },
        checkDoneFn: (ws) => {
          const p = ws.profiles.find((x) => x.id === profile.id);
          return Boolean(p?.analysis?.updatedAt && p.analysis.updatedAt !== prevTs);
        },
      });
    };
  }

  document.querySelectorAll('[data-select-garment]').forEach((el) => {
    el.onclick = () => {
      state.selectedGarmentPath = el.getAttribute('data-select-garment');
      render();
    };
  });

  document.querySelectorAll('[data-del-garment]').forEach((el) => {
    el.onclick = async (e) => {
      e.stopPropagation();
      const targetPath = el.getAttribute('data-del-garment');
      try {
        state.workspace = await callBackend('style_save_profile', {
          profileId: profile.id,
          removeGarmentPath: targetPath,
        });
        if (state.selectedGarmentPath === targetPath) {
          const nextProfile = getActiveProfile();
          state.selectedGarmentPath = nextProfile?.garmentItems?.[0]?.path || '';
        }
        render();
        showToast('已删除该衣服照片');
      } catch (err) {
        showToast(`删除失败: ${err.message}`);
      }
    };
  });

  const btnRunOutfit = $('btnRunOutfit');
  if (btnRunOutfit) {
    btnRunOutfit.disabled = state.busy || !(profile.bodyPhotoPath && state.selectedGarmentPath);
    btnRunOutfit.onclick = () => {
      const note = $('inOutfitNote')?.value?.trim() || '';
      const prevLen = (profile.variants || []).length;
      runInAppTask({
        label: '一键虚拟换装',
        backendTool: 'style_app_run_outfit',
        backendArgs: {
          profileId: profile.id,
          garmentPath: state.selectedGarmentPath,
          note,
        },
        checkDoneFn: (ws) => {
          const p = ws.profiles.find((x) => x.id === profile.id);
          return (p?.variants?.length || 0) > prevLen;
        },
      });
    };
  }

  const compareRange = $('compareRange');
  if (compareRange) {
    compareRange.oninput = (e) => {
      state.comparePercent = Number(e.target.value);
      const wrap = $('compareAfterWrap');
      const div = $('compareDivider');
      const handle = $('compareHandle');
      if (wrap) wrap.style.clipPath = `inset(0 0 0 ${state.comparePercent}%)`;
      if (div) div.style.left = `${state.comparePercent}%`;
      if (handle) handle.style.left = `${state.comparePercent}%`;
    };
  }

  document.querySelectorAll('[data-toggle-hair]').forEach((el) => {
    el.onclick = () => {
      const val = el.getAttribute('data-toggle-hair');
      if (state.selectedHairstyles.has(val)) state.selectedHairstyles.delete(val);
      else state.selectedHairstyles.add(val);
      render();
    };
  });

  const inCustomHair = $('inCustomHair');
  if (inCustomHair) {
    inCustomHair.oninput = (e) => {
      state.customHairstyle = e.target.value;
    };
  }

  const btnToggleHairCatalog = $('btnToggleHairCatalog');
  if (btnToggleHairCatalog) {
    btnToggleHairCatalog.onclick = async () => {
      state.showHairCatalog = !state.showHairCatalog;
      if (state.showHairCatalog && !state.hairCatalog.length) {
        try {
          const res = await callBackend('style_query_knowledge', { domain: 'hairstyles' });
          state.hairCatalog = res?.hairstyles || [];
        } catch (err) {
          showToast(`加载发型库失败: ${err.message}`);
        }
      }
      render();
    };
  }
  const selHairGender = $('selHairGender');
  if (selHairGender) {
    selHairGender.onchange = (e) => {
      state.hairFilterGender = e.target.value;
      render();
    };
  }
  const selHairMaint = $('selHairMaint');
  if (selHairMaint) {
    selHairMaint.onchange = (e) => {
      state.hairFilterMaint = e.target.value;
      render();
    };
  }
  const inHairSearch = $('inHairSearch');
  if (inHairSearch) {
    inHairSearch.oninput = (e) => {
      state.hairSearch = e.target.value;
      render();
      const el = $('inHairSearch');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    };
  }

  const btnToggleEyewearCatalog = $('btnToggleEyewearCatalog');
  if (btnToggleEyewearCatalog) {
    btnToggleEyewearCatalog.onclick = async () => {
      state.showEyewearCatalog = !state.showEyewearCatalog;
      if (state.showEyewearCatalog && !state.eyewearCatalog.length) {
        try {
          const res = await callBackend('style_query_knowledge', { domain: 'eyewear' });
          state.eyewearCatalog = res?.frames || [];
        } catch (err) {
          showToast(`加载镜框库失败: ${err.message}`);
        }
      }
      render();
    };
  }
  const selEyewearCat = $('selEyewearCat');
  if (selEyewearCat) {
    selEyewearCat.onchange = (e) => {
      state.eyewearFilterCat = e.target.value;
      render();
    };
  }
  const inEyewearSearch = $('inEyewearSearch');
  if (inEyewearSearch) {
    inEyewearSearch.oninput = (e) => {
      state.eyewearSearch = e.target.value;
      render();
      const el = $('inEyewearSearch');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    };
  }

  const btnRunHair = $('btnRunHair');
  if (btnRunHair) {
    btnRunHair.disabled = state.busy || !profile.facePhotoPath;
    btnRunHair.onclick = () => {
      const custom = state.customHairstyle
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const items = [...state.selectedHairstyles, ...custom].slice(0, 4);
      if (!items.length) {
        showToast('请至少勾选或输入 1 款发型');
        return;
      }
      const prevLen = (profile.variants || []).length;
      runInAppTask({
        label: `生成 ${items.length} 款发型对比`,
        backendTool: 'style_app_run_batch',
        backendArgs: {
          profileId: profile.id,
          kind: 'hairstyle',
          basePath: profile.facePhotoPath,
          items,
        },
        checkDoneFn: (ws) => {
          const p = ws.profiles.find((x) => x.id === profile.id);
          return (p?.variants?.length || 0) >= prevLen + items.length;
        },
      });
    };
  }

  const glassesBaseSelect = $('glassesBaseSelect');
  if (glassesBaseSelect) {
    glassesBaseSelect.onchange = (e) => {
      state.glassesBasePath = e.target.value;
    };
  }

  document.querySelectorAll('[data-toggle-glasses]').forEach((el) => {
    el.onclick = () => {
      const val = el.getAttribute('data-toggle-glasses');
      if (state.selectedGlasses.has(val)) state.selectedGlasses.delete(val);
      else state.selectedGlasses.add(val);
      render();
    };
  });

  const inCustomGlasses = $('inCustomGlasses');
  if (inCustomGlasses) {
    inCustomGlasses.oninput = (e) => {
      state.customGlasses = e.target.value;
    };
  }

  const btnRunGlasses = $('btnRunGlasses');
  if (btnRunGlasses) {
    btnRunGlasses.disabled = state.busy || !state.glassesBasePath;
    btnRunGlasses.onclick = () => {
      const custom = state.customGlasses
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const items = [...state.selectedGlasses, ...custom].slice(0, 4);
      if (!items.length) {
        showToast('请至少勾选或输入 1 款镜框');
        return;
      }
      const isCombo = state.glassesBasePath !== profile.facePhotoPath;
      const prevLen = (profile.variants || []).length;
      runInAppTask({
        label: `试戴 ${items.length} 款眼镜对比`,
        backendTool: 'style_app_run_batch',
        backendArgs: {
          profileId: profile.id,
          kind: isCombo ? 'combo' : 'glasses',
          basePath: state.glassesBasePath,
          items,
        },
        checkDoneFn: (ws) => {
          const p = ws.profiles.find((x) => x.id === profile.id);
          return (p?.variants?.length || 0) >= prevLen + items.length;
        },
      });
    };
  }

  document.querySelectorAll('[data-compare-var]').forEach((el) => {
    el.onclick = () => {
      state.selectedOutfitVariantId = el.getAttribute('data-compare-var');
      render();
    };
  });

  document.querySelectorAll('[data-fav-var]').forEach((el) => {
    el.onclick = async () => {
      try {
        state.workspace = await callBackend('style_toggle_favorite', {
          profileId: profile.id,
          variantId: el.getAttribute('data-fav-var'),
        });
        render();
      } catch (err) {
        showToast(err.message);
      }
    };
  });

  document.querySelectorAll('[data-del-var]').forEach((el) => {
    el.onclick = async () => {
      try {
        state.workspace = await callBackend('style_delete_item', {
          profileId: profile.id,
          variantId: el.getAttribute('data-del-var'),
        });
        render();
        showToast('已删除该方案');
      } catch (err) {
        showToast(err.message);
      }
    };
  });

  document.querySelectorAll('[data-preview-var]').forEach((el) => {
    el.onclick = async () => {
      const vid = el.getAttribute('data-preview-var');
      const v = (profile.variants || []).find((x) => x.id === vid);
      if (!v) return;
      const url = await resolveImageUrl(v.resultImagePath);
      $('lightboxTitle').textContent = v.title;
      $('lightboxImg').src = url;
      $('lightboxDesc').textContent = v.notes || v.prompt || '';
      $('lightbox').classList.add('show');
    };
  });
}

async function refreshWorkspace() {
  try {
    state.workspace = await callBackend('style_get_workspace', {});
    render();
  } catch (err) {
    showToast(`刷新失败: ${err.message}`);
  }
}

async function boot() {
  // Static listeners
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.onclick = () => {
      state.activeTab = btn.dataset.tab;
      render();
    };
  });
  $('fileInput').onchange = (e) => handleFilesSelected(e.target.files);
  $('profileSelect').onchange = async (e) => {
    state.workspace = await callBackend('style_save_profile', {
      profileId: e.target.value,
      activateOnly: true,
    });
    state.selectedGarmentPath = '';
    state.selectedOutfitVariantId = '';
    state.glassesBasePath = '';
    render();
  };
  $('btnNewProfile').onclick = async () => {
    const name = window.prompt('输入新形象档案名称（例如：朋友/秋冬穿搭）：', `形象档案 ${(state.workspace?.profiles?.length || 1) + 1}`);
    if (!name) return;
    state.workspace = await callBackend('style_save_profile', { createNew: true, name });
    state.selectedGarmentPath = '';
    state.selectedOutfitVariantId = '';
    state.glassesBasePath = '';
    render();
    showToast(`已创建档案「${name}」`);
  };
  $('btnRefresh').onclick = () => refreshWorkspace();
  $('btnExport').onclick = async () => {
    const profile = getActiveProfile();
    if (!profile) return;
    try {
      const res = await callBackend('style_export_report', { profileId: profile.id });
      showToast(`报告已导出：${res.path}`, 4200);
    } catch (err) {
      showToast(`导出失败: ${err.message}`);
    }
  };
  $('btnDismissBanner').onclick = () => setRunBanner({ show: false });
  async function openEngineModal() {
    try {
      const caps = await callBackend('style_app_engine_config', { action: 'get' });
      $('engineKeyStatus').textContent = caps?.hasGeminiKey ? '已配置（可直连）' : '未配置';
    } catch {
      $('engineKeyStatus').textContent = '未知';
    }
    $('inGeminiKey').value = '';
    $('engineModal').classList.add('show');
  }
  $('btnEngineSettings').onclick = openEngineModal;
  $('btnBannerConfig').onclick = openEngineModal;
  $('btnCloseEngine').onclick = () => $('engineModal').classList.remove('show');
  $('engineModal').onclick = (e) => {
    if (e.target === $('engineModal')) $('engineModal').classList.remove('show');
  };
  $('btnSaveEngine').onclick = async () => {
    try {
      const caps = await callBackend('style_app_engine_config', {
        action: 'save',
        geminiApiKey: $('inGeminiKey').value.trim(),
      });
      $('engineKeyStatus').textContent = caps?.hasGeminiKey ? '已配置（可直连）' : '已清除';
      $('engineModal').classList.remove('show');
      setRunBanner({ show: false });
      showToast(caps?.hasGeminiKey ? '✅ 已保存直连 Key，现在全屏页可直接一键分析/生图！' : '已清除本地 Key');
    } catch (err) {
      showToast(`保存失败: ${err.message}`);
    }
  };
  $('btnCloseLightbox').onclick = () => $('lightbox').classList.remove('show');
  $('lightbox').onclick = (e) => {
    if (e.target === $('lightbox')) $('lightbox').classList.remove('show');
  };

  // Try connecting as MCP App first when embedded in iframe
  if (window.parent !== window) {
    try {
      mcpApp = new App({ name: 'Style Studio', version: '1.0.0' }, {});
      mcpApp.ontoolresult = (result) => {
        const sc = result?.structuredContent;
        if (sc?.workspace) {
          state.workspace = sc.workspace;
          if (sc.initialTab) state.activeTab = sc.initialTab;
          render();
        }
      };
      mcpApp.onhostcontextchanged = (ctx) => {
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      };

      await Promise.race([
        mcpApp.connect(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('MCP connect timeout')), 2000)),
      ]);
      state.mode = 'mcp';
      const ctx = mcpApp.getHostContext();
      if (ctx?.theme) applyDocumentTheme(ctx.theme);
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      const caps = mcpApp.getHostCapabilities();
      state.canMessage = Boolean(caps?.message);
    } catch {
      state.mode = 'web';
      mcpApp = null;
    }
  }

  await refreshWorkspace();
}

boot();

/**
 * Style Studio 插件内直连推理与生图引擎（零复制粘贴、原地出结果）
 *
 * 自动按优先级路由：
 * 1) Antigravity 官方 ConversationService 后台静默会话（100% 复用内置额度，跑完自动归档不污染会话列表）
 * 2) 标准环境变量 GEMINI_API_KEY 直连 Gemini 多模态分析 / 图像编辑 API（适配 Claude Code / Cursor / Codex / 独立 Web）
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildCompactKnowledgeBrief, getSeasonByIdOrName } from './knowledge.mjs';

function readLocalEngineConfig(dataDir) {
  if (!dataDir) return {};
  const cfgPath = path.join(dataDir, 'engine.json');
  if (!fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
  } catch {
    return {};
  }
}

export function saveLocalEngineConfig(dataDir, { geminiApiKey, visionModel, imageModel } = {}) {
  const cfgPath = path.join(dataDir, 'engine.json');
  const prev = readLocalEngineConfig(dataDir);
  const next = { ...prev };
  if (typeof geminiApiKey === 'string') {
    const trimmed = geminiApiKey.trim();
    if (trimmed) next.geminiApiKey = trimmed;
    else delete next.geminiApiKey;
  }
  if (typeof visionModel === 'string' && visionModel.trim()) next.visionModel = visionModel.trim();
  if (typeof imageModel === 'string' && imageModel.trim()) next.imageModel = imageModel.trim();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2), 'utf8');
  return getEngineCapabilities(dataDir);
}

function resolveGeminiConfig(dataDir) {
  const local = readLocalEngineConfig(dataDir);
  return {
    apiKey: process.env.GEMINI_API_KEY || local.geminiApiKey || '',
    visionModel: process.env.STYLE_STUDIO_VISION_MODEL || local.visionModel || 'gemini-2.5-flash',
    imageModel: process.env.STYLE_STUDIO_IMAGE_MODEL || local.imageModel || 'gemini-2.5-flash-image',
  };
}

function guessMime(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

function fileToInlinePart(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  return {
    inlineData: {
      mimeType: guessMime(filePath),
      data: buf.toString('base64'),
    },
  };
}

export function getEngineCapabilities(dataDir) {
  const hasAntigravityLs = Boolean(
    process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN,
  );
  const cfg = resolveGeminiConfig(dataDir);
  const hasGeminiKey = Boolean(cfg.apiKey);
  return {
    hasAntigravityLs,
    hasGeminiKey,
    visionModel: cfg.visionModel,
    imageModel: cfg.imageModel,
    directAvailable: hasAntigravityLs || hasGeminiKey,
  };
}

/**
 * 通道 1：通过 Antigravity 官方 ConversationService 启动后台静默推理会话，
 * 检测到 store 落盘完成后立刻返回，并在 finally 中自动归档该临时会话。
 */
async function runViaAntigravityBackground({ title, promptText, checkDoneFn, timeoutMs = 90000 }) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !token) return { ok: false, reason: 'no_antigravity_env' };

  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': token,
  };

  let convId = '';
  try {
    const body = {
      title: title || 'AI 形象顾问后台分析',
      model: 'flash',
      tags: ['style-studio-auto'],
      prompt: [{ text: promptText }],
    };
    if (process.env.ANTIGRAVITY_PROJECT_ID) {
      body.projectId = process.env.ANTIGRAVITY_PROJECT_ID;
    }

    const createResp = await fetch(`http://${addr}/product.v1.ConversationService/CreateConversation`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!createResp.ok) {
      return { ok: false, reason: `create_http_${createResp.status}` };
    }
    const created = await createResp.json();
    convId = created?.conversation?.id || '';
    if (!convId) return { ok: false, reason: 'no_conversation_id' };

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      if (checkDoneFn()) {
        return { ok: true, engine: 'Antigravity 内置额度（后台静默）' };
      }
      const stResp = await fetch(`http://${addr}/product.v1.ConversationService/GetConversation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ conversationId: convId }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
      if (stResp?.ok) {
        const st = await stResp.json();
        const runState = st?.state?.runState;
        if (runState === 'RUN_STATE_IDLE' || runState === 'RUN_STATE_ERROR') {
          if (checkDoneFn()) {
            return { ok: true, engine: 'Antigravity 内置额度（后台静默）' };
          }
          return { ok: false, reason: `ended_${runState}` };
        }
      }
    }
    return checkDoneFn()
      ? { ok: true, engine: 'Antigravity 内置额度（后台静默）' }
      : { ok: false, reason: 'timeout' };
  } catch (err) {
    return { ok: false, reason: err?.message || 'ls_error' };
  } finally {
    if (convId) {
      await fetch(`http://${addr}/product.v1.ConversationService/UpdateConversation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          conversationId: convId,
          annotations: { archived: true },
        }),
      }).catch(() => {});
    }
  }
}

/**
 * 通道 2A：通过 GEMINI_API_KEY 直连多模态视觉分析（严格 JSON 输出）
 */
async function runAnalysisViaGeminiApi(profile, dataDir) {
  const { apiKey, visionModel: model } = resolveGeminiConfig(dataDir);
  if (!apiKey) return null;
  const parts = [];
  const bodyPaths = (profile.bodyPhotoPaths && profile.bodyPhotoPaths.length
    ? profile.bodyPhotoPaths
    : [profile.bodyPhotoPath]
  ).filter(Boolean);
  const facePaths = (profile.facePhotoPaths && profile.facePhotoPaths.length
    ? profile.facePhotoPaths
    : [profile.facePhotoPath]
  ).filter(Boolean);

  const bodyParts = bodyPaths.map((p) => fileToInlinePart(p)).filter(Boolean);
  const faceParts = facePaths.map((p) => fileToInlinePart(p)).filter(Boolean);

  const instruction = [
    '你是国际认证私人形象顾问（精通日本三大骨格诊断、Kibbe体态、12季型个人色彩体系、日本8大颜类型与Fashionpedia剪裁术语）。',
    '请根据提供的多角度照片与基础资料进行**绝对客观、实事求是、不谄媚**的简体中文形象诊断，并严格只输出 JSON（不要 Markdown 代码块）。',
    buildCompactKnowledgeBrief(profile.gender),
    `基础资料：性别=${profile.gender || '未指定'}，身高=${profile.heightCm || '未填'}cm，体重=${profile.weightKg || '未填'}kg，风格偏好=${profile.styleNote || '无'}。`,
    bodyParts.length
      ? `图片中包含 ${bodyParts.length} 张【人物全身/半身照（多角度）】，请综合正/侧/背等多角度交叉验证体型厚度、肩背姿态、腰臀曲线与头身比，完整填写 body 字段（含骨格判定、肩线、领口、面料与穿搭公式）。`
      : '未提供全身照，body 可简化提示待上传全身照。',
    faceParts.length
      ? `图片中包含 ${faceParts.length} 张【人脸照（多角度）】，请综合正脸、45°半侧与侧脸交叉验证下颌折角、颧骨突出度、鼻梁立体度与后脑勺饱满度，完整填写 face 字段（含脸型、8大颜类型、曲直量感、4款推荐发型、4款推荐镜框）与 seasonalColor（12季型判定）。`
      : '未提供人脸照，face 可简化提示待上传人脸照。',
    'JSON Schema 必须严格符合：',
    JSON.stringify({
      summary: '一句话整体形象定位总结（客观务实，不吹捧）',
      seasonalColor: {
        seasonId: '12季型英文id（如 deep_winter / soft_autumn / light_summer 等）',
        seasonName: '12季型中文名',
        undertone: '肤色冷暖调与明度对比判断',
        reason: '基于肤色、发色、瞳色对比度的专业判定依据',
      },
      body: {
        bodyType: '几何体型判定（如 梨形 / 沙漏 / H型 / 倒三角 / 苹果型 / 男性标准倒梯形 等）',
        skeletalType: '日本三大骨格（直线型 Straight / 波浪型 Wave / 自然型 Natural）',
        proportions: '结合多角度分析头身比、肩胯比、躯干厚度、体态与腰线高低',
        shoulderLine: '推荐肩线落点（如 标准正肩 / 微落肩 / 插肩）',
        necklines: ['推荐领口1', '推荐领口2', '推荐领口3'],
        fabrics: ['推荐面料1', '推荐面料2', '推荐面料3'],
        strengths: ['客观身材优势1', '客观身材优势2'],
        recommendOutfits: ['推荐版型/裤裙型/剪裁建议（4-6条）'],
        avoidOutfits: ['避雷穿搭（3-4条）'],
        styleKeywords: ['风格关键词1', '风格关键词2', '风格关键词3'],
        outfitFormulas: ['场合穿搭公式1', '场合穿搭公式2'],
      },
      face: {
        faceShape: '脸型判定',
        faceType8: '日本 8 大颜类型之一',
        curveAndScale: '面部曲直（曲线/直线/中间）× 五官量感（小/中/大）',
        facialRatios: '结合多角度分析三庭五眼比例、下颌线折角、侧面折叠度、眉眼距与鼻梁立体度',
        features: ['客观五官特点1', '客观五官特点2'],
        recommendHairstyles: [
          { name: '推荐发型名', reason: '修饰脸型原因', promptHint: '用于生图的详细发型长度/刘海/卷度/发色描述' },
        ],
        avoidHairstyles: ['避雷发型1', '避雷发型2'],
        recommendGlasses: [
          { name: '推荐镜框名', frameStyle: '框型分类', reason: '修饰原因', promptHint: '用于生图的详细镜框材质/颜色/形状描述' },
        ],
        avoidGlasses: ['避雷镜框1', '避雷镜框2'],
      },
    }),
  ].join('\n');

  parts.push({ text: instruction });
  bodyParts.forEach((bp, idx) => {
    parts.push({ text: `以下是人物全身/半身照 第 ${idx + 1} 张${idx === 0 ? '（主图）' : '（补充角度）'}：` });
    parts.push(bp);
  });
  faceParts.forEach((fp, idx) => {
    parts.push({ text: `以下是人物人脸照 第 ${idx + 1} 张${idx === 0 ? '（主图）' : '（补充角度）'}：` });
    parts.push(fp);
  });

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.35,
        responseMimeType: 'application/json',
      },
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!resp.ok) {
    throw new Error(`Gemini 视觉分析失败 (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  return { parsed: JSON.parse(cleaned), engine: `Gemini API (${model})` };
}

/**
 * 通道 2B：通过 GEMINI_API_KEY 直连图像编辑 API 生成换装/发型/眼镜图
 */
async function generateImageViaGeminiApi(imagePaths, promptText, outPath, dataDir) {
  const { apiKey, imageModel: model } = resolveGeminiConfig(dataDir);
  if (!apiKey) return null;
  const parts = [{ text: promptText }];
  for (const p of imagePaths) {
    const part = fileToInlinePart(p);
    if (part) parts.push(part);
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
    }),
    signal: AbortSignal.timeout(75000),
  });
  if (!resp.ok) {
    throw new Error(`Gemini 生图失败 (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  const candidateParts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = candidateParts.find((p) => p?.inlineData?.data);
  if (!imgPart) {
    throw new Error('Gemini 响应未包含图像数据');
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(imgPart.inlineData.data, 'base64'));
  return { path: outPath, engine: `Gemini Image API (${model})` };
}

/**
 * 通道 2C：通过 GEMINI_API_KEY 对换装效果图进行绝对客观、不谄媚的优缺点评审
 */
async function evaluateOutfitViaGeminiApi(profile, garmentPath, resultPath, dataDir) {
  const { apiKey, visionModel: model } = resolveGeminiConfig(dataDir);
  if (!apiKey) return null;
  const parts = [];
  const origPart = fileToInlinePart(profile.bodyPhotoPath);
  const garmentPart = fileToInlinePart(garmentPath);
  const resultPart = fileToInlinePart(resultPath);
  if (!resultPart) return null;

  const analysisCtx = profile.analysis
    ? `人物已诊断档案：体型=${profile.analysis.body?.bodyType || '未知'}，骨格=${profile.analysis.body?.skeletalType || '未知'}，季型色彩=${profile.analysis.seasonalColor?.seasonName || '未知'}。`
    : '';

  parts.push({
    text: [
      '你是严格、客观、拒绝任何谄媚与商业互吹的资深服装买手兼形象顾问。',
      '请对比「人物原图」「目标衣服图」与「最终换装效果图」，从真实上身效果出发，给出冷静、犀利、具体的优缺点评测。',
      '铁律：严禁使用"绝美/高级感拉满/惊艳/非常好看"等空泛夸奖；不合适必须直接指出并如实打低分（如 4.5-6.5 分），不要为了讨好用户抬高分数。',
      analysisCtx,
      '严格只输出 JSON（不要 Markdown 代码块），Schema：',
      JSON.stringify({
        score: 6.5,
        verdict: '值得入手 / 慎买需改搭 / 建议放弃（三选一或等价简短结论）',
        pros: ['具体到肩线/领口/色彩衬肤/腰线比例的真实优点（2-3条，无明显优点可如实写1条）'],
        cons: ['直指痛点的真实缺点（2-4条，如显肩宽/压身高/颜色显暗沉发黄/腰腹显臃肿/面料显廉价/风格违和等）'],
        suggestions: ['可执行的客观建议（1-3条，如换深一阶色号、改短衣长、配高腰下装或直接放弃）'],
      }),
    ].join('\n'),
  });
  if (origPart) {
    parts.push({ text: '图1：人物原图' });
    parts.push(origPart);
  }
  if (garmentPart) {
    parts.push({ text: '图2：目标衣服图' });
    parts.push(garmentPart);
  }
  parts.push({ text: '图3：换装后效果图（重点评审对象）' });
  parts.push(resultPart);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { temperature: 0.25, responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(40000),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

/**
 * 插件内直接执行：形体 + 五官脸型分析（支持多角度多照片交叉分析）
 */
export async function runAnalysisInPlace(store, profileId) {
  const profile = store.getProfile(profileId);
  const bodyPaths = (profile.bodyPhotoPaths && profile.bodyPhotoPaths.length
    ? profile.bodyPhotoPaths
    : [profile.bodyPhotoPath]
  ).filter(Boolean);
  const facePaths = (profile.facePhotoPaths && profile.facePhotoPaths.length
    ? profile.facePhotoPaths
    : [profile.facePhotoPath]
  ).filter(Boolean);

  if (!bodyPaths.length && !facePaths.length) {
    throw new Error('请先上传至少一张全身照或人脸照');
  }
  const prevUpdatedAt = profile.analysis?.updatedAt || '';

  // 1) 优先尝试 Antigravity 内置额度后台静默推理
  const agyPrompt = [
    `不要输出寒暄，请先调用 style-studio_studio 的 style_query_knowledge(domain="all") 以及 style_query_knowledge(domain="hairstyles"${profile.gender === '男' || profile.gender === '女' ? `, gender="${profile.gender}"` : ''})、style_query_knowledge(domain="eyewear") 获取 6 大专业造型数据库，再完整读取以下全部多角度本地照片进行交叉验证，完成**绝对客观、不谄媚**的形体骨格、12季型个人色彩与五官颜类型诊断，最后调用 style_save_analysis 保存结果（profileId="${profile.id}"）并立即结束：`,
    bodyPaths.length
      ? `- 全身/半身照（共 ${bodyPaths.length} 张，请全部读取以交叉评估正/侧/背体型厚度、肩背姿态与比例）：\n${bodyPaths.map((p, i) => `  ${i + 1}. ${p}${i === 0 ? ' (主图)' : ' (补充角度)'}`).join('\n')}`
      : '- 无全身照',
    facePaths.length
      ? `- 人脸照（共 ${facePaths.length} 张，请全部读取以交叉评估正脸三庭五眼、45°/侧面下颌折角、鼻梁立体度与颅顶后脑勺）：\n${facePaths.map((p, i) => `  ${i + 1}. ${p}${i === 0 ? ' (主图)' : ' (补充角度)'}`).join('\n')}`
      : '- 无正面人脸照',
    `- 基础信息：性别 ${profile.gender || '未指定'}，身高 ${profile.heightCm || '未填'}cm，体重 ${profile.weightKg || '未填'}kg，风格偏好：${profile.styleNote || '无'}`,
    `要求：`,
    `1) 客观务实，禁止空泛吹捧，明确指出真实比例特征、优势与短板；`,
    `2) summary 写一句整体形象定位总结；`,
    `3) seasonalColor 必须从 12 季型库中判定 seasonId/seasonName/undertone/reason（保存时服务端会自动补齐对应 HEX 色卡）；`,
    `4) 若有全身照，body 填写 bodyType、skeletalType(直线/波浪/自然骨格)、proportions(结合多角度厚度与体态)、shoulderLine、necklines、fabrics、strengths、recommendOutfits(4-6条)、avoidOutfits(3-4条)、styleKeywords、outfitFormulas；`,
    `5) 若有人脸照，face 填写 faceShape、faceType8(日本8大颜类型)、curveAndScale(曲直与量感)、facialRatios(结合正/侧面立体度)、features、recommendHairstyles(优先从发型库挑4款，reason中附上理发师剪裁话术，promptHint复用库中精准生图词)、avoidHairstyles、recommendGlasses(优先从镜框库挑4款，reason中附上选购尺寸参数与鼻梁适配，promptHint复用库中精准生图词)、avoidGlasses。`,
  ].join('\n');

  const agyRes = await runViaAntigravityBackground({
    title: `形体脸型分析 · ${profile.name}`,
    promptText: agyPrompt,
    timeoutMs: 85000,
    checkDoneFn: () => {
      const latest = store.getProfile(profile.id);
      return Boolean(latest?.analysis?.updatedAt && latest.analysis.updatedAt !== prevUpdatedAt);
    },
  });
  if (agyRes.ok) {
    return { ok: true, engine: agyRes.engine, workspace: store.getWorkspace() };
  }

  // 2) 尝试 GEMINI_API_KEY 直连多模态视觉分析
  const geminiRes = await runAnalysisViaGeminiApi(profile, store.dataDir);
  if (geminiRes?.parsed) {
    const parsed = geminiRes.parsed;
    if (parsed.seasonalColor && (!parsed.seasonalColor.bestColors || !parsed.seasonalColor.bestColors.length)) {
      const hit = getSeasonByIdOrName(parsed.seasonalColor.seasonId || parsed.seasonalColor.seasonName);
      if (hit) {
        parsed.seasonalColor = {
          ...hit,
          seasonId: hit.id,
          seasonName: hit.name,
          ...parsed.seasonalColor,
          bestColors: hit.bestColors,
          avoidColors: hit.avoidColors,
          metalsAndFrames: hit.metalsAndFrames,
        };
      }
    }
    store.saveAnalysis(profile.id, parsed);
    return { ok: true, engine: geminiRes.engine, workspace: store.getWorkspace() };
  }

  // 3) 告知前端当前 MCP Server 进程未拿到后台会话凭证，由前端侧边栏静默发起后台任务
  return {
    ok: false,
    needHostBridge: true,
    reason: agyRes.reason || 'no_direct_engine',
    promptText: agyPrompt,
    workspace: store.getWorkspace(),
  };
}

/**
 * 插件内直接执行：一键虚拟换装
 */
export async function runOutfitInPlace(store, { profileId, garmentPath, note = '' }) {
  const profile = store.getProfile(profileId);
  if (!profile.bodyPhotoPath) throw new Error('请先上传人物全身/半身照');
  if (!garmentPath) throw new Error('请先选择目标衣服照片');

  const beforeCount = (profile.variants || []).length;
  const outPath = path.join(store.generatedDir, `${profile.id}_outfit_${Date.now()}.png`);
  const title = `换装 · ${path.basename(garmentPath, path.extname(garmentPath)).slice(0, 18)}`;

  const analysisBrief = profile.analysis
    ? `人物已诊断参考：体型=${profile.analysis.body?.bodyType || '未知'}，骨格=${profile.analysis.body?.skeletalType || '未知'}，12季色彩=${profile.analysis.seasonalColor?.seasonName || '未知'}`
    : '';

  const agyPrompt = [
    `不要寒暄，请按以下两步完成「一键虚拟换装 + 绝对客观优缺点评审」，完成后调用 style-studio_studio 的 style_add_variant 保存结果并结束：`,
    `【第 1 步：生成换装图】调用内置 image-generator 子代理：`,
    `- 人物原图（主图）：${profile.bodyPhotoPath}`,
    `- 目标衣服图：${garmentPath}`,
    note ? `- 穿搭微调：${note}` : '',
    `- 严格保持人物五官、发型、身材比例、姿势与背景完全不变，仅自然换上参考图中的服装并贴合光影褶皱。`,
    `- 生成结果请确保保存到：${outPath}（或将生成的实际文件路径传给 style_add_variant）`,
    `【第 2 步：对换装结果进行绝对客观评审（禁止谄媚）】`,
    `- 请基于生成后的真实换装效果图（建议用轻量只读子代理看图或客观核查），对照原图与${analysisBrief || '人物身材与肤色特征'}，像严格、不留情面的资深买手一样给出真实评价；`,
    `- **铁律：严禁谄媚、严禁商业互吹、严禁"绝美/高级感拉满/惊艳"等空泛夸奖！** 不合适必须如实打低分（如 4.5–6.5 分）并直指缺点（如显肩宽/压身高/显胖/腰线模糊/颜色显黑显黄/面料廉价/与气质违和等）；`,
    `- 调用 style_add_variant 参数：profileId="${profile.id}", kind="outfit", title=${JSON.stringify(title)}, sourceImagePath=${JSON.stringify(profile.bodyPhotoPath)}, garmentImagePath=${JSON.stringify(garmentPath)}, resultImagePath="<实际生成路径>", notes="<一句话客观总结>", evaluation={ score: <0-10客观分>, verdict: "<值得入手 | 慎买需改搭 | 建议放弃>", pros: ["具体优点1", "具体优点2"], cons: ["直指痛点的真实缺点1", "缺点2", "缺点3"], suggestions: ["可执行改进建议1", "建议2"] }。`,
  ]
    .filter(Boolean)
    .join('\n');

  const agyRes = await runViaAntigravityBackground({
    title: `一键换装 · ${profile.name}`,
    promptText: agyPrompt,
    timeoutMs: 110000,
    checkDoneFn: () => (store.getProfile(profile.id)?.variants?.length || 0) > beforeCount,
  });
  if (agyRes.ok) {
    return { ok: true, engine: agyRes.engine, workspace: store.getWorkspace() };
  }

  if (resolveGeminiConfig(store.dataDir).apiKey) {
    const imgPrompt = `保持图1人物的五官、发型、肤色、身高体型、姿势与背景环境完全不变，仅将其身穿的衣服替换为图2中的服装款式，真实还原面料纹理、版型与光影褶皱。${note ? `额外要求：${note}` : ''}`;
    const gen = await generateImageViaGeminiApi([profile.bodyPhotoPath, garmentPath], imgPrompt, outPath, store.dataDir);
    if (gen) {
      const evaluation = await evaluateOutfitViaGeminiApi(profile, garmentPath, gen.path, store.dataDir);
      store.addVariant(profile.id, {
        kind: 'outfit',
        title,
        sourceImagePath: profile.bodyPhotoPath,
        garmentImagePath: garmentPath,
        resultImagePath: gen.path,
        notes: evaluation?.verdict ? `${evaluation.verdict}（${evaluation.score ?? '-'}/10）` : note || 'Gemini 图像编辑直连生成',
        evaluation,
      });
      return { ok: true, engine: gen.engine, workspace: store.getWorkspace() };
    }
  }

  return {
    ok: false,
    needHostBridge: true,
    reason: agyRes.reason || 'no_direct_engine',
    promptText: agyPrompt,
    workspace: store.getWorkspace(),
  };
}

/**
 * 插件内直接执行：一键换发型 / 试戴眼镜多图对比
 */
export async function runBatchStyleInPlace(store, { profileId, kind, basePath, items = [] }) {
  const profile = store.getProfile(profileId);
  const srcPath = basePath || profile.facePhotoPath;
  if (!srcPath) throw new Error('请先上传正面清晰人脸照');
  const cleanItems = items.map((s) => String(s).trim()).filter(Boolean).slice(0, 4);
  if (!cleanItems.length) throw new Error('请至少选择或输入 1 个对比方案');

  const beforeCount = (profile.variants || []).length;
  const isHair = kind === 'hairstyle';
  const actionName = isHair ? '一键换发型对比' : '眼镜框型试戴对比';

  const agyPrompt = [
    `不要寒暄，请在同一轮【并发调用】内置 image-generator 子代理为以下 ${cleanItems.length} 个方案同时生成效果图（不要一张张串行等），每完成一张就调用 style-studio_studio 的 style_add_variant 保存（profileId="${profile.id}", kind="${kind}"），全部完成后结束：`,
    `- 人物正面底图：${srcPath}`,
    `- 输出目录：${store.generatedDir}`,
    `- 方案清单：`,
    ...cleanItems.map((it, i) => `  ${i + 1}. ${it}`),
    isHair
      ? `- 严格保持人物五官、表情、脸型轮廓、衣服与背景完全不变，仅自然替换发型。`
      : `- 严格保持人物五官、脸型、发型与背景完全不变，自然佩戴指定镜框，注意镜片真实微反光与耳鬓遮挡。`,
  ].join('\n');

  const agyRes = await runViaAntigravityBackground({
    title: `${actionName} · ${profile.name}`,
    promptText: agyPrompt,
    timeoutMs: 140000,
    checkDoneFn: () =>
      (store.getProfile(profile.id)?.variants?.length || 0) >= beforeCount + cleanItems.length,
  });
  if (agyRes.ok) {
    return { ok: true, engine: agyRes.engine, workspace: store.getWorkspace() };
  }

  if (resolveGeminiConfig(store.dataDir).apiKey) {
    for (let i = 0; i < cleanItems.length; i += 1) {
      const label = cleanItems[i];
      const outPath = path.join(store.generatedDir, `${profile.id}_${kind}_${Date.now()}_${i}.png`);
      const imgPrompt = isHair
        ? `严格保持图中人物的五官、表情、肤色、脸型轮廓、衣服与背景完全不变，仅将其发型替换为：${label}，发丝与发际线自然真实。`
        : `严格保持图中人物的五官、脸型、发型、衣服与背景完全不变，为其自然佩戴以下眼镜：${label}，镜框与鼻梁、耳鬓贴合自然，镜片带轻微真实反光。`;
      const gen = await generateImageViaGeminiApi([srcPath], imgPrompt, outPath, store.dataDir);
      if (gen) {
        store.addVariant(profile.id, {
          kind,
          title: label.split('（')[0].slice(0, 24),
          sourceImagePath: srcPath,
          resultImagePath: gen.path,
          notes: label,
        });
      }
    }
    return { ok: true, engine: 'Gemini Image API', workspace: store.getWorkspace() };
  }

  return {
    ok: false,
    needHostBridge: true,
    reason: agyRes.reason || 'no_direct_engine',
    promptText: agyPrompt,
    workspace: store.getWorkspace(),
  };
}

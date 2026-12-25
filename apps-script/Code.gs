/**
 * 예배 스튜디오 · Google Apps Script 백엔드 (0원)
 * 목사님 구글 계정으로 실행되어 드라이브를 대신 읽고 씁니다.
 *
 * 설치: script.google.com → 새 프로젝트 → 이 내용 붙여넣기
 *   → 서비스 +: Drive API 추가, Google Docs API 추가 (워크북 인쇄 굵은 글씨·쪽 수)
 *   → 프로젝트 설정 → 스크립트 속성 3개:
 *        STUDIO_SECRET  (20자 이상 임의 문자열, 예배 스튜디오 설정과 같은 값)
 *        GEMINI_API_KEY (AI Studio 무료 키, 결제 연결 금지)
 *        GITHUB_TOKEN   (woori-studio 저장소 Contents 읽기·쓰기 권한 토큰)
 *   → 배포 → 새 배포 → 웹 앱 (실행: 나 / 액세스: 모든 사용자) → URL 복사
 * GitHub 저장소 Secret에도 GAS_URL(웹 앱 주소)과 STUDIO_SECRET(같은 값)을 넣어야
 * 복음송가 악보를 자동으로 받아 올 수 있습니다.
 */
const CONFIG = {
  BULLETIN_FOLDER_ID: '14au-qW-7EPv5J0dn9UgYPWSaMuG7Ocrm', // 주보pdf (홈페이지가 읽는 공개 폴더)
  BULLETIN_PARENT_ID: '1wq-kWBV9ICjy8fpJdPqkHN_4aBzT_x6A',  // 주보pdf의 상위 폴더
  REVIEW_FOLDER_NAME: '주보pdf_검토',                        // 공개 폴더 '밖'에 둠
  MANUSCRIPT_ROOT_ID: '1aSimibEXebDadvWXjUZBaDnvsTofsu3Z',   // 생명의삶 (성경별 하위 폴더 포함)
  GOSPEL_FOLDER_ID: '1d3GKEymQU31452HXwA4QdVILwCMz9Z9m',     // 찬양/악보ppt (복음송가 송출용)
  SCORE_FOLDER_ID: '11Rf8OKv9zp7vxSH_f9HvjmK17P1g0I4A',      // 찬양/악보 (악보 이미지, 곡 제목으로 이름)
  CONTI_FOLDER_ID: '10Nfp-xyUM6xZCXtYHZaUYiyb9U8CJM76',      // 찬양/콘티 (주일마다 만드는 악보 모음 문서)
  SERMON_ART_FOLDER_ID: '1viIZBiPjNNnYiaqiPQ6sDbh3XvdE-GK0', // 설교/설교그림 (설교 중 띄울 그림·PPT, 날짜별 하위 폴더)
  HEIDELBERG_FOLDER_ID: '1ltbtygfGq3fY8v0JScKGsuF7XUnnV38y',   // 오후예배 하이델베르크 원고 폴더
  SITE_DATA_FOLDER_NAME: '홈페이지데이터',
  MAX_PDF_BYTES: 20 * 1024 * 1024,
  MAX_GOSPEL_BYTES: 35 * 1024 * 1024,
  SEARCH_DAYS: 21
};

/** 예배 스튜디오가 기대하는 Apps Script 버전 (주간 준비 ⚙ 점검에서 비교) — 코드를 바꿀 때마다 올림 */
const GAS_VERSION = '2026-12-25a';

/** ⚙ 점검: 이 Apps Script가 할 수 있는 것과 폴더·키 상태 */
function health_() {
  const props = PropertiesService.getScriptProperties();
  const out = { ok: true, version: GAS_VERSION, gemini: !!props.getProperty('GEMINI_API_KEY'), docsApi: typeof Docs !== 'undefined' && !!Docs.Documents, folders: {}, bgm: { files: 0, unshared: 0 } };
  const check = (name, id) => { try { DriveApp.getFolderById(id).getName(); out.folders[name] = true; } catch (e) { out.folders[name] = false; } };
  check('생명의삶(원고)', CONFIG.MANUSCRIPT_ROOT_ID);
  check('설교그림', CONFIG.SERMON_ART_FOLDER_ID);
  check('찬양/악보ppt', CONFIG.GOSPEL_FOLDER_ID);
  check('찬양/악보', CONFIG.SCORE_FOLDER_ID);
  check('하이델베르크', CONFIG.HEIDELBERG_FOLDER_ID);
  try {
    const it = bgmFolder_().getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (!/^audio\//.test(f.getMimeType()) && !/\.(mp3|m4a|aac|wav|ogg)$/i.test(f.getName())) continue;
      out.bgm.files++;
      if (f.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) out.bgm.unshared++;
    }
  } catch (e) { out.bgm.error = String(e.message || e); }
  return out;
}
/** 확정할 때마다 그 주 준비 내용·예배 화면을 드라이브 '예배스튜디오_백업' 폴더에 날짜.json으로 보관 (같은 날짜는 덮어씀) */
function backupWeek_({ date, week, deck }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('날짜 형식이 잘못되었습니다');
  const parent = DriveApp.getFolderById(CONFIG.BULLETIN_PARENT_ID);
  const it = parent.getFoldersByName('예배스튜디오_백업');
  const folder = it.hasNext() ? it.next() : parent.createFolder('예배스튜디오_백업');
  const text = JSON.stringify({ date: date, savedAt: new Date().toISOString(), week: week || null, deck: deck || null }, null, 1);
  if (text.length > 5 * 1024 * 1024) throw new Error('백업이 너무 큽니다');
  const name = date + '.json';
  const old = folder.getFilesByName(name);
  if (old.hasNext()) { const f = old.next(); f.setContent(text); return { ok: true, id: f.getId(), url: f.getUrl(), folder: folder.getUrl() }; }
  const f = folder.createFile(name, text, 'application/json');
  return { ok: true, id: f.getId(), url: f.getUrl(), folder: folder.getUrl() };
}
/** BGM 폴더 음악 파일을 '링크가 있는 사람 보기'로 (송출 PC가 확정 없이 바로 재생할 수 있게) */
function shareBgm_() {
  const it = bgmFolder_().getFiles(); let n = 0;
  while (it.hasNext()) {
    const f = it.next();
    if (!/^audio\//.test(f.getMimeType()) && !/\.(mp3|m4a|aac|wav|ogg)$/i.test(f.getName())) continue;
    if (f.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); n++; }
  }
  return { ok: true, shared: n };
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('STUDIO_SECRET');
    if (!secret || req.secret !== secret) return json_({ ok: false, error: '인증 실패' });
    const handlers = {
      findManuscripts: findManuscripts_, getManuscript: getManuscript_,
      uploadBulletin: uploadBulletin_, publishBulletin: publishBulletin_, publishSermon: publishSermon_,
      listGospel: listGospel_, getGospelFile: getGospelFile_, getMediaFile: getGospelFile_,
      listSermonArt: listSermonArt_, uploadSermonArt: uploadSermonArt_, importSlidesLink: importSlidesLink_, listBgm: listBgm_, listHeidelberg: listHeidelberg_, saveBulletinData: saveBulletinData_, getBulletinData: getBulletinData_,
      createSchoolDoc: createSchoolDoc_, listScores: listScores_, uploadConti: uploadConti_,
      aiGenerate: aiGenerate_, updateWeekly: updateWeekly_, addWeekly: addWeekly_, ping: () => ({ ok: true, now: new Date().toISOString(), version: GAS_VERSION }),
      health: health_, shareBgm: shareBgm_, backupWeek: backupWeek_, heidelbergPdf: heidelbergPdf_,
      listWorkbook: listWorkbook_, workbookPdf: workbookPdf_, printPdf: printPdf_, ytChannel: ytChannel_, docTabs: docTabs_
    };
    const h = handlers[req.action];
    if (!h) return json_({ ok: false, error: '알 수 없는 요청: ' + req.action });
    return json_(h(req));
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/* ---------- AI (Gemini 무료 등급) ---------- */
// 예배 스튜디오가 지침(system)과 원고(user)를 보내면 Gemini 결과(JSON 글자)를 돌려줍니다.
// 무료로 쓸 수 있는 Flash 모델을 스스로 찾아 쓰고, 모델이 종료되면 다음 모델로 넘어갑니다.

function aiGenerate_({ system, user, format }) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('스크립트 속성에 GEMINI_API_KEY가 없습니다');
  if (!user || user.length < 200) throw new Error('원고가 너무 짧습니다');
  const tried = [];
  const models = candidateModels_(key);
  for (const model of models) {
    const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/' + model + ':generateContent', {
      method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, muteHttpExceptions: true,
      payload: JSON.stringify({
        systemInstruction: { parts: [{ text: system || '' }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: format === 'text' ? { temperature: 0.5 } : { responseMimeType: 'application/json', temperature: 0.4 }
      })
    });
    const code = res.getResponseCode();
    if (code === 200) {
      const cand = (JSON.parse(res.getContentText()).candidates || [])[0];
      const text = cand && cand.content && cand.content.parts ? cand.content.parts.map(p => p.text || '').join('') : '';
      if (!text) throw new Error('Gemini가 빈 답을 보냈습니다 (안전 필터 등)');
      props.setProperty('GEMINI_MODEL_OK', model);
      return { ok: true, model: model, text: text };
    }
    tried.push(model + ':' + code);
    if (code === 429) throw new Error('오늘 무료 사용량을 다 썼거나 잠시 너무 많이 불렀습니다. 잠시 후 다시 시도하거나 [프롬프트 복사]로 진행하세요');
    if (code === 400 || code === 401 || code === 403) {
      const msg = res.getContentText().slice(0, 200);
      if (/API key|PERMISSION|billing/i.test(msg)) throw new Error('Gemini 키 문제: ' + msg);
    }
    // 404 등은 모델이 없어진 것 → 다음 모델 시도
  }
  props.deleteProperty('GEMINI_MODEL_OK');
  throw new Error('쓸 수 있는 Gemini 모델을 찾지 못했습니다: ' + tried.join(', '));
}

/** 정식 버전 Flash 모델을 최신순으로 (마지막 성공 모델을 맨 앞에) */
function candidateModels_(key) {
  const ok = PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL_OK');
  let list = [];
  try {
    const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
      { headers: { 'x-goog-api-key': key }, muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      list = (JSON.parse(res.getContentText()).models || [])
        .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0)
        .map(m => m.name)
        .filter(n => /flash/i.test(n) && !/(preview|exp|image|tts|live|audio|thinking|embedding|8b)/i.test(n));
      list.sort((a, b) => verOf_(b) - verOf_(a) || (/lite/.test(a) ? 1 : 0) - (/lite/.test(b) ? 1 : 0));
    }
  } catch (e) { /* 목록을 못 받으면 아래 기본값 사용 */ }
  if (ok) list = [ok].concat(list.filter(n => n !== ok));
  if (!list.length) list = ['models/gemini-flash-latest'];
  return list.slice(0, 6);
}
function verOf_(name) { const m = name.match(/(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; }

/* ---------- 이번 주 악보 목록(weekly.json) 갱신 → GitHub가 자동으로 악보 그림을 만들어 배포 ---------- */

function updateWeekly_({ weekly }) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('스크립트 속성에 GITHUB_TOKEN이 없습니다');
  if (!weekly || !Array.isArray(weekly.hymns)) throw new Error('weekly 형식이 잘못되었습니다');
  const clean = {
    note: '주간 준비 화면이 자동으로 고친 파일입니다. 여기 있는 곡만 그림으로 바꿔 웹사이트에 올립니다.',
    dates: (weekly.dates || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)),
    hymns: weekly.hymns.map(Number).filter(n => n >= 1 && n <= 645),
    responsive: (weekly.responsive || []).map(Number).filter(n => n >= 1 && n <= 137),
    gospel: (weekly.gospel || []).filter(g => g && /^[-_A-Za-z0-9]{10,}$/.test(g.id)).map(g => ({ id: g.id, title: String(g.title || '').slice(0, 80) })),
    art: (weekly.art || []).filter(g => g && /^[-_A-Za-z0-9]{10,}$/.test(g.id)).map(g => ({ id: g.id, title: String(g.title || '').slice(0, 80) })),
    bgm: (weekly.bgm || []).filter(g => g && /^[-_A-Za-z0-9]{10,}$/.test(g.id)).map(g => ({ id: g.id, title: String(g.title || '').slice(0, 80) })),
    bulletin: /^\d{4}-\d{2}-\d{2}$/.test(weekly.bulletin || '') ? weekly.bulletin : undefined,
    bulletinRev: Number(weekly.bulletinRev) || undefined
  };
  const api = 'https://api.github.com/repos/boonger9/woori-studio/contents/weekly.json';
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' };
  const cur = UrlFetchApp.fetch(api, { headers: headers, muteHttpExceptions: true });
  const sha = cur.getResponseCode() === 200 ? JSON.parse(cur.getContentText()).sha : undefined;
  const content = Utilities.base64Encode(Utilities.newBlob(JSON.stringify(clean, null, 2) + '\n').getBytes());
  const res = UrlFetchApp.fetch(api, {
    method: 'put', headers: headers, contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ message: '이번 주 악보 목록 갱신 (' + clean.dates.join(', ') + ')', content: content, sha: sha })
  });
  const code = res.getResponseCode();
  if (code !== 200 && code !== 201) throw new Error('GitHub 저장 실패 ' + code + ': ' + res.getContentText().slice(0, 200));
  return { ok: true, weekly: clean };
}

/**
 * 지금 GitHub의 weekly.json에 악보·그림을 '더하기'만 함 (주보 번호·다른 날짜 목록은 그대로)
 *  발표자 화면·다른 날 예배에서 PPT·찬송을 넣을 때 사용. 웹사이트의 weekly.json은 배포가 끝나야 바뀌므로
 *  화면에서 읽어 합치면 몇 분 사이에 두 번 넣을 때 앞의 것이 빠질 수 있어 서버에서 바로 합침.
 *  add: { date, hymns:[], responsive:[], gospel:[{id,title}], art:[{id,title}] }
 */
function addWeekly_({ add }) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('스크립트 속성에 GITHUB_TOKEN이 없습니다');
  const api = 'https://api.github.com/repos/boonger9/woori-studio/contents/weekly.json';
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' };
  const cur = UrlFetchApp.fetch(api, { headers: headers, muteHttpExceptions: true });
  let w = {};
  if (cur.getResponseCode() === 200) {
    try { w = JSON.parse(Utilities.newBlob(Utilities.base64Decode(JSON.parse(cur.getContentText()).content.replace(/\n/g, ''))).getDataAsString()); } catch (e) { w = {}; }
  }
  const a = add || {};
  const uniqBy = function (list) { return list.filter(function (g, i) { return g && list.findIndex(function (x) { return x && x.id === g.id; }) === i; }); };
  const today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  const merged = Object.assign({}, w, {
    dates: Array.from(new Set((w.dates || []).filter(function (d) { return d >= today; }).concat(/^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? [a.date] : []))).sort(),
    hymns: Array.from(new Set((w.hymns || []).concat(a.hymns || []))),
    responsive: Array.from(new Set((w.responsive || []).concat(a.responsive || []))),
    gospel: uniqBy((w.gospel || []).concat(a.gospel || [])),
    art: uniqBy((w.art || []).concat(a.art || [])),
    bgm: w.bgm || []
  });
  return updateWeekly_({ weekly: merged });
}

/* ---------- 복음송가 (찬양/악보ppt 폴더) ---------- */

/** 폴더 안 복음송가 파일 목록 (하위 폴더 포함). 주간 준비 화면에서 곡을 고를 때 사용 */
function listGospel_() {
  const out = [];
  walk_(DriveApp.getFolderById(CONFIG.GOSPEL_FOLDER_ID), '', (f, path) => {
    const t = f.getMimeType();
    if (/presentation|powerpoint|pdf|image\//.test(t)) {
      out.push({ id: f.getId(), title: f.getName().replace(/\.(pptx?|pdf|jpe?g|png|webp)$/i, '').replace(/_Wide.*$/i, '').replace(/\s*\(\d+\)\s*$/, '').trim(),
                 name: f.getName(), folder: path, mimeType: t, updated: f.getLastUpdated().toISOString() });
    }
  });
  out.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  return { ok: true, songs: out };
}

/** 설교그림 폴더의 'YYYY-MM-DD'(또는 'YYMMDD') 하위 폴더 파일 목록 (이름순). 설교 중 띄울 그림·PPT */
function listSermonArt_({ date }) {
  const folder = sermonArtFolder_(date);
  const out = [];
  const files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next(), t = f.getMimeType();
    if (/presentation|powerpoint|pdf|image\//.test(t))
      out.push({ id: f.getId(), title: f.getName().replace(/\.(pptx?|pdf|jpe?g|png|webp|gif)$/i, ''), name: f.getName(), mimeType: t });
    else if (/^video\//.test(t)) {
      // 영상 파일: 송출 화면(로그인 없음)이 바로 재생하도록 '링크가 있는 사용자 보기'로 공유 (검색에는 안 나옴)
      try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
      out.push({ id: f.getId(), title: f.getName().replace(/\.(mp4|m4v|mov|webm)$/i, ''), name: f.getName(), mimeType: t, size: f.getSize() });
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  return { ok: true, folderUrl: folder.getUrl(), files: out };
}

/** 예배 스튜디오에서 바로 올린 그림·PPT·영상 → 설교그림/날짜 폴더에 저장 */
function uploadSermonArt_({ date, name, mimeType, base64, to }) {
  if (to === 'bgm') {   // 배경음악 → 설교/BGM 폴더
    if (!/^audio\//.test(mimeType || '') && !/\.(mp3|m4a|aac|wav|ogg)$/i.test(name || '')) throw new Error('음악 파일(mp3·m4a·wav)만 올릴 수 있습니다: ' + name);
    const bf = bgmFolder_();
    const b = bf.createFile(Utilities.newBlob(Utilities.base64Decode(base64), mimeType || 'audio/mpeg', String(name || 'bgm.mp3').replace(/[\\/]/g, '_')));
    try { b.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
    return { ok: true, file: { id: b.getId(), name: b.getName(), title: b.getName().replace(/\.[^.]+$/, ''), mimeType: b.getMimeType(), size: b.getSize() }, folderUrl: bf.getUrl() };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('날짜가 없습니다');
  if (!base64) throw new Error('파일 내용이 없습니다');
  const okType = /presentation|powerpoint|pdf|image\/|video\//.test(mimeType || '') || /\.(pptx?|pdf|jpe?g|png|webp|gif|mp4|m4v|mov|webm)$/i.test(name || '');
  if (!okType) throw new Error('그림·PPT·PDF·영상 파일만 올릴 수 있습니다: ' + name);
  const folder = sermonArtFolder_(date);
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), mimeType || 'application/octet-stream', String(name || 'file').replace(/[\\/]/g, '_'));
  const f = folder.createFile(blob);
  const t = f.getMimeType();
  if (/^video\//.test(t)) { try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {} }
  return { ok: true, file: { id: f.getId(), name: f.getName(), title: f.getName().replace(/\.[^.]+$/, ''), mimeType: t, size: f.getSize() }, folderUrl: folder.getUrl() };
}

/**
 * 구글 슬라이드(또는 드라이브의 PPT·PDF) 링크 → 설교그림/날짜 폴더에 PPT로 복사 (그 뒤는 올린 파일과 똑같이 그림으로 바뀜)
 *  url: https://docs.google.com/presentation/d/…/edit  ·  https://drive.google.com/file/d/…/view
 */
function importSlidesLink_({ date, url }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('날짜가 없습니다');
  const m = String(url || '').match(/\/d\/([-\w]{20,})/) || String(url || '').match(/[?&]id=([-\w]{20,})/);
  if (!m) throw new Error('구글 슬라이드·드라이브 주소를 알아보지 못했습니다. 주소 전체를 붙여 넣어 주세요.');
  let src;
  try { src = DriveApp.getFileById(m[1]); }
  catch (e) { throw new Error('이 링크의 파일을 열 수 없습니다. 슬라이드에서 [공유] → "링크가 있는 모든 사용자"로 바꾸거나, 이 구글 계정에 공유해 주세요.'); }
  const title = src.getName().replace(/\.[^.]+$/, '').replace(/[\\/]/g, '_').slice(0, 80) || '슬라이드';
  const mt = src.getMimeType();
  let blob;
  if (mt === MimeType.GOOGLE_SLIDES) {
    const res = UrlFetchApp.fetch('https://docs.google.com/presentation/d/' + m[1] + '/export/pptx',
      { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (res.getResponseCode() === 200) blob = res.getBlob().setName(title + '.pptx');
    else blob = src.getAs(MimeType.PDF).setName(title + '.pdf');   // PPT로 못 받으면 PDF로 (그림으로 바뀌는 것은 같음)
  } else if (/presentation|powerpoint|pdf/.test(mt) || /\.(pptx?|pdf)$/i.test(src.getName())) {
    blob = src.getBlob().setName(src.getName());
  } else throw new Error('구글 슬라이드·PPT·PDF 링크만 넣을 수 있습니다 (이 파일: ' + mt + ')');
  if (blob.getBytes().length > 45 * 1024 * 1024) throw new Error('파일이 45MB를 넘습니다');
  const folder = sermonArtFolder_(date);
  const f = folder.createFile(blob);
  return { ok: true, file: { id: f.getId(), name: f.getName(), title: title, mimeType: f.getMimeType(), size: f.getSize() }, folderUrl: folder.getUrl() };
}

/** 배경음악 폴더: 설교그림 폴더와 같은 곳(설교)의 'BGM' 폴더 (없으면 만듦) */
function bgmFolder_() {
  const art = DriveApp.getFolderById(CONFIG.SERMON_ART_FOLDER_ID);
  const ps = art.getParents(); const parent = ps.hasNext() ? ps.next() : art;
  const it = parent.getFoldersByName('BGM');
  return it.hasNext() ? it.next() : parent.createFolder('BGM');
}
function listBgm_() {
  const folder = bgmFolder_(), out = [];
  const files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next(), t = f.getMimeType(), n = f.getName();
    if (/^audio\//.test(t) || /\.(mp3|m4a|aac|wav|ogg)$/i.test(n)) {
      try { if (f.getSharingAccess() !== DriveApp.Access.ANYONE_WITH_LINK) f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
      out.push({ id: f.getId(), name: n, title: n.replace(/\.[^.]+$/, ''), mimeType: t, size: f.getSize() });
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  return { ok: true, folderUrl: folder.getUrl(), files: out };
}

/** 오후예배 하이델베르크 원고 폴더에서 가장 최근 원고 (예: "16주(2)-하이델베르크44문") */
function listHeidelberg_() {
  const files = DriveApp.getFolderById(CONFIG.HEIDELBERG_FOLDER_ID).getFiles();
  const out = [];
  while (files.hasNext()) {
    const f = files.next();
    const name = f.getName().replace(/\.(docx?|pdf|md|txt|hwpx?)$/i, '');
    const m = name.match(/^\s*(\d+)\s*주\s*(?:\(\s*(\d+)\s*\))?/);
    if (!m) continue;    // 지침서·참고 자료는 건너뜀
    out.push({ id: f.getId(), name: name, week: +m[1], part: +(m[2] || 0), created: f.getDateCreated().getTime() });
  }
  out.sort((a, b) => b.week - a.week || b.part - a.part || b.created - a.created);
  return { ok: true, latest: out[0] || null, files: out.slice(0, 6) };
}

/** 오후 예배 워크북 인쇄: 하이델베르크 폴더의 원고(구글 문서)를 PDF로 바꿔 돌려줌. id가 없으면 가장 최근 원고 */
function heidelbergPdf_({ id }) {
  if (!id) { const l = listHeidelberg_().latest; if (!l) throw new Error('하이델베르크 폴더에서 원고를 찾지 못했습니다'); id = l.id; }
  const f = DriveApp.getFileById(id);
  if (!isInside_(f, CONFIG.HEIDELBERG_FOLDER_ID)) throw new Error('하이델베르크 폴더 밖의 파일은 인쇄할 수 없습니다');
  const t = f.getMimeType();
  const blob = t === 'application/pdf' ? f.getBlob() : f.getAs('application/pdf');
  const bytes = blob.getBytes();
  if (bytes.length > CONFIG.MAX_PDF_BYTES) throw new Error('PDF가 너무 큽니다');
  return { ok: true, id: id, name: f.getName(), url: f.getUrl(), base64: Utilities.base64Encode(bytes) };
}

/* ---------- 워크북 인쇄 (수요기도회·오후 예배 등) : 폴더는 예배 스튜디오에서 링크를 붙여 넣어 바꿈 ---------- */
const WB_TYPES_ = ['application/vnd.google-apps.document', 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
/** 폴더 안 원고 목록 (만든 날짜 최신순, 지침·안내 문서는 뺌) */
function listWorkbook_({ folderId }) {
  if (!/^[-_A-Za-z0-9]{15,}$/.test(folderId || '')) throw new Error('폴더 주소가 올바르지 않습니다');
  const folder = DriveApp.getFolderById(folderId);
  const it = folder.getFiles(), out = [];
  while (it.hasNext()) {
    const f = it.next();
    if (WB_TYPES_.indexOf(f.getMimeType()) < 0) continue;
    if (/지침|안내|guide|readme|템플릿|template|인쇄용 임시/i.test(f.getName())) continue;
    out.push({ id: f.getId(), name: f.getName().replace(/\.(pdf|docx)$/i, ''), url: f.getUrl(), type: f.getMimeType(),
      created: f.getDateCreated().getTime(), updated: f.getLastUpdated().getTime() });
  }
  out.sort((a, b) => b.created - a.created);
  return { ok: true, folder: { id: folderId, name: folder.getName(), url: folder.getUrl() }, files: out.slice(0, 12) };
}
/** 원고 하나를 PDF로 (그 폴더 안 파일만) */
function workbookPdf_({ folderId, id, tabs }) {
  if (!id) { const l = listWorkbook_({ folderId: folderId }).files[0]; if (!l) throw new Error('폴더에 원고가 없습니다'); id = l.id; }
  const f = DriveApp.getFileById(id);
  if (!isInside_(f, folderId)) throw new Error('고른 폴더 밖의 파일은 인쇄할 수 없습니다');
  const t = f.getMimeType();
  // 구글 문서: 인쇄용 임시 사본을 만들어 한글 글꼴을 Noto Sans KR로 바꾼 뒤 PDF로
  //  (글꼴이 Arial·기본이면 구글이 PDF를 만들 때 한글을 '굴림'으로 바꿔 → 굵은 글씨가 사라지고 줄이 밀려 쪽 수가 늘어남)
  if (t === 'application/vnd.google-apps.document') return docPrintPdf_(f, Array.isArray(tabs) ? tabs.slice(0, 20) : []);
  let blob;
  if (t === 'application/pdf') blob = f.getBlob();
  else if (t === 'application/vnd.google-apps.document') blob = f.getAs('application/pdf');
  else throw new Error('워드(.docx) 파일은 구글 문서로 열어 [파일 → 구글 문서로 저장]한 뒤 인쇄해 주세요');
  const bytes = blob.getBytes();
  if (bytes.length > CONFIG.MAX_PDF_BYTES) throw new Error('PDF가 너무 큽니다');
  return { ok: true, id: id, name: f.getName(), url: f.getUrl(), base64: Utilities.base64Encode(bytes) };
}

const PRINT_FONT_ = 'Noto Sans KR';
/* 쪽 수를 화면(편집기)과 같게 맞추는 값
 *  편집기는 글꼴이 Arial(기본)이면 한글도 'Arial 줄 높이'(글자 크기의 1.15배)로 줄을 쌓지만,
 *  Noto Sans KR은 구글 PDF에서 줄 높이가 글자 크기의 약 1.88배라 그대로 바꾸면 4쪽 → 7쪽이 됨 (2026-12-17 실측).
 *  그래서 글꼴을 바꾼 문단은 줄 간격을 0.57배로 줄여 편집기와 같은(조금 더 촘촘한) 줄 높이로 맞춤.
 *  실측: 수요 워크북(막14:32–72) 편집기 4쪽 → 그대로 7쪽 · 0.6배 4쪽+한 줄 · 0.57배 4쪽 (굵은 글씨 포함) */
const PRINT_LINE_SCALE_ = 0.57;
/** 이미 한글이 들어 있는 글꼴 (이런 글꼴로 쓴 글은 편집기와 PDF가 같으므로 손대지 않음) */
const KOREAN_FONT_RE_ = /KR\b|Nanum|Gothic A1|Gowun|Hahmlet|Do Hyeon|Jua|Black Han Sans|Sunflower|Song Myung|Gaegu|Gamja|Hi Melody|Cute Font|Dokdo|Kirang|Poor Story|Single Day|Stylish|Yeon Sung|Gugi|Dongle|Orbit|Diphylleia|Bagel Fat|Moirai|Gasoek|Grandiflora|Hanna|Malgun|Gulim|Batang|Dotum|Gungsuh/i;

function flatTabs_(doc) {
  const out = [];
  const walk = function (list) { list.forEach(function (tab) { out.push(tab); walk(tab.getChildTabs()); }); };
  walk(doc.getTabs());
  return out;
}

/**
 * Docs API 문서(JSON)에서 고른 탭들의 '인쇄용 글꼴 바꾸기' 요청 목록을 만듦 (순수 함수 — 시험하기 쉽게)
 *  - 글꼴이 비었거나(Arial 기본) 한글 없는 글꼴인 글 → Noto Sans KR, 굵은 글씨는 굵기 700으로 (굵기를 안 주면 PDF에서 굵은 글씨가 사라짐)
 *  - 그렇게 바꾼 문단은 줄 간격 × 0.6 (편집기와 같은 쪽 수)
 *  - 이미 한글 글꼴로 쓴 글·문단은 그대로
 */
function printFontRequests_(docJson, tabIds) {
  const reqs = [];
  const all = [];
  const walkTabs = function (list) { (list || []).forEach(function (t) { all.push(t); walkTabs(t.childTabs); }); };
  walkTabs(docJson.tabs);
  all.forEach(function (tab) {
    const tabId = tab.tabProperties.tabId;
    if (tabIds && tabIds.indexOf(tabId) < 0) return;
    const dt = tab.documentTab; if (!dt) return;
    const named = {};
    ((dt.namedStyles || {}).styles || []).forEach(function (st) { named[st.namedStyleType] = st; });
    const normalTs = (named.NORMAL_TEXT || {}).textStyle || {};
    const segs = [{ id: '', content: (dt.body || {}).content || [] }];
    Object.keys(dt.headers || {}).forEach(function (k) { segs.push({ id: k, content: dt.headers[k].content || [] }); });
    Object.keys(dt.footers || {}).forEach(function (k) { segs.push({ id: k, content: dt.footers[k].content || [] }); });
    segs.forEach(function (seg) {
      const last = seg.content.length ? seg.content[seg.content.length - 1].endIndex || 0 : 0;
      // 구간 끝의 마지막 줄바꿈은 건드릴 수 없으므로 빼고, 빈 구간은 버림
      const range = function (a, b) { b = Math.min(b, last - 1); if (!(b > a)) return null; const r = { startIndex: a, endIndex: b, tabId: tabId }; if (seg.id) r.segmentId = seg.id; return r; };
      let run = null;   // 이어진 같은 굵기 구간은 한 요청으로
      const flush = function () {
        const rg = run && range(run.a, run.b);
        if (rg) reqs.push({ updateTextStyle: { range: rg, textStyle: { weightedFontFamily: { fontFamily: PRINT_FONT_, weight: run.w } }, fields: 'weightedFontFamily' } });
        run = null;
      };
      let lsRun = null;
      const flushLs = function () {
        const rg = lsRun && range(lsRun.a, lsRun.b);
        if (rg) reqs.push({ updateParagraphStyle: { range: rg, paragraphStyle: { lineSpacing: lsRun.v }, fields: 'lineSpacing' } });
        lsRun = null;
      };
      const walk = function (content) {
        (content || []).forEach(function (el) {
          if (el.table) { flush(); flushLs(); (el.table.tableRows || []).forEach(function (r) { (r.tableCells || []).forEach(function (c) { walk(c.content); flush(); flushLs(); }); }); return; }
          if (el.tableOfContents) { flush(); flushLs(); walk(el.tableOfContents.content); flush(); flushLs(); return; }
          if (!el.paragraph) { flush(); flushLs(); return; }
          const p = el.paragraph, ps = p.paragraphStyle || {};
          const nst = named[ps.namedStyleType || 'NORMAL_TEXT'] || {};
          const baseTs = Object.assign({}, normalTs, nst.textStyle || {});
          let changed = 0, korean = 0;
          (p.elements || []).forEach(function (e) {
            const tr = e.textRun;
            if (!tr) { flush(); return; }
            const ts = tr.textStyle || {};
            const fam = ((ts.weightedFontFamily || baseTs.weightedFontFamily || {}).fontFamily) || 'Arial';
            if (KOREAN_FONT_RE_.test(fam)) { korean++; flush(); return; }
            const bold = ts.bold !== undefined ? ts.bold : !!baseTs.bold;
            const w0 = (ts.weightedFontFamily || {}).weight || 400;
            const w = bold ? Math.max(700, w0) : w0;
            changed++;
            const ea = e.startIndex || 0, eb = e.endIndex || 0;
            if (run && run.w === w && run.b === ea) run.b = eb;
            else { flush(); run = { a: ea, b: eb, w: w }; }
          });
          if (changed && !korean) {
            const ls = ps.lineSpacing || (nst.paragraphStyle || {}).lineSpacing || ((named.NORMAL_TEXT || {}).paragraphStyle || {}).lineSpacing || 100;
            const v = Math.max(50, Math.round(ls * PRINT_LINE_SCALE_));
            const pa = el.startIndex || 0, pb = el.endIndex || 0;
            if (lsRun && lsRun.v === v && lsRun.b === pa) lsRun.b = pb;
            else { flushLs(); lsRun = { a: pa, b: pb, v: v }; }
          } else flushLs();
        });
      };
      walk(seg.content);
      flush(); flushLs();
    });
  });
  return reqs;
}

/** 사본에 인쇄용 글꼴 적용. Docs API 서비스가 있으면 정확하게(굵은 글씨 유지), 없으면 DocumentApp으로 비슷하게 */
function applyPrintFont_(copyId, ctabs, pickIdx) {
  if (typeof Docs !== 'undefined' && Docs.Documents) {
    const json = Docs.Documents.get(copyId, { includeTabsContent: true });
    const reqs = printFontRequests_(json, pickIdx.map(function (i) { return ctabs[i].getId(); }));
    for (let k = 0; k < reqs.length; k += 400) Docs.Documents.batchUpdate({ requests: reqs.slice(k, k + 400) }, copyId);
    return 'docs';
  }
  // Docs API 서비스가 없을 때: 문단마다 글꼴·줄 간격 (굵은 글씨는 얇게 나올 수 있음)
  const cdoc = DocumentApp.openById(copyId);
  const tabsNow = flatTabs_(cdoc);
  pickIdx.forEach(function (i) {
    const dt = tabsNow[i] && tabsNow[i].asDocumentTab(); if (!dt) return;
    [dt.getBody(), dt.getHeader(), dt.getFooter()].forEach(function (part) {
      if (!part) return;
      part.getParagraphs().forEach(function (p) {
        const tx = p.editAsText(), str = tx.getText();
        if (!str.length) return;
        const idx = tx.getTextAttributeIndices();
        const kor = idx.some(function (k) { return KOREAN_FONT_RE_.test(tx.getFontFamily(k) || ''); });
        if (kor) return;
        tx.setFontFamily(PRINT_FONT_);
        const ls = p.getLineSpacing() || 1.15;
        p.setLineSpacing(Math.max(0.5, ls * PRINT_LINE_SCALE_));
      });
    });
  });
  cdoc.saveAndClose();
  return 'documentapp';
}

/** 인쇄용 PDF: 사본 → (고른 탭만) 끝의 빈 줄 지우기·글꼴 바꾸기 → PDF → 사본은 휴지통 (원본은 그대로) */
function docPrintPdf_(f, tabs) {
  tabs.forEach(function (tabId) { if (!/^[-_.A-Za-z0-9]{1,60}$/.test(tabId)) throw new Error('탭 번호가 올바르지 않습니다'); });
  const id = f.getId();
  const origTabs = flatTabs_(DocumentApp.openById(id));
  const pickIdx = tabs.length ? tabs.map(function (tid) { return origTabs.findIndex(function (x) { return x.getId() === tid; }); }).filter(function (i) { return i >= 0; })
                              : origTabs.map(function (_, i) { return i; });
  if (tabs.length && !pickIdx.length) throw new Error('고른 탭을 문서에서 찾지 못했습니다. 화면을 새로 고쳐 주세요.');
  const copy = f.makeCopy('(인쇄용 임시) ' + f.getName(), DriveApp.getRootFolder());
  try {
    const cdoc = DocumentApp.openById(copy.getId());
    const ctabs = flatTabs_(cdoc);
    pickIdx.forEach(function (i) {
      const dt = ctabs[i] && ctabs[i].asDocumentTab(); if (!dt) return;
      const body = dt.getBody();
      // 끝에 남은 빈 줄 지우기 (빈 쪽이 생기지 않게) — 마지막 한 줄은 문서 규칙상 남김
      for (let k = body.getNumChildren() - 2; k >= 0; k--) {
        const el = body.getChild(k);
        if (el.getType() !== DocumentApp.ElementType.PARAGRAPH || el.asParagraph().getText().trim() !== '' || el.asParagraph().findElement(DocumentApp.ElementType.INLINE_IMAGE)) break;
        if (body.getChild(k + 1).getType() !== DocumentApp.ElementType.PARAGRAPH || body.getChild(k + 1).asParagraph().getText().trim() !== '') break;
        body.removeChild(el);
      }
    });
    cdoc.saveAndClose();
    const how = applyPrintFont_(copy.getId(), ctabs, pickIdx);
    const token = ScriptApp.getOAuthToken(), parts = [];
    let total = 0;
    if (tabs.length) {
      pickIdx.forEach(function (i) {
        const res = UrlFetchApp.fetch('https://docs.google.com/document/d/' + copy.getId() + '/export?format=pdf&tab=' + encodeURIComponent(ctabs[i].getId()),
          { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
        if (res.getResponseCode() !== 200) throw new Error('탭을 PDF로 바꾸지 못했습니다 (' + res.getResponseCode() + ')');
        const b = res.getBlob().getBytes();
        total += b.length;
        if (total > CONFIG.MAX_PDF_BYTES) throw new Error('PDF가 너무 큽니다');
        parts.push(Utilities.base64Encode(b));
      });
      return { ok: true, id: id, name: f.getName(), url: f.getUrl(), parts: parts, font: PRINT_FONT_, how: how };
    }
    const bytes = DriveApp.getFileById(copy.getId()).getAs('application/pdf').getBytes();
    if (bytes.length > CONFIG.MAX_PDF_BYTES) throw new Error('PDF가 너무 큽니다');
    return { ok: true, id: id, name: f.getName(), url: f.getUrl(), base64: Utilities.base64Encode(bytes), font: PRINT_FONT_, how: how };
  } finally {
    try { copy.setTrashed(true); } catch (e) {}
  }
}

/** 구글 문서의 탭 목록 (하위 탭 포함) — 인쇄방에서 "이 탭만 인쇄" */
function docTabs_({ folderId, id }) {
  const f = DriveApp.getFileById(id);
  if (!isInside_(f, folderId)) throw new Error('고른 폴더 밖의 파일입니다');
  if (f.getMimeType() !== 'application/vnd.google-apps.document') return { ok: true, tabs: [] };
  const out = [];
  const walk = function (list, level) {
    list.forEach(function (tab) { out.push({ id: tab.getId(), title: tab.getTitle(), level: level }); walk(tab.getChildTabs(), level + 1); });
  };
  walk(DocumentApp.openById(id).getTabs(), 0);
  return { ok: true, tabs: out };
}

/** 인쇄방·인쇄 대기 PC용: 인쇄할 PDF 하나를 돌려줌
 *  kind=bulletin(date) 확정 주보(검토본 → 없으면 게시본) · conti(date) 콘티 · workbook(folderId, fileId) 워크북 */
function printPdf_({ kind, date, folderId, fileId, tabs }) {
  if (kind === 'workbook') return workbookPdf_({ folderId: folderId, id: fileId, tabs: tabs });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('날짜가 올바르지 않습니다');
  let file = null;
  if (kind === 'bulletin') {
    const review = subFolder_(DriveApp.getFolderById(CONFIG.BULLETIN_PARENT_ID), CONFIG.REVIEW_FOLDER_NAME);
    const pub = DriveApp.getFolderById(CONFIG.BULLETIN_FOLDER_ID);
    for (const folder of [review, pub]) {
      for (const praise of [false, true]) {
        if (file) break;
        const it = folder.getFilesByName(bulletinName_(date, praise)); if (it.hasNext()) file = it.next();
      }
      // 특별예배 주보 (예: 251225성탄주보.pdf) — 날짜로 시작하고 '주보.pdf'로 끝나는 가장 최근 파일
      if (!file) {
        const yy = toYymmdd_(date), it = folder.searchFiles("title contains '" + yy + "' and trashed = false");
        let best = null;
        while (it.hasNext()) { const f = it.next(); const n = f.getName(); if (n.indexOf(yy) === 0 && /주보[^/]*\.pdf$/.test(n) && (!best || f.getLastUpdated() > best.getLastUpdated())) best = f; }
        file = best;
      }
      if (file) break;
    }
    if (!file) throw new Error(date + ' 주보 PDF가 아직 없습니다. 주간 준비에서 [확정하기] 뒤 4~6분 기다려 주세요.');
  } else if (kind === 'conti') {
    const it = DriveApp.getFolderById(CONFIG.CONTI_FOLDER_ID).getFilesByName(toYymmdd_(date) + ' 콘티.pdf');
    if (!it.hasNext()) throw new Error(date + ' 콘티가 아직 없습니다. 주간 준비에서 [확정하기] 또는 [콘티 만들기]를 눌러 주세요.');
    file = it.next();
  } else throw new Error('알 수 없는 인쇄 종류: ' + kind);
  const bytes = file.getBlob().getBytes();
  if (bytes.length > 40 * 1024 * 1024) throw new Error('PDF가 너무 큽니다 (40MB 넘음)');
  return { ok: true, name: file.getName(), url: file.getUrl(), id: file.getId(), updated: file.getLastUpdated().getTime(), base64: Utilities.base64Encode(bytes) };
}

/** 설교그림/날짜 폴더 (없으면 만듦) */
function sermonArtFolder_(date) {
  const root = DriveApp.getFolderById(CONFIG.SERMON_ART_FOLDER_ID);
  for (const n of [date, toYymmdd_(date)]) { const it = root.getFoldersByName(n); if (it.hasNext()) return it.next(); }
  return root.createFolder(date);
}

/** 그림으로 바꿀 파일 하나를 base64로 돌려줌 (GitHub Actions가 사용). 찬양/악보ppt·설교그림 폴더 안 파일만 허용 */
function getGospelFile_({ fileId }) {
  const f = DriveApp.getFileById(fileId);
  if (!isInside_(f, CONFIG.GOSPEL_FOLDER_ID) && !isInside_(f, CONFIG.SERMON_ART_FOLDER_ID) && !isInside_(f, CONFIG.SCORE_FOLDER_ID) && !isInside_(f, bgmFolder_().getId()))
    throw new Error('찬양/악보ppt · 찬양/악보 · 설교그림 · BGM 폴더 밖의 파일은 받을 수 없습니다');
  let blob = f.getBlob(), name = f.getName();
  if (f.getMimeType() === MimeType.GOOGLE_SLIDES) { blob = f.getAs(MimeType.PDF); name = name + '.pdf'; }
  const bytes = blob.getBytes();
  if (bytes.length > CONFIG.MAX_GOSPEL_BYTES) throw new Error('파일이 35MB를 넘습니다: ' + name);
  return { ok: true, name: name, mimeType: blob.getContentType(), base64: Utilities.base64Encode(bytes) };
}

function isInside_(file, folderId) {
  const queue = [];
  const ps = file.getParents(); while (ps.hasNext()) queue.push(ps.next());
  for (let depth = 0; depth < 6 && queue.length; depth++) {
    const next = [];
    for (const p of queue) {
      if (p.getId() === folderId) return true;
      const pp = p.getParents(); while (pp.hasNext()) next.push(pp.next());
    }
    queue.splice(0, queue.length, ...next);
  }
  return false;
}

/* ---------- 원고 ---------- */

function parseYymmdd_(title) {
  const m = String(title).match(/^(\d{2})[.\-]?(\d{2})[.\-]?(\d{2})(?!\d)/);
  return m ? m[1] + m[2] + m[3] : null;
}

function findManuscripts_({ date }) {
  const target = toYymmdd_(date);
  const since = new Date(Date.now() - CONFIG.SEARCH_DAYS * 86400000);
  const all = [];
  walk_(DriveApp.getFolderById(CONFIG.MANUSCRIPT_ROOT_ID), '', (f, path) => {
    if (f.getMimeType() !== MimeType.GOOGLE_DOCS || f.getLastUpdated() < since) return;
    all.push({ id: f.getId(), title: f.getName(), folder: path,
               updated: f.getLastUpdated().toISOString(), dateMatch: parseYymmdd_(f.getName()) === target });
  });
  all.sort((a, b) => (b.dateMatch - a.dateMatch) || (b.updated > a.updated ? 1 : -1));
  return { ok: true, target, candidates: all.slice(0, 10) };
}

function getManuscript_({ fileId, tabTitle, date }) {
  const doc = DocumentApp.openById(fileId);
  const tabs = [];
  const flatten = (list) => list.forEach(t => { tabs.push(t); flatten(t.getChildTabs()); });
  flatten(doc.getTabs());
  const titles = tabs.map(t => t.getTitle());
  if (!tabTitle) return { ok: true, title: doc.getName(), tabs: titles };
  const tab = tabs.find(t => t.getTitle() === tabTitle);
  if (!tab) throw new Error('탭을 찾지 못했습니다: ' + tabTitle);
  const body = tab.asDocumentTab().getBody();
  const out = { ok: true, version: 2, title: doc.getName(), tab: tabTitle, tabs: titles, text: body.getText() };
  if (date) Object.assign(out, manuscriptFlow_(body, date));
  return out;
}

/**
 * 원고를 위에서 아래로 읽으며 글과 그림의 순서를 기록.
 * 그림 자리에는 [[그림:번호]] 표시를 남기고, 그림 파일은 설교그림/날짜 폴더에 '원고그림-01.png'처럼 저장.
 * (다시 불러오면 예전 '원고그림-' 파일은 휴지통으로 보내고 새로 저장)
 */
function manuscriptFlow_(body, date) {
  const lines = [], blobs = [];
  const T = DocumentApp.ElementType;
  const walk = (el) => {
    const type = el.getType();
    if (type === T.INLINE_IMAGE) { blobs.push(el.asInlineImage().getBlob()); lines.push('[[그림:' + blobs.length + ']]'); return; }
    if (type === T.PARAGRAPH || type === T.LIST_ITEM) {
      const p = type === T.PARAGRAPH ? el.asParagraph() : el.asListItem();
      let text = '';
      const flush = () => { if (text.trim()) lines.push(text); text = ''; };
      for (let i = 0; i < p.getNumChildren(); i++) {
        const c = p.getChild(i);
        if (c.getType() === T.TEXT) text += c.asText().getText();
        else if (c.getType() === T.INLINE_IMAGE) { flush(); walk(c); }
      }
      flush();
      try { p.getPositionedImages().forEach(img => { blobs.push(img.getBlob()); lines.push('[[그림:' + blobs.length + ']]'); }); } catch (e) {}
      return;
    }
    if (typeof el.getNumChildren === 'function') {
      for (let i = 0; i < el.getNumChildren(); i++) walk(el.getChild(i));
      return;
    }
    if (typeof el.getText === 'function') { const t = el.getText(); if (t && t.trim()) lines.push(t); }
  };
  for (let i = 0; i < body.getNumChildren(); i++) walk(body.getChild(i));

  const folder = sermonArtFolder_(date);
  // 원고를 고쳐 다시 불러와도, 그림이 그대로면 예전 파일을 그대로 씀 (파일 ID가 안 바뀌어야 슬라이드 목록이 유지됨)
  const md5 = (bytes) => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes));
  const oldFiles = [];
  const old = folder.getFiles();
  while (old.hasNext()) { const f = old.next(); if (/^원고그림-/.test(f.getName())) oldFiles.push({ f: f, hash: md5(f.getBlob().getBytes()), used: false }); }
  const art = blobs.map((b, k) => {
    const type = b.getContentType() || 'image/png';
    const ext = /jpe?g/.test(type) ? '.jpg' : /gif/.test(type) ? '.gif' : '.png';
    const name = '원고그림-' + String(k + 1).padStart(2, '0') + ext;
    const h = md5(b.getBytes());
    const same = oldFiles.find((o) => !o.used && o.hash === h);
    if (same) { same.used = true; if (same.f.getName() !== name) same.f.setName(name); return { n: k + 1, id: same.f.getId(), name: name }; }
    const f = folder.createFile(b.setName(name));
    return { n: k + 1, id: f.getId(), name: name };
  });
  oldFiles.forEach((o) => { if (!o.used) o.f.setTrashed(true); });
  return { flow: lines.join('\n'), art: art, artFolderUrl: folder.getUrl() };
}

/* ---------- 주보 PDF ---------- */

/** 주보 파일 이름: 251220주일주보.pdf · 251227주보(찬양예배).pdf · 특별예배는 251225성탄주보.pdf (label='성탄') */
function bulletinName_(date, isPraise, label) {
  const lb = String(label || '').replace(/[^0-9A-Za-z가-힣]/g, '').slice(0, 10);
  if (lb) return toYymmdd_(date) + lb + '주보.pdf';
  return toYymmdd_(date) + (isPraise ? '주보(찬양예배).pdf' : '주일주보.pdf');
}

function uploadBulletin_({ date, isPraise, label, base64 }) {
  const name = bulletinName_(date, isPraise, label);
  const bytes = Utilities.base64Decode(base64);
  if (bytes.length > CONFIG.MAX_PDF_BYTES) throw new Error('PDF가 20MB를 넘습니다');
  const review = subFolder_(DriveApp.getFolderById(CONFIG.BULLETIN_PARENT_ID), CONFIG.REVIEW_FOLDER_NAME);
  const file = upsert_(review, name, Utilities.newBlob(bytes, 'application/pdf', name));
  return { ok: true, stage: 'review', name, id: file.getId(), url: file.getUrl() };
}

function publishBulletin_({ date, isPraise, label }) {
  const name = bulletinName_(date, isPraise, label);
  const review = subFolder_(DriveApp.getFolderById(CONFIG.BULLETIN_PARENT_ID), CONFIG.REVIEW_FOLDER_NAME);
  const src = review.getFilesByName(name);
  if (!src.hasNext()) throw new Error('검토본이 없습니다: ' + name);
  const file = upsert_(DriveApp.getFolderById(CONFIG.BULLETIN_FOLDER_ID), name, src.next().getBlob().setName(name));
  shareLink_(file);
  return { ok: true, stage: 'published', name, id: file.getId(), url: file.getUrl() };
}

/*
 * 다섯째 주(원로목사님 설교) — 설교 원고가 없는 주에 홈페이지 교회학교 자동화가 읽을 문서를 생명의삶 폴더에 만듦.
 * 이름: YYMMDD_주일낮_본문_제목 (원로목사님 설교)
 * 내용: [본문](개역개정) · [설교 요지] · [어린이 설교](AI 초안 → 목사님 검토)
 * 같은 날짜 문서가 이미 있으면 새로 만들지 않고 내용을 바꿔 씀.
 */
function createSchoolDoc_({ date, title, passage, passageText, notes, kidSermon }) {
  if (!title || !passage) throw new Error('설교 제목과 본문이 필요합니다');
  const yymmdd = toYymmdd_(date);
  const name = yymmdd + '_주일낮_' + String(passage).replace(/\s+/g, '') + '_' + title + ' (원로목사님 설교)';
  const root = DriveApp.getFolderById(CONFIG.MANUSCRIPT_ROOT_ID);
  const found = root.searchFiles("title contains '" + yymmdd + "_주일낮' and title contains '원로목사님 설교' and trashed = false");
  let doc;
  if (found.hasNext()) { doc = DocumentApp.openById(found.next().getId()); doc.setName(name); doc.getBody().clear(); }
  else { doc = DocumentApp.create(name); DriveApp.getFileById(doc.getId()).moveTo(root); }
  const body = doc.getBody();
  const H = DocumentApp.ParagraphHeading;
  const first = body.getParagraphs()[0];   // 새 문서의 첫 빈 줄을 제목으로
  first.setText(title);
  first.setHeading(H.TITLE);
  const note = body.appendParagraph('원로목사님 설교 주일 · 설교 전문 없음 · 설교: 김용원 원로목사 · 예배 스튜디오가 만든 교회학교용 문서');
  body.appendParagraph('[본문] ' + passage).setHeading(H.HEADING1);
  String(passageText || '').split('\n').forEach(l => { if (l.trim()) body.appendParagraph(l); });
  body.appendParagraph('[설교 요지]').setHeading(H.HEADING1);
  body.appendParagraph(String(notes || '').trim() || '(받은 요지 없음 — 본문을 기준으로 합니다)');
  body.appendParagraph('[어린이 설교]').setHeading(H.HEADING1);
  String(kidSermon || '').split('\n').forEach(l => body.appendParagraph(l));
  body.editAsText().setItalic(false);
  note.setItalic(true);
  doc.saveAndClose();
  return { ok: true, id: doc.getId(), name: name, url: 'https://docs.google.com/document/d/' + doc.getId() + '/edit' };
}

/* ---------- 콘티: 악보 이미지 모음 문서 ---------- */
/** 찬양/악보 폴더의 악보 이미지 목록 (하위 폴더 포함). folder = 하위 폴더 경로 (폴더별로 고를 때 씀) */
function listScores_() {
  const out = [];
  walk_(DriveApp.getFolderById(CONFIG.SCORE_FOLDER_ID), '', (f, path) => {
    if (/^image\//.test(f.getMimeType())) out.push({ id: f.getId(), name: f.getName(), folder: path });
  });
  out.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  return { ok: true, scores: out };
}

/** 콘티 PDF(브라우저에서 만든 것)를 찬양/콘티 폴더에 'YYMMDD 콘티.pdf'로 올림 (같은 이름이면 덮어씀) */
function uploadConti_({ date, base64 }) {
  if (!base64) throw new Error('PDF가 없습니다');
  const name = toYymmdd_(date) + ' 콘티.pdf';
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), MimeType.PDF, name);
  if (blob.getBytes().length > 45 * 1024 * 1024) throw new Error('콘티 PDF가 45MB를 넘습니다');
  const file = upsert_(DriveApp.getFolderById(CONFIG.CONTI_FOLDER_ID), name, blob);
  return { ok: true, name: name, url: file.getUrl() };
}

/* 주보 내용(JSON)을 검토 폴더에 보관 → GitHub Actions가 받아 PDF로 만든 뒤 uploadBulletin으로 올림 */
function bulletinDataName_(date) { return '주보데이터_' + toYymmdd_(date) + '.json'; }
function saveBulletinData_({ date, data }) {
  if (!data || typeof data !== 'object') throw new Error('주보 데이터가 없습니다');
  const review = subFolder_(DriveApp.getFolderById(CONFIG.BULLETIN_PARENT_ID), CONFIG.REVIEW_FOLDER_NAME);
  const name = bulletinDataName_(date);
  upsert_(review, name, Utilities.newBlob(JSON.stringify(data), 'application/json', name));
  return { ok: true, name: name };
}
function getBulletinData_({ date }) {
  const review = subFolder_(DriveApp.getFolderById(CONFIG.BULLETIN_PARENT_ID), CONFIG.REVIEW_FOLDER_NAME);
  const it = review.getFilesByName(bulletinDataName_(date));
  if (!it.hasNext()) throw new Error('주보 데이터가 없습니다: ' + date);
  return { ok: true, data: JSON.parse(it.next().getBlob().getDataAsString('UTF-8')) };
}

/* ---------- 말씀 페이지 데이터 ---------- */

function publishSermon_({ item }) {
  if (!item || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || !item.title || !item.summary)
    throw new Error('date(YYYY-MM-DD), title, summary는 필수입니다');
  const folder = subFolder_(DriveApp.getFolderById(CONFIG.BULLETIN_PARENT_ID), CONFIG.SITE_DATA_FOLDER_NAME);
  const it = folder.getFilesByName('sermons.json');
  const file = it.hasNext() ? it.next() : folder.createFile('sermons.json', '{"items":[]}', MimeType.PLAIN_TEXT);
  let data;
  try { data = JSON.parse(file.getBlob().getDataAsString('UTF-8')); } catch (e) { data = { items: [] }; }
  data.items = (data.items || []).filter(x => x.date !== item.date);
  data.items.push(item);
  data.items.sort((a, b) => b.date.localeCompare(a.date));
  data.items = data.items.slice(0, 104);
  data.updated = new Date().toISOString();
  file.setContent(JSON.stringify(data, null, 2));
  shareLink_(file); shareLink_(folder);
  return { ok: true, fileId: file.getId(), count: data.items.length };
}

/* ---------- 공통 ---------- */

function toYymmdd_(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜 형식은 YYYY-MM-DD 입니다');
  return date.slice(2).replace(/-/g, '');
}
function walk_(folder, path, fn) {
  const files = folder.getFiles(); while (files.hasNext()) fn(files.next(), path);
  const subs = folder.getFolders();
  while (subs.hasNext()) { const s = subs.next(); walk_(s, path ? path + '/' + s.getName() : s.getName(), fn); }
}
function upsert_(folder, name, blob) {
  const found = folder.getFilesByName(name);
  if (found.hasNext()) { const f = found.next(); Drive.Files.update({}, f.getId(), blob); return f; }
  return folder.createFile(blob);
}
function subFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
function shareLink_(item) {
  try { item.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); }
  catch (e) { console.warn('공유 설정 건너뜀: ' + e); }
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** 유튜브 채널 주소(@이름 등) → 채널 ID(UC…) — 성도 폰 '집에서 보기'에 생중계를 끼워 넣을 때 씀 */
function ytChannel_(req) {
  const raw = String(req.url || '').trim();
  let m = raw.match(/(UC[\w-]{22})/);
  if (m) return { ok: true, id: m[1] };
  let url = raw;
  if (/^@/.test(url)) url = 'https://www.youtube.com/' + url;
  if (!/^https?:\/\//.test(url)) url = 'https://www.youtube.com/@' + url.replace(/^@/, '');
  if (!/^https:\/\/(www\.|m\.)?youtube\.com\//.test(url)) throw new Error('유튜브 채널 주소가 아닙니다.');
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: { 'Accept-Language': 'ko-KR,ko;q=0.9' } });
  if (res.getResponseCode() !== 200) throw new Error('유튜브에서 채널을 찾지 못했습니다 (' + res.getResponseCode() + ')');
  const html = res.getContentText();
  m = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) ||
      html.match(/"externalId":"(UC[\w-]{22})"/) || html.match(/"channelId":"(UC[\w-]{22})"/);
  if (!m) throw new Error('채널 ID를 찾지 못했습니다. 유튜브 스튜디오 → 설정 → 채널 → 고급 설정의 "채널 ID"(UC로 시작)를 붙여 넣어 주세요.');
  const t = html.match(/<meta property="og:title" content="([^"]*)"/);
  return { ok: true, id: m[1], title: t ? t[1] : '' };
}

"use strict";

const STORAGE_KEY = "manabi-koro-stage1";
const SUBJECT_LABELS = { history: "社会・歴史", science: "理科" };
const MODES = [
  { id: "review", label: "復習" },
  { id: "current", label: "現在" },
  { id: "preview", label: "予習" }
];

let curriculum;
let questions;
let state;
let screen = "home";
let study = null;
let selectedChoice = "";
let answered = false;
let lastFeedback = null;
let dataWarnings = [];
let noticeMessage = "";

const app = document.querySelector("#app");

async function start() {
  try {
    if (window.MANABI_DATA) {
      ({ curriculum, questions } = window.MANABI_DATA);
    } else {
      [curriculum, questions] = await Promise.all([
        loadJson("data/curriculum.json"),
        Promise.all([
          loadJson("data/history.json"),
          loadJson("data/science.json"),
          loadJson("data/geography.json").catch(() => [])
        ]).then((parts) => parts.flat())
      ]);
    }
    dataWarnings = validateQuestionData();
    if (!Array.isArray(questions)) questions = [];
    state = loadState();
    document.addEventListener("click", handleClick);
    document.addEventListener("change", handleChange);
    document.addEventListener("submit", handleSubmit);
    render();
  } catch (error) {
    console.error("学習データの読み込みに失敗しました。", error);
    const hint = location.protocol === "file:"
      ? "index.htmlを直接開いているため、JSONを読み込めません。READMEの手順でローカルサーバーを起動してください。"
      : "サーバーをstudy-appフォルダー内で起動し、dataフォルダーが同じ場所にあることを確認してください。";
    app.innerHTML = `<section class="empty-state"><h1>学習データを読み込めません</h1><p>${escapeHtml(error.message)}</p><p>${hint}</p><p>確認するURL：<code>${escapeHtml(new URL("data/curriculum.json", document.baseURI).href)}</code></p><p>起動方法はREADME.mdにあります。</p></section>`;
  }
}

async function loadJson(path) {
  const url = new URL(path, document.baseURI);
  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw new Error(`${url.pathname} に接続できません（${error.message}）。`);
  }
  if (!response.ok) {
    throw new Error(`${url.pathname} を読み込めません（HTTP ${response.status}）。`);
  }
  try {
    return await response.json();
  } catch (error) {
    throw new Error(`${url.pathname} のJSON形式を確認してください（${error.message}）。`);
  }
}

function loadState() {
  const initial = createInitialState();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!saved || typeof saved !== "object") return initial;
    for (const subject of curriculum.subjects) {
      const currentId = saved.current?.[subject.id];
      if (subject.units.some((unit) => unit.id === currentId)) initial.current[subject.id] = currentId;
    }
    if (saved.stats && typeof saved.stats === "object" && !Array.isArray(saved.stats)) initial.stats = saved.stats;
    if (saved.questionCycles && typeof saved.questionCycles === "object" && !Array.isArray(saved.questionCycles)) {
      initial.questionCycles = saved.questionCycles;
    }
    for (const key of ["outlines","cards","customQuestions","notes","ai","testScores","grades","reviewQueue"]) {
      if (saved[key] && typeof saved[key] === "object") initial[key] = saved[key];
    }
    if (typeof saved.currentEnglishUnit === "string") initial.currentEnglishUnit = saved.currentEnglishUnit;
    if (["16px", "18px", "20px", "22px"].includes(saved.settings?.fontSize)) {
      initial.settings.fontSize = saved.settings.fontSize;
    }
  } catch (error) {
    console.warn("保存データを読み込めなかったため、初期設定で開始します。", error);
  }
  return initial;
}

function createInitialState() {
  return {
    current: { ...curriculum.initialCurrent },
    stats: {},
    settings: { fontSize: "18px" },
    questionCycles: {},
    outlines: {},
    cards: [],
    customQuestions: [],
    notes: {},
    ai: { endpoint: "", requests: 0, day: "" },
    testScores: [],
    reviewQueue: [],
    currentEnglishUnit: "",
    grades: {}
  };
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error("学習データを保存できませんでした。", error);
    showNotice("保存できませんでした。ブラウザの空き容量を確認してください。");
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function getSubject(id) {
  return curriculum.subjects.find((subject) => subject.id === id);
}

function validateQuestionData() {
  const warnings = [];
  if (!Array.isArray(questions)) {
    return ["問題データが配列ではありません。data/questions.json を確認してください。"];
  }
  for (const question of questions) {
    const subject = getSubject(question.subject);
    if (!subject || !subject.units.some((unit) => unit.id === question.unitId)) {
      warnings.push(`${question.id || "IDなし"}：参照先の単元「${question.unitId || "未設定"}」が見つかりません。`);
    }
  }
  return warnings;
}

function currentIndex(subjectId) {
  const subject = getSubject(subjectId);
  return subject.units.findIndex((unit) => unit.id === state.current[subjectId]);
}

function unitMode(subjectId, unitIndex) {
  const active = currentIndex(subjectId);
  if (unitIndex < active) return "review";
  if (unitIndex > active) return "preview";
  return "current";
}

function modeUnits(subjectId, mode) {
  return getSubject(subjectId).units.filter((_, index) => unitMode(subjectId, index) === mode);
}

function getStat(unitId) {
  const stat = state.stats[unitId];
  if (!stat || typeof stat !== "object") return { attempts: 0, correct: 0, history: [] };
  return {
    attempts: Number.isFinite(stat.attempts) ? stat.attempts : 0,
    correct: Number.isFinite(stat.correct) ? stat.correct : 0,
    history: Array.isArray(stat.history) ? stat.history : []
  };
}

function accuracy(unitId) {
  const stat = getStat(unitId);
  return stat.attempts ? Math.round((stat.correct / stat.attempts) * 100) : null;
}

function render(options = {}) {
  const activeElement = document.activeElement;
  const previousSelector = options.focusSelector || getFocusSelector(activeElement);
  const previousTop = activeElement && activeElement !== document.body
    ? activeElement.getBoundingClientRect().top
    : null;
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  document.documentElement.style.fontSize = state.settings.fontSize;
  document.querySelectorAll(".nav-button").forEach((button) => {
    button.classList.toggle("active", (screen === "settings" ? "settings" : "home") === button.dataset.action);
  });
  if (screen === "settings") renderSettings();
  else if (screen === "study" && study) renderStudy();
  else if (screen === "cards") renderCards();
  else if (screen === "creator") renderCreator();
  else if (screen === "test") renderTest();
  else if (screen === "records") renderRecords();
  else if (screen === "notes") renderNotes();
  else if (screen === "ai") renderAI();
  else if (screen === "share") renderShare();
  else renderHome();
  renderNotice();
  const nextFocus = previousSelector ? app.querySelector(previousSelector) : null;
  if (nextFocus) {
    nextFocus.focus({ preventScroll: true });
    if (previousTop !== null) {
      const nextTop = nextFocus.getBoundingClientRect().top;
      window.scrollTo(scrollX, Math.max(0, scrollY + nextTop - previousTop));
    }
  } else {
    window.scrollTo(scrollX, scrollY);
  }
}

function getFocusSelector(element) {
  if (!element || !app.contains(element)) return null;
  if (element.id) return `#${CSS.escape(element.id)}`;
  const focusKey = element.dataset.focusKey;
  return focusKey ? `[data-focus-key="${CSS.escape(focusKey)}"]` : null;
}

function renderNotice() {
  if (!noticeMessage) return;
  app.insertAdjacentHTML("afterbegin", `<div class="notice">${escapeHtml(noticeMessage)}<button class="text-button" type="button" data-action="dismiss-notice">閉じる</button></div>`);
}

function renderHome() {
  const subjectCards = curriculum.subjects.map((subject) => {
    const index = currentIndex(subject.id);
    const activeUnit = subject.units[index];
    if (!activeUnit) {
      return `<article class="subject-card" style="--subject-color:${escapeHtml(subject.color)}">
        <div class="subject-title"><span class="subject-dot" aria-hidden="true"></span><h2>${escapeHtml(subject.name)}</h2></div>
        <p class="unit-title">目次を登録してください</p>
        <p class="unit-caption">設定画面で教科書の単元を入力します。</p>
        <div class="card-footer"><button class="button outline" type="button" data-action="settings">目次を登録</button></div>
      </article>`;
    }
    const stats = getStat(activeUnit.id);
    const rate = accuracy(activeUnit.id);
    return `<article class="subject-card" style="--subject-color:${escapeHtml(subject.color)}">
      <div class="subject-title"><span class="subject-dot" aria-hidden="true"></span><h2>${escapeHtml(subject.name)}</h2></div>
      <p class="unit-title">${escapeHtml(activeUnit.title)}</p>
      <p class="unit-caption">${escapeHtml(activeUnit.chapter || activeUnit.code || "")} · 現在の単元</p>
      <div class="card-footer">
        <span class="unit-caption">${stats.attempts ? `${stats.attempts}問・正答率 ${rate}%` : "これから学習"}</span>
        <button class="button secondary" type="button" data-action="open-study" data-subject="${subject.id}" data-mode="current">学習する</button>
      </div>
    </article>`;
  }).join("");

  app.innerHTML = `<section class="hero">
      <div><p class="eyebrow">中学1年生の学習</p><h1>今日の学びを、少しずつ。</h1>
      <p>復習・現在・予習を切り替えて、理解を積み重ねよう。</p></div>
      <button class="button" type="button" data-action="open-study" data-subject="history" data-mode="current">学習をはじめる</button>
    </section>
    <p class="welcome">学習データはこの端末に保存されます。ログインは必要ありません。</p>
    ${renderDataWarnings()}
    <nav class="tool-grid" aria-label="学習ツール">
      <button class="tool-button" type="button" data-action="cards">覚えるカード</button>
      <button class="tool-button" type="button" data-action="test">単元テスト</button>
      <button class="tool-button" type="button" data-action="records">学習カルテ</button>
      <button class="tool-button" type="button" data-action="notes">デジタルノート</button>
      <button class="tool-button" type="button" data-action="creator">問題を作る</button>
      <button class="tool-button" type="button" data-action="ai">AIに質問</button>
      <button class="tool-button" type="button" data-action="share">共有・保存</button>
    </nav>
    <div class="subject-grid">${subjectCards}</div>
    <div class="section-heading"><h2>学ぶ範囲</h2><span class="muted">目次順に自動で切り替わります</span></div>
    <section class="panel">
      ${curriculum.subjects.map((subject) => {
        const index = currentIndex(subject.id);
        const unit = subject.units[index];
        if (!unit) return `<div class="range-row"><h3>${escapeHtml(subject.name)}</h3><p class="muted">目次を登録してください。</p></div>`;
        const completed = subject.units.slice(0, index);
        const next = subject.units[index + 1];
        return `<div class="range-row">
          <h3>${escapeHtml(subject.name)}：${escapeHtml(unit.title)}</h3>
          <p class="muted">復習 ${completed.length}単元 · 現在 1単元 · 予習 ${subject.units.length - index - 1}単元</p>
          ${next ? `<p class="muted">次の単元：${escapeHtml(next.title)}</p>` : `<p class="muted">最後の単元です。</p>`}
        </div>`;
      }).join("")}
      <button class="button outline" type="button" data-action="settings">現在地を変更</button>
    </section>`;
}

function renderSettings() {
  app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>設定</span></div>
    <section class="panel">
      <p class="eyebrow">学習範囲と表示</p><h1>設定</h1>
      <p class="muted">現在地を手動で選ぶと、復習・現在・予習の範囲がすぐに切り替わります。</p>
      <form class="settings-form" id="settings-form">
        ${curriculum.subjects.map((subject) => `<div class="field">
          <label for="current-${subject.id}">${escapeHtml(subject.name)}の現在地</label>
          <select id="current-${subject.id}" name="current-${subject.id}">
            ${subject.units.map((unit) => `<option value="${escapeHtml(unit.id)}" ${state.current[subject.id] === unit.id ? "selected" : ""}>${escapeHtml(unit.code ? `${unit.code} ` : "")}${escapeHtml(unit.title)}</option>`).join("")}
          </select>
          <button class="button outline" type="button" data-action="rewind-unit" data-subject="${escapeHtml(subject.id)}">この教科の現在地を1つ戻す</button>
        </div>`).join("")}
        <div class="field">
          <label for="font-size">文字の大きさ</label>
          <select id="font-size" name="font-size" data-focus-key="font-size">
            ${["16px", "18px", "20px", "22px"].map((size) => `<option value="${size}" ${state.settings.fontSize === size ? "selected" : ""}>${parseInt(size, 10)}px</option>`).join("")}
          </select>
          <p class="help-text">問題文は基本の文字より大きく表示します。</p>
        </div>
        ${curriculum.subjects.filter((subject) => ["japanese","english","math"].includes(subject.id)).map((subject) => `<div class="field">
          <label for="outline-${subject.id}">${escapeHtml(subject.name)}の教科書目次を登録（1行1単元）</label>
          <textarea class="answer-input" id="outline-${subject.id}" name="outline-${subject.id}" rows="5" placeholder="例：第一章&#10;第1節&#10;第2節">${escapeHtml((state.outlines?.[subject.id] || "").split("||").join("\n"))}</textarea>
          <p class="help-text">貼り付けた文章を改行ごとに単元として保存します。</p>
        </div>`).join("")}
        <div class="field"><label for="ai-endpoint">AIサーバーのエンドポイント（任意）</label><input class="answer-input" id="ai-endpoint" name="ai-endpoint" type="url" value="${escapeHtml(state.ai?.endpoint || "")}" placeholder="https://example.com/api/ai"><p class="help-text">APIキーはブラウザーに保存せず、サーバー側で管理します。</p></div>
        ${state.outlines?.english ? `<div class="field"><label for="english-current">英語・Sunshine Our Project 2 の現在地</label><select id="english-current" name="english-current">${getSubject("english").units.map((unit) => `<option value="${escapeHtml(unit.id)}" ${state.currentEnglishUnit === unit.id ? "selected" : ""}>${escapeHtml(unit.title)}</option>`).join("")}</select></div>` : ""}
        <div class="field"><label for="grade-level">学年・学習入口</label><select id="grade-level" name="grade-level">${["小学1年","小学2年","小学3年","小学4年","小学5年","小学6年","中学1年","中学2年","中学3年","高校1年","高校2年","高校3年","大学"].map((grade) => `<option value="${escapeHtml(grade)}" ${(state.grades?.level || "中学1年") === grade ? "selected" : ""}>${escapeHtml(grade)}</option>`).join("")}</select></div>
        <div class="settings-note">歴史は、いただいた目次の「いざ鎌倉」までを学習済みとして、その次の「弓馬の道」から開始します。理科は「火山の姿からわかること」が現在地です。</div>
        <button class="button primary" type="submit">設定を保存</button>
        <button class="button outline" type="button" data-action="reset-data">学習データをリセット</button>
      </form>
      ${renderDataWarnings()}
      ${renderUnverifiedQuestions()}
    </section>`;
}

function renderDataWarnings() {
  if (!dataWarnings.length) return "";
  return `<section class="data-warning"><h2>問題データの確認が必要です</h2><ul>${dataWarnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join("")}</ul></section>`;
}

function renderUnverifiedQuestions() {
  const unverified = questions.filter((question) => question.verified !== true);
  const verifiedCount = questions.length - unverified.length;
  return `<details class="verification-list">
    <summary>確認状況：未確認 ${unverified.length}問 / 確認済み ${verifiedCount}問</summary>
    ${unverified.length ? `<ul>${unverified.map((question) => {
      const subject = getSubject(question.subject);
      const unit = subject?.units.find((item) => item.id === question.unitId);
      return `<li><strong>${escapeHtml(subject?.name || question.subject || "教科不明")}・${escapeHtml(unit?.title || question.unitId || "単元不明")}</strong>：${escapeHtml(question.prompt || question.id)}</li>`;
    }).join("")}</ul>` : `<p>すべての問題が確認済みです。</p>`}
  </details>`;
}

function renderShare() {
  app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>共有・保存</span></div>
  <section class="panel"><p class="eyebrow">共有</p><h1>共有・保存</h1>
  <div class="answer-row">
    <button class="button primary" type="button" data-action="copy-url">URLをコピー</button>
    <button class="button outline" type="button" data-action="native-share">スマホで共有</button>
  </div>
  <div class="field"><label for="import-data">学習データと自作問題を読み込む</label><input class="answer-input" id="import-data" type="file" accept="application/json"></div>
  <button class="button outline" type="button" data-action="export-data">学習データをJSONで保存</button>
  <h2>QRコード</h2><p class="muted">このページのURLをQRコードで表示します。</p><img id="share-qr" alt="現在のページのQRコード" style="max-width:260px;width:100%;background:white;">
  </section>`;
  const qr = document.querySelector("#share-qr");
  if (qr) qr.src = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(location.href)}`;
}

function renderCards() {
 const cardList = state.cards || [];
 app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>覚えるカード</span></div>
 <section class="panel"><p class="eyebrow">用語カード</p><h1>覚えるカード</h1>
 <form class="settings-form" id="card-form">
   <div class="field"><label for="card-term">覚えたい言葉</label><input class="answer-input" id="card-term" name="term" required></div>
   <div class="field"><label for="card-answer">答え・意味</label><textarea class="answer-input" id="card-answer" name="answer" rows="3" required></textarea></div>
   <button class="button primary" type="submit">カードを登録</button>
 </form>
 ${cardList.length ? `<div class="subject-grid">${cardList.map((card) => `<article class="subject-card"><h2>${escapeHtml(card.term)}</h2><p>${escapeHtml(card.answer)}</p><span class="pill">${card.memory || "記憶中"}</span></article>`).join("")}</div>` : `<p class="muted">まだカードがありません。</p>`}
 </section>`;
}

function renderCreator() {
 const subjectOptions = curriculum.subjects.map((subject) => `<option value="${escapeHtml(subject.id)}">${escapeHtml(subject.name)}</option>`).join("");
 app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>問題を作る</span></div>
 <section class="panel"><p class="eyebrow">オリジナル問題</p><h1>問題を作る</h1>
 <form class="settings-form" id="creator-form">
   <div class="field"><label for="creator-subject">教科</label><select id="creator-subject" name="subject">${subjectOptions}</select></div>
   <div class="field"><label for="creator-unit">単元</label><select id="creator-unit" name="unit"></select></div>
   <div class="field"><label for="creator-type">形式</label><select id="creator-type" name="type"><option value="choice">選択式</option><option value="text">文字入力</option><option value="essay">記述</option></select></div>
   <div class="field"><label for="creator-prompt">問題文</label><textarea class="answer-input" id="creator-prompt" name="prompt" rows="4" required></textarea></div>
   <div class="field"><label for="creator-answer">正解（選択式は正解の文字、記述はキーワードをカンマ区切り）</label><textarea class="answer-input" id="creator-answer" name="answer" rows="3" required></textarea></div>
   <div class="field"><label for="creator-explanation">解説</label><textarea class="answer-input" id="creator-explanation" name="explanation" rows="3"></textarea></div>
   <button class="button primary" type="submit">確認待ちで保存</button>
 </form>
 ${renderCustomQuestions()}
 </section>`;
 updateCreatorUnits();
}

function renderCustomQuestions() {
 const list = state.customQuestions || [];
 if (!list.length) return `<p class="muted">自作問題はまだありません。</p>`;
 return `<div class="subject-grid">${list.map((question) => `<article class="subject-card"><h2>${escapeHtml(question.prompt)}</h2><p class="muted">${escapeHtml(question.subject)} · ${escapeHtml(question.type)} · ${question.verified ? "確認済み" : "確認待ち"}</p><button class="button outline" type="button" data-action="verify-custom" data-id="${escapeHtml(question.id)}">${question.verified ? "確認済みにする" : "確認済みにする"}</button> <button class="button outline" type="button" data-action="delete-custom" data-id="${escapeHtml(question.id)}">削除</button></article>`).join("")}</div>`;
}

function updateCreatorUnits() {
 const subjectSelect = document.querySelector("#creator-subject");
 const unitSelect = document.querySelector("#creator-unit");
 if (!subjectSelect || !unitSelect) return;
 const subject = getSubject(subjectSelect.value);
 unitSelect.innerHTML = subject?.units?.length
   ? subject.units.map((unit) => `<option value="${escapeHtml(unit.id)}">${escapeHtml(unit.title)}</option>`).join("")
   : `<option value="">目次を登録してください</option>`;
}

function renderTest() {
 app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>単元テスト</span></div>
 <section class="panel"><p class="eyebrow">デジタルテスト</p><h1>単元テスト（10問）</h1>
 ${curriculum.subjects.map((subject) => `<h2>${escapeHtml(subject.name)}</h2>${subject.units.length ? `<button class="button primary" type="button" data-action="start-test" data-subject="${escapeHtml(subject.id)}">テストを始める</button>` : `<p class="muted">目次を登録してください。</p>`}`).join("")}
 ${state.testScores?.length ? `<h2>最近の結果</h2><ul>${state.testScores.slice(-10).reverse().map((score) => `<li>${escapeHtml(score.subject)}：${score.correct}/10（${new Date(score.date).toLocaleDateString("ja-JP")}）</li>`).join("")}</ul>` : ""}
 </section>`;
}

function renderRecords() {
 const units = [];
 for (const subject of curriculum.subjects) for (const unit of subject.units) {
   const stat = getStat(unit.id);
   const rate = accuracy(unit.id);
   units.push({ subject, unit, stat, rate });
 }
 app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>学習カルテ</span></div>
 <section class="panel"><p class="eyebrow">学習の記録</p><h1>教科・単元別カルテ</h1>
 ${units.length ? units.map(({subject,unit,stat,rate}) => `<article class="record-row"><span style="color:${escapeHtml(subject.color)}">●</span><strong>${escapeHtml(subject.name)}・${escapeHtml(unit.title)}</strong><span>${rate === null ? "未回答" : `${rate}%`}</span><span class="pill">${rate !== null && rate < 80 ? "苦手" : stat.attempts ? "記憶中" : "未学習"}</span></article>`).join("") : `<p class="muted">目次を登録すると記録が表示されます。</p>`}
 <button class="button outline" type="button" data-action="export-results">正答率をテキストで保存</button>
 </section>`;
}

function renderNotes() {
 app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>デジタルノート</span></div>
 <section class="panel"><p class="eyebrow">単元ノート</p><h1>デジタルノート</h1>
 <form class="settings-form" id="note-form">
   <div class="field"><label for="note-unit">単元</label><select id="note-unit" name="unit">${curriculum.subjects.flatMap((subject) => subject.units.map((unit) => `<option value="${escapeHtml(unit.id)}">${escapeHtml(subject.name)}・${escapeHtml(unit.title)}</option>`)).join("")}</select></div>
   <div class="field"><label for="note-text">文字メモ</label><textarea class="answer-input" id="note-text" name="text" rows="8"></textarea></div>
   <button class="button primary" type="submit">ノートを保存</button>
 </form></section>`;
 const unitSelect = document.querySelector("#note-unit");
 const text = document.querySelector("#note-text");
 if (unitSelect && text) {
   text.value = state.notes?.[unitSelect.value] || "";
   unitSelect.addEventListener("change", () => { text.value = state.notes?.[unitSelect.value] || ""; });
 }
}

function renderAI() {
 const disabled = !state.ai?.endpoint;
 app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>AI</span></div>
 <section class="panel"><p class="eyebrow">AI学習サポート</p><h1>AIに質問</h1>
 ${disabled ? `<div class="data-warning"><strong>AI機能は無効です。</strong><p>安全のためAPIキーをブラウザーに保存しません。サーバー側のAIエンドポイントを設定すると利用できます。設定画面にエンドポイント欄があります。</p></div>` : ""}
 <form class="settings-form" id="ai-form">
   <div class="field"><label for="ai-question">分からないこと</label><textarea class="answer-input" id="ai-question" name="question" rows="5" ${disabled ? "disabled" : ""}></textarea></div>
   <button class="button primary" type="submit" ${disabled ? "disabled" : ""}>質問する</button>
   <button class="button outline" type="button" data-action="ai-hint" ${disabled ? "disabled" : ""}>ヒントモード</button>
   <button class="button outline" type="button" data-action="ai-svg">簡単な解説図を作る（SVG・確認後保存）</button>
 </form></section>`;
}

function renderStudy() {
  const subject = getSubject(study.subjectId);
  const activeUnit = subject.units[currentIndex(subject.id)];
  const units = modeUnits(subject.id, study.mode);
  const count = units.length;
  const currentQuestion = study.question;
  const questionUnit = currentQuestion
    ? subject.units.find((unit) => unit.id === currentQuestion.unitId)
    : activeUnit;
  const modeLabel = MODES.find((mode) => mode.id === study.mode).label;
  const options = currentQuestion?.type === "choice"
    ? `<div class="option-list">${currentQuestion.choices.map((choice, index) => `<button class="option ${selectedChoice === choice ? "selected" : ""}" type="button" data-action="choose" data-choice="${escapeHtml(choice)}" data-focus-key="option-${index}" ${answered ? "disabled" : ""}><span class="option-letter">${String.fromCharCode(65 + index)}</span><span>${escapeHtml(choice)}</span></button>`).join("")}</div>`
    : `<form class="answer-row" id="answer-form"><label class="muted" for="answer-input">答えを入力してください</label><input class="answer-input" id="answer-input" name="answer" autocomplete="off" ${answered ? "disabled" : ""} placeholder="ここに入力"><button class="button primary" type="submit" data-action="submit-answer" ${answered ? "disabled" : ""}>答え合わせ</button></form>`;

  app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>${escapeHtml(subject.name)}</span><span>›</span><span>${modeLabel}</span></div>
    <div class="section-heading"><div><p class="eyebrow">${escapeHtml(subject.name)} · ${modeLabel}</p><h1>${escapeHtml(questionUnit?.title || activeUnit.title)}</h1></div>
      <button class="button outline" type="button" data-action="home">学習をやめる</button>
    </div>
    <div class="mode-tabs" role="tablist" aria-label="学習範囲">
      ${MODES.map((mode) => `<button class="mode-tab ${study.mode === mode.id ? "selected" : ""}" type="button" role="tab" aria-selected="${study.mode === mode.id}" data-action="change-mode" data-mode="${mode.id}">${mode.label}<span class="count">${modeUnits(subject.id, mode.id).length}</span></button>`).join("")}
    </div>
    ${currentQuestion ? `<section class="question-card" style="--subject-color:${escapeHtml(subject.color)}">
      <div class="question-head"><span class="pill">${modeLabel} · ${escapeHtml(currentQuestion.type === "choice" ? "選択問題" : "文字入力")}</span><span class="muted">${escapeHtml(currentQuestion.unitTitle || questionUnit?.title || activeUnit.title)}</span></div>
      <p class="question-prompt">${escapeHtml(currentQuestion.prompt)}</p>
      ${options}
      ${currentQuestion.type === "choice" && !answered ? `<div class="answer-row"><button class="button primary" type="button" data-action="submit-answer" ${selectedChoice ? "" : "disabled"}>答え合わせ</button></div>` : ""}
      ${answered && lastFeedback ? `<div class="feedback ${lastFeedback.correct ? "correct" : "incorrect"}" aria-live="polite">
        <strong>${lastFeedback.correct ? "正解！" : `おしい！正解は「${escapeHtml(lastFeedback.answer)}」`}</strong>
        <p>${escapeHtml(currentQuestion.explanation)}</p>
        ${lastFeedback.advanced ? `<p class="explanation">この単元の異なる問題を5問以上解き、直近の正答率が80%以上になったので、「${escapeHtml(lastFeedback.nextTitle)}」に進みました。</p>` : ""}
      </div><div class="card-footer"><span class="muted">${getStat(currentQuestion.unitId).attempts}問回答・正答率 ${accuracy(currentQuestion.unitId)}%</span><button class="button primary" type="button" data-action="next-question">次の問題</button></div>` : ""}
    </section>` : `<section class="empty-state"><h2>${modeLabel}の問題はありません</h2><p>設定で現在地を変更するか、別の学習範囲を選んでください。</p></section>`}
    <section class="panel" style="margin-top:20px">
      <div class="section-heading"><h2>${modeLabel}の単元</h2><span class="muted">${count}単元</span></div>
      ${units.length ? `<p>${units.map((unit) => `<span class="pill" style="margin:0 6px 8px 0">${escapeHtml(unit.title)}</span>`).join("")}</p>` : `<p class="muted">この範囲に単元はありません。</p>`}
      ${study.mode === "current" ? `<button class="button outline" type="button" data-action="complete-unit" ${currentIndex(subject.id) >= subject.units.length - 1 ? "disabled" : ""}>この単元は終わった</button>` : ""}
    </section>`;
}

function chooseQuestion(subjectId, mode) {
  const subject = getSubject(subjectId);
  const allowedIds = new Set(modeUnits(subjectId, mode).map((unit) => unit.id));
  const builtIn = questions.filter((question) => question.subject === subjectId && allowedIds.has(question.unitId));
  const custom = (state.customQuestions || []).filter((question) => question.verified && question.subject === subjectId && allowedIds.has(question.unitId));
  const available = [...builtIn, ...custom];
  if (!available.length) return null;
  const key = `${subjectId}-${mode}`;
  const poolKey = JSON.stringify(available.map((question) => question.id).sort());
  let cycle = state.questionCycles[key];
  if (!cycle || cycle.poolKey !== poolKey || !Array.isArray(cycle.remaining)) {
    cycle = { poolKey, remaining: shuffle(available.map((question) => question.id)) };
  } else if (cycle.remaining.length === 0) {
    cycle.remaining = shuffle(available.map((question) => question.id));
  }
  const nextId = cycle.remaining.shift();
  state.questionCycles[key] = cycle;
  const original = available.find((question) => question.id === nextId);
  const q = original.type === "choice" ? { ...original, choices: shuffle(original.choices) } : original;
  const unit = subject.units.find((item) => item.id === q.unitId);
  return { ...q, unitTitle: unit.title };
}

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function openStudy(subjectId, mode) {
  study = { subjectId, mode, question: chooseQuestion(subjectId, mode) };
  selectedChoice = "";
  answered = false;
  lastFeedback = null;
  persist();
  screen = "study";
  render({ focusSelector: getNextQuestionFocusSelector() });
}

function advanceUnit(subjectId) {
  const subject = getSubject(subjectId);
  const index = currentIndex(subjectId);
  if (index >= subject.units.length - 1) return null;
  state.current[subjectId] = subject.units[index + 1].id;
  return subject.units[index + 1];
}

function recordAnswer(question, answer) {
  const correct = question.type === "choice"
    ? answer === question.answer
    : question.answers.some((accepted) => {
      const normalizedAccepted = normalize(accepted);
      return normalizedAccepted && normalize(answer).includes(normalizedAccepted);
    });
  const stat = getStat(question.unitId);
  stat.attempts += 1;
  if (correct) stat.correct += 1;
  stat.history.push({ questionId: question.id, correct });
  if (!correct) {
    state.reviewQueue = state.reviewQueue || [];
    for (const days of [1, 3, 7]) {
      const due = new Date();
      due.setDate(due.getDate() + days);
      state.reviewQueue.push({ questionId: question.id, subject: question.subject, due: due.toISOString().slice(0, 10), completed:false });
    }
  }
  state.stats[question.unitId] = stat;
  let advanced = false;
  let nextTitle = "";
  const distinctQuestions = new Set(stat.history.map((attempt) => attempt.questionId));
  const recentAttempts = stat.history.slice(-10);
  const recentAccuracy = recentAttempts.filter((attempt) => attempt.correct).length / recentAttempts.length;
  if (question.unitId === state.current[question.subject] &&
      distinctQuestions.size >= 5 && recentAccuracy >= 0.8) {
    const nextUnit = advanceUnit(question.subject);
    if (nextUnit) {
      advanced = true;
      nextTitle = nextUnit.title;
    }
  }
  lastFeedback = { correct, answer: question.answer, advanced, nextTitle };
  answered = true;
  persist();
  render({ focusSelector: '[data-action="next-question"]' });
}

function normalize(value) {
  return String(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60))
    .replace(/[\p{P}\p{Z}\s]/gu, "");
}

function showNotice(message) {
  noticeMessage = message;
  if (state) render();
}

function getNextQuestionFocusSelector() {
  if (study?.question?.type === "text") return "#answer-input";
  return '[data-focus-key="option-0"]';
}

function handleClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (button instanceof HTMLAnchorElement) event.preventDefault();
  if (action === "submit-answer" && button.closest("form")) event.preventDefault();
  if (action === "home") {
    screen = "home";
    study = null;
    render();
  } else if (action === "settings") {
    screen = "settings";
    render();
  } else if (action === "cards") {
    screen = "cards"; render();
  } else if (action === "creator") {
    screen = "creator"; render();
  } else if (action === "test") {
    screen = "test"; render();
  } else if (action === "records") {
    screen = "records"; render();
  } else if (action === "notes") {
    screen = "notes"; render();
  } else if (action === "ai") {
    screen = "ai"; render();
  } else if (action === "share") {
    screen = "share"; render();
  } else if (action === "open-study") {
    openStudy(button.dataset.subject, button.dataset.mode);
  } else if (action === "change-mode") {
    openStudy(study.subjectId, button.dataset.mode);
  } else if (action === "choose" && !answered) {
    selectedChoice = button.dataset.choice;
    render();
  } else if (action === "submit-answer" && !answered) {
    if (study.question.type === "choice") {
      if (selectedChoice) recordAnswer(study.question, selectedChoice);
    } else {
      const input = document.querySelector("#answer-input");
      if (input?.value.trim()) recordAnswer(study.question, input.value);
      else input?.focus();
    }
  } else if (action === "next-question") {
    if (study.test) {
      study.testIndex = (study.testIndex || 0) + 1;
      if (lastFeedback?.correct) study.testCorrect = (study.testCorrect || 0) + 1;
      if (study.testIndex >= 10) {
        state.testScores.push({
          subject: getSubject(study.subjectId).name,
          correct: (study.testCorrect || 0) + (lastFeedback?.correct ? 1 : 0),
          date: new Date().toISOString()
        });
        persist();
        noticeMessage = `テスト終了：${state.testScores[state.testScores.length-1].correct}問正解です。`;
        screen = "test"; study = null; render(); return;
      }
    }
    study.question = chooseQuestion(study.subjectId, study.mode);
    selectedChoice = "";
    answered = false;
    lastFeedback = null;
    persist();
    render({ focusSelector: getNextQuestionFocusSelector() });
  } else if (action === "rewind-unit") {
    const subject = getSubject(button.dataset.subject);
    const index = currentIndex(subject.id);
    if (index > 0) {
      state.current[subject.id] = subject.units[index - 1].id;
      persist();
      noticeMessage = `${subject.name}の現在地を「${subject.units[index - 1].title}」に戻しました。`;
      render();
    } else {
      showNotice(`${subject.name}は最初の単元です。`);
    }
  } else if (action === "reset-data") {
    if (window.confirm("学習の進み具合・正答記録・設定をリセットします。この操作は取り消せません。問題データは消えません。")) {
      try {
        localStorage.removeItem(STORAGE_KEY);
        state = createInitialState();
        persist();
        noticeMessage = "学習データをリセットしました。";
        render();
      } catch (error) {
        console.error("学習データをリセットできませんでした。", error);
        showNotice("学習データをリセットできませんでした。ブラウザの保存設定を確認してください。");
      }
    }
  } else if (action === "dismiss-notice") {
    noticeMessage = "";
    render();
  } else if (action === "verify-custom") {
    const question = state.customQuestions.find((item) => item.id === button.dataset.id);
    if (question) { question.verified = true; persist(); noticeMessage = "問題を確認済みにしました。"; render(); }
  } else if (action === "delete-custom") {
    state.customQuestions = state.customQuestions.filter((item) => item.id !== button.dataset.id);
    persist(); noticeMessage = "自作問題を削除しました。"; render();
  } else if (action === "export-results") {
    const rows = curriculum.subjects.flatMap((subject) => subject.units.map((unit) => {
      const rate = accuracy(unit.id);
      return `${subject.name}・${unit.title}：${rate === null ? "未回答" : `${rate}%`}`;
    }));
    const blob = new Blob(["まなび航路 学習カルテ\n" + rows.join("\n")], { type:"text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = "manabi-record.txt"; link.click(); URL.revokeObjectURL(url);
  } else if (action === "copy-url") {
    navigator.clipboard?.writeText(location.href).then(() => showNotice("URLをコピーしました。")).catch(() => showNotice("URLをコピーできませんでした。"));
  } else if (action === "native-share") {
    if (navigator.share) navigator.share({ title:"まなび航路", url:location.href }).catch(() => {});
    else showNotice("このブラウザーは共有メニューに対応していません。URLをコピーしてください。");
  } else if (action === "ai-hint") {
    showNotice("ヒント：答えを言わず、まず問題文のキーワードを確認しましょう。");
  } else if (action === "ai-svg") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="220" viewBox="0 0 400 220"><rect width="400" height="220" rx="18" fill="#eef5ff"/><circle cx="200" cy="95" r="54" fill="#ffcc66"/><path d="M145 150h110l35 45H110z" fill="#7a5b3a"/><text x="200" y="205" text-anchor="middle" font-size="20" fill="#17243a">火山の形（AI作成・要確認）</text></svg>`;
    state.aiPreview = svg; persist();
    app.insertAdjacentHTML("beforeend", `<div class="panel"><h2>AI作成SVG（確認待ち）</h2>${svg}<p class="muted">確認後に問題へ添付できます。</p></div>`);
  } else if (action === "export-data") {
    const blob = new Blob([JSON.stringify({ state, customQuestions: state.customQuestions }, null, 2)], {type:"application/json"});
    const url = URL.createObjectURL(blob); const link=document.createElement("a");
    link.href=url; link.download="manabi-data.json"; link.click(); URL.revokeObjectURL(url);
  } else if (action === "start-test") {
    const subject = getSubject(button.dataset.subject);
    const unit = subject.units[0];
    if (!unit) showNotice("目次が登録されていません。");
    else {
      study = { subjectId: subject.id, mode:"current", question:null, test:true, testIndex:0, testCorrect:0 };
      study.question = chooseQuestion(subject.id, "current");
      screen="study"; answered=false; selectedChoice=""; render();
    }
  } else if (action === "complete-unit") {
    const next = advanceUnit(study.subjectId);
    if (next) {
      persist();
      openStudy(study.subjectId, "current");
    }
  }
}

function handleChange(event) {
  if (event.target.name === "font-size") {
    state.settings.fontSize = event.target.value;
    persist();
    document.documentElement.style.fontSize = state.settings.fontSize;
  }
  if (event.target.id === "creator-subject") updateCreatorUnits();
  if (event.target.id === "import-data" && event.target.files?.[0]) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result));
        if (imported.state) {
          state = { ...createInitialState(), ...imported.state };
          if (imported.customQuestions) state.customQuestions = imported.customQuestions;
          persist(); noticeMessage = "学習データを読み込みました。"; render();
        } else showNotice("読み込める学習データ形式ではありません。");
      } catch (error) { showNotice("JSONの読み込みに失敗しました。"); }
    };
    reader.readAsText(event.target.files[0]);
  }
}

function handleSubmit(event) {
  if (event.target.id === "card-form") {
    event.preventDefault();
    const term = event.target.elements.term.value.trim();
    const answer = event.target.elements.answer.value.trim();
    if (!term || !answer) return;
    state.cards.push({ id: `card-${Date.now()}`, term, answer, memory: "記憶中" });
    persist();
    noticeMessage = "覚えるカードを登録しました。";
    render();
    return;
  }
  if (event.target.id === "creator-form") {
    event.preventDefault();
    const subject = event.target.elements.subject.value;
    const unit = event.target.elements.unit.value;
    const type = event.target.elements.type.value;
    const prompt = event.target.elements.prompt.value.trim();
    const answer = event.target.elements.answer.value.trim();
    if (!unit || !prompt || !answer) { showNotice("教科・単元・問題文・正解を入力してください。"); return; }
    const formData = new FormData(event.target);
    state.customQuestions.push({
      id: `custom-${Date.now()}`, subject, unitId: unit, type,
      prompt, answer: type === "choice" ? answer : undefined,
      answers: type === "text" ? [answer] : undefined,
      keywords: type === "essay" ? answer.split(/[,、]/).map((value) => value.trim()).filter(Boolean) : undefined,
      explanation: formData.get("explanation") || "", verified: false
    });
    persist();
    noticeMessage = "問題を確認待ちで保存しました。設定画面で確認済みにできます。";
    render();
    return;
  }
  if (event.target.id === "note-form") {
    event.preventDefault();
    state.notes = state.notes || {};
    state.notes[event.target.elements.unit.value] = event.target.elements.text.value;
    persist();
    noticeMessage = "ノートを保存しました。";
    render();
    return;
  }
  if (event.target.id === "ai-form") {
    event.preventDefault();
    const question = event.target.elements.question.value.trim();
    if (!question) return;
    const today = new Date().toISOString().slice(0,10);
    if (state.ai.day !== today) { state.ai.day=today; state.ai.requests=0; }
    if (state.ai.requests >= 20) { showNotice("1日のAI利用上限（20回）に達しました。明日また利用できます。"); return; }
    state.ai.requests += 1; persist();
    fetch(state.ai.endpoint, {
      method:"POST", headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ question, grade:"中学1年", scope:"現在の学習範囲" })
    }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      app.insertAdjacentHTML("beforeend", `<div class="feedback"><strong>AIの回答</strong><p>${escapeHtml(data.answer || "分からない")}</p></div>`);
    }).catch(() => showNotice("AIサーバーに接続できませんでした。学習機能は続けて使えます。"));
    return;
  }
  if (event.target.id === "answer-form") {
    event.preventDefault();
    if (!answered && study?.question?.type === "text") {
      const input = event.target.elements.answer;
      if (input.value.trim()) recordAnswer(study.question, input.value);
      else input.focus();
    }
    return;
  }
  if (event.target.id !== "settings-form") return;
  event.preventDefault();
  for (const subject of curriculum.subjects) {
    const selected = event.target.elements[`current-${subject.id}`].value;
    if (subject.units.some((unit) => unit.id === selected)) state.current[subject.id] = selected;
  }
  for (const subjectId of ["japanese","english","math"]) {
    const field = event.target.elements[`outline-${subjectId}`];
    if (!field) continue;
    const titles = field.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    state.outlines[subjectId] = titles.join("||");
    const subject = getSubject(subjectId);
    subject.units = titles.map((title, index) => ({
      id: `${subjectId}-outline-${index + 1}`,
      title
    }));
    if (titles.length && !state.current[subjectId]) state.current[subjectId] = subject.units[0].id;
  }
  if (event.target.elements["english-current"]) state.currentEnglishUnit = event.target.elements["english-current"].value;
  if (event.target.elements["grade-level"]) {
    state.grades = state.grades || {};
    state.grades.level = event.target.elements["grade-level"].value;
  }
  if (event.target.elements["ai-endpoint"]) {
    state.ai = state.ai || {};
    state.ai.endpoint = event.target.elements["ai-endpoint"].value.trim();
  }
  state.settings.fontSize = event.target.elements["font-size"].value;
  persist();
  screen = "home";
  render();
}

start();

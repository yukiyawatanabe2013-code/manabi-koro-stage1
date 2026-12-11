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

const app = document.querySelector("#app");

async function start() {
  try {
    if (window.MANABI_DATA) {
      ({ curriculum, questions } = window.MANABI_DATA);
    } else {
      [curriculum, questions] = await Promise.all([
        loadJson("data/curriculum.json"),
        loadJson("data/questions.json")
      ]);
    }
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
  const initial = {
    current: { ...curriculum.initialCurrent },
    stats: {},
    settings: { fontSize: "18px" },
    lastQuestion: {}
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!saved || typeof saved !== "object") return initial;
    for (const subject of curriculum.subjects) {
      const currentId = saved.current?.[subject.id];
      if (subject.units.some((unit) => unit.id === currentId)) initial.current[subject.id] = currentId;
    }
    if (saved.stats && typeof saved.stats === "object") initial.stats = saved.stats;
    if (saved.lastQuestion && typeof saved.lastQuestion === "object") initial.lastQuestion = saved.lastQuestion;
    if (["16px", "18px", "20px", "22px"].includes(saved.settings?.fontSize)) {
      initial.settings.fontSize = saved.settings.fontSize;
    }
  } catch (error) {
    console.warn("保存データを読み込めなかったため、初期設定で開始します。", error);
  }
  return initial;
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
  return state.stats[unitId] || { attempts: 0, correct: 0 };
}

function accuracy(unitId) {
  const stat = getStat(unitId);
  return stat.attempts ? Math.round((stat.correct / stat.attempts) * 100) : null;
}

function render() {
  document.documentElement.style.fontSize = state.settings.fontSize;
  document.querySelectorAll(".nav-button").forEach((button) => {
    button.classList.toggle("active", (screen === "settings" ? "settings" : "home") === button.dataset.action);
  });
  if (screen === "settings") renderSettings();
  else if (screen === "study" && study) renderStudy();
  else renderHome();
}

function renderHome() {
  const subjectCards = curriculum.subjects.map((subject) => {
    const index = currentIndex(subject.id);
    const activeUnit = subject.units[index];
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

  const historyCurrent = getSubject("history").units[currentIndex("history")];
  const scienceCurrent = getSubject("science").units[currentIndex("science")];
  app.innerHTML = `<section class="hero">
      <div><p class="eyebrow">中学1年生の学習</p><h1>今日の学びを、少しずつ。</h1>
      <p>復習・現在・予習を切り替えて、理解を積み重ねよう。</p></div>
      <button class="button" type="button" data-action="open-study" data-subject="history" data-mode="current">学習をはじめる</button>
    </section>
    <p class="welcome">学習データはこの端末に保存されます。ログインは必要ありません。</p>
    <div class="subject-grid">${subjectCards}</div>
    <div class="section-heading"><h2>学ぶ範囲</h2><span class="muted">目次順に自動で切り替わります</span></div>
    <section class="panel">
      ${curriculum.subjects.map((subject) => {
        const index = currentIndex(subject.id);
        const unit = subject.units[index];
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
        </div>`).join("")}
        <div class="field">
          <label for="font-size">文字の大きさ</label>
          <select id="font-size" name="font-size">
            ${["16px", "18px", "20px", "22px"].map((size) => `<option value="${size}" ${state.settings.fontSize === size ? "selected" : ""}>${parseInt(size, 10)}px</option>`).join("")}
          </select>
          <p class="help-text">問題文は基本の文字より大きく表示します。</p>
        </div>
        <div class="settings-note">歴史は、いただいた目次の「いざ鎌倉」までを学習済みとして、その次の「弓馬の道」から開始します。理科は「火山の姿からわかること」が現在地です。</div>
        <button class="button primary" type="submit">設定を保存</button>
      </form>
    </section>`;
}

function renderStudy() {
  const subject = getSubject(study.subjectId);
  const activeUnit = subject.units[currentIndex(subject.id)];
  const units = modeUnits(subject.id, study.mode);
  const count = units.length;
  const currentQuestion = study.question;
  const modeLabel = MODES.find((mode) => mode.id === study.mode).label;
  const options = currentQuestion?.type === "choice"
    ? `<div class="option-list">${currentQuestion.choices.map((choice, index) => `<button class="option ${selectedChoice === choice ? "selected" : ""}" type="button" data-action="choose" data-choice="${escapeHtml(choice)}" ${answered ? "disabled" : ""}><span class="option-letter">${String.fromCharCode(65 + index)}</span><span>${escapeHtml(choice)}</span></button>`).join("")}</div>`
    : `<form class="answer-row" id="answer-form"><label class="muted" for="answer-input">答えを入力してください</label><input class="answer-input" id="answer-input" name="answer" autocomplete="off" ${answered ? "disabled" : ""} placeholder="ここに入力"><button class="button primary" type="submit" data-action="submit-answer" ${answered ? "disabled" : ""}>答え合わせ</button></form>`;

  app.innerHTML = `<div class="breadcrumb"><button class="text-button" type="button" data-action="home">ホーム</button><span>›</span><span>${escapeHtml(subject.name)}</span><span>›</span><span>${modeLabel}</span></div>
    <div class="section-heading"><div><p class="eyebrow">${escapeHtml(subject.name)}</p><h1>${escapeHtml(activeUnit.title)}</h1></div>
      <button class="button outline" type="button" data-action="home">学習をやめる</button>
    </div>
    <div class="mode-tabs" role="tablist" aria-label="学習範囲">
      ${MODES.map((mode) => `<button class="mode-tab ${study.mode === mode.id ? "selected" : ""}" type="button" role="tab" aria-selected="${study.mode === mode.id}" data-action="change-mode" data-mode="${mode.id}">${mode.label}<span class="count">${modeUnits(subject.id, mode.id).length}</span></button>`).join("")}
    </div>
    ${currentQuestion ? `<section class="question-card" style="--subject-color:${escapeHtml(subject.color)}">
      <div class="question-head"><span class="pill">${modeLabel} · ${escapeHtml(currentQuestion.type === "choice" ? "選択問題" : "文字入力")}</span><span class="muted">${escapeHtml(currentQuestion.unitTitle || activeUnit.title)}</span></div>
      <p class="question-prompt">${escapeHtml(currentQuestion.prompt)}</p>
      ${options}
      ${currentQuestion.type === "choice" && !answered ? `<div class="answer-row"><button class="button primary" type="button" data-action="submit-answer" ${selectedChoice ? "" : "disabled"}>答え合わせ</button></div>` : ""}
      ${answered && lastFeedback ? `<div class="feedback ${lastFeedback.correct ? "correct" : "incorrect"}" role="status">
        <strong>${lastFeedback.correct ? "正解！" : `おしい！正解は「${escapeHtml(lastFeedback.answer)}」`}</strong>
        <p>${escapeHtml(currentQuestion.explanation)}</p>
        ${lastFeedback.advanced ? `<p class="explanation">正答率が80%以上になったので、現在の単元を「${escapeHtml(lastFeedback.nextTitle)}」に進めました。</p>` : ""}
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
  const available = questions.filter((question) => question.subject === subjectId && allowedIds.has(question.unitId));
  if (!available.length) return null;
  const lastId = state.lastQuestion[`${subjectId}-${mode}`];
  const alternatives = available.filter((question) => question.id !== lastId);
  const pool = alternatives.length ? alternatives : available;
  const q = pool[Math.floor(Math.random() * pool.length)];
  const unit = subject.units.find((item) => item.id === q.unitId);
  return { ...q, unitTitle: unit.title };
}

function openStudy(subjectId, mode) {
  study = { subjectId, mode, question: chooseQuestion(subjectId, mode) };
  selectedChoice = "";
  answered = false;
  lastFeedback = null;
  if (study.question) state.lastQuestion[`${subjectId}-${mode}`] = study.question.id;
  persist();
  screen = "study";
  render();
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
    : question.answers.some((accepted) => normalize(answer) === normalize(accepted));
  const stat = getStat(question.unitId);
  stat.attempts += 1;
  if (correct) stat.correct += 1;
  state.stats[question.unitId] = stat;
  let advanced = false;
  let nextTitle = "";
  const minimumAttempts = Math.min(3, questions.filter((item) => item.unitId === question.unitId).length);
  if (correct && question.unitId === state.current[question.subject] &&
      stat.attempts >= minimumAttempts && stat.correct / stat.attempts >= 0.8) {
    const nextUnit = advanceUnit(question.subject);
    if (nextUnit) {
      advanced = true;
      nextTitle = nextUnit.title;
    }
  }
  lastFeedback = { correct, answer: question.answer, advanced, nextTitle };
  answered = true;
  persist();
  render();
}

function normalize(value) {
  return String(value).trim().replace(/\s+/g, "").toLowerCase().replace(/[。．.!！?？]/g, "");
}

function showNotice(message) {
  window.alert(message);
}

function handleClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "home") {
    screen = "home";
    study = null;
    render();
  } else if (action === "settings") {
    screen = "settings";
    render();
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
    study.question = chooseQuestion(study.subjectId, study.mode);
    if (study.question) state.lastQuestion[`${study.subjectId}-${study.mode}`] = study.question.id;
    selectedChoice = "";
    answered = false;
    lastFeedback = null;
    persist();
    render();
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
    render();
  }
}

function handleSubmit(event) {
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
  state.settings.fontSize = event.target.elements["font-size"].value;
  persist();
  screen = "home";
  render();
}

start();

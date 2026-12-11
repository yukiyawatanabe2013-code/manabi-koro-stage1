import json
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
curriculum = json.loads((ROOT / "data/curriculum.json").read_text(encoding="utf-8"))
subject_files = ("history.json", "science.json", "geography.json")
questions = []
for name in subject_files:
    path = ROOT / "data" / name
    if path.exists():
        questions.extend(json.loads(path.read_text(encoding="utf-8")))
data = json.dumps(
    {"curriculum": curriculum, "questions": questions},
    ensure_ascii=False,
    separators=(",", ":"),
).replace("</", "<\\/")
styles = (ROOT / "css/styles.css").read_text(encoding="utf-8")
app = (ROOT / "js/app.js").read_text(encoding="utf-8")

html = f"""<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f5f8fc">
  <title>まなび航路 | 中学1年生</title>
  <style>
{styles}
  </style>
</head>
<body>
  <header class="site-header">
    <a class="brand" href="#" data-action="home" aria-label="まなび航路 ホーム">
      <span class="brand-mark" aria-hidden="true">学</span>
      <span><strong>まなび航路</strong><small>ふり返って、今を学んで、少し先へ</small></span>
    </a>
    <nav class="header-nav" aria-label="メインメニュー">
      <button class="nav-button active" type="button" data-action="home">ホーム</button>
      <button class="nav-button" type="button" data-action="cards">カード</button>
      <button class="nav-button" type="button" data-action="creator">問題を作る</button>
      <button class="nav-button" type="button" data-action="settings">設定</button>
    </nav>
  </header>
  <main id="app" class="page-shell">
    <p class="loading">学習データを読み込んでいます…</p>
  </main>
  <footer class="site-footer">学習の記録はこのブラウザに保存されます。</footer>
  <script>window.MANABI_DATA = {data};</script>
  <script>
{app}
  </script>
</body>
</html>
"""

(ROOT / "standalone.html").write_text(html, encoding="utf-8")

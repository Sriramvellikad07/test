<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>APT Audit Checklist</title>
<meta name="description" content="Interactive online audit process checklist — planning, execution, procedures and closing formalities in one working tool.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@500;600;700&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="styles.css">
<link rel="icon" href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><circle cx=%2250%22 cy=%2250%22 r=%2242%22 fill=%22%231B2A41%22/><text x=%2250%22 y=%2263%22 font-size=%2246%22 text-anchor=%22middle%22 fill=%22%23B9791F%22 font-family=%22Georgia,serif%22>A</text></svg>">
</head>
<body>

<div class="lock-screen" id="lockScreen">
  <div class="lock-card">
    <div class="lock-stamp">APT</div>
    <h2>Enter password</h2>
    <p>This audit checklist is protected. Enter the password to continue.</p>
    <input type="password" id="lockInput" placeholder="Password" autocomplete="off" autofocus>
    <button class="btn primary" id="lockSubmit">Unlock</button>
    <p class="lock-error" id="lockError">Incorrect password — try again.</p>
  </div>
</div>

<div class="app" id="app" style="display:none;">

  <aside class="sidebar">
    <div class="brand">
      <div class="stamp">APT</div>
      <h1>Audit Process<br>Checklist</h1>
      <p id="firmName">M S K A &amp; Associates</p>
    </div>

    <div class="nav-group-label">Overview</div>
    <ul class="nav-list" id="navDashboard"><!-- injected --></ul>

    <div class="nav-group-label">Checklists</div>
    <ul class="nav-list" id="navChecklists"><!-- injected --></ul>

    <div class="nav-group-label">Procedure Library</div>
    <ul class="nav-list" id="navLibrary"><!-- injected --></ul>

    <div class="nav-group-label">Reference</div>
    <ul class="nav-list" id="navReference"><!-- injected --></ul>

    <div class="nav-group-label">Help</div>
    <ul class="nav-list" id="navHelp"><!-- injected --></ul>

    <div class="sidebar-foot">
      <button id="btnSaveNow">💾 Save now</button>
      <div class="save-status" id="saveStatus">Not saved yet</div>
      <button id="btnTutorial">▶ Replay tutorial</button>
      <button id="btnExport">⭳ Export progress (.json)</button>
      <button id="btnImport">⭱ Import progress</button>
      <button id="btnReset" style="border-color:#A83F32; color:#F3D9D3;">⟲ Reset all progress</button>
      <input type="file" id="fileImport" accept="application/json" style="display:none">
    </div>
  </aside>

  <main class="main">
    <div class="topbar" id="topbar"><!-- injected --></div>
    <div class="engagement-card" id="engagementCard" style="display:none;"><!-- injected --></div>
    <div class="content" id="content"><!-- injected --></div>
  </main>

</div>

<div class="toast" id="toast"></div>

<script src="app.js"></script>
</body>
</html>

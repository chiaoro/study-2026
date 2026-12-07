/**
 * 六年級複習站・家長進度回報（Google Apps Script，綁在一份 Google 試算表上）
 *
 * 功能：
 *  - 接收複習站送來的「打勾」與「測驗成績」，寫進試算表。
 *  - 「總覽」分頁：各科完成幾項、還剩哪些沒寫、最後活動時間。
 *  - 每天晚上寄一封進度 email 給試算表擁有者（不用把 email 寫在程式裡）。
 *
 * 安裝步驟見同資料夾的 說明.md。
 */

var TZ = "Asia/Taipei";
var SHEET_OVERVIEW = "總覽";
var SHEET_CHECK = "打勾紀錄";
var SHEET_SCORE = "測驗成績";
var REPORT_HOUR = 21; // 每天幾點寄 email
// 試算表 ID（網址 /d/ 和 /edit 中間那段）。程式綁在試算表上時可留空。
var SHEET_ID = "";

function book_() {
  return SpreadsheetApp.getActive() || SpreadsheetApp.openById(SHEET_ID);
}

// ── 第一次安裝時手動執行一次：建立分頁與每日 email 排程 ──
function setup() {
  var ss = book_();
  ss.setSpreadsheetTimeZone(TZ);
  sheet_(ss, SHEET_OVERVIEW, ["科目", "完成", "總數", "進度", "還沒寫的項目"]);
  sheet_(ss, SHEET_CHECK, ["時間", "科目", "項目", "動作", "當時總進度"]);
  sheet_(ss, SHEET_SCORE, ["時間", "網頁", "測驗", "版本／範圍", "答對", "題數", "正確率", "錯的題目"]);
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendDailyReport") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("sendDailyReport").timeBased().everyDays(1).atHour(REPORT_HOUR).inTimezone(TZ).create();
}

function sheet_(ss, name, header) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(header);
    sh.getRange(1, 1, 1, header.length).setFontWeight("bold").setBackground("#FFF3C4");
    sh.setFrozenRows(1);
  }
  return sh;
}

// ── 複習站送資料進來 ──
function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var d = JSON.parse(e.postData.contents);
    var ss = book_();
    var when = d.ts ? new Date(d.ts) : new Date();
    if (isNaN(when.getTime())) when = new Date();
    if (d.type === "check") {
      var snap = d.snapshot || {};
      sheet_(ss, SHEET_CHECK, ["時間", "科目", "項目", "動作", "當時總進度"]).appendRow([
        when, s_(d.subject, 10), s_(d.title, 60), d.done ? "打勾完成" : "取消打勾",
        (+snap.done || 0) + " / " + (+snap.total || 0)
      ]);
      writeOverview_(ss, snap, when);
    } else if (d.type === "sync") {
      // 每天第一次打開期末頁，送一次目前進度（孩子沒按也看得到）
      writeOverview_(ss, d.snapshot || {}, when);
    } else if (d.type === "score") {
      var total = +d.total || 0, right = +d.score || 0;
      var ssh = sheet_(ss, SHEET_SCORE, ["時間", "網頁", "測驗", "版本／範圍", "答對", "題數", "正確率", "錯的題目"]);
      ssh.appendRow([
        when, s_(d.page, 40), s_(d.quiz, 40), s_(d.label, 40), right, total,
        "", s_((d.wrong || []).join("、"), 500)
      ]);
      // 正確率用純文字寫，避免「91%」被試算表轉成 0.91
      ssh.getRange(ssh.getLastRow(), 7).setNumberFormat("@").setValue(total ? Math.round(right / total * 100) + "%" : "");
    }
    return ContentService.createTextOutput("ok");
  } catch (err) {
    return ContentService.createTextOutput("error");
  } finally {
    lock.releaseLock();
  }
}

// ── 期末頁來問：孩子交過卷的測驗有哪些（用來自動打勾）。只回測驗名稱，不含分數 ──
function doGet(e) {
  var names = {};
  rows_(book_(), SHEET_SCORE).forEach(function (r) { if (r[2]) names[String(r[2])] = 1; });
  return ContentService.createTextOutput(JSON.stringify({ quizzes: Object.keys(names) }))
    .setMimeType(ContentService.MimeType.JSON);
}

// 只收短字串，避免亂送的資料塞爆試算表
function s_(v, max) { return String(v == null ? "" : v).slice(0, max); }

// 總覽：每次打勾都用最新的整體進度重畫
function writeOverview_(ss, snap, when) {
  var subs = snap.subjects || [];
  if (!subs.length) return;
  var sh = sheet_(ss, SHEET_OVERVIEW, ["科目", "完成", "總數", "進度", "還沒寫的項目"]);
  sh.getRange(2, 1, Math.max(sh.getLastRow(), 12), 5).clearContent();
  var rows = subs.slice(0, 10).map(function (x) {
    var n = +x.done || 0, t = +x.total || 0;
    return [s_(x.name, 10), n, t, t ? Math.round(n / t * 100) + "%" : "準備中", s_((x.remaining || []).join("、"), 500)];
  });
  rows.push(["全部", +snap.done || 0, +snap.total || 0,
    snap.total ? Math.round(snap.done / snap.total * 100) + "%" : "", ""]);
  rows.push(["最後更新", Utilities.formatDate(when, TZ, "M/d HH:mm"), "", "", ""]);
  // 設成純文字，避免「0%」被轉成數字 0、「11/30 20:24」被轉成日期
  var rg = sh.getRange(2, 1, rows.length, 5);
  rg.setNumberFormat("@");
  rg.setValues(rows.map(function (r) { return r.map(String); }));
  sh.autoResizeColumns(1, 4);
}

// 時間欄可能是日期，也可能是試算表的日期序號（數字），都轉成 Date
function toDate_(v) {
  if (v instanceof Date) return v;
  if (typeof v === "number" && v > 30000) return new Date(Math.round((v - 25569) * 86400000) - 8 * 3600000); // 序號以台北時間計
  // 被存成文字的「2026/12/05 17:15:27」也認得（以台北時間計）
  var m = String(v).match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0) - 8, +(m[5] || 0), +(m[6] || 0)));
  return null;
}

// ── 每天晚上寄進度 email ──
// 日報列出「上次寄信之後新進試算表的紀錄」，不只看今天日期：
// claude.ai 測驗成績常在隔天早上才匯入、晚上 9 點後寫的也會在下一封補上，不會漏掉。
var PROP_SCORE = "reportedScoreRow", PROP_CHECK = "reportedCheckRow";

function sendDailyReport() {
  var ss = book_();
  var today = Utilities.formatDate(new Date(), TZ, "yyyy/MM/dd");
  var props = PropertiesService.getScriptProperties();
  var since = { score: props.getProperty(PROP_SCORE), check: props.getProperty(PROP_CHECK) };
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "複習進度日報 " + today, buildReport_(ss, today, since));
  props.setProperty(PROP_SCORE, String(lastRow_(ss, SHEET_SCORE)));
  props.setProperty(PROP_CHECK, String(lastRow_(ss, SHEET_CHECK)));
}

// 不寄信、不改記號，只把下一封日報的內容印在執行記錄（測試用）
function previewReport() {
  var ss = book_();
  var today = Utilities.formatDate(new Date(), TZ, "yyyy/MM/dd");
  var props = PropertiesService.getScriptProperties();
  Logger.log(buildReport_(ss, today, { score: props.getProperty(PROP_SCORE), check: props.getProperty(PROP_CHECK) }));
}

function lastRow_(ss, name) { var sh = ss.getSheetByName(name); return sh ? sh.getLastRow() : 1; }

// since.score / since.check：上次寄信時那個分頁的最後一列；還沒寄過（空的）就補列最近 7 天
function buildReport_(ss, day, since) {
  var weekAgo = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), TZ, "yyyy/MM/dd");
  var pick = function (name, mark) {
    var all = rows_(ss, name, true);
    return all.filter(function (x) {
      if (mark) return x.row > +mark;
      var d = toDate_(x.r[0]); return d && Utilities.formatDate(d, TZ, "yyyy/MM/dd") >= weekAgo;
    }).map(function (x) { return x.r; }).sort(function (a, b) { return (toDate_(a[0]) || 0) - (toDate_(b[0]) || 0); });
  };
  var when = function (v) {
    var d = toDate_(v); if (!d) return "";
    var dd = Utilities.formatDate(d, TZ, "yyyy/MM/dd");
    return (dd === day ? "" : Utilities.formatDate(d, TZ, "M/d") + " ") + Utilities.formatDate(d, TZ, "HH:mm");
  };
  var checks = pick(SHEET_CHECK, since && since.check);
  var scores = pick(SHEET_SCORE, since && since.score);
  var ov = rows_(ss, SHEET_OVERVIEW);
  var pct = function (v) {
    var s = String(v).trim(), n = Number(s);
    if (s !== "" && !isNaN(n) && n <= 1) return Math.round(n * 100) + "%";
    return s;
  };

  var lines = [day + " 的複習進度", "（列出上次日報之後新增的紀錄；不是今天寫的會標日期）", ""];
  lines.push("【測驗成績】");
  if (!scores.length) lines.push("上次日報之後沒有新的交卷紀錄。");
  scores.forEach(function (r) {
    lines.push(when(r[0]) + "　" + r[2] + (r[3] ? "（" + r[3] + "）" : "") + "　答對 " + r[4] + " / " + r[5] + "（" + pct(r[6]) + "）" + (r[7] ? "\n　　錯：" + r[7] : ""));
  });
  lines.push("", "【期末頁打勾】");
  if (!checks.length) lines.push("上次日報之後沒有在期末頁打勾。");
  checks.forEach(function (r) { lines.push(when(r[0]) + "　" + r[1] + "　" + r[2] + "　" + r[3]); });
  lines.push("", "【期末頁打勾進度】");
  if (!ov.length) lines.push("還沒有任何打勾紀錄。");
  ov.forEach(function (r) {
    if (r[0] === "最後更新") lines.push("（期末頁最後同步：" + (r[1] instanceof Date ? Utilities.formatDate(r[1], TZ, "M/d HH:mm") : r[1]) + "）");
    else if (r[0] === "全部") lines.push("全部：" + r[1] + " / " + r[2] + "（" + pct(r[3]) + "）");
    else if (!Number(r[2])) lines.push(r[0] + "：練習準備中");
    else lines.push(r[0] + "：" + r[1] + " / " + r[2] + (r[4] ? "　還沒寫：" + r[4] : "　✓ 全部完成"));
  });
  lines.push("", "試算表：" + ss.getUrl());
  return lines.join("\n");
}

// withRow=true 時回傳 {row: 試算表列號, r: 該列資料}
function rows_(ss, name, withRow) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
  var out = [];
  vals.forEach(function (r, i) { if (r[0] !== "") out.push(withRow ? { row: i + 2, r: r } : r); });
  return out;
}

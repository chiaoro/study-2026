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
      sheet_(ss, SHEET_SCORE, ["時間", "網頁", "測驗", "版本／範圍", "答對", "題數", "正確率", "錯的題目"]).appendRow([
        when, s_(d.page, 40), s_(d.quiz, 40), s_(d.label, 40), right, total,
        total ? Math.round(right / total * 100) + "%" : "", s_((d.wrong || []).join("、"), 500)
      ]);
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
  return null;
}

// ── 每天晚上寄進度 email ──
function sendDailyReport() {
  var ss = book_();
  var today = Utilities.formatDate(new Date(), TZ, "yyyy/MM/dd");
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "複習進度日報 " + today, buildReport_(ss, today));
}

// 不寄信，只把某一天的日報印在執行記錄（測試用）；day 例："2026/11/30"
function previewReport(day) {
  var ss = book_();
  day = day || Utilities.formatDate(new Date(Date.now() - 86400000), TZ, "yyyy/MM/dd");
  Logger.log(buildReport_(ss, day));
}

function buildReport_(ss, day) {
  var isDay = function (v) { var d = toDate_(v); return d && Utilities.formatDate(d, TZ, "yyyy/MM/dd") === day; };
  var hm = function (v) { return Utilities.formatDate(toDate_(v), TZ, "HH:mm"); };
  var checks = rows_(ss, SHEET_CHECK).filter(function (r) { return isDay(r[0]); });
  var scores = rows_(ss, SHEET_SCORE).filter(function (r) { return isDay(r[0]); });
  var ov = rows_(ss, SHEET_OVERVIEW);
  var pct = function (v) { return typeof v === "number" && v <= 1 ? Math.round(v * 100) + "%" : String(v); };

  var lines = [day + " 的複習進度", ""];
  lines.push("【今天的測驗成績】");
  if (!scores.length) lines.push("今天沒有交卷紀錄。");
  scores.forEach(function (r) {
    lines.push(hm(r[0]) + "　" + r[2] + (r[3] ? "（" + r[3] + "）" : "") + "　答對 " + r[4] + " / " + r[5] + "（" + pct(r[6]) + "）" + (r[7] ? "\n　　錯：" + r[7] : ""));
  });
  lines.push("", "【今天打勾】");
  if (!checks.length) lines.push("今天沒有在期末頁打勾。");
  checks.forEach(function (r) { lines.push(hm(r[0]) + "　" + r[1] + "　" + r[2] + "　" + r[3]); });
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

function rows_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().filter(function (r) { return r[0] !== ""; });
}

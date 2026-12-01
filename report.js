// 進度回報：把打勾與測驗成績送到家長的 Google 試算表（Apps Script 網頁應用程式）。
// 部署 parent-report/Code.gs 後，把「網頁應用程式網址」（…/exec）貼到下面 ENDPOINT。
// 沒網路時先存在這臺裝置，下次開網頁再補送。
(function () {
  var ENDPOINT = "https://script.google.com/macros/s/AKfycbzDHrMiki8aY8Z3dWFZAaZs9uokfWjuybQ46nSK0mcw4COG1aLrBUxv36cwThbZnsV1/exec";
  var QKEY = "report-queue-v1";
  function load() { try { return JSON.parse(localStorage.getItem(QKEY)) || []; } catch (e) { return []; } }
  function keep(q) { try { localStorage.setItem(QKEY, JSON.stringify(q.slice(-200))); } catch (e) {} }
  function post(item) {
    return fetch(ENDPOINT, {
      method: "POST", mode: "no-cors", keepalive: true,
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(item)
    });
  }
  function flush() {
    if (!ENDPOINT) return;
    var q = load(); if (!q.length) return;
    keep([]);
    q.forEach(function (item) { post(item).catch(function () { keep(load().concat([item])); }); });
  }
  window.studyReport = function (data) {
    data.ts = new Date().toISOString();
    data.page = location.pathname.split("/").pop() || "index.html";
    if (!ENDPOINT) return;
    post(data).catch(function () { keep(load().concat([data])); });
  };
  // 問試算表：孩子交過卷的測驗名稱（期末頁用來自動打勾）
  window.studyDoneQuizzes = function () {
    if (!ENDPOINT) return Promise.resolve([]);
    return fetch(ENDPOINT).then(function (r) { return r.json(); })
      .then(function (d) { return (d && d.quizzes) || []; })
      .catch(function () { return []; });
  };
  window.addEventListener("online", flush);
  setTimeout(flush, 1500);
})();

/* ============================================================
 * 益智台湾新人培训 · 课程页学习时长埋点脚本
 * 用途：统计学员在课程页面内的「活跃学习时长」，直写云端 learning_logs 表。
 *
 * 使用方法（在你的 6 个课程页面里，<head> 或 </body> 前，按顺序加两段）：
 *
 *   1) 引入云 SDK（课程页本身就是静态 GitHub Pages，用 CDN 即可）：
 *      <script src="https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js"></script>
 *
 *   2) 引入本脚本（把 learning-tracker.js 放进你仓库，相对路径引用）：
 *      <script src="./learning-tracker.js"></script>
 *
 * 说明：
 *   - 身份通过 URL 参数 sid 传入，格式 phone_track（例：13800000001_CC），由平台跳转时自动拼上。
 *   - 无 sid 时不启动（例如被直接打开、未从平台跳转），避免脏数据。
 *   - 计时口径：仅「页面可见 + 有活跃」的秒数累计；连续无操作超过 3 分钟暂停计时。
 *   - 上报时机：页面切走/隐藏立即上报；停留超过 60 秒会心跳上报；离开前再补一次。
 * ============================================================ */
(function () {
  'use strict';

  var APP_ID = 'wbapp_pl1HW47QbwpHAdvg7P3BzS';
  var PUBLIC_KEY = 'wbpk_pl1HW47QbwpHAdvg7P3BzS_ln6MyQe5tjqp3Od661x1ZQJRr4BitvyR';
  var ENDPOINT = 'https://yizhi-training.app.workbuddy.host';
  var IDLE_LIMIT_MS = 3 * 60 * 1000;   // 连续无操作 3 分钟 → 暂停计时
  var HEARTBEAT_MS = 60 * 1000;        // 每 60 秒心跳上报一次
  var MIN_REPORT_SEC = 3;              // 不足 3 秒不写库（防抖动 / 防误触）

  // 课程类型：按页面 URL 自动识别（一般无需手动改）
  var COURSE_TYPE_MAP = [
    { re: /cc-course-sop-tw-after/,            type: 'cc_after' },
    { re: /cc-course-sop-tw-service/,          type: 'lp_service' },
    { re: /cc-course-sop-tw-renewal/,          type: 'lp_renew' },
    { re: /cc-course-sop-tw\//,                type: 'cc_before' },
    { re: /vipthink-refund-course/,            type: 'refund' },
    { re: /happy-childhood-quality-check/,     type: 'qc' }
  ];
  function detectCourseType() {
    var href = location.href;
    for (var i = 0; i < COURSE_TYPE_MAP.length; i++) {
      if (COURSE_TYPE_MAP[i].re.test(href)) return COURSE_TYPE_MAP[i].type;
    }
    return null;
  }

  function getParam(name) {
    try {
      var m = location.search.match(new RegExp('[?&]' + name + '=([^&]+)'));
      return m ? decodeURIComponent(m[1]) : '';
    } catch (e) { return ''; }
  }

  var sid = getParam('sid');
  if (!sid || sid.indexOf('_') === -1) { return; } // 无有效身份，不启动
  var parts = sid.split('_');
  var studentPhone = parts[0];
  var studentTrack = parts[1] || '';
  var courseType = detectCourseType();
  if (!courseType) { return; } // 识别不出课程类型，不启动

  // ── 计时引擎 ─────────────────────────────────────────
  var activeMs = 0;           // 累计活跃毫秒
  var lastActMs = Date.now(); // 上次活跃时间
  var lastTick = Date.now();
  var reportedMs = 0;         // 已上报累计毫秒
  var idle = false;
  var pageVisible = !document.hidden;

  function isIdle() { return (Date.now() - lastActMs) > IDLE_LIMIT_MS; }
  function markActive() {
    lastActMs = Date.now();
    if (idle) { idle = false; lastTick = Date.now(); }
  }

  // 每秒累计一次（可见且非闲置才累计）
  setInterval(function () {
    if (pageVisible && !isIdle()) {
      activeMs += (Date.now() - lastTick);
    }
    lastTick = Date.now();
    if (isIdle() && !idle) { idle = true; }
  }, 1000);

  // 活跃信号（滚动/点击/触摸/按键/移动/滚轮），节流 1 秒
  var throttleTimer = null;
  function signal() {
    if (throttleTimer) return;
    throttleTimer = setTimeout(function () { markActive(); throttleTimer = null; }, 1000);
  }
  ['scroll','click','touchstart','keydown','mousemove','wheel'].forEach(function (ev) {
    window.addEventListener(ev, signal, { passive: true });
  });

  document.addEventListener('visibilitychange', function () {
    pageVisible = !document.hidden;
    if (pageVisible) { markActive(); } else { report(); } // 切走立即上报
  });

  // ── 上报到云端 ───────────────────────────────────────
  var cloud = null;
  function initSdk() {
    try {
      if (!window.WorkBuddyCloud || !window.WorkBuddyCloud.createWorkBuddyCloud) return false;
      cloud = WorkBuddyCloud.createWorkBuddyCloud({
        endpoint: ENDPOINT,
        publishableKey: PUBLIC_KEY
      });
      return !!cloud;
    } catch (e) { return false; }
  }

  var reporting = false;
  function report() {
    if (!cloud) return;
    var deltaMs = activeMs - reportedMs;
    var deltaSec = Math.round(deltaMs / 1000);
    if (deltaSec < MIN_REPORT_SEC) return;
    if (reporting) return;
    reporting = true;
    reportedMs = activeMs;
    // 注意：learning_logs 已关闭 RLS 并对 anon 开放，课程页无需登录即可写入。
    // 不要传 owner_id（表里无此字段逻辑），字段按表结构来。
    cloud.database.from('learning_logs').insert({
      student_phone: studentPhone,
      student_name: '',
      track: studentTrack,
      course_type: courseType,
      duration_sec: deltaSec,
      started_at: new Date(Date.now() - deltaMs).toISOString()
    }).then(function () {
      reporting = false;
    }).catch(function () {
      reporting = false;
    });
  }

  // 心跳：长时间停留也定时落库
  setInterval(function () { report(); }, HEARTBEAT_MS);

  // 离开前补最后一次
  window.addEventListener('pagehide', function () { report(); });
  window.addEventListener('beforeunload', function () { report(); });

  // ── 启动 ─────────────────────────────────────────────
  if (initSdk()) {
    markActive();
    lastTick = Date.now();
  }
})();

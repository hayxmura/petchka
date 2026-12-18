/**
 * ペチカ記録アプリの窓口（Google Apps Script）。
 *
 * スプレッドシートに紐づけず、単独のスクリプトとして置く。
 * スクリプトプロパティに次の2つを入れてから「デプロイ」すること（code.gs には書かない）：
 *   SHARED_TOKEN … アプリの設定画面に入れるのと同じ合言葉
 *   SHEET_ID     … 「ペチカ記録」スプレッドシートのID
 * 手順は 手順.md を見ること。
 */

var TABS = {
  events: 'events',
  logger: 'logger',
  calibration: 'calibration',
  moisture: 'moisture',
  settings: 'settings',
};

function prop_(name) {
  return PropertiesService.getScriptProperties().getProperty(name) || '';
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function ok_(data) {
  return reply_({ ok: true, data: data === undefined ? null : data });
}

function ng_(message) {
  return reply_({ ok: false, message: message });
}

/** 合言葉とスプレッドシートIDを確かめる。違えば理由を日本語で返す。 */
function guard_(req) {
  var token = prop_('SHARED_TOKEN');
  var sheetId = prop_('SHEET_ID');
  if (!token || !sheetId) {
    return '窓口の設定が未完了です。スクリプトプロパティに SHARED_TOKEN と SHEET_ID を入れてください。';
  }
  if (String(req.token || '') !== token) {
    return '共有トークンが違います。';
  }
  if (String(req.sheetId || '') !== sheetId) {
    return 'スプレッドシートIDが違います。';
  }
  return '';
}

function sheet_(name) {
  var ss = SpreadsheetApp.openById(prop_('SHEET_ID'));
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('タブ「' + name + '」がありません。');
  return sh;
}

/** 見出し行から「列の名前 → 何列目（0起点）」を作る。列の並びが変わっても壊れないように。 */
function headerIndex_(sh) {
  var width = sh.getLastColumn();
  if (width === 0) return {};
  var header = sh.getRange(1, 1, 1, width).getValues()[0];
  var index = {};
  for (var i = 0; i < header.length; i++) {
    var name = String(header[i]).trim();
    if (name !== '') index[name] = i;
  }
  return index;
}

/** id → 行番号（1起点、見出しを含む）。 */
function idRowMap_(sh, idCol) {
  var last = sh.getLastRow();
  var map = {};
  if (last < 2) return map;
  var ids = sh.getRange(2, idCol + 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    var id = String(ids[i][0]).trim();
    if (id !== '') map[id] = i + 2;
  }
  return map;
}

function tabName_(req) {
  var name = String(req.tab || 'events');
  if (!TABS[name]) throw new Error('知らないタブです：' + name);
  return TABS[name];
}

// 日時らしい文字列は、スプレッドシートが黙って日付型に変換してしまうことがある。
// それを防ぐため、書き込み前にこれらの列を「書式なしテキスト」にしておく。
var DATE_LIKE_COLUMNS = ['日時', '入力日時', '更新日時', '取り込み日時'];
function markDateColumnsPlainText_(sh, head, startRow, numRows) {
  for (var i = 0; i < DATE_LIKE_COLUMNS.length; i++) {
    var col = head[DATE_LIKE_COLUMNS[i]];
    if (col !== undefined) {
      sh.getRange(startRow, col + 1, numRows, 1).setNumberFormat('@');
    }
  }
}

// 既に日付型として保存されてしまっているセルを読むときは、JSTの文字列に戻す。
function cellToPlain_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
  }
  return value;
}

// id列を持たないタブ（logger, calibration, moisture）は、この列の組み合わせで重複を見る。
var DEDUP_KEYS = {
  logger: ['日時', '機器'],
  calibration: ['日時'],
  moisture: ['日時'],
};

// id列を持たないタブの、削除のときに使う列（1列だけ）。
var KEY_COLUMNS = {
  calibration: '日時',
  moisture: '日時',
};

function compositeKey_(head, cols, row) {
  return cols
    .map(function (c) {
      return String(row[head[c]] || '').trim();
    })
    .join('');
}

/** 指定した列の組み合わせで、既存行のキー一覧を作る（必要な列だけを読む）。 */
function existingCompositeKeys_(sh, head, cols) {
  var last = sh.getLastRow();
  var known = {};
  if (last < 2) return known;
  var idxs = cols.map(function (c) {
    return head[c];
  });
  var minCol = Math.min.apply(null, idxs);
  var maxCol = Math.max.apply(null, idxs);
  var block = sh.getRange(2, minCol + 1, last - 1, maxCol - minCol + 1).getValues();
  for (var i = 0; i < block.length; i++) {
    var key = cols
      .map(function (c) {
        return String(block[i][head[c] - minCol] || '').trim();
      })
      .join('');
    known[key] = true;
  }
  return known;
}

/**
 * 追記。
 * id列があるタブ（events）は、同じidが既にあれば足さない（圏外からの再送で増えないように）。
 * id列が無いタブ（logger）は、DEDUP_KEYSの列の組み合わせ（日時＋機器）で重複を見る。
 */
function doAppend_(req) {
  var tab = tabName_(req);
  var sh = sheet_(tab);
  var rows = req.rows || [];
  if (!rows.length) return ok_({ added: 0, skipped: 0 });

  var head = headerIndex_(sh);
  var idCol = head['id'];
  var added = 0;
  var skipped = 0;
  var toWrite = [];

  if (idCol !== undefined) {
    var known = idRowMap_(sh, idCol);
    for (var i = 0; i < rows.length; i++) {
      var id = String(rows[i][idCol] || '').trim();
      if (id !== '' && known[id]) {
        skipped++;
      } else {
        toWrite.push(rows[i]);
        if (id !== '') known[id] = -1;
        added++;
      }
    }
  } else if (DEDUP_KEYS[tab] && DEDUP_KEYS[tab].every(function (c) { return head[c] !== undefined; })) {
    var dedupCols = DEDUP_KEYS[tab];
    var knownKeys = existingCompositeKeys_(sh, head, dedupCols);
    for (var j = 0; j < rows.length; j++) {
      var key = compositeKey_(head, dedupCols, rows[j]);
      if (knownKeys[key]) {
        skipped++;
      } else {
        toWrite.push(rows[j]);
        knownKeys[key] = true;
        added++;
      }
    }
  } else {
    toWrite = rows;
    added = rows.length;
  }

  if (toWrite.length) {
    var appendStart = sh.getLastRow() + 1;
    markDateColumnsPlainText_(sh, head, appendStart, toWrite.length);
    sh.getRange(appendStart, 1, toWrite.length, toWrite[0].length).setValues(toWrite);
  }
  return ok_({ added: added, skipped: skipped });
}

/** idで見つけた行を書き換える。見つからなければ足す。 */
function doUpdate_(req) {
  var sh = sheet_(tabName_(req));
  var rows = req.rows || [];
  var head = headerIndex_(sh);
  var idCol = head['id'];
  if (idCol === undefined) return ng_('このタブにはidの列がありません。');

  var known = idRowMap_(sh, idCol);
  var updated = 0;
  var appended = [];
  var now = stamp_();

  for (var i = 0; i < rows.length; i++) {
    var row = rows[i].slice();
    if (head['更新日時'] !== undefined) row[head['更新日時']] = now;
    var id = String(row[idCol] || '').trim();
    if (id !== '' && known[id]) {
      markDateColumnsPlainText_(sh, head, known[id], 1);
      sh.getRange(known[id], 1, 1, row.length).setValues([row]);
      updated++;
    } else {
      appended.push(row);
    }
  }
  if (appended.length) {
    var updateAppendStart = sh.getLastRow() + 1;
    markDateColumnsPlainText_(sh, head, updateAppendStart, appended.length);
    sh.getRange(updateAppendStart, 1, appended.length, appended[0].length).setValues(appended);
  }
  return ok_({ updated: updated, added: appended.length });
}

/**
 * 消す。
 * 「削除」の列があるタブ（events）は、行は消さず印を付けて残す（あとから見返せるように）。
 * 無いタブ（calibration）は、KEY_COLUMNSの列（日時）で見つけて行ごと消す。
 */
function doDelete_(req) {
  var tab = tabName_(req);
  var sh = sheet_(tab);
  var ids = req.ids || [];
  var head = headerIndex_(sh);
  var keyName = head['id'] !== undefined ? 'id' : KEY_COLUMNS[tab];
  if (keyName === undefined || head[keyName] === undefined) {
    return ng_('このタブには削除に使う列がありません。');
  }

  var known = idRowMap_(sh, head[keyName]);
  var now = stamp_();
  var targetRows = [];
  for (var i = 0; i < ids.length; i++) {
    var row = known[String(ids[i]).trim()];
    if (row) targetRows.push(row);
  }

  if (head['削除'] !== undefined) {
    for (var j = 0; j < targetRows.length; j++) {
      sh.getRange(targetRows[j], head['削除'] + 1).setValue('1');
      if (head['更新日時'] !== undefined) sh.getRange(targetRows[j], head['更新日時'] + 1).setValue(now);
    }
  } else {
    // 行番号がズレないよう、下の行から消す。
    targetRows.sort(function (a, b) { return b - a; });
    for (var k = 0; k < targetRows.length; k++) {
      sh.deleteRow(targetRows[k]);
    }
  }
  return ok_({ marked: targetRows.length });
}

/** つながるかどうかだけを試す。events に1行書いて、その行をすぐ消す。 */
function doPing_() {
  var sh = sheet_(TABS.events);
  var head = headerIndex_(sh);
  var width = Math.max(sh.getLastColumn(), 1);
  var row = new Array(width).fill('');
  if (head['id'] !== undefined) row[head['id']] = 'ping-' + new Date().getTime();
  if (head['日時'] !== undefined) row[head['日時']] = stamp_();
  if (head['種別'] !== undefined) row[head['種別']] = 'メモ';
  if (head['メモ'] !== undefined) row[head['メモ']] = '接続の確認（すぐ消えます）';

  var at = sh.getLastRow() + 1;
  markDateColumnsPlainText_(sh, head, at, 1);
  sh.getRange(at, 1, 1, width).setValues([row]);
  SpreadsheetApp.flush();
  sh.deleteRow(at);
  return ok_({ tabs: Object.keys(TABS) });
}

/** events を読み出す。見出しをそのまま付けて返す。 */
function doList_(req) {
  var sh = sheet_(tabName_(req));
  var last = sh.getLastRow();
  var width = sh.getLastColumn();
  if (last < 1 || width < 1) return ok_({ header: [], rows: [] });
  var values = sh.getRange(1, 1, last, width).getValues();
  var header = values.shift();
  var rows = values.map(function (row) {
    return row.map(cellToPlain_);
  });
  return ok_({ header: header, rows: rows });
}

/** settings をキーと値の組で返す。 */
function doSettings_() {
  var sh = sheet_(TABS.settings);
  var last = sh.getLastRow();
  if (last < 2) return ok_({});
  var values = sh.getRange(2, 1, last - 1, 2).getValues();
  var out = {};
  for (var i = 0; i < values.length; i++) {
    var key = String(values[i][0]).trim();
    if (key !== '') out[key] = values[i][1];
  }
  return ok_(out);
}

/** JSTの「2026-12-17 13:24」。 */
function stamp_() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
}

function run_(req) {
  var problem = guard_(req);
  if (problem) return ng_(problem);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return ng_('いま別の書き込み中です。少しおいて試してください。');
  try {
    switch (String(req.action || '')) {
      case 'ping': return doPing_();
      case 'append': return doAppend_(req);
      case 'update': return doUpdate_(req);
      case 'delete': return doDelete_(req);
      case 'list': return doList_(req);
      case 'settings': return doSettings_();
      default: return ng_('知らない指示です：' + req.action);
    }
  } catch (err) {
    return ng_('窓口でつまずきました：' + (err && err.message ? err.message : err));
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return ng_('送られてきた中身が読めませんでした。');
  }
  return run_(req);
}

function doGet(e) {
  return run_((e && e.parameter) || {});
}

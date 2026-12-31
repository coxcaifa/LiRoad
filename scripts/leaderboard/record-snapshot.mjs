#!/usr/bin/env node
// #1111 由 repository_dispatch 触发：把腾讯云推送的公开榜单快照记为待发布内容。
// 只写 leaderboard-pending/latest.json；真正对外的 all.json / week.json 由每 30 分钟的
// publish-snapshot.mjs 合并发布。本脚本不访问任何网络或数据库。
import fs from 'node:fs';
import path from 'node:path';
import {normalizeSnapshot, pretty, PENDING_PATH} from './store.mjs';

function fail(message) {
  console.error('[record-snapshot] ' + message);
  process.exit(1);
}

const eventPath = process.env.GITHUB_EVENT_PATH;
if (!eventPath) fail('缺少 GITHUB_EVENT_PATH');
let event;
try { event = JSON.parse(fs.readFileSync(eventPath, 'utf8')); }
catch { fail('无法读取 GitHub 事件内容'); }

const payload = event && event.client_payload;
let incoming;
try { incoming = normalizeSnapshot(payload); }
catch (error) { fail('快照格式无效：' + (error && error.message || error)); }
if (incoming.weekKey !== payload.weekKey) fail('快照 weekKey 不一致');

const root = process.env.GITHUB_WORKSPACE || process.cwd();
const pendingPath = path.join(root, ...PENDING_PATH.split('/'));
let existing = null;
if (fs.existsSync(pendingPath)) {
  try { existing = normalizeSnapshot(JSON.parse(fs.readFileSync(pendingPath, 'utf8'))); }
  catch { existing = null; }
}
const incomingTime = Date.parse(incoming.generatedAt);
const existingTime = existing ? Date.parse(existing.generatedAt) : -Infinity;
const sameContent = existing && JSON.stringify(existing.boards) === JSON.stringify(incoming.boards) &&
  existing.weekKey === incoming.weekKey;
if (existing && (incomingTime < existingTime || (sameContent && incomingTime <= existingTime))) {
  console.log('[record-snapshot] 已有更新或相同的快照，忽略本次（' + incoming.generatedAt + '）');
  process.exit(0);
}
fs.mkdirSync(path.dirname(pendingPath), {recursive: true});
fs.writeFileSync(pendingPath, pretty(incoming), 'utf8');
console.log('[record-snapshot] 已记录待发布快照：周键 ' + incoming.weekKey +
  '，总榜 ' + incoming.boards.all.length + ' 条，周榜 ' + incoming.boards.week.length + ' 条，生成于 ' + incoming.generatedAt);

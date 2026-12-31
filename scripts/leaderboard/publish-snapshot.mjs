#!/usr/bin/env node
// #1111 每 30 分钟（或手动 workflow_dispatch）运行的 GitHub Actions 发布脚本：
//   leaderboard-pending/latest.json  ->  leaderboard/all.json + leaderboard/week.json
// 有变化才写文件/提交；没有变化直接退出。周榜跨周时自动生成空的本周榜，不沿用上周成绩。
// 不访问腾讯云、不访问数据库；没有待发布快照时保留已发布的总榜内容。
import fs from 'node:fs';
import path from 'node:path';
import {buildPublished, normalizeSnapshot, pretty, PENDING_PATH, ALL_PATH, WEEK_PATH} from './store.mjs';

const root = process.env.GITHUB_WORKSPACE || process.cwd();
const now = process.env.LIROAD_NOW ? new Date(process.env.LIROAD_NOW) : new Date();
if (!Number.isFinite(now.getTime())) {
  console.error('[publish-snapshot] LIROAD_NOW 无效');
  process.exit(1);
}

function readJson(relative) {
  const file = path.join(root, ...relative.split('/'));
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch {
    console.error('[publish-snapshot] 无法解析 ' + relative + '（将重新生成）');
    return null;
  }
}

let snapshot = null;
const rawPending = readJson(PENDING_PATH);
if (rawPending !== null) {
  try { snapshot = normalizeSnapshot(rawPending); }
  catch (error) {
    console.error('[publish-snapshot] 待发布快照格式无效：' + (error && error.message || error));
    process.exit(1);
  }
}
const existing = {all: readJson(ALL_PATH), week: readJson(WEEK_PATH)};
let plan;
try { plan = buildPublished(snapshot, now, existing); }
catch (error) {
  console.error('[publish-snapshot] 已发布文件无法校验：' + (error && error.message || error));
  process.exit(1);
}

if (!plan.allChanged && !plan.weekChanged) {
  console.log('[publish-snapshot] 公共排行榜没有变化，不更新（周键 ' + plan.weekKey + '）');
  process.exit(0);
}
let wrote = [];
if (plan.allChanged) {
  const file = path.join(root, ...ALL_PATH.split('/'));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, pretty(plan.allFile), 'utf8');
  wrote.push('all.json(' + plan.allFile.entries.length + ' 条)');
}
if (plan.weekChanged) {
  const file = path.join(root, ...WEEK_PATH.split('/'));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, pretty(plan.weekFile), 'utf8');
  wrote.push('week.json(' + plan.weekFile.weekKey + '，' + plan.weekFile.entries.length + ' 条)');
}
console.log('[publish-snapshot] 已更新：' + wrote.join('、') +
  (snapshot ? '；快照生成于 ' + snapshot.generatedAt : '；当前没有待发布快照'));

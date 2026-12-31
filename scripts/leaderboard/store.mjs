#!/usr/bin/env node
// #1111 GitHub Pages 公共排行榜缓存：共享的纯函数（被 record / publish / import 脚本复用）。
// 不访问腾讯云、不访问数据库；只在 GitHub Actions 的仓库工作区内读写静态文件。
export const SCHEMA = 1;
export const PENDING_PATH = 'leaderboard-pending/latest.json';
export const ALL_PATH = 'leaderboard/all.json';
export const WEEK_PATH = 'leaderboard/week.json';
export const EVENT_TYPE = 'liroad-snapshot';

const WEEK_KEY = /^\d{4}-\d{2}-\d{2}$/;
const CST_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(value) { return String(value).padStart(2, '0'); }

// 与 backend/functions/liroad-rank/src/week.js 同一口径：中国标准时间周一。
export function weekKeyFor(date) {
  const input = date instanceof Date ? date : new Date(date);
  const shifted = new Date(input.getTime() + CST_OFFSET_MS);
  const sinceMonday = (shifted.getUTCDay() + 6) % 7;
  const monday = new Date(shifted.getTime() - sinceMonday * DAY_MS);
  return monday.getUTCFullYear() + '-' + pad2(monday.getUTCMonth() + 1) + '-' + pad2(monday.getUTCDate());
}

export function normalizeEntries(raw, label) {
  if (!Array.isArray(raw)) throw new Error(label + ' 榜单必须是数组');
  if (raw.length > 100) throw new Error(label + ' 榜单超过 100 条');
  let previousRank = 0;
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(label + ' 第 ' + (index + 1) + ' 条格式错误');
    if (!Number.isInteger(item.rank) || item.rank !== previousRank + 1) {
      throw new Error(label + ' 第 ' + (index + 1) + ' 条名次错误');
    }
    if (typeof item.nickname !== 'string' || item.nickname.length < 1 || item.nickname.length > 40) {
      throw new Error(label + ' 第 ' + (index + 1) + ' 条昵称错误');
    }
    if (!Number.isFinite(item.score) || item.score < 0) throw new Error(label + ' 第 ' + (index + 1) + ' 条分数错误');
    previousRank = item.rank;
    return {rank: item.rank, nickname: item.nickname, score: item.score};
  });
}

// 云函数 / 待发布文件 -> 标准快照：只保留公开字段。
export function normalizeSnapshot(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('快照必须是对象');
  if (input.schema !== undefined && input.schema !== SCHEMA) throw new Error('快照 schema 不受支持');
  const weekKey = String(input.weekKey || '');
  if (!WEEK_KEY.test(weekKey)) throw new Error('快照 weekKey 格式错误');
  const generated = new Date(input.generatedAt);
  if (!Number.isFinite(generated.getTime())) throw new Error('快照 generatedAt 格式错误');
  const boards = input.boards && typeof input.boards === 'object' ? input.boards : {};
  const pick = scope => {
    const raw = boards[scope];
    if (Array.isArray(raw)) return normalizeEntries(raw, scope);
    if (raw && Array.isArray(raw.entries)) return normalizeEntries(raw.entries, scope);
    throw new Error('快照缺少 ' + scope + ' 榜单');
  };
  return {
    schema: SCHEMA,
    weekKey,
    generatedAt: generated.toISOString(),
    boards: {all: pick('all'), week: pick('week')}
  };
}

export function pretty(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

// 从 GET /v1/leaderboard 的返回或 pending 快照生成两份待发布文件。
// 返回 {allFile, weekFile, allChanged, weekChanged}；没有内容变化时不重写文件（避免无意义提交）。
export function buildPublished(snapshot, now, existing) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const publishedAt = nowDate.toISOString();
  const currentWeekKey = weekKeyFor(nowDate);
  const existingAll = existing && existing.all && Array.isArray(existing.all.entries) ? existing.all : null;
  const existingWeek = existing && existing.week && Array.isArray(existing.week.entries) ? existing.week : null;

  let allEntries;
  let weekEntries;
  let allGeneratedAt;
  let weekGeneratedAt;
  if (snapshot) {
    allEntries = snapshot.boards.all;
    allGeneratedAt = snapshot.generatedAt;
    if (snapshot.weekKey === currentWeekKey) {
      weekEntries = snapshot.boards.week;
      weekGeneratedAt = snapshot.generatedAt;
    } else {
      weekEntries = [];
      weekGeneratedAt = snapshot.generatedAt;
    }
  } else {
    allEntries = existingAll ? normalizeEntries(existingAll.entries, 'all') : [];
    allGeneratedAt = existingAll && typeof existingAll.generatedAt === 'string' ? existingAll.generatedAt : publishedAt;
    if (existingWeek && existingWeek.weekKey === currentWeekKey) {
      weekEntries = normalizeEntries(existingWeek.entries, 'week');
      weekGeneratedAt = typeof existingWeek.generatedAt === 'string' ? existingWeek.generatedAt : publishedAt;
    } else {
      weekEntries = [];
      weekGeneratedAt = publishedAt;
    }
  }

  const allFile = {
    schema: SCHEMA, scope: 'all',
    generatedAt: allGeneratedAt, publishedAt,
    entries: allEntries
  };
  const weekFile = {
    schema: SCHEMA, scope: 'week', weekKey: currentWeekKey,
    generatedAt: weekGeneratedAt, publishedAt,
    entries: weekEntries
  };

  const allChanged = !existingAll || existingAll.scope !== 'all' || existingAll.schema !== SCHEMA ||
    JSON.stringify(existingAll.entries) !== JSON.stringify(allFile.entries);
  const weekChanged = !existingWeek || existingWeek.scope !== 'week' || existingWeek.schema !== SCHEMA ||
    existingWeek.weekKey !== currentWeekKey ||
    JSON.stringify(existingWeek.entries) !== JSON.stringify(weekFile.entries);
  return {allFile, weekFile, allChanged, weekChanged, weekKey: currentWeekKey};
}

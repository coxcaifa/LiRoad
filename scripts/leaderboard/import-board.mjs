#!/usr/bin/env node
// #1111 一次性初始化/手动修复用：把 GET /v1/leaderboard 的返回（或同形状 JSON 文件）
// 转成 GitHub Pages 要发布的 leaderboard/all.json + leaderboard/week.json。
// 用法：node import-board.mjs --from <board.json> --out-dir <仓库根目录> [--now <ISO时间>]
// 只读取本地文件，不访问网络/数据库。
import fs from 'node:fs';
import path from 'node:path';
import {buildPublished, normalizeSnapshot, pretty, ALL_PATH, WEEK_PATH} from './store.mjs';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--from') out.from = argv[++i];
    else if (argv[i] === '--out-dir') out.outDir = argv[++i];
    else if (argv[i] === '--now') out.now = argv[++i];
    else throw new Error('不认识的参数：' + argv[i]);
  }
  return out;
}

let args;
try { args = parseArgs(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exit(1); }
if (!args.from || !args.outDir) {
  console.error('用法：node import-board.mjs --from <board.json> --out-dir <仓库根目录> [--now <ISO时间>]');
  process.exit(1);
}
const now = args.now ? new Date(args.now) : new Date();
if (!Number.isFinite(now.getTime())) { console.error('--now 无效'); process.exit(1); }
let body;
try { body = JSON.parse(fs.readFileSync(args.from, 'utf8')); }
catch (error) { console.error('无法读取榜单 JSON：' + (error && error.message || error)); process.exit(1); }
let snapshot;
try {
  const boards = body && body.boards ? body.boards : body;
  snapshot = normalizeSnapshot({
    schema: 1,
    weekKey: body && body.weekKey,
    generatedAt: now.toISOString(),
    boards: {
      all: boards && boards.all && boards.all.entries ? boards.all.entries : boards && boards.all,
      week: boards && boards.week && boards.week.entries ? boards.week.entries : boards && boards.week
    }
  });
} catch (error) {
  console.error('榜单数据无效：' + (error && error.message || error));
  process.exit(1);
}
const outDir = path.resolve(args.outDir);
const existing = {
  all: fs.existsSync(path.join(outDir, ...ALL_PATH.split('/'))) ? JSON.parse(fs.readFileSync(path.join(outDir, ...ALL_PATH.split('/')), 'utf8')) : null,
  week: fs.existsSync(path.join(outDir, ...WEEK_PATH.split('/'))) ? JSON.parse(fs.readFileSync(path.join(outDir, ...WEEK_PATH.split('/')), 'utf8')) : null
};
const plan = buildPublished(snapshot, now, existing);
for (const [relative, file] of [[ALL_PATH, plan.allFile], [WEEK_PATH, plan.weekFile]]) {
  const target = path.join(outDir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, pretty(file), 'utf8');
  console.log('已写入 ' + relative + '：' + file.entries.length + ' 条' + (relative === WEEK_PATH ? '（周键 ' + file.weekKey + '）' : ''));
}

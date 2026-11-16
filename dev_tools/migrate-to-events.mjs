#!/usr/bin/env node
/**
 * 存量数据迁移：把 persons 的单位/行政职务/技术职称 与 relations 关系，迁成 events 事件。
 *
 * 用法：
 *   node dev_tools/migrate-to-events.mjs --db <path>            # 默认 dry-run，只统计不写库
 *   node dev_tools/migrate-to-events.mjs --db <path> --apply    # 在单个事务内写入
 *   node dev_tools/migrate-to-events.mjs --db <path> --apply --force  # 已有迁移数据时强制再写
 *   node dev_tools/migrate-to-events.mjs --db <path> --verify   # 只读校验迁移结果（导入新 schema 之后用）
 *
 * 安全防呆：对仓库自带的工作库 <repo>/db/data.db 执行 --apply 会被拒绝（只允许 dry-run），
 *   确实要对它写入必须再加 --i-know-this-is-the-repo-db。生产库请用副本。
 *
 * ⚠️ 执行顺序要求（重要）：
 *   本脚本必须在**导入新 schema 之前**运行。新 schema 会删除
 *   persons.current_org_id / admin_position / tech_title 三列与整个 relations 集合，
 *   一旦先导入新 schema，源数据就不可恢复地消失了。因此顺序固定为：
 *       ① 备份数据库 → ② 运行本脚本写入 events → ③ 再导入新 schema（删除旧列/旧集合）
 *   本脚本本身只**读**源表、只**写** events，绝不修改 persons/relations/organizations。
 *
 * 四条映射（summary 里的 [[p:id|名]] / [[o:id|名]] 是事件存人/存组织的 token 语法）：
 *
 *   1) persons.current_org_id <> ''  → type=任职
 *      summary  = 历史迁移：[[p:<pid>|<姓+名>]] 任 [[o:<oid>|<组织名>]]
 *      组织名 LEFT JOIN organizations 取；组织已被删时 label 用「已删除组织」，token 仍保留
 *      （即指向已删除组织的人依然生成任职事件，只降级 label）
 *
 *   2) persons.admin_position <> ''  → type=行政职务
 *      summary  = 历史迁移：[[p:<pid>|<姓+名>]] 行政职务：<值>
 *
 *   3) persons.tech_title <> ''      → type=技术职称
 *      summary  = 历史迁移：[[p:<pid>|<姓+名>]] 技术职称：<值>
 *
 *   4) relations 每一行              → type=关系
 *      summary  = 历史迁移：[[p:<a>|<甲名>]] 与 [[p:<b>|<乙名>]]：<relation_description>
 *      描述原样拼入，不做转义（PB 里存的就是纯文本）；查不到人时 label 用「已删除联系人」
 *
 * 统一规则：
 *   - happen_at = substr(<源记录>.created, 1, 10) || ' 00:00:00.000Z'（取创建日当天零点）
 *   - created / updated 直接复制源记录的 created / updated（保留真实时间线）
 *   - id 省略不写，走 events 表默认值 'r' + 14 位小写 hex（符合 PB 15 位 id 规则）
 *   - summary 由多段 || 拼接，SQLite 里 NULL || x = NULL 会让整条 summary 变 NULL，
 *     且 summary LIKE '%历史迁移%' 对 NULL 求值为 NULL —— 这样的行既写坏数据、幂等守卫又看不见。
 *     因此每个参与拼接的列都套 COALESCE(<col>, '')，包括 substr(created,...)。
 *     关系映射的 label 判断顺序是：先 COALESCE 名字 → 再 NULLIF 空串 → 最后才回落「已删除联系人」，
 *     这样「人存在但名字某列为 NULL」不会被误判成「人已删」。
 *
 * 幂等守卫：events 中已存在 summary LIKE '%历史迁移%' / type LIKE '%历史迁移%' 的行时直接中止，
 *           除非显式传 --force。这样误重跑 --apply 不会产生重复事件。
 *           注意：--apply 时守卫会在 BEGIN IMMEDIATE 之后**在事务内复查一次**，
 *           避免两个 operator 同时读到 0 条再各自写入（单写锁下复查结果即最终事实）。
 *
 * --verify（只读校验）：
 *   用于导入新 schema 之后复核迁移结果，只开只读连接、不接受 --apply。四项不变量：
 *     ① 打印按类型的「历史迁移」事件计数（供与迁移报告的条数比对）；
 *     ② 迁移事件中不含任何 [[p:/[[o: token 的条数必须为 0；
 *     ③ happen_at 不符合 'YYYY-MM-DD 00:00:00.000Z' 的条数必须为 0；
 *     ④ summary 为 NULL 的条数必须为 0。
 *   任一不满足即非零退出码。源字段（current_org_id 等）与 relations 已随 schema 导入删除，
 *   因此默认**不**与源列比对；若检测到旧列仍存在，只额外打印源侧条数作参考（提示，不改判定）。
 */

import { DatabaseSync } from 'node:sqlite';
import { existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = `用法：node dev_tools/migrate-to-events.mjs --db <path> [--apply] [--force]
                              [--verify]

  --db <path>   目标 PocketBase SQLite 数据库文件路径（必填）
  --apply       真正写入（默认 dry-run，只统计不写库）
  --force       已存在「历史迁移」事件时仍然继续（默认会被幂等守卫拦下）
  --verify      只读校验迁移结果（四项不变量；不能与 --apply 同时使用）
  --i-know-this-is-the-repo-db
                允许对仓库自带工作库 <repo>/db/data.db 执行 --apply（危险，正常情况请用副本）
  --help        显示本帮助`;

/** 迁移标记：用于幂等守卫与新事件识别，四条映射的 summary 都以它开头 */
const MARKER = '历史迁移';

/** 仓库根：本脚本位于 <repo>/dev_tools/ 下 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** 仓库自带工作库（禁止被 --apply 误写） */
const REPO_DB = resolve(REPO_ROOT, 'db', 'data.db');

/** 路径比较：Windows 文件系统大小写不敏感 */
function samePath(a, b) {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** 参数解析（不引入新依赖，手写最小实现） */
function parseArgs(argv) {
  const opts = { db: null, apply: false, force: false, verify: false, help: false, allowRepoDb: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--apply') {
      opts.apply = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--verify') {
      opts.verify = true;
    } else if (arg === '--i-know-this-is-the-repo-db') {
      opts.allowRepoDb = true;
    } else if (arg === '--db') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        fail(`--db 缺少路径参数\n\n${USAGE}`, 2);
      }
      opts.db = value;
    } else if (arg.startsWith('--db=')) {
      opts.db = arg.slice('--db='.length);
    } else {
      fail(`未知参数：${arg}\n\n${USAGE}`, 2);
    }
  }
  return opts;
}

function fail(message, code = 1) {
  console.error(`错误：${message}`);
  process.exit(code);
}

/** 取表的列名集合；表不存在返回 null */
function tableColumns(db, table) {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all();
  return rows.length === 0 ? null : new Set(rows.map((r) => r.name));
}

/**
 * 四条映射。每条都是一个 SELECT，列顺序固定为 (type, summary, happen_at, created, updated)，
 * 既能直接套进 INSERT INTO events (...) <select>，也能包成子查询做 dry-run 计数，
 * 从而保证「dry-run 报的条数」与「apply 真正写入的条数」来自完全相同的 SQL。
 */
const MAPPINGS = [
  {
    key: '任职',
    label: '任职',
    // 组织被删时 o.name 为 NULL → label 兜底；token 里的 oid 仍用 p.current_org_id 原值
    // 每个参与 || 的列都 COALESCE(...,'')，否则任一 NULL 会让整条 summary 变 NULL（守卫也看不见）
    select: `
      SELECT
        '任职',
        '历史迁移：[[p:' || COALESCE(p.id, '') || '|'
          || COALESCE(p.last_name, '') || COALESCE(p.first_name, '')
          || ']] 任 [[o:' || COALESCE(p.current_org_id, '') || '|' || COALESCE(o.name, '已删除组织') || ']]',
        COALESCE(substr(p.created, 1, 10), '') || ' 00:00:00.000Z',
        p.created,
        p.updated
      FROM persons p
      LEFT JOIN organizations o ON o.id = p.current_org_id
      WHERE p.current_org_id <> ''`,
  },
  {
    key: '行政职务',
    label: '行政职务',
    select: `
      SELECT
        '行政职务',
        '历史迁移：[[p:' || COALESCE(p.id, '') || '|'
          || COALESCE(p.last_name, '') || COALESCE(p.first_name, '')
          || ']] 行政职务：' || COALESCE(p.admin_position, ''),
        COALESCE(substr(p.created, 1, 10), '') || ' 00:00:00.000Z',
        p.created,
        p.updated
      FROM persons p
      WHERE p.admin_position <> ''`,
  },
  {
    key: '技术职称',
    label: '技术职称',
    select: `
      SELECT
        '技术职称',
        '历史迁移：[[p:' || COALESCE(p.id, '') || '|'
          || COALESCE(p.last_name, '') || COALESCE(p.first_name, '')
          || ']] 技术职称：' || COALESCE(p.tech_title, ''),
        COALESCE(substr(p.created, 1, 10), '') || ' 00:00:00.000Z',
        p.created,
        p.updated
      FROM persons p
      WHERE p.tech_title <> ''`,
  },
  {
    key: '关系',
    label: '关系',
    // label 判定顺序：先 COALESCE 名字 → 再把空串 NULLIF 掉 → 最后才回落「已删除联系人」。
    // 这样「人存在但 last_name/first_name 为 NULL」只会得到半个名字，不会被误标成「人已删」。
    // relation_description 原样拼接，不转义。
    select: `
      SELECT
        '关系',
        '历史迁移：[[p:' || COALESCE(r.person_a, '') || '|'
          || COALESCE(NULLIF(COALESCE(a.last_name, '') || COALESCE(a.first_name, ''), ''), '已删除联系人')
          || ']] 与 [[p:' || COALESCE(r.person_b, '') || '|'
          || COALESCE(NULLIF(COALESCE(b.last_name, '') || COALESCE(b.first_name, ''), ''), '已删除联系人')
          || ']]：' || COALESCE(r.relation_description, ''),
        COALESCE(substr(r.created, 1, 10), '') || ' 00:00:00.000Z',
        r.created,
        r.updated
      FROM relations r
      LEFT JOIN persons a ON a.id = r.person_a
      LEFT JOIN persons b ON b.id = r.person_b`,
  },
];

/**
 * --verify：只读校验迁移结果（四项不变量见文件头）。
 * 任一不满足 → 非零退出码；四项全过 → 正常返回，由调用方结束。
 */
function verifyMigration(db) {
  const where = `(summary LIKE '%${MARKER}%' OR type LIKE '%${MARKER}%')`;
  const countOf = (sql) => db.prepare(sql).get().c;

  const total = countOf(`SELECT COUNT(*) AS c FROM events WHERE ${where}`);
  console.log(`\n「${MARKER}」事件：${total} 条`);
  if (total === 0) {
    fail(
      `校验失败：events 中没有「${MARKER}」事件。\n` +
        '若尚未迁移，请先对「导入新 schema 之前」的库执行 --apply，再导入 schema。',
    );
  }

  // ① 按类型计数：供与迁移报告（任职/行政职务/技术职称/关系）逐类比对
  const byType = db
    .prepare(
      `SELECT type, COUNT(*) AS c FROM events WHERE ${where} GROUP BY type ORDER BY c DESC, type`,
    )
    .all();
  console.log('① 按类型计数（应与迁移报告一致）：');
  for (const row of byType) {
    const label = String(row.type || '(空类型)').padEnd(6, '　');
    console.log(`  ${label} ${String(row.c).padStart(4)} 条`);
  }

  // ② 迁移事件必须含参与方 token（四类映射都至少写一个 token）
  const noToken = countOf(
    `SELECT COUNT(*) AS c FROM events WHERE ${where}` +
      ` AND summary NOT LIKE '%[[p:%' AND summary NOT LIKE '%[[o:%'`,
  );
  // ③ happen_at 必须是「创建日 00:00:00.000Z」，NULL 也计入不符合
  const badHappenAt = countOf(
    `SELECT COUNT(*) AS c FROM events WHERE ${where}` +
      ` AND (happen_at IS NULL OR happen_at NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] 00:00:00.000Z')`,
  );
  // ④ summary 不得为 NULL。这里统计**全表**而非只统计迁移行：
  //   summary 是 events 的必填列，任何 NULL 都是坏行；而 summary 为 NULL 的迁移行
  //   本身无法用 LIKE '%历史迁移%' 定位（NULL LIKE 求值为 NULL），
  //   所以只能按全表口径检查，否则这条不变量形同虚设。
  const nullSummary = countOf(`SELECT COUNT(*) AS c FROM events WHERE summary IS NULL`);

  const invariants = [
    { name: '② 迁移事件不含任何 [[p:/[[o: token', count: noToken },
    { name: '③ happen_at 不是 YYYY-MM-DD 00:00:00.000Z', count: badHappenAt },
    { name: '④ summary 为 NULL（全表，summary 为必填列）', count: nullSummary },
  ];
  console.log('\n不变量（每条都必须为 0 条）：');
  let failed = 0;
  for (const item of invariants) {
    const ok = item.count === 0;
    if (!ok) failed++;
    console.log(`  ${ok ? '✅' : '❌'} ${item.name}：${item.count} 条`);
  }

  // 源字段（current_org_id 等）与 relations 已随 schema 导入删除，默认不与源数据比对；
  // 若检测到旧列/旧集合仍存在，只额外打印源侧条数作参考，不参与判定。
  const personCols = tableColumns(db, 'persons');
  const hasRelations = tableColumns(db, 'relations') !== null;
  const sourceCols = ['current_org_id', 'admin_position', 'tech_title'].filter(
    (c) => personCols && personCols.has(c),
  );
  if (sourceCols.length > 0 || hasRelations) {
    console.log('\n（检测到旧列/旧集合仍在：额外打印源侧条数，仅供参考，不参与校验）');
    if (sourceCols.includes('current_org_id')) {
      const n = countOf(`SELECT COUNT(*) AS c FROM persons WHERE current_org_id <> ''`);
      console.log(`  persons.current_org_id<>''：${n} 条（对应「任职」）`);
    }
    if (sourceCols.includes('admin_position')) {
      const n = countOf(`SELECT COUNT(*) AS c FROM persons WHERE admin_position <> ''`);
      console.log(`  persons.admin_position<>''：${n} 条（对应「行政职务」）`);
    }
    if (sourceCols.includes('tech_title')) {
      const n = countOf(`SELECT COUNT(*) AS c FROM persons WHERE tech_title <> ''`);
      console.log(`  persons.tech_title<>''：${n} 条（对应「技术职称」）`);
    }
    if (hasRelations) {
      const n = countOf('SELECT COUNT(*) AS c FROM relations');
      console.log(`  relations：${n} 条（对应「关系」）`);
    }
  } else {
    console.log(
      '\n源字段（current_org_id / admin_position / tech_title）与 relations 已随 schema 导入删除，跳过与源数据比对。',
    );
  }

  if (failed > 0) {
    fail(`校验失败：${failed} 项不变量未满足（见上方 ❌）`);
  }
  console.log('\n✅ 校验通过：四项不变量全部满足。');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  if (!opts.db) {
    fail(`缺少必填参数 --db\n\n${USAGE}`, 2);
  }
  if (opts.verify && opts.apply) {
    fail(`--verify 与 --apply 不能同时使用（verify 是只读校验）\n\n${USAGE}`, 2);
  }

  const dbPath = resolve(process.cwd(), opts.db);
  if (!existsSync(dbPath)) {
    fail(`数据库文件不存在：${dbPath}`, 2);
  }
  if (!statSync(dbPath).isFile()) {
    fail(`--db 指向的不是文件：${dbPath}`, 2);
  }

  // ---- 修复2：仓库工作库防呆。--apply 打向 <repo>/db/data.db 一律拒绝（dry-run 仍允许） ----
  if (opts.apply && !opts.allowRepoDb && samePath(dbPath, REPO_DB)) {
    fail(
      `拒绝写入仓库自带的工作库：${dbPath}\n` +
        '这是仓库的工作库，请先复制成副本，再对副本执行 --apply。\n' +
        '如果确实要对它写入，请显式加 --i-know-this-is-the-repo-db。',
      4,
    );
  }

  const mode = opts.verify
    ? 'verify（只读校验）'
    : opts.apply
      ? 'apply（单个事务内写入）'
      : 'dry-run（不写入）';
  console.log(`数据库：${dbPath}`);
  console.log(`模式　：${mode}`);

  // dry-run 用只读连接，从物理上杜绝误写
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: !opts.apply });
  } catch (err) {
    fail(`打开数据库失败：${err.message}`);
  }

  try {
    // 若 PocketBase 服务仍在运行并占着写锁，等 5 秒再失败，避免 immediately 报 database is locked
    db.exec('PRAGMA busy_timeout = 5000');

    // ---- 结构自检：先确认源表还在，避免在已导入新 schema 的库上白跑 ----
    const eventCols = tableColumns(db, 'events');
    if (!eventCols) {
      fail('目标库没有 events 表，请确认这是 PocketBase 数据库且已导入含 events 的 schema');
    }

    // ---- --verify：只读校验迁移结果，不需要源列/源表（schema 导入后旧列已删除） ----
    if (opts.verify) {
      verifyMigration(db);
      return;
    }

    const personCols = tableColumns(db, 'persons');
    if (!personCols) {
      fail('目标库没有 persons 表，请确认这是 PocketBase 数据库');
    }
    const missingPersonCols = ['current_org_id', 'admin_position', 'tech_title', 'last_name', 'first_name'].filter(
      (c) => !personCols.has(c),
    );
    if (missingPersonCols.length > 0) {
      fail(
        `persons 表缺少列：${missingPersonCols.join(', ')}。\n` +
          '这通常意味着新 schema 已经导入（旧列已删除），源数据已无法迁移。\n' +
          '请从备份恢复「导入新 schema 之前」的数据库，再重跑本脚本。',
      );
    }
    if (!tableColumns(db, 'relations')) {
      fail(
        '目标库没有 relations 表。\n' +
          '这通常意味着新 schema 已经导入（relations 集合已删除），源数据已无法迁移。\n' +
          '请从备份恢复「导入新 schema 之前」的数据库，再重跑本脚本。',
      );
    }
    if (!tableColumns(db, 'organizations')) {
      fail('目标库没有 organizations 表，无法解析组织名');
    }

    /** 统计「历史迁移」事件条数：summary 与 type 都查（防御性双查） */
    const countMigrationRows = () =>
      db
        .prepare(`SELECT COUNT(*) AS c FROM events WHERE summary LIKE ? OR type LIKE ?`)
        .get(`%${MARKER}%`, `%${MARKER}%`).c;

    /** 幂等守卫命中：退出码 3，不做任何修改 */
    const abortAlreadyMigrated = (existing) => {
      console.error(
        `\n中止：events 中已存在 ${existing} 条「${MARKER}」事件，疑似已经迁移过。\n` +
          '为避免重复写入，本次不做任何修改。\n' +
          '如确认要再次执行，请加 --force。',
      );
      process.exit(3);
    };

    // ---- 幂等守卫（快速失败）：已存在「历史迁移」事件时中止 ----
    const existing = countMigrationRows();
    if (existing > 0 && !opts.force) {
      abortAlreadyMigrated(existing);
    }
    if (existing > 0 && opts.force) {
      console.log(`⚠️ 已存在 ${existing} 条「${MARKER}」事件，因 --force 继续执行（可能产生重复）。`);
    }

    // ---- 源数据概况 ----
    const countOf = (sql) => db.prepare(sql).get().c;
    const srcPersons = countOf('SELECT COUNT(*) AS c FROM persons');
    const srcRelations = countOf('SELECT COUNT(*) AS c FROM relations');
    const srcOrgs = countOf('SELECT COUNT(*) AS c FROM organizations');
    const before = countOf('SELECT COUNT(*) AS c FROM events');
    console.log(`源数据：persons=${srcPersons}，relations=${srcRelations}，organizations=${srcOrgs}`);
    console.log(`现有事件：${before} 条`);

    // ---- 逐条统计将要写入的条数（用与 INSERT 完全相同的 SELECT） ----
    const planned = MAPPINGS.map((m) => ({
      ...m,
      count: countOf(`SELECT COUNT(*) AS c FROM (${m.select})`),
    }));
    const total = planned.reduce((sum, m) => sum + m.count, 0);

    if (total === 0) {
      console.log('\n没有需要迁移的数据（四条映射均为 0 条），未做任何修改。');
      return;
    }

    // ---- dry-run：只打印 ----
    if (!opts.apply) {
      console.log('\n将写入的事件：');
      for (const m of planned) {
        console.log(`  ${m.label.padEnd(6, '　')} ${String(m.count).padStart(4)} 条`);
      }
      console.log(`  ${'合计'.padEnd(6, '　')} ${String(total).padStart(4)} 条`);
      console.log(`\n写入后事件总数预计：${before} → ${before + total}`);
      console.log('\n（dry-run 结束，数据库未被修改；加 --apply 才会写入）');
      return;
    }

    // ---- apply：单个事务内写入，失败整体回滚 ----
    // 顺序说明：四条 INSERT 互不依赖，但都必须发生在「导入新 schema 删除旧列/旧集合」之前。
    console.log('\n开始写入（单事务）…');
    db.exec('BEGIN IMMEDIATE');
    const written = [];
    try {
      // 修复3：持写锁后再复查一次守卫，堵住「两个 operator 同时读到 0 条」的竞态
      const existingInTxn = countMigrationRows();
      if (existingInTxn > 0 && !opts.force) {
        db.exec('ROLLBACK');
        abortAlreadyMigrated(existingInTxn);
      }

      for (const m of planned) {
        const stmt = db.prepare(
          `INSERT INTO events (type, summary, happen_at, created, updated) ${m.select}`,
        );
        const res = stmt.run();
        written.push({ ...m, written: Number(res.changes) });
      }

      // 修复4：条数不一致必须在 COMMIT 之前发现，否则会留下半对半错的数据
      const writtenTotal = written.reduce((sum, m) => sum + m.written, 0);
      if (writtenTotal !== total) {
        db.exec('ROLLBACK');
        fail(`统计与实际写入不一致：预计 ${total} 条，实际 ${writtenTotal} 条，已回滚，请人工核查`);
      }

      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* 回滚失败时保留原始错误 */
      }
      fail(`写入失败，已回滚，数据库未变更：${err.message}`);
    }

    const after = countOf('SELECT COUNT(*) AS c FROM events');
    const writtenTotal = written.reduce((sum, m) => sum + m.written, 0);
    console.log('已写入的事件：');
    for (const m of written) {
      console.log(`  ${m.label.padEnd(6, '　')} ${String(m.written).padStart(4)} 条`);
    }
    console.log(`  ${'合计'.padEnd(6, '　')} ${String(writtenTotal).padStart(4)} 条`);
    console.log(`\n事件总数：${before} → ${after}（新增 ${after - before}）`);
    console.log(
      '\n迁移完成。下一步：备份本库后导入新 schema（删除 persons.current_org_id / admin_position / tech_title 与 relations 集合）。',
    );
  } finally {
    db.close();
  }
}

// 修复4：未捕获异常统一成一行「错误：<message>」，不打印原始堆栈
try {
  main();
} catch (err) {
  console.error(`错误：${err && err.message ? err.message : String(err)}`);
  process.exit(1);
}

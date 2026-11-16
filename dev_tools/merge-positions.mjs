#!/usr/bin/env node
/**
 * 存量数据合并（并列岗位模型）：把每人的「行政职务」「技术职称」事件并入其**最新一条「任职」事件**的
 * 多行纪要，并删除已并入的旧事件。
 *
 * 设计口径见 docs/superpowers/specs/2026-11-17-position-slots-design.md §7，
 * 行解析口径见 frontend/src/lib/position-slots.ts（本脚本自带一份等价移植，用于 --verify）。
 *
 * 用法：
 *   node dev_tools/merge-positions.mjs --db <path>                          # 默认 dry-run，只统计不写库
 *   node dev_tools/merge-positions.mjs --db <path> --apply                  # 单个事务内写入
 *   node dev_tools/merge-positions.mjs --db <path> --verify                 # 只读校验合并结果
 *   node dev_tools/merge-positions.mjs --db <path> --samples 3              # 调整样例个数
 *
 * 可核对的两步（推荐）：先让计划落盘，再拿它逐条校验，避免「校验脚本自己猜期望」：
 *   node dev_tools/merge-positions.mjs --db <path> --emit-expectations exp.json
 *   node dev_tools/merge-positions.mjs --db <path> --apply --emit-expectations exp.json
 *   node dev_tools/merge-positions.mjs --db <path> --verify --expect-file exp.json
 *
 * 安全防呆：对仓库自带的工作库 <repo>/db/data.db 执行 --apply 会被拒绝（dry-run 仍允许），
 *   确实要对它写入必须再加 --i-know-this-is-the-repo-db。生产库请先复制成副本再操作。
 *
 * ⚠️ 本脚本会**删除**存量的「行政职务」「技术职称」事件（合并进任职纪要后），不可逆。
 *   执行前必须做文件级备份；推荐先在副本上 dry-run → --apply → --verify 演练一遍。
 *
 * ── 裁定落地（编号沿用任务简报 task-5-brief.md 的 R12–R16）────────────────────
 *
 * R12 文本清洗（cleanTitle）：从源纪要中提取「职务文本」，按顺序
 *     ①移除所有 token（p/o 一并移除，移成空串而不是空格）；
 *     ②移除行首 `历史迁移：`；③移除行首 `行政职务：`/`技术职称：`；④移除行首 `担任` 或 `任`；⑤trim。
 *     每一步之间都再 trim 一次，否则「历史迁移：[[p:..]] 任 [[o:..]]」在删 token 后会留下
 *     `历史迁移：   任 ` 这样的中间态，第 ③ ④ 步的前缀匹配就会落空。
 *     注意 ④ 只删**行首**的 `担任`/`任`：`主任科员`、`曾任：…` 里的字不受影响（与渲染侧一致，
 *     渲染侧另外只移除行首之外的 `担任`，见 position-slots.ts）。
 *
 * R13 行装配（每人一组，行序即位次）：
 *     第 1 行 = 最新任职事件第 1 段的组织 token + 职务文本；若存在「与同一组织匹配」的行政职务事件，
 *               用它（最新那条）的职务文本**优先于**任职事件自身残留文本。
 *     第 2…行 = ①最新任职事件里**第 2 段及以后**的岗位（见下方「多段拆分」）
 *               ②其它组织的行政职务事件（happen_at 倒序）
 *               ③同一组织的其余行政职务事件（happen_at 倒序）
 *               ④技术职称（happen_at 倒序，不带组织 token）
 *     超过 3 行照样保留（渲染层截断，数据不丢）。
 *     每一行都写成 `[[p:<id>|<label>]] 担任 [[o:<id>|<名>]] <职务文本>`；没有组织时省略组织 token，
 *     职务文本为空时行尾无内容（即 `[[p:<id>|<label>]] 担任 [[o:<id>|<名>]]`）。
 *     `<label>` 的取法见 R17（真实姓名优先，绝不硬编码成「本人」）。
 *
 *     ★「与同一组织匹配」的实际判定（数据事实决定的实现细节，见报告 §裁定落地）：
 *       本库里 82 条「行政职务」与 10 条「技术职称」事件**都不带 [[o: token**（上一轮迁移只写了
 *       人员 token），因此无法用 token 直接比对组织。改用时间线推断：
 *         orgAt(事件 e) = 「该人在 e.happen_at 当天或之前最新的一条任职事件」的组织。
 *       这是源数据模型的忠实还原：persons.admin_position / tech_title 与 current_org_id 同在一条
 *       人员记录上，迁移时两者的 happen_at 都取自同一条记录的 created，因此「行政职务发生时的组织」
 *       就是当时 current_org_id 对应的那个组织。若 e 自带 o token 则以 token 为准。
 *       orgAt(e) === 第 1 行组织 → 匹配（并入第 1 行职务文本）；否则 → 其它组织的岗位，单独成行。
 *       本库实测：86 条匹配、1 条不匹配（李晓龙的最新任职已换成新公司，其旧行政职务属于上一个组织）。
 *       orgAt(e) 求不出来（该人此前没有任何任职事件）时视为「组织未知」，不并入第 1 行，单独成行。
 *
 *     ★ 多段拆分（R13 补充，仅作用于最新任职事件内部）：
 *       若最新任职纪要里出现**≥2 次该人自己的 p token，且切出的每段都含有 o token**，视为用户
 *       把多个岗位写在了一行里（存量唯一例：李晓龙「…任 德方纳米 总裁 … 任 比特原子 董事长」），
 *       按 p token 切成多段，第 1 段做第 1 行、其余段各自成行。否则整条纪要视为一段。
 *       不做这个拆分的话，第 2 个单位会被当成「行内多余 token」丢掉，职务文本还会粘成
 *       「总裁 任 董事长」——这是本脚本唯一超出简报字面的一处裁决，已写入报告。
 *
 * R14 改写与删除：只 UPDATE 每人**最新那条**任职事件的 summary（连 updated 一起更新为当前时间，
 *     与 PocketBase 自己更新记录的行为一致），并 DELETE 该人已并入的行政职务/技术职称事件；
 *     该人更早的其它任职事件一律不动。
 *     ★ 没有行政职务/技术职称事件可并的人**也要改写**（只写出单行）：上一轮迁移留下的
 *       `历史迁移：[[p:..]] 任 [[o:..]]` 在渲染侧只会移除「担任」，解析出的职务1会是
 *       「历史迁移： 任」这样的脏文本，名片 TITLE 也会输出它。规范化为模板形态
 *       之后，这些人就正好是「只有单位、没有职务」的那一类（符合简报的目标格式）。
 *     ★「改不改纪要」与「有没有事件要删」是两件事（C-1/I-1）：某个人的纪要组装出来已经等于现有
 *       summary 时，只是不写这一条纪要，**该删的旧类型事件照样删**；两者都没有时才是真正的
 *       空计划（打印为「已符合目标形态」跳过）。
 *
 * R15 幂等（M2 收紧）：**含 `\n` 且每一行都是目标模板**才算已合并，跳过该人（不改也不删，
 *     输出里逐条列出）。仅含 `\n`、但有一行不是模板的，是用户手工写的多行纪要（可能是正在编辑的
 *     岗位草稿），归为 `manualMultiline`：**不改写、不删除**，在输出里单列（人名 / id / 原因），
 *     `--verify` ① 对这类人名下的旧类型残留报「需人工处理」而不是 ❌——否则二次 apply 仍是空计划，
 *     校验却永久失败，无法自愈。
 *     --apply 时整个计划在 `BEGIN IMMEDIATE` 之后**在事务内重新生成**，所以「已合并」判断、
 *     待删事件集合都是持锁后的最终事实；UPDATE/DELETE 另带 `AND summary = <旧值>` 做防御性校验，
 *     命中 0 行即回滚（单写锁下正常不会发生，属于兜底）。
 *
 * R16 无法归属的人：有行政职务/技术职称事件但**没有任何任职事件**的人，不凭空造任职事件，
 *     跳过、不删其事件，并在输出里列出 id 与姓名，交人工处理。
 *
 * R17 人员 token 的 label（第一轮评审 C-1）：**不能**统一写成「本人」。
 *     真实可见面：`person-network-tab` → `buildColleagueGroups` → `person-peers.ts` 直接取
 *     `token.label` 渲染「关系→共事」里的人名，label 若恒为「本人」，则每个被迁移的人在其他人的
 *     共事列表里都显示成「本人」。因此三档回落：
 *       ① `persons.last_name + first_name`（`loadPersonNames`，人名表里查得到就用它）
 *       ② 源事件里该人 p token 的原 label（人名表查不到时，保住原纪要里的姓名）
 *       ③ 都拿不到时才用兜底常量 `本人`
 *     `--verify` 的模板正则因此不能假定 label 恒为「本人」，见 NORMALIZED_RE（`\|[^\]]*`）。
 *
 * ── 其它未处理情形（只报告，不改不删）──────────────────────────────────────
 *   - 任职事件里没有任何 p token：无归属，保留原样（本库 2 条，如「到 [[o:..]] 任副总经理」）。
 *   - 行政职务/技术职称事件里没有任何 p token：无归属，保留原样。
 *   - 行政职务/技术职称事件带多个 p token（多人共享）：归属不明，保留原样并列出。
 *   - **任职事件带多个 p token（多人共享）一律不改写**（I-3）：改写会把别人的 token 从原文里抹掉
 *     （例如「接受 [[p:B]] 领导」会变成「接受  领导」）。哪怕它正好是某人的最新任职，该人也整体
 *     跳过（纪要 + 旧类型事件都不动），并在输出里单列这些事件 id。
 *   - 清洗后职务文本为空且没有组织 token 的行政职务/技术职称事件：写不出有效行，保留原样并列出。
 *
 * ── --verify（只读校验，四项不变量）──────────────────────────────────────
 *   ① 残留的「行政职务」「技术职称」事件：必须**只**属于「没有任职事件」的人（即 R16 人群）。
 *      任何一条残留在「有任职事件」的人名下 → 失败。残留清单逐条打印（id/类型/纪要/人名）。
 *   ② 每条**被改写的**任职纪要（有 --expect-file 时以文件里的 id 为准；否则取每人最新那条）
 *      按 position-slots 的规则必须能解析出至少一个「单位或职务」。**不要求存在多行纪要**——
 *      全员单行（只有单位、没有职务）是合法结果（I-4）。多行纪要额外逐行检查：每个非空行都要能
 *      解析出单位或职务（生成器不产空行；这条比渲染侧严格，渲染只取前 3 行，见报告「已知边界」）。
 *      ★ round 2 / Imp-1：期望文件的 entries 为空（纯删除计划、幂等重跑写出的都是空集）时，
 *      不能拿空集判失败，改为检查「每人最新那条任职纪要」；只有在**没给期望文件**且库里一条
 *      含人员的任职纪要都没有时，才判 ② 失败。
 *   ③ 改写条数：有 --expect-file 时，逐条比对文件里的 `id + summary + 行数`，条数取文件条数，
 *      **不再靠「像不像模板」推断**（I-5）；--expect-rewritten 与文件条数对账。
 *      没有 --expect-file 时退化为结构推断（每人最新任职都必须是目标形态、每人至多一条含换行的
 *      任职纪要），此时 --expect-rewritten 只作参考比对并打印提示。
 *   ④ 人员 token 的 label 不得回退成占位「本人」（round 2 / C-1 的回归守卫）：见 §R17。
 *      人名表里查得到该人时，label 与姓名不一致且恰好是「本人」→ 失败；其它不一致 → 告警但通过；
 *      人名表查不到该人（档②/③ 的正常场景）→ 不比对。
 *      检查范围 = 「每人最新那条任职纪要」∪「期望文件里的条目」（round 3 / Important-1）：
 *      apply 会把已含换行的最新行按 R15 跳过，round-0 半修态里的多行行不会进期望文件，
 *      只用期望文件作范围会让推荐流程 --apply --emit-expectations → --verify --expect-file 假绿。
 *      ★ M2：① 的失败判定排除「手工多行纪要」的人——他们的最新纪要含换行但不是逐行模板，脚本
 *      按设计不改不删，残留事件只能交人工，不能算作校验失败（否则永久 ❌ 且无法自愈）。
 *   任一不满足即非零退出码。
 *
 * ── 期望文件的写出（round 2/3）─────────────────────────────────────────────
 *   dry-run 与 --apply 都走「先写 `<file>.tmp`，再原子 rename 到目标文件」：
 *     - dry-run：rename 失败会清理 tmp 并抛错（此时数据库没有任何变更）；
 *     - --apply：`.tmp` 在 **COMMIT 之前**写出，写失败则事务整体回滚、tmp 一并清理；
 *       COMMIT 成功后才 rename。若改名在提交后意外失败，会明确打印
 *       「数据已提交，但期望文件未写出」+ 保留的 tmp 路径，并以非零退出码结束，且**不再**打印
 *       指向该不可用文件的复核指引。
 */

import { DatabaseSync } from 'node:sqlite';
import {
  existsSync,
  statSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = `用法：node dev_tools/merge-positions.mjs --db <path> [--apply] [--samples <n>]
                              [--emit-expectations <file>]
                              [--verify [--expect-file <file>] [--expect-rewritten <n>]]

  --db <path>          目标 PocketBase SQLite 数据库文件路径（必填）
  --apply              真正写入（默认 dry-run，只统计不写库）
  --verify             只读校验合并结果（不能与 --apply 同时使用）
  --emit-expectations <file>
                       dry-run / --apply 时把每条被改写事件的 id、期望 summary、期望行数写成 JSON
  --expect-file <file> 与 --verify 搭配：逐条比对期望文件（id + summary + 行数）
  --expect-rewritten <n>
                       与 --verify 搭配：被改写的任职纪要条数必须等于 n（有 --expect-file 时
                       即与文件条数对账）
  --samples <n>        前后对比样例的个数（默认 5）
  --i-know-this-is-the-repo-db
                       允许对仓库自带工作库 <repo>/db/data.db 执行 --apply（危险，请用副本）
  --help               显示本帮助`;

/** 三种人事事件类型 */
const EMPLOYMENT = '任职';
const ADMIN_POSITION = '行政职务';
const TECH_TITLE = '技术职称';

/**
 * 人员 token 的兜底 label（R17 第三档）。
 * 只有人名表查不到、源事件里也没有可用 label 时才会用到，绝不是默认值。
 */
const DEFAULT_PERSON_LABEL = '本人';

/** 合并标记：最新任职纪要含换行才有可能是「已合并」（还须逐行匹配模板，见 isFullyTemplatedSummary） */
const MERGE_MARK = '\n';

/** 渲染侧最多取前三个非空行（这里只用于 --verify 的解析移植） */
const SLOT_COUNT = 3;

/** 渲染侧从职务文本里移除的整词（只移除「担任」，绝不删单个「任」字） */
const TITLE_VERB = '担任';

/** 仓库根：本脚本位于 <repo>/dev_tools/ 下 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** 仓库自带工作库（禁止被 --apply 误写） */
const REPO_DB = resolve(REPO_ROOT, 'db', 'data.db');

/** 路径比较：Windows 文件系统大小写不敏感 */
function samePath(a, b) {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * 解析成真实路径（解开 junction / symlink / Windows 8.3 短名）。
 * 路径可能存在也可能不存在：解析失败就退回原路径，不让防呆因为解析异常而误判。
 */
function canonicalPath(path) {
  try {
    return realpathSync.native ? realpathSync.native(path) : realpathSync(path);
  } catch {
    return path;
  }
}

/** 参数解析（不引入新依赖，手写最小实现） */
function parseArgs(argv) {
  const opts = {
    db: null,
    apply: false,
    verify: false,
    help: false,
    allowRepoDb: false,
    expectRewritten: null,
    expectFile: null,
    emitExpectations: null,
    samples: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--apply') {
      opts.apply = true;
    } else if (arg === '--verify') {
      opts.verify = true;
    } else if (arg === '--i-know-this-is-the-repo-db') {
      opts.allowRepoDb = true;
    } else if (arg === '--db') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) fail(`--db 缺少路径参数\n\n${USAGE}`, 2);
      opts.db = value;
    } else if (arg.startsWith('--db=')) {
      opts.db = arg.slice('--db='.length);
    } else if (arg === '--expect-rewritten') {
      const value = argv[++i];
      if (!value || !/^\d+$/.test(value)) fail(`--expect-rewritten 需要一个非负整数\n\n${USAGE}`, 2);
      opts.expectRewritten = Number(value);
    } else if (arg === '--expect-file') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) fail(`--expect-file 缺少路径参数\n\n${USAGE}`, 2);
      opts.expectFile = value;
    } else if (arg === '--emit-expectations') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) fail(`--emit-expectations 缺少路径参数\n\n${USAGE}`, 2);
      opts.emitExpectations = value;
    } else if (arg === '--samples') {
      const value = argv[++i];
      if (!value || !/^\d+$/.test(value)) fail(`--samples 需要一个非负整数\n\n${USAGE}`, 2);
      opts.samples = Number(value);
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

/** 当前 UTC 时间，PocketBase 的存储格式：YYYY-MM-DD HH:MM:SS.mmmZ */
function nowPbString() {
  return new Date().toISOString().replace('T', ' ');
}

// ─────────────────────────── token 与文本（R12） ───────────────────────────

/** token 正则：[[p|o:<15 位 id>|<显示名>]]，与 frontend/src/lib/event-tokens.ts 一致 */
function scanTokens(summary) {
  const re = /\[\[(p|o):([a-z0-9]{15})\|([^\]]*)\]\]/g;
  const parts = [];
  let m;
  while ((m = re.exec(summary)) !== null) {
    parts.push({ kind: m[1], id: m[2], label: m[3], index: m.index, length: m[0].length });
  }
  return parts;
}

/** 纪要里全部人物 id（去重保序），与 position-slots.ts 的 personIdsOf 口径一致 */
function personIdsOf(summary) {
  const seen = new Set();
  const ids = [];
  for (const tok of scanTokens(summary)) {
    if (tok.kind !== 'p' || seen.has(tok.id)) continue;
    seen.add(tok.id);
    ids.push(tok.id);
  }
  return ids;
}

/** 纪要里第一个组织 token；没有则 null */
function firstOrgOf(summary) {
  for (const tok of scanTokens(summary)) {
    if (tok.kind === 'o') return { id: tok.id, label: tok.label };
  }
  return null;
}

/**
 * R12：把一段纪要清洗成「职务文本」。
 *   ①移除所有 token；②移除行首 `历史迁移：`；③移除行首 `行政职务：`/`技术职称：`；
 *   ④移除行首 `担任` 或 `任`；⑤trim。
 * 每步之间都 trim，避免中间出现多余空白导致前缀匹配落空。
 */
function cleanTitle(text) {
  // ① 移除所有 token（移成空串，不补空格：`[[p:X]]任` 要变成 `任` 才能被第 ④ 步吃掉）
  let s = text.replace(/\[\[(p|o):[a-z0-9]{15}\|[^\]]*\]\]/g, '');
  s = s.trim();
  // ② 上一轮迁移的标记
  const LEGACY = '历史迁移：';
  if (s.startsWith(LEGACY)) {
    s = s.slice(LEGACY.length).trim();
  }
  // ③ 旧类型的标签
  for (const label of [`${ADMIN_POSITION}：`, `${TECH_TITLE}：`]) {
    if (s.startsWith(label)) {
      s = s.slice(label.length).trim();
      break;
    }
  }
  // ④ 行首动词：先试两字的「担任」，再试单字「任」（顺序不能反）
  if (s.startsWith(TITLE_VERB)) {
    s = s.slice(TITLE_VERB.length).trim();
  } else if (s.startsWith('任')) {
    s = s.slice(1).trim();
  }
  // ⑤
  return s.trim();
}

/**
 * R13 补充：把最新任职纪要按「该人自己的 p token」切成多段。
 * 仅当出现 ≥2 次自己的 p token、且切出的每一段都含 o token 时才切；否则整条视为一段。
 */
function splitSegments(summary, personId) {
  const re = new RegExp(`\\[\\[p:${personId}\\|`, 'g');
  const starts = [];
  let m;
  while ((m = re.exec(summary)) !== null) starts.push(m.index);
  if (starts.length < 2) return [summary];

  const segments = [summary.slice(0, starts[1] ?? summary.length)]; // 第一段含 token 之前的任何前缀文本
  for (let i = 1; i < starts.length; i++) {
    segments.push(summary.slice(starts[i], starts[i + 1] ?? summary.length));
  }
  // 每段都必须有自己的组织 token，否则不拆（避免把一行职务文本切成半句）
  if (!segments.every((seg) => scanTokens(seg).some((t) => t.kind === 'o'))) return [summary];
  return segments;
}

// ─────────────────────────── 行装配（R13） ───────────────────────────

/** 拼一行：`[[p:P|<label>]] 担任 [组织 token] [职务文本]`（label 见 R17） */
function formatLine(personId, label, org, title) {
  let line = `[[p:${personId}|${label}]] 担任`;
  if (org) line += ` [[o:${org.id}|${org.label}]]`;
  if (title) line += ` ${title}`;
  return line;
}

/**
 * R17：人员 token 的 label，三档回落。
 *   ① persons.last_name + first_name（人名表查得到就用真实姓名）
 *   ② 源事件里该人 p token 的原 label（人名表查不到时保住原纪要里的姓名）
 *   ③ 兜底常量 DEFAULT_PERSON_LABEL（「本人」）
 * events 传该人的全部事件（任职在前），按给定顺序找第一个可用的原 label。
 */
function resolvePersonLabel(personId, events, names) {
  const name = (names.get(personId) ?? '').trim();
  if (name) return name;
  for (const event of events) {
    for (const tok of scanTokens(event.summary)) {
      if (tok.kind !== 'p' || tok.id !== personId) continue;
      const label = (tok.label ?? '').trim();
      if (label) return label;
    }
  }
  return DEFAULT_PERSON_LABEL;
}

/**
 * 该人「事件发生时所属的组织」：在任职事件里找 happen_at 不晚于 at 的最新一条，取它的第一个 o token。
 * zr 已按 happen_at 倒序。找不到返回 null。
 */
function orgAt(zr, at) {
  for (const event of zr) {
    if ((event.happen_at ?? '') <= at) return firstOrgOf(event.summary);
  }
  return null;
}

/** 生成一个人的合并结果：{ lines, deleted, kept }。label 由调用方按 R17 解好传入。 */
function assemblePerson(entry) {
  const { personId, label, zr, mergeable } = entry;
  const newest = zr[0];
  const segments = splitSegments(newest.summary, personId);

  const segmentInfos = segments.map((segment) => {
    const org = firstOrgOf(segment);
    return { org, title: cleanTitle(segment) };
  });
  const primary = segmentInfos[0];

  // 每条可并入事件 → 它代表的组织 + 职务文本
  const candidates = mergeable.map((event) => {
    const ownOrg = firstOrgOf(event.summary);
    const org = ownOrg ?? orgAt(zr, event.happen_at ?? '');
    return { event, org, title: cleanTitle(event.summary) };
  });

  const sameOrg = [];
  const otherOrg = [];
  for (const cand of candidates) {
    const matched = primary.org && cand.org && cand.org.id === primary.org.id;
    (matched ? sameOrg : otherOrg).push(cand);
  }
  // candidates 已按 happen_at 倒序（来自全局排序），两类各自保持倒序
  const sameOrgAdmin = sameOrg.filter((c) => c.event.type === ADMIN_POSITION);
  const sameOrgTech = sameOrg.filter((c) => c.event.type === TECH_TITLE);
  const otherOrgAdmin = otherOrg.filter((c) => c.event.type === ADMIN_POSITION);
  const otherOrgTech = otherOrg.filter((c) => c.event.type === TECH_TITLE);

  // 第 1 行职务文本：匹配的行政职务优先，其次才是任职纪要自身的残留文本（R13）。
  // I-2：匹配事件清洗后标题为空时**不能**用它覆盖掉任职纪要自己的职务文本，回落 primary.title。
  const firstSource = sameOrgAdmin.length > 0 ? sameOrgAdmin[0] : null;
  const firstTitle = (firstSource && firstSource.title ? firstSource.title : '') || primary.title;
  const lines = [];
  const used = [];
  const kept = [];

  // 拼一行；source 为该行对应的可删除事件（null 表示该行来自任职纪要自身，没有事件要删）。
  // 既没有组织也没有职务文本时不产出该行：对应事件保留原样（不删），交给人工。
  const pushLine = (org, title, source) => {
    if (!org && !title) {
      if (source) kept.push(source);
      return false;
    }
    lines.push(formatLine(personId, label, org, title));
    if (source) used.push(source);
    return true;
  };

  pushLine(primary.org, firstTitle, firstSource);

  // 第 2 行起：①最新任职事件里第 2 段及以后的岗位（R13 补充的多段拆分）
  for (const seg of segmentInfos.slice(1)) pushLine(seg.org, seg.title, null);

  // ②其它组织的行政职务
  for (const cand of otherOrgAdmin) pushLine(cand.org, cand.title, cand);
  // ③同一组织下其余的行政职务（第 1 行已用掉最新一条）
  for (const cand of sameOrgAdmin.slice(1)) pushLine(cand.org, cand.title, cand);
  // ④技术职称：不带组织 token（职称是人的属性，不挂在某个组织位上）
  for (const cand of [...sameOrgTech, ...otherOrgTech]) pushLine(null, cand.title, cand);

  const deleted = used.filter((c) => c && c.event);
  // 去重（同一事件只删一次）
  const seen = new Set();
  const deletedEvents = [];
  for (const cand of deleted) {
    if (seen.has(cand.event.id)) continue;
    seen.add(cand.event.id);
    deletedEvents.push(cand.event);
  }

  return { lines, deletedEvents, kept: kept.map((c) => c.event) };
}

// ─────────────────────────── 计划生成（R14/R15/R16） ───────────────────────────

function loadPersonNames(db) {
  const names = new Map();
  const cols = tableColumns(db, 'persons');
  if (!cols) return names;
  if (!cols.has('last_name') && !cols.has('first_name')) return names;
  const rows = db.prepare('SELECT id, last_name, first_name FROM persons').all();
  for (const row of rows) {
    names.set(row.id, `${row.last_name ?? ''}${row.first_name ?? ''}`);
  }
  return names;
}

/** 读出三类事件，按 happen_at 倒序（并列时用 created、id 兜底，保证顺序确定） */
function loadEvents(db) {
  return db
    .prepare(
      `SELECT id, type, happen_at, created, summary FROM events
        WHERE type IN (?, ?, ?)
        ORDER BY happen_at DESC, created DESC, id DESC`,
    )
    .all(EMPLOYMENT, ADMIN_POSITION, TECH_TITLE);
}

/** 按人分组；同时挑出「没有 p token」「有多个 p token」的事件 */
function groupByPerson(rows) {
  const byPerson = new Map();
  const noPerson = [];
  const shared = [];
  for (const row of rows) {
    const pids = personIdsOf(row.summary);
    if (pids.length === 0) {
      noPerson.push(row);
      continue;
    }
    if (pids.length > 1) shared.push({ row, pids });
    for (const pid of pids) {
      const bucket = byPerson.get(pid) ?? { zr: [], zw: [], zc: [] };
      const target = row.type === EMPLOYMENT ? bucket.zr : row.type === ADMIN_POSITION ? bucket.zw : bucket.zc;
      target.push(row);
      byPerson.set(pid, bucket);
    }
  }
  return { byPerson, noPerson, shared };
}

/**
 * 生成合并计划。--apply 时该函数在 BEGIN IMMEDIATE 之后调用一次，因此计划本身就是持锁后的事实
 * （R15 的「事务内重新检查」即由此实现）。
 */
function buildPlan(db) {
  const rows = loadEvents(db);
  const { byPerson, noPerson, shared } = groupByPerson(rows);
  const names = loadPersonNames(db);

  const counts = {
    employment: rows.filter((r) => r.type === EMPLOYMENT).length,
    admin: rows.filter((r) => r.type === ADMIN_POSITION).length,
    tech: rows.filter((r) => r.type === TECH_TITLE).length,
  };

  const sharedIds = new Set(shared.map((s) => s.row.id));
  const sharedEmployment = shared.filter((s) => s.row.type === EMPLOYMENT);

  /** 候选改写人：有任职事件、尚未合并 */
  const drafts = [];
  const unattributed = [];
  const alreadyMerged = [];
  const manualMultiline = [];
  const alreadyNormalized = [];
  const noLine = [];
  const sharedNewest = [];

  for (const [pid, bucket] of byPerson) {
    if (bucket.zr.length === 0) {
      if (bucket.zw.length > 0 || bucket.zc.length > 0) {
        unattributed.push({ personId: pid, name: names.get(pid) ?? '', events: [...bucket.zw, ...bucket.zc] });
      }
      continue;
    }
    const newest = bucket.zr[0];
    // M2：含换行**且每一行都是目标模板**才是「已合并」；含换行但有一行不是模板 = 用户手工写的
    // 多行纪要，既不改写也不删除（否则会把用户正在编辑的草稿冲掉），在输出里单列交人工。
    if (newest.summary.includes(MERGE_MARK)) {
      if (isFullyTemplatedSummary(newest.summary)) {
        alreadyMerged.push({ personId: pid, name: names.get(pid) ?? '', event: newest });
      } else {
        const off = firstNonTemplateLine(newest.summary);
        manualMultiline.push({
          personId: pid,
          name: names.get(pid) ?? '',
          event: newest,
          reason: `第 ${off.lineNo} 行不是目标模板：${JSON.stringify(off.line)}`,
        });
      }
      continue;
    }
    // I-3：多人共享（多个 p token）的任职事件一律不改写——cleanTitle 会把别人的 token 从原文
    // 里抹掉（「接受 [[p:B]] 领导」→「接受  领导」）。它是某人的最新任职时，该人整体跳过。
    if (personIdsOf(newest.summary).length > 1) {
      sharedNewest.push({ personId: pid, name: names.get(pid) ?? '', event: newest });
      continue;
    }
    // 可并入的事件：只接受「恰好归属一个人」的事件（多人共享的归属不明，保留原样）
    const mergeable = [...bucket.zw, ...bucket.zc].filter(
      (row) => !sharedIds.has(row.id) && personIdsOf(row.summary).length === 1,
    );
    // 没有可并入事件的人也要改写：把上一轮的 `历史迁移：[[p:..]] 任 [[o:..]]` 规范化成模板形态，
    // 否则渲染侧解析出的职务1会是「历史迁移： 任」这样的脏文本（渲染口径只移除「担任」）。
    drafts.push({
      personId: pid,
      name: names.get(pid) ?? '',
      // R17：label 三档回落，任职事件排在最前（同一个人名表查不到时优先用最近的原 name）
      label: resolvePersonLabel(pid, [...bucket.zr, ...bucket.zw, ...bucket.zc], names),
      zr: bucket.zr,
      mergeable,
    });
  }

  // 冲突：同一条最新任职事件被多个人认领 → 无法写出一份同时满足两人的 summary
  const owners = new Map();
  for (const draft of drafts) {
    const list = owners.get(draft.zr[0].id) ?? [];
    list.push(draft);
    owners.set(draft.zr[0].id, list);
  }
  const conflicts = [];
  const entries = [];
  for (const [eventId, list] of owners) {
    if (list.length > 1) {
      for (const draft of list) {
        conflicts.push({
          personId: draft.personId,
          name: draft.name,
          eventId,
          others: list.filter((d) => d.personId !== draft.personId).map((d) => d.personId),
        });
      }
      continue;
    }
    const draft = list[0];
    const assembled = assemblePerson(draft);
    if (assembled.lines.length === 0) {
      noLine.push({ personId: draft.personId, name: draft.name, event: draft.zr[0] });
      continue;
    }
    const after = assembled.lines.join(MERGE_MARK);
    // I-1：把「纪要要不要改写」与「有没有旧事件要删」解耦。
    // 纪要已等于目标形态时仍要执行该删的删除，否则旧事件永远清不掉、重跑也无法自愈。
    const needsRewrite = after !== draft.zr[0].summary;
    if (!needsRewrite && assembled.deletedEvents.length === 0) {
      alreadyNormalized.push({ personId: draft.personId, name: draft.name, event: draft.zr[0] });
      continue;
    }
    entries.push({
      personId: draft.personId,
      name: draft.name,
      label: draft.label,
      newest: draft.zr[0],
      before: draft.zr[0].summary,
      after,
      lines: assembled.lines,
      needsRewrite,
      deleted: assembled.deletedEvents,
      kept: assembled.kept,
    });
  }

  // 输出顺序：人名 → id，便于人工核对（样本挑选另有逻辑）
  entries.sort((a, b) => (a.name || a.personId).localeCompare(b.name || b.personId, 'zh-Hans-CN'));

  const deleteIds = new Set();
  for (const entry of entries) for (const event of entry.deleted) deleteIds.add(event.id);
  const rewriteEntries = entries.filter((e) => e.needsRewrite);
  const deleteOnlyEntries = entries.filter((e) => !e.needsRewrite);
  const lineTotal = rewriteEntries.reduce((sum, e) => sum + e.lines.length, 0);

  return {
    counts,
    entries,
    rewriteEntries,
    deleteOnlyEntries,
    rewriteCount: rewriteEntries.length,
    lineTotal,
    extras: rewriteEntries.filter((e) => e.lines.length > 1),
    deleteCount: deleteIds.size,
    unattributed,
    alreadyMerged,
    manualMultiline,
    alreadyNormalized,
    noLine,
    conflicts,
    sharedNewest,
    noPerson,
    shared,
    sharedEmployment,
    kept: entries.filter((e) => e.kept.length > 0),
  };
}

// ─────────────────────────── 打印 ───────────────────────────

const TYPE_WIDTH = 6;

function pad(label) {
  return label.padEnd(TYPE_WIDTH, '　');
}

/** 挑出有代表性的样例：覆盖「匹配行政职务并入第 1 行」「技术职称」「多段岗位」「其它组织职务」「只有单位」 */
function pickSamples(entries, count) {
  if (count <= 0) return [];
  const picked = [];
  const taken = new Set();
  const take = (predicate) => {
    for (const entry of entries) {
      if (taken.has(entry.personId)) continue;
      if (!predicate(entry)) continue;
      taken.add(entry.personId);
      picked.push(entry);
      return true;
    }
    return false;
  };
  const isMultiLine = (e) => e.lines.length > 1;
  const lineHasOrgOnly = (e) => e.lines.some((l) => /\]\] 担任 \[\[o:[^\]]*\]\]$/.test(l));
  const lineHasTech = (e) => e.deleted.some((d) => d.type === TECH_TITLE);

  // 顺序即代表性：含技术职称的多行 → 只有单位没有职务 → 其它多行 → 单行
  if (count > 0) take((e) => lineHasTech(e) && isMultiLine(e));
  if (picked.length < count) take((e) => lineHasTech(e));
  if (picked.length < count) take((e) => lineHasOrgOnly(e) && isMultiLine(e));
  if (picked.length < count) take((e) => lineHasOrgOnly(e));
  if (picked.length < count) take(isMultiLine);
  while (picked.length < count && take(() => true)) {
    /* 用剩余的人补足个数 */
  }
  while (picked.length > count) picked.pop();
  return picked;
}

function printEntriesSamples(entries, count) {
  const samples = pickSamples(entries, count);
  if (samples.length === 0) return;
  console.log(`\n前后对比样例（${samples.length} 个真实的人）：`);
  samples.forEach((entry, i) => {
    console.log(`\n── 样例 ${i + 1}/${samples.length}：${entry.name || '(无姓名)'}  ${entry.personId}`);
    console.log(`   最新任职事件：${entry.newest.id}（${entry.newest.happen_at}）`);
    console.log(`   前：${entry.before}`);
    console.log(`   后（${entry.lines.length} 行）：`);
    for (const line of entry.lines) console.log(`     ${line}`);
    if (entry.deleted.length > 0) {
      const byType = { [ADMIN_POSITION]: 0, [TECH_TITLE]: 0 };
      for (const event of entry.deleted) byType[event.type] = (byType[event.type] ?? 0) + 1;
      console.log(
        `   删除 ${entry.deleted.length} 条：` +
          [
            byType[ADMIN_POSITION] ? `行政职务 ${byType[ADMIN_POSITION]} 条` : '',
            byType[TECH_TITLE] ? `技术职称 ${byType[TECH_TITLE]} 条` : '',
          ]
            .filter(Boolean)
            .join(' + ') +
          `（${entry.deleted.map((e) => e.id).join(', ')}）`,
      );
    }
  });
}

/** 打印跳过/未处理人群（R16 等），并返回需要人工处理的条数 */
function printUnhandled(plan) {
  let manual = 0;

  if (plan.unattributed.length > 0) {
    console.log(`\n⚠️ R16 无法归属（有行政职务/技术职称事件，但没有任何任职事件）${plan.unattributed.length} 人：`);
    console.log('   不为他们凭空造任职事件，其事件保留原样，需人工处理。');
    for (const item of plan.unattributed) {
      const detail = item.events
        .map((e) => `${e.id}(${e.type}：${cleanTitle(e.summary) || '—'})`)
        .join('，');
      console.log(`   - ${item.personId}  ${item.name || '(无姓名)'}  → ${detail}`);
    }
    manual += plan.unattributed.length;
  }

  if (plan.conflicts.length > 0) {
    console.log(`\n⚠️ 冲突（同一条最新任职事件被多人认领）${plan.conflicts.length} 人，已跳过：`);
    for (const item of plan.conflicts) {
      console.log(
        `   - ${item.personId}  ${item.name || '(无姓名)'}  事件 ${item.eventId}（与他人共享：${item.others.join(', ')}）`,
      );
    }
    manual += plan.conflicts.length;
  }

  if (plan.shared.length > 0) {
    console.log(`\n⚠️ 多人共享的事件 ${plan.shared.length} 条（归属不明，未并入也未删除）：`);
    for (const item of plan.shared) {
      console.log(
        `   - ${item.row.id}（${item.row.type}）涉及 ${item.pids.length} 人：${item.pids.join(', ')}` +
          (item.row.type === EMPLOYMENT ? '  ← 任职事件一律不改写（I-3）' : ''),
      );
    }
    manual += plan.shared.length;
  }

  if (plan.sharedNewest.length > 0) {
    console.log(
      `\n⚠️ 最新任职事件带多个人员 token（I-3：不改写，避免抹掉他人的 token）${plan.sharedNewest.length} 人，已跳过：`,
    );
    for (const item of plan.sharedNewest) {
      console.log(
        `   - ${item.personId}  ${item.name || '(无姓名)'}  事件 ${item.event.id}：${item.event.summary}`,
      );
    }
    manual += plan.sharedNewest.length;
  }

  const noPersonByType = new Map();
  for (const row of plan.noPerson) {
    const list = noPersonByType.get(row.type) ?? [];
    list.push(row);
    noPersonByType.set(row.type, list);
  }
  if (noPersonByType.size > 0) {
    console.log('\n⚠️ 没有任何人员 token 的事件（无归属，保留原样）：');
    for (const [type, list] of noPersonByType) {
      console.log(`   ${pad(type)} ${list.length} 条`);
      for (const row of list) console.log(`   - ${row.id}（${row.happen_at}）${row.summary}`);
    }
    manual += plan.noPerson.length;
  }

  if (plan.kept.length > 0) {
    console.log(`\n⚠️ 清洗后既无组织也无职务文本、无法成行的事件（未并入也未删除）${plan.kept.length} 人：`);
    for (const entry of plan.kept) {
      console.log(`   - ${entry.personId}  ${entry.name || '(无姓名)'} → ${entry.kept.map((e) => e.id).join(', ')}`);
    }
    manual += plan.kept.length;
  }

  if (plan.noLine.length > 0) {
    console.log(`\n⚠️ 组装不出任何有效行的任职事件（未改写）${plan.noLine.length} 人：`);
    for (const item of plan.noLine) {
      console.log(`   - ${item.personId}  ${item.name || '(无姓名)'}  事件 ${item.event.id}：${item.event.summary}`);
    }
    manual += plan.noLine.length;
  }

  if (plan.manualMultiline.length > 0) {
    console.log(
      `\n⚠️ 手工多行纪要（最新任职纪要含换行，但不是每一行都符合目标模板）${plan.manualMultiline.length} 人：\n` +
        '   不改写、不删除其任何事件，需人工处理（把每一行改成 `[[p:…]] 担任 [[o:…]] 职务` 或合并成一行）。',
    );
    for (const item of plan.manualMultiline) {
      console.log(`   - ${item.personId}  ${item.name || '(无姓名)'}  事件 ${item.event.id}`);
      console.log(`     ${item.reason}`);
    }
    manual += plan.manualMultiline.length;
  }

  if (plan.alreadyMerged.length > 0) {
    console.log(
      `\n↷ 已合并跳过（最新任职纪要含换行且每一行都是目标模板，R15）${plan.alreadyMerged.length} 人：`,
    );
    for (const item of plan.alreadyMerged) {
      console.log(`   - ${item.personId}  ${item.name || '(无姓名)'}  事件 ${item.event.id}`);
    }
  }

  if (plan.alreadyNormalized.length > 0) {
    console.log(`\n↷ 已是目标格式、无需改写（幂等）${plan.alreadyNormalized.length} 人：`);
    for (const item of plan.alreadyNormalized) {
      console.log(`   - ${item.personId}  ${item.name || '(无姓名)'}  事件 ${item.event.id}`);
    }
  }

  return manual;
}

function printPlan(plan, opts) {
  console.log(
    `\n三类事件：${pad(EMPLOYMENT)} ${String(plan.counts.employment).padStart(4)} 条` +
      ` / ${pad(ADMIN_POSITION)} ${String(plan.counts.admin).padStart(4)} 条` +
      ` / ${pad(TECH_TITLE)} ${String(plan.counts.tech).padStart(4)} 条`,
  );

  if (plan.entries.length === 0) {
    console.log('\n空计划：没有需要改写的任职纪要，也没有需要删除的旧类型事件，未做任何修改。');
    printUnhandled(plan);
    return;
  }

  const multi = plan.extras.length;
  const merging = plan.rewriteEntries.filter((e) => e.deleted.length > 0).length;
  console.log(
    `\n将改写任职纪要：${plan.rewriteCount} 条（合计 ${plan.lineTotal} 行，涉及 ${plan.rewriteCount} 人）`,
  );
  if (plan.rewriteCount > 0) {
    console.log(`  其中 并入行政职务/技术职称后写出多行岗位：${multi} 人`);
    console.log(`  其中 仅规范化模板（无旧类型事件可并）：${plan.rewriteCount - merging} 人`);
  }
  if (plan.deleteOnlyEntries.length > 0) {
    console.log(
      `另外 ${plan.deleteOnlyEntries.length} 人的纪要已符合目标形态（不改写），只清理残留旧事件（I-1）`,
    );
  }
  console.log(`将删除旧事件：${plan.deleteCount} 条（行政职务/技术职称中已并入者）`);
  console.log('不改动的历史任职事件：其余更早的任职事件一律保留');

  printEntriesSamples(plan.rewriteEntries, opts.samples);
  printUnhandled(plan);
}

// ─────────────────────────── --verify（只读） ───────────────────────────

/**
 * position-slots.ts 的等价移植：单行 → { unit, title }。
 * 该行所有 p/o token 都从文本里移除，第一个 o 的 label 作单位；其余文本移除「担任」后 trim。
 */
function parseSlotLine(line) {
  let unit = '';
  let text = '';
  let cursor = 0;
  for (const tok of scanTokens(line)) {
    text += line.slice(cursor, tok.index);
    cursor = tok.index + tok.length;
    if (tok.kind === 'o' && unit === '') unit = tok.label;
  }
  text += line.slice(cursor);
  return { unit, title: text.replaceAll(TITLE_VERB, '').trim() };
}

/** position-slots.ts 的等价移植：整条纪要 → 前三个占位行 */
function parseSlots(summary) {
  const slots = { units: ['', '', ''], titles: ['', '', ''] };
  let slot = 0;
  for (const line of summary.split('\n')) {
    if (line.trim() === '') continue;
    if (slot >= SLOT_COUNT) break;
    const { unit, title } = parseSlotLine(line);
    if (unit === '' && title === '') continue;
    slots.units[slot] = unit;
    slots.titles[slot] = title;
    slot++;
  }
  return slots;
}

/** 目标形态：多行（含换行）或单行模板。label 不假定为「本人」（R17），只要求是 `[[p:<id>|任意名]]`。 */
const NORMALIZED_RE =
  /^\[\[p:[a-z0-9]{15}\|[^\n\]]*\]\] 担任(?: \[\[o:[a-z0-9]{15}\|[^\n\]]*\]\])?(?: [^\n]+)?$/;

/**
 * M2：`\n` 纪要是否「每一行都是目标模板」。
 * 只有这种纪要才算幂等意义上的「已合并」；含换行但有一行不是模板的是用户手工写的多行纪要
 * （例如在最新纪要里临时加了第二行），脚本既不改写也不删除，交人工处理。
 */
function isFullyTemplatedSummary(summary) {
  if (!summary.includes(MERGE_MARK)) return false;
  return summary.split(MERGE_MARK).every((line) => NORMALIZED_RE.test(line));
}

/** 第一个不符合模板的行（1 起行号 + 原文），用于人工提示；全部符合返回 null */
function firstNonTemplateLine(summary) {
  const lines = summary.split(MERGE_MARK);
  for (let i = 0; i < lines.length; i++) {
    if (!NORMALIZED_RE.test(lines[i])) return { lineNo: i + 1, line: lines[i] };
  }
  return null;
}

function isTargetSummary(summary) {
  return summary.includes(MERGE_MARK) || NORMALIZED_RE.test(summary);
}

/**
 * 把计划里的「期望」整理成 JSON（I-5），供 --verify 逐条核对：
 * 不再让校验脚本去猜「哪些纪要应该是什么样」，而是拿 apply 前/后同一份计划对账。
 */
function buildExpectationsPayload(plan, dbPath) {
  return {
    script: 'merge-positions',
    format_version: 1,
    generated_at: nowPbString(),
    database: dbPath,
    counts: {
      rewrites: plan.rewriteCount,
      lines: plan.lineTotal,
      deletes: plan.deleteCount,
      delete_only_persons: plan.deleteOnlyEntries.length,
    },
    entries: plan.rewriteEntries.map((entry) => ({
      event_id: entry.newest.id,
      person_id: entry.personId,
      person_name: entry.name,
      person_label: entry.label,
      line_count: entry.lines.length,
      summary: entry.after,
    })),
    deletes: plan.entries.flatMap((entry) => entry.deleted.map((e) => ({ event_id: e.id, person_id: entry.personId }))),
  };
}

/** 写期望文件：先写 `<path>.tmp` 再原子改名，避免留下半个 JSON；改名失败会清理 tmp 并抛出 */
function writeExpectationsFile(payload, outPath) {
  const tmp = `${outPath}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  try {
    renameSync(tmp, outPath);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      /* 临时文件可能已经被移走 */
    }
    throw new Error(`期望文件改名失败（已清理临时文件 ${tmp}）：${err.message}`);
  }
}

/** dry-run 用：同样走 tmp+rename（数据库没有任何变更，所以失败时抛错即可） */
function writeExpectations(plan, dbPath, outPath) {
  const payload = buildExpectationsPayload(plan, dbPath);
  writeExpectationsFile(payload, outPath);
  console.log(`\n期望文件已写出：${outPath}（${payload.entries.length} 条改写 + ${payload.deletes.length} 条删除）`);
}

function verifyMerge(db, opts) {
  const names = loadPersonNames(db);
  const countOf = (sql, ...params) => db.prepare(sql).get(...params).c;

  // 每个人的任职事件数（用于判断残留事件是否可归属）
  const employmentRows = db
    .prepare(`SELECT id, happen_at, summary FROM events WHERE type = ?`)
    .all(EMPLOYMENT);
  const personsWithEmployment = new Set();
  for (const row of employmentRows) for (const pid of personIdsOf(row.summary)) personsWithEmployment.add(pid);

  let failed = 0;

  // M2：最新任职纪要是「手工多行」（含换行但不是逐行模板）的人。apply 按设计不改不删他们，
  // 因此其名下的旧类型残留只能报「需人工处理」，不能判失败——否则二次 apply 仍是空计划，
  // 校验却永久 ❌，无法自愈。
  const manualPersonRows = manualMultilinePersonMap(db);

  // ── ① 残留的行政职务/技术职称事件 ──
  const residue = db
    .prepare(
      `SELECT id, type, happen_at, summary FROM events
        WHERE type IN (?, ?) ORDER BY type, happen_at DESC`,
    )
    .all(ADMIN_POSITION, TECH_TITLE);
  const badResidue = [];
  const manualResidue = [];
  const expectedResidue = [];
  for (const row of residue) {
    const pids = personIdsOf(row.summary);
    if (pids.length === 0) {
      expectedResidue.push({ ...row, reason: '没有任何人员 token，无法归属' });
      continue;
    }
    const attributable = pids.filter((pid) => personsWithEmployment.has(pid));
    if (attributable.length > 0) {
      // 只归属于「手工多行」的人 → 需人工；只要还有一个正常的人可归属，就仍是漏删
      if (attributable.every((pid) => manualPersonRows.has(pid))) {
        manualResidue.push({ ...row, pids: attributable });
      } else {
        badResidue.push({ ...row, pids: attributable });
      }
    } else {
      expectedResidue.push({
        ...row,
        reason: `人（${pids.map((p) => `${p} ${names.get(p) ?? ''}`.trim()).join('、')}）没有任职事件`,
      });
    }
  }

  const total = employmentRows.length;
  console.log(`\n任职事件：${total} 条；残留 ${ADMIN_POSITION}/${TECH_TITLE} 事件：${residue.length} 条`);

  if (badResidue.length > 0) {
    failed++;
    console.log(`\n❌ ① 残留事件中仍有 ${badResidue.length} 条属于「有任职事件」的人（应当已被并入并删除）：`);
    for (const row of badResidue) {
      console.log(`   - ${row.id}（${row.type}）人 ${row.pids.join(', ')}：${row.summary}`);
    }
  } else if (manualResidue.length === 0) {
    console.log('\n✅ ① 残留的行政职务/技术职称事件都只属于「没有任职事件」的人');
  } else {
    console.log(
      `\n✅ ① 残留事件中没有「本应删除却漏删」的：除下方 ${manualResidue.length} 条需人工处理外，` +
        '其余都只属于「没有任职事件」的人',
    );
  }
  if (manualResidue.length > 0) {
    console.log(
      `\n⚠️ ① 另有 ${manualResidue.length} 条残留旧类型事件属于「手工多行纪要」的人：需人工处理（不判失败）`,
    );
    console.log(
      '   原因：这些人的最新任职纪要含换行但不是每一行都符合模板，脚本不改写也不删除，由人工决定并回填后重跑。',
    );
    for (const row of manualResidue) {
      const who = row.pids.map((pid) => `${pid} ${names.get(pid) ?? ''}`.trim()).join('、');
      const newest = manualPersonRows.get(row.pids[0]);
      const off = newest ? firstNonTemplateLine(newest.summary) : null;
      console.log(`   - ${row.id}（${row.type}，${who}）${row.summary}`);
      if (newest) {
        console.log(`     最新任职 ${newest.id}：${off ? `第 ${off.lineNo} 行不是模板 → ${JSON.stringify(off.line)}` : ''}`);
      }
    }
  }
  if (expectedResidue.length > 0) {
    console.log(`\n   预期残留（R16 人群，需人工处理）${expectedResidue.length} 条：`);
    for (const row of expectedResidue) {
      const who = personIdsOf(row.summary)
        .map((p) => `${p} ${names.get(p) ?? ''}`.trim())
        .join('、');
      console.log(`   - ${row.id}（${row.type}${who ? `，${who}` : ''}）${row.summary}  ← ${row.reason}`);
    }
  }

  // ── ② 每条「被改写的」任职纪要都要能解析出至少一个单位或职务（不要求多行，I-4） ──
  // 有 --expect-file 时用文件里的 id 定位**库里真实的纪要**（不是拿期望文本自证），缺行的由 ③ 报。
  // Imp-1（round 2）：期望文件 entries 为空（纯删除计划 / 幂等重跑）时不能拿空集判失败，
  // 改为退化成「每人最新那条任职纪要」的库内检查；只有**没给期望文件**且库里一条都没有才算失败。
  const expectations = opts.expectFile ? readExpectations(opts.expectFile) : null;
  const expectedRows = expectations
    ? expectations.entries
        .map((entry) => db.prepare('SELECT id, summary FROM events WHERE id = ?').get(entry.event_id))
        .filter(Boolean)
    : [];
  const emptyExpectFile = expectations !== null && expectations.entries.length === 0;
  // 期望文件非空、但文件里的 id 在库里一条都查不到时（可能拿错了文件/跑错了库），
  // 让 ② 退回库内检查而不是变成 no-op —— 缺失由 ③ 报（round 3 / Minor 1）。
  const toCheck =
    expectations && !emptyExpectFile && expectedRows.length > 0 ? expectedRows : newestEmploymentRows(db);
  const emptySlot = [];
  const emptyLine = [];
  for (const row of toCheck) {
    const slots = parseSlots(row.summary);
    if (slots.units.every((u, i) => u === '' && slots.titles[i] === '')) emptySlot.push(row);
    // 多行纪要逐行检查（比渲染侧严格：渲染只取前 3 行，这里查全部非空行，生成器不产空行）
    if (!row.summary.includes(MERGE_MARK)) continue;
    for (const line of row.summary.split('\n')) {
      if (line.trim() === '') continue;
      const { unit, title } = parseSlotLine(line);
      if (unit === '' && title === '') emptyLine.push({ row, line });
    }
  }
  const multiChecked = toCheck.filter((row) => row.summary.includes(MERGE_MARK)).length;
  const scope = emptyExpectFile
    ? `${toCheck.length} 条任职纪要（期望文件为空集，改查每人最新那条）`
    : expectations && expectedRows.length > 0
      ? `期望文件里的 ${toCheck.length} 条任职纪要`
      : expectations
        ? `${toCheck.length} 条任职纪要（期望文件里的 id 都不在库里，退化为每人最新那条）`
        : `${toCheck.length} 条任职纪要（每人最新那条）`;
  if (toCheck.length === 0) {
    if (emptyExpectFile) {
      // 期望文件为空集且库里也确实没有可检查的任职纪要：无内容可违反，只提示不判失败
      console.log('\n✅ ② 期望文件为空集、库里也没有含人员的任职纪要，无可检查项');
    } else if (expectations && expectedRows.length === 0) {
      failed++;
      console.log('\n❌ ② 期望文件里的任职事件在库里一条都查不到（文件与库不匹配？）');
    } else {
      failed++;
      console.log('\n❌ ② 没有任何可检查的任职纪要（看起来还没合并过）');
    }
  } else if (emptySlot.length === 0 && emptyLine.length === 0) {
    console.log(`\n✅ ② ${scope}都能解析出单位或职务（其中多行 ${multiChecked} 条，逐行检查也通过）`);
  } else {
    failed++;
    if (emptySlot.length > 0) {
      console.log(`\n❌ ② ${emptySlot.length} 条任职纪要解析不出任何单位或职务：`);
      for (const row of emptySlot) console.log(`   - ${row.id}：${JSON.stringify(row.summary)}`);
    }
    if (emptyLine.length > 0) {
      console.log(`\n❌ ② ${emptyLine.length} 行既无单位也无职务：`);
      for (const item of emptyLine) console.log(`   - ${item.row.id}：${JSON.stringify(item.line)}`);
    }
  }

  // ── ③ 改写条数（I-5） ──
  const ordered = db
    .prepare(
      `SELECT id, happen_at, created, summary FROM events WHERE type = ?
        ORDER BY happen_at DESC, created DESC, id DESC`,
    )
    .all(EMPLOYMENT);
  const newestByPerson = new Map();
  const orphanEmployment = [];
  for (const row of ordered) {
    const pids = personIdsOf(row.summary);
    if (pids.length === 0) {
      orphanEmployment.push(row);
      continue;
    }
    for (const pid of pids) if (!newestByPerson.has(pid)) newestByPerson.set(pid, row);
  }
  const badNewest = [...newestByPerson].filter(([, row]) => !isTargetSummary(row.summary));
  const multiOwned = (() => {
    const perPerson = new Map();
    for (const row of ordered) {
      if (!row.summary.includes(MERGE_MARK)) continue;
      for (const pid of personIdsOf(row.summary)) {
        const list = perPerson.get(pid) ?? [];
        list.push(row.id);
        perPerson.set(pid, list);
      }
    }
    return [...perPerson].filter(([, ids]) => ids.length > 1);
  })();

  let rewritten;
  if (expectations) {
    // 逐条对账：id 必须还在、summary 必须逐字一致、行数必须一致
    const mismatched = [];
    const missing = [];
    for (const entry of expectations.entries) {
      const row = db.prepare('SELECT id, summary FROM events WHERE id = ?').get(entry.event_id);
      if (!row) {
        missing.push(entry);
        continue;
      }
      const lineCount = row.summary.split('\n').length;
      if (row.summary !== entry.summary || lineCount !== entry.line_count) {
        mismatched.push({ entry, actual: row.summary, actualLines: lineCount });
      }
    }
    rewritten = expectations.entries.length - missing.length - mismatched.length;
    console.log(
      `\n改写条数：${expectations.entries.length} 条（期望文件 ${opts.expectFile}；逐条比对）`,
    );
    if (mismatched.length === 0 && missing.length === 0) {
      console.log(`✅ ③ 期望文件里的 ${expectations.entries.length} 条纪要逐条一致（id + summary + 行数）`);
    } else {
      failed++;
      if (missing.length > 0) {
        console.log(`\n❌ ③ ${missing.length} 条期望事件在库里不存在：`);
        for (const entry of missing) console.log(`   - ${entry.event_id}（${entry.person_name}）`);
      }
      if (mismatched.length > 0) {
        console.log(`\n❌ ③ ${mismatched.length} 条纪要内容/行数与期望不一致：`);
        for (const item of mismatched.slice(0, 20)) {
          console.log(`   - ${item.entry.event_id}（${item.entry.person_name}）`);
          console.log(`     期望（${item.entry.line_count} 行）：${JSON.stringify(item.entry.summary)}`);
          console.log(`     实际（${item.actualLines} 行）：${JSON.stringify(item.actual)}`);
        }
        if (mismatched.length > 20) console.log(`   …还有 ${mismatched.length - 20} 条`);
      }
    }
    // 期望文件之外的旧类型事件：全部由 ① 兜住，这里只提示数量
    const extraDeletes = countOf('SELECT COUNT(*) AS c FROM events WHERE type IN (?, ?)', ADMIN_POSITION, TECH_TITLE);
    console.log(`   期望文件记录删除 ${expectations.deletes.length} 条；库里残留旧类型事件 ${extraDeletes} 条（见 ①）`);
  } else {
    const multiNewest = [...newestByPerson].filter(([, row]) => row.summary.includes(MERGE_MARK));
    const singleNewest = [...newestByPerson].filter(
      ([, row]) => !row.summary.includes(MERGE_MARK) && NORMALIZED_RE.test(row.summary),
    );
    rewritten = multiNewest.length + singleNewest.length;
    console.log(
      `\n改写条数：${rewritten} 条（结构推断：多行 ${multiNewest.length} + 单行模板 ${singleNewest.length}；` +
        `每人最新任职一份，共 ${newestByPerson.size} 人）`,
    );
    console.log('   （未提供 --expect-file，条数由「每人最新任职是否为目标形态」推断，建议改用 --expect-file 逐条对账）');
  }

  if (opts.expectRewritten !== null) {
    if (rewritten === opts.expectRewritten) {
      console.log(`✅ ③ 与 --expect-rewritten 一致（${opts.expectRewritten} 条）`);
    } else {
      failed++;
      console.log(`❌ ③ 与 --expect-rewritten 不一致：预期 ${opts.expectRewritten} 条，实际 ${rewritten} 条`);
    }
  }

  if (badNewest.length > 0) {
    failed++;
    console.log(`\n❌ ③ 有 ${badNewest.length} 人的最新任职纪要还不是目标形态：`);
    for (const [pid, row] of badNewest) {
      console.log(`   - ${pid} ${names.get(pid) ?? ''} ${row.id}：${JSON.stringify(row.summary)}`);
    }
  } else {
    console.log(`✅ ③ 每人最新一条任职纪要都已是目标形态（多行或单行模板）`);
  }
  if (multiOwned.length > 0) {
    failed++;
    console.log(`\n❌ ③ 有 ${multiOwned.length} 人拥有多条含换行的任职纪要（每人应当只有一条）：`);
    for (const [pid, ids] of multiOwned) {
      console.log(`   - ${pid} ${names.get(pid) ?? ''}：${ids.join(', ')}`);
    }
  } else {
    console.log('✅ ③ 每人至多一条含换行的任职纪要');
  }

  // ── ④ 人员 token 的 label 不能回退成「本人」占位（round 2/3 / C-1 的回归守卫） ──
  // C-1 修好后，模板正则放宽了 label，于是「label 全是本人」这种半修状态会躲过 ②③：
  // 多行纪要只要含换行就算目标形态，101 行的 label 全改成「本人」也照样通过。这里补一条硬检查：
  //   人名表查得到该人 → label 与姓名不一致且形如「本人」= 失败；
  //   其它不一致（档②用了源 label、或人名改过）= 告警但通过；
  //   人名表查不到该人（档②/③ 的正常场景）= 不比对。
  // ★ round 3 / Important-1：检查范围必须是「每人最新那条任职纪要」**并上**期望文件条目的并集。
  //   只因 apply 对含换行的最新行走 alreadyMerged 跳过，round-0 半修态里的多行行不会进入期望文件；
  //   若只用期望文件条目作范围，推荐流程 --apply --emit-expectations → --verify --expect-file
  //   会给出假绿（只审 87 条单行，10 条多行的 21 个「本人」token 逃逸）。
  const labelTargetsById = new Map();
  for (const row of newestEmploymentRows(db)) labelTargetsById.set(row.id, row);
  for (const row of expectedRows) labelTargetsById.set(row.id, row);
  const labelTargets = [...labelTargetsById.values()];
  const badLabel = [];
  const oddLabel = [];
  for (const row of labelTargets) {
    for (const tok of scanTokens(row.summary)) {
      if (tok.kind !== 'p') continue;
      const name = (names.get(tok.id) ?? '').trim();
      const label = (tok.label ?? '').trim();
      if (!name) continue; // 人名表查不到：无从比对，R17 档②/③ 属正常
      if (label === name) continue;
      const item = { eventId: row.id, personId: tok.id, name, label };
      if (label === DEFAULT_PERSON_LABEL) badLabel.push(item);
      else oddLabel.push(item);
    }
  }
  if (badLabel.length > 0) {
    failed++;
    console.log(
      `\n❌ ④ ${badLabel.length} 个人员 token 的 label 仍是占位「${DEFAULT_PERSON_LABEL}」，而人名表里有真实姓名：`,
    );
    for (const item of badLabel.slice(0, 20)) {
      console.log(`   - ${item.eventId}：[[p:${item.personId}|${item.label}]] 应为「${item.name}」`);
    }
    if (badLabel.length > 20) console.log(`   …还有 ${badLabel.length - 20} 个`);
  } else {
    console.log(`✅ ④ 被检查的 ${labelTargets.length} 条任职纪要里没有「${DEFAULT_PERSON_LABEL}」占位 label`);
  }
  if (oddLabel.length > 0) {
    console.log(`\n⚠️ ④ ${oddLabel.length} 个人员 token 的 label 与姓名不一致（不是占位「本人」，只提示不判失败）：`);
    for (const item of oddLabel.slice(0, 10)) {
      console.log(`   - ${item.eventId}：label「${item.label}」 vs 姓名「${item.name}」`);
    }
    if (oddLabel.length > 10) console.log(`   …还有 ${oddLabel.length - 10} 个`);
  }

  const legacyRows = ordered.filter(
    (row) => !isTargetSummary(row.summary) && !badNewest.some(([, b]) => b.id === row.id),
  );
  if (legacyRows.length > 0 || orphanEmployment.length > 0) {
    console.log(
      `\n   说明：还有 ${legacyRows.length} 条更早的任职纪要保留原样（R14 只改写每人最新那条），` +
        `${orphanEmployment.length} 条任职事件没有任何人员 token（无归属）。两者都不参与派生，仅供参考。`,
    );
    for (const row of orphanEmployment) console.log(`   - 无归属 ${row.id}：${row.summary}`);
  }

  // 附加参考：三类事件的总量（合并后行政职务/技术职称应只剩 R16 遗留）
  const totals = {
    employment: total,
    admin: countOf('SELECT COUNT(*) AS c FROM events WHERE type = ?', ADMIN_POSITION),
    tech: countOf('SELECT COUNT(*) AS c FROM events WHERE type = ?', TECH_TITLE),
    all: countOf('SELECT COUNT(*) AS c FROM events'),
  };
  console.log(
    `\n事件总数：${totals.all} 条（${EMPLOYMENT} ${totals.employment} / ${ADMIN_POSITION} ${totals.admin} / ${TECH_TITLE} ${totals.tech}）`,
  );

  if (failed > 0) fail(`校验失败：${failed} 项不变量未满足（见上方 ❌）`);
  console.log(
    manualResidue.length > 0
      ? '\n✅ 校验通过：四项不变量全部满足（另有「需人工处理」项，见上方 ⚠️，不影响退出码）。'
      : '\n✅ 校验通过：四项不变量全部满足。',
  );
}

/** 每人最新一条任职事件（未提供 --expect-file 时 ② 的检查范围） */
function newestEmploymentRows(db) {
  const ordered = db
    .prepare(
      `SELECT id, happen_at, created, summary FROM events WHERE type = ?
        ORDER BY happen_at DESC, created DESC, id DESC`,
    )
    .all(EMPLOYMENT);
  const newest = new Map();
  for (const row of ordered) {
    for (const pid of personIdsOf(row.summary)) if (!newest.has(pid)) newest.set(pid, row);
  }
  return [...newest.values()];
}

/**
 * M2：`personId → 最新任职事件`，只保留「含换行但不是逐行模板」的人（手工多行纪要）。
 * 这些人在 apply 里既不改写也不删除，`--verify` ① 对他们的残留事件只能报「需人工处理」。
 */
function manualMultilinePersonMap(db) {
  const map = new Map();
  for (const row of newestEmploymentRows(db)) {
    if (!row.summary.includes(MERGE_MARK)) continue;
    if (isFullyTemplatedSummary(row.summary)) continue;
    for (const pid of personIdsOf(row.summary)) if (!map.has(pid)) map.set(pid, row);
  }
  return map;
}

/** 读并校验期望文件的基本结构 */
function readExpectations(path) {
  const full = resolve(process.cwd(), path);
  if (!existsSync(full)) fail(`期望文件不存在：${full}`, 2);
  let payload;
  try {
    payload = JSON.parse(readFileSync(full, 'utf8'));
  } catch (err) {
    fail(`期望文件不是合法 JSON：${full}（${err.message}）`, 2);
  }
  if (!payload || payload.script !== 'merge-positions' || !Array.isArray(payload.entries)) {
    fail(`期望文件格式不对（需要本脚本 --emit-expectations 写出的 JSON）：${full}`, 2);
  }
  for (const entry of payload.entries) {
    if (typeof entry.event_id !== 'string' || typeof entry.summary !== 'string') {
      fail(`期望文件里有条目不完整（event_id / summary）：${full}`, 2);
    }
  }
  if (!Array.isArray(payload.deletes)) payload.deletes = [];
  return payload;
}

// ─────────────────────────── main ───────────────────────────

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  if (!opts.db) fail(`缺少必填参数 --db\n\n${USAGE}`, 2);
  if (opts.verify && opts.apply) fail(`--verify 与 --apply 不能同时使用（verify 是只读校验）\n\n${USAGE}`, 2);
  if (opts.expectRewritten !== null && !opts.verify) {
    fail(`--expect-rewritten 只能与 --verify 一起使用\n\n${USAGE}`, 2);
  }
  if (opts.samples < 0) fail(`--samples 不能为负`, 2);

  const dbPath = resolve(process.cwd(), opts.db);
  if (!existsSync(dbPath)) fail(`数据库文件不存在：${dbPath}`, 2);
  if (!statSync(dbPath).isFile()) fail(`--db 指向的不是文件：${dbPath}`, 2);

  // 期望文件只在 verify 时读入，先确认路径可读，避免跑完才报错
  if (opts.expectFile && !opts.verify) fail(`--expect-file 只能与 --verify 一起使用\n\n${USAGE}`, 2);

  // 仓库工作库防呆：--apply 打向 <repo>/db/data.db 一律拒绝（dry-run 仍允许）。
  // 比较的是**真实路径**，因此 Windows 8.3 短名、junction、symlink 指向同一文件也能拦住。
  if (opts.apply && !opts.allowRepoDb) {
    const target = canonicalPath(dbPath);
    const repoDb = canonicalPath(REPO_DB);
    if (samePath(target, repoDb) || samePath(dbPath, REPO_DB)) {
      fail(
        `拒绝写入仓库自带的工作库：${dbPath}\n` +
          (target !== dbPath ? `（真实路径：${target}）\n` : '') +
          '这是仓库的工作库，请先复制成副本，再对副本执行 --apply。\n' +
          '如果确实要对它写入，请显式加 --i-know-this-is-the-repo-db。',
        4,
      );
    }
  }

  const mode = opts.verify ? 'verify（只读校验）' : opts.apply ? 'apply（单个事务内写入）' : 'dry-run（不写入）';
  console.log(`数据库：${dbPath}`);
  console.log(`模式　：${mode}`);

  // dry-run / verify 用只读连接：脚本自身不会写 events 表（SQLite 只读连接仍可能建 0 字节 -wal/-shm）
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: !opts.apply });
  } catch (err) {
    fail(`打开数据库失败：${err.message}`);
  }

  try {
    // 若 PocketBase 服务仍占着写锁，等 5 秒再失败，避免 immediately 报 database is locked
    db.exec('PRAGMA busy_timeout = 5000');

    const eventCols = tableColumns(db, 'events');
    if (!eventCols) fail('目标库没有 events 表，请确认这是 PocketBase 数据库');
    const missing = ['id', 'type', 'summary', 'happen_at', 'created', 'updated'].filter((c) => !eventCols.has(c));
    if (missing.length > 0) fail(`events 表缺少列：${missing.join(', ')}`);

    if (opts.verify) {
      if (opts.emitExpectations) fail(`--emit-expectations 不能与 --verify 一起使用\n\n${USAGE}`, 2);
      verifyMerge(db, opts);
      return;
    }

    // ---- dry-run：只算不写 ----
    if (!opts.apply) {
      const plan = buildPlan(db);
      printPlan(plan, opts);
      if (opts.emitExpectations) {
        writeExpectations(plan, dbPath, resolve(process.cwd(), opts.emitExpectations));
      }
      if (plan.entries.length > 0) {
        const before = db.prepare('SELECT COUNT(*) AS c FROM events').get().c;
        console.log(
          `\n写入后事件总数预计：${before} → ${before - plan.deleteCount}（只删 ${plan.deleteCount} 条、只改不增）`,
        );
        console.log('\n（dry-run 结束，数据库未被修改；加 --apply 才会写入）');
      }
      return;
    }

    // ---- apply：单个事务内写入，失败整体回滚 ----
    const before = db.prepare('SELECT COUNT(*) AS c FROM events').get().c;
    let plan = null;
    let began = false;
    let expectFile = null;
    let expectTmp = null;
    const written = { rewrites: 0, deletes: 0 };
    try {
      db.exec('BEGIN IMMEDIATE');
      began = true;

      // R15：持写锁后重新生成计划，等价于「事务内复查」。已经合并过的人在这里被跳过。
      plan = buildPlan(db);
      if (plan.entries.length === 0) {
        db.exec('ROLLBACK');
        began = false;
        // 空计划的文案与 dry-run 保持一致
        printPlan(plan, opts);
        if (opts.emitExpectations) {
          writeExpectations(plan, dbPath, resolve(process.cwd(), opts.emitExpectations));
        }
        console.log('（事务已回滚，数据库未被修改）');
        return;
      }

      printPlan(plan, opts);
      console.log('\n开始写入（单事务）…');

      // 期望文件在 COMMIT 之前先落到 `<file>.tmp`：写失败时事务还没提交、整体回滚，
      // 不会出现「数据已提交但期望文件缺失」的半成品状态（round 2）。
      if (opts.emitExpectations) {
        expectFile = resolve(process.cwd(), opts.emitExpectations);
        expectTmp = `${expectFile}.tmp`;
        writeFileSync(
          expectTmp,
          `${JSON.stringify(buildExpectationsPayload(plan, dbPath), null, 2)}\n`,
          'utf8',
        );
      }

      const now = nowPbString();
      const update = db.prepare('UPDATE events SET summary = ?, updated = ? WHERE id = ? AND summary = ?');
      for (const entry of plan.rewriteEntries) {
        const res = update.run(entry.after, now, entry.newest.id, entry.before);
        if (Number(res.changes) !== 1) {
          throw new Error(
            `改写任职事件 ${entry.newest.id}（${entry.personId}）时命中 ${Number(res.changes)} 行，纪要可能已被他人改动`,
          );
        }
        written.rewrites++;
      }

      // I-1：删除与改写解耦——纪要不需要改写的那些人，该删的旧事件照样删
      const remove = db.prepare('DELETE FROM events WHERE id = ? AND summary = ?');
      const deletedOnce = new Set();
      for (const entry of plan.entries) {
        for (const event of entry.deleted) {
          if (deletedOnce.has(event.id)) continue;
          deletedOnce.add(event.id);
          const res = remove.run(event.id, event.summary);
          if (Number(res.changes) !== 1) {
            throw new Error(
              `删除事件 ${event.id}（${event.type}，${entry.personId}）时命中 ${Number(res.changes)} 行，可能已被他人改动`,
            );
          }
          written.deletes++;
        }
      }

      // 条数不一致必须在 COMMIT 之前发现，否则会留下半对半错的数据
      if (written.rewrites !== plan.rewriteCount) {
        throw new Error(`改写条数不一致：预计 ${plan.rewriteCount}，实际 ${written.rewrites}`);
      }
      if (written.deletes !== plan.deleteCount) {
        throw new Error(`删除条数不一致：预计 ${plan.deleteCount}，实际 ${written.deletes}`);
      }

      db.exec('COMMIT');
      began = false;
    } catch (err) {
      // 事务失败：临时期望文件一并清掉，避免留下看起来像「已产出」的 .tmp
      if (expectTmp) {
        try {
          unlinkSync(expectTmp);
        } catch {
          /* 临时文件可能根本没写出来 */
        }
      }
      if (began) {
        try {
          db.exec('ROLLBACK');
        } catch {
          /* 回滚失败时保留原始错误 */
        }
        fail(`写入失败，已回滚，数据库未变更：${err.message}`);
      }
      fail(`写入未开始，数据库未变更：${err.message}`);
    }

    const after = db.prepare('SELECT COUNT(*) AS c FROM events').get().c;
    console.log('\n已写入：');
    console.log(`  改写任职纪要 ${written.rewrites} 条（合计 ${plan.lineTotal} 行）`);
    console.log(`  删除旧事件　 ${written.deletes} 条`);
    console.log(`\n事件总数：${before} → ${after}（减少 ${before - after}，只删不增）`);

    let expectWritten = false;
    if (expectTmp) {
      try {
        renameSync(expectTmp, expectFile);
        const payload = buildExpectationsPayload(plan, dbPath);
        console.log(
          `\n期望文件已写出：${expectFile}（${payload.entries.length} 条改写 + ${payload.deletes.length} 条删除）`,
        );
        expectWritten = true;
      } catch (err) {
        // 数据已提交、无法回退：给出一眼能看懂的告警，并让退出码非零
        console.error(
          `\n⚠️ 数据已提交（改写 ${written.rewrites} 条 / 删除 ${written.deletes} 条），但期望文件未写出：${err.message}`,
        );
        console.error(`   临时文件保留在：${expectTmp}（可手工改名到 ${expectFile}）`);
        console.error('   期望文件不可用，因此不打印后续 --expect-file 复核指引。');
        process.exitCode = 1;
      }
    }
    // Minor 2：期望文件没写成时不再打印「下一步 --expect-file <不可用路径>」的自相矛盾指引
    if (expectWritten || !expectFile) {
      console.log(
        '\n合并完成。下一步：跑 node dev_tools/merge-positions.mjs --db <path> --verify' +
          (expectWritten
            ? ` --expect-file "${expectFile}"`
            : written.rewrites > 0
              ? ` --expect-rewritten ${written.rewrites}`
              : '') +
          ' 复核。',
      );
    }
  } finally {
    db.close();
  }
}

// 未捕获异常统一成一行「错误：<message>」，不打印原始堆栈
try {
  main();
} catch (err) {
  console.error(`错误：${err && err.message ? err.message : String(err)}`);
  process.exit(1);
}

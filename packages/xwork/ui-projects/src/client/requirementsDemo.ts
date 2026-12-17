/**
 * Prototype demo data and lightweight line-diff helper for the
 * requirement-management workspace (versions -> requirement docs with
 * revisions, structured ACs, AI diff suggestions, and downstream links).
 */

export type DemoVersionStatus = 'planning' | 'developing' | 'testing' | 'released' | 'archived'
export type DemoRequirementStatus = 'draft' | 'reviewing' | 'approved' | 'changed' | 'done'

export interface DemoAcceptanceCriterion {
  readonly id: string
  readonly text: string
}

export interface DemoDocRevision {
  readonly rev: number
  readonly updatedAt: string
  readonly summary: string
  readonly author: string
  readonly markdown: string
}

export interface DemoAiSuggestion {
  readonly id: string
  readonly summary: string
  readonly proposedMarkdown: string
  readonly status: 'pending' | 'accepted' | 'rejected'
}

export interface DemoChatEntry {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly suggestion?: DemoAiSuggestion
}

export interface DemoRequirementDoc {
  readonly id: string
  readonly title: string
  readonly status: DemoRequirementStatus
  readonly updatedAt: string
  readonly summary: string
  readonly currentRev: number
  readonly revisions: readonly DemoDocRevision[]
  readonly acceptanceCriteria: readonly DemoAcceptanceCriterion[]
  readonly linkedDevTaskCount: number
  readonly linkedTestCaseCount: number
  readonly chatMessages: readonly DemoChatEntry[]
}

export interface DemoRequirementVersion {
  readonly id: string
  readonly label: string
  readonly status: DemoVersionStatus
  readonly goal: string
  readonly updatedAt: string
  readonly documents: readonly DemoRequirementDoc[]
}

export interface DiffLine {
  readonly kind: 'same' | 'add' | 'remove'
  readonly text: string
  readonly oldLine?: number
  readonly newLine?: number
}

/**
 * Compute a simple line-by-line diff (LCS) for prototype AI suggestion preview
 * and revision comparison.
 * @param oldText - Baseline markdown text.
 * @param newText - Proposed or newer markdown text.
 * @returns ordered diff lines with line numbers.
 */
export function computeLineDiff(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split('\n')
  const b = newText.split('\n')
  const m = a.length
  const n = b.length

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]
    const nextRow = dp[i + 1]
    if (row === undefined || nextRow === undefined) continue
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0)
      }
    }
  }

  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i] ?? '', oldLine: i + 1, newLine: j + 1 })
      i += 1
      j += 1
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      lines.push({ kind: 'remove', text: a[i] ?? '', oldLine: i + 1 })
      i += 1
    } else {
      lines.push({ kind: 'add', text: b[j] ?? '', newLine: j + 1 })
      j += 1
    }
  }
  while (i < m) {
    lines.push({ kind: 'remove', text: a[i] ?? '', oldLine: i + 1 })
    i += 1
  }
  while (j < n) {
    lines.push({ kind: 'add', text: b[j] ?? '', newLine: j + 1 })
    j += 1
  }
  return lines
}

const AUTH_REV1 = `## 1. 背景与目标

当前登录方式单一，无法满足移动端用户快速登录的需求。

> 目标：在保证账号安全的前提下，将登录成功率提升至 99.5% 以上。

## 2. 功能需求

### 2.1 登录方式

- 手机号 + 密码登录
- 邮箱 + 密码登录
- 第三方账号授权登录

### 2.2 会话与安全

1. 登录态有效期默认 7 天，「记住我」可延长至 30 天。
2. 连续 5 次输错密码后锁定账号 15 分钟。`

const AUTH_REV2 = `## 1. 背景与目标

当前登录方式单一，无法满足移动端用户快速登录的需求。本版本新增扫码登录能力，并明确权限变更生效时机。

> 目标：在保证账号安全的前提下，将登录成功率提升至 99.5% 以上。

## 2. 用户角色

| 角色 | 说明 | 核心权限 |
| --- | --- | --- |
| 访客 | 未登录用户 | 浏览公开内容 |
| 普通用户 | 已注册账号 | 管理个人资料、使用扫码登录 |
| 管理员 | 后台运营人员 | 管理用户、角色与权限 |

## 3. 功能需求

### 3.1 登录方式

- 手机号 + 密码登录
- 邮箱 + 密码登录
- 第三方账号授权登录
- 已登录设备扫码授权登录：扫码后需在发起端确认

### 3.2 会话与安全

1. 登录态有效期默认 7 天，「记住我」可延长至 30 天。
2. 连续 5 次输错密码后锁定账号 15 分钟。
3. 新设备登录需进行二次验证。

### 3.3 权限管理

权限按角色分配，管理员可自定义角色权限，权限变更后下一次请求生效。`

const AUTH_PROPOSED_REV3 = `${AUTH_REV2}

### 3.4 登录页外观

- 支持跟随系统、浅色、暗色三种外观模式
- 默认跟随系统主题（prefers-color-scheme）
- 用户手动选择的外观保存在本地，刷新后保持生效`

export type DemoCardSectionKey = 'fragments' | 'dev-split' | 'test-cases'

export interface DemoSectionItem {
  readonly id: string
  readonly title: string
  readonly content: string
  readonly time: string
}

export function buildDemoSectionItems(
  docTitle: string,
): Record<DemoCardSectionKey, readonly DemoSectionItem[]> {
  return {
    fragments: [
      {
        id: 'frag-1',
        title: '移动端弱网扫码超时反馈',
        content: `会议讨论纪要：围绕「${docTitle}」，用户在地铁/弱网场景下扫码后轮询可能超时，需要给出明确的重试提示与倒计时刷新按钮。`,
        time: '12-16 14:20',
      },
      {
        id: 'frag-2',
        title: '运营后台权限变更审计留痕',
        content: '安全团队补充建议：管理员修改角色权限时需记录操作人、变更前后对比与来源 IP，保留 180 天。',
        time: '12-16 16:05',
      },
    ],
    'dev-split': [
      {
        id: 'dev-1',
        title: `后端接口：实现「${docTitle}」核心逻辑与校验`,
        content: '包含数据模型定义、API 路由、参数校验、失败锁定计数器与单元测试。',
        time: '12-16 15:10',
      },
      {
        id: 'dev-2',
        title: `前端页面：完成「${docTitle}」交互与状态同步`,
        content: '实现表单校验、扫码轮询状态机、错误提示及暗色模式样式适配。',
        time: '12-16 16:40',
      },
    ],
    'test-cases': [
      {
        id: 'tc-1',
        title: '账号密码连续输错 5 次锁定验证',
        content: '前置条件：已注册测试账号。\n步骤：连续输入错误密码 5 次。\n预期：第 5 次返回锁定 15 分钟提示，锁定期间正确密码也拒绝登录。',
        time: '12-16 17:00',
      },
      {
        id: 'tc-2',
        title: '扫码登录 60 秒超时刷新验证',
        content: '前置条件：打开 Web 登录页并切换至扫码登录。\n步骤：静置 60 秒等待二维码过期，点击刷新。\n预期：展示过期遮罩，点击刷新后生成新 ticket 且旧二维码失效。',
        time: '12-16 17:15',
      },
    ],
  }
}

export interface DemoPrototypeFile {
  readonly name: string
  readonly html: string
}

export function buildDemoPrototypeFiles(docTitle: string): readonly DemoPrototypeFile[] {
  const safeTitle = docTitle.replace(/[<>&"]/gu, '')
  return [
    {
      name: 'index.html',
      html: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle} - 交互原型</title>
<style>
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f3f4f6; color: #111827; transition: background .2s, color .2s; }
  body.dark { background: #0f172a; color: #f8fafc; }
  .card { width: min(360px, 92vw); padding: 24px; border-radius: 14px; background: #fff; box-shadow: 0 10px 30px rgba(0,0,0,.08); }
  body.dark .card { background: #1e293b; box-shadow: 0 10px 30px rgba(0,0,0,.35); }
  .top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; }
  h1 { margin: 0; font-size: 16px; }
  .theme-btn { border: 1px solid rgba(127,127,127,.3); background: transparent; color: inherit; border-radius: 999px; padding: 4px 10px; font-size: 12px; cursor: pointer; }
  .tabs { display: flex; gap: 6px; margin-bottom: 14px; }
  .tab { flex: 1; padding: 7px; border-radius: 8px; border: 1px solid rgba(127,127,127,.25); background: transparent; color: inherit; cursor: pointer; font-size: 12.5px; }
  .tab.active { background: #2563eb; border-color: #2563eb; color: #fff; font-weight: 600; }
  input { width: 100%; padding: 9px 10px; margin-bottom: 10px; border-radius: 8px; border: 1px solid rgba(127,127,127,.3); background: transparent; color: inherit; }
  .primary { width: 100%; padding: 9px; border: none; border-radius: 8px; background: #111827; color: #fff; font-weight: 600; cursor: pointer; }
  body.dark .primary { background: #3b82f6; }
  .qr { display: none; text-align: center; padding: 14px 0; }
  .qr-box { width: 132px; height: 132px; margin: 0 auto 10px; border-radius: 10px; border: 2px dashed rgba(127,127,127,.45); display: flex; align-items: center; justify-content: center; font-size: 12px; opacity: .8; }
  .hint { font-size: 12px; opacity: .7; margin-top: 8px; text-align: center; }
</style>
</head>
<body>
  <div class="card">
    <div class="top">
      <h1>${safeTitle}</h1>
      <button class="theme-btn" id="themeBtn" type="button">暗色模式</button>
    </div>
    <div class="tabs">
      <button class="tab active" id="tabPwd" type="button">账号密码</button>
      <button class="tab" id="tabQr" type="button">扫码登录</button>
    </div>
    <div id="pwdPane">
      <input placeholder="手机号 / 邮箱" />
      <input type="password" placeholder="请输入密码" />
      <button class="primary" id="loginBtn" type="button">立即登录</button>
    </div>
    <div class="qr" id="qrPane">
      <div class="qr-box">二维码占位（60s）</div>
      <div>请使用已登录移动端扫码确认</div>
    </div>
    <div class="hint" id="statusHint">可交互 HTML 原型演示</div>
  </div>
  <script>
    const themeBtn = document.getElementById('themeBtn');
    themeBtn.onclick = () => {
      document.body.classList.toggle('dark');
      themeBtn.textContent = document.body.classList.contains('dark') ? '浅色模式' : '暗色模式';
    };
    const tabPwd = document.getElementById('tabPwd');
    const tabQr = document.getElementById('tabQr');
    const pwdPane = document.getElementById('pwdPane');
    const qrPane = document.getElementById('qrPane');
    tabPwd.onclick = () => {
      tabPwd.classList.add('active'); tabQr.classList.remove('active');
      pwdPane.style.display = 'block'; qrPane.style.display = 'none';
    };
    tabQr.onclick = () => {
      tabQr.classList.add('active'); tabPwd.classList.remove('active');
      pwdPane.style.display = 'none'; qrPane.style.display = 'block';
    };
    document.getElementById('loginBtn').onclick = () => {
      document.getElementById('statusHint').textContent = '原型交互：已触发登录提交';
    };
  </script>
</body>
</html>`,
    },
    {
      name: 'mobile-confirm.html',
      html: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>移动端扫码确认页</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f8fafc; font-family: -apple-system, sans-serif; color: #0f172a; }
  .box { width: 300px; padding: 24px; border-radius: 16px; background: #fff; box-shadow: 0 8px 24px rgba(0,0,0,.08); text-align: center; }
  .btn { width: 100%; padding: 10px; border: none; border-radius: 8px; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; margin-top: 14px; }
  .cancel { width: 100%; padding: 9px; border: 1px solid #cbd5e1; border-radius: 8px; background: transparent; margin-top: 8px; cursor: pointer; }
</style>
</head>
<body>
  <div class="box">
    <h2 style="margin:0 0 8px;font-size:16px">确认登录 Web 端</h2>
    <p style="margin:0;font-size:12.5px;color:#64748b">设备：Chrome on macOS · IP 192.168.1.12</p>
    <button class="btn" onclick="this.textContent='已确认授权 ✓'">确认登录</button>
    <button class="cancel" onclick="alert('已取消登录')">取消</button>
  </div>
</body>
</html>`,
    },
  ]
}

export const DEMO_REQUIREMENT_VERSIONS: readonly DemoRequirementVersion[] = [
  {
    id: 'v1.3',
    label: 'v1.3',
    status: 'developing',
    goal: '补齐移动端扫码登录与登录页暗色模式体验',
    updatedAt: '2026-12-16',
    documents: [
      {
        id: 'v1.3-doc-auth',
        title: '用户登录与权限管理',
        status: 'draft',
        updatedAt: '2026-12-16',
        summary: '账号密码、扫码登录及角色权限基线',
        currentRev: 2,
        revisions: [
          {
            rev: 1,
            updatedAt: '2026-12-14',
            summary: '初始化登录与安全策略初稿',
            author: '人工编辑',
            markdown: AUTH_REV1,
          },
          {
            rev: 2,
            updatedAt: '2026-12-16',
            summary: '补充用户角色表、扫码登录与权限生效说明',
            author: '采纳 AI 建议',
            markdown: AUTH_REV2,
          },
        ],
        acceptanceCriteria: [
          { id: 'AC-1', text: '手机号、邮箱、第三方账号均可正常登录，登录成功率 ≥ 99.5%' },
          { id: 'AC-2', text: '扫码登录在 60 秒内完成授权，超时后需重新生成二维码' },
          { id: 'AC-3', text: '连续输错 5 次密码后账号锁定 15 分钟并给出明确提示' },
          { id: 'AC-4', text: '管理员修改角色权限后，用户在下一次请求立即生效' },
        ],
        linkedDevTaskCount: 0,
        linkedTestCaseCount: 0,
        chatMessages: [
          {
            id: 'auth-msg-1',
            role: 'assistant',
            content: '你好，我是需求助手。你可以让我补充需求细节、检查边界条件，或直接提出修改要求；我会给出修改建议 Diff，由你确认后再采纳生效。',
          },
          {
            id: 'auth-msg-2',
            role: 'user',
            content: '补充一条需求：登录页需要支持暗色模式，默认跟随系统，手动切换后本地持久化。',
          },
          {
            id: 'auth-msg-3',
            role: 'assistant',
            content: '已为你起草了 **3.4 登录页外观** 的修改建议，不会直接覆盖当前正文。请点击下方「查看 Diff」核对变更后决定是否采纳。',
            suggestion: {
              id: 'sug-darkmode',
              summary: '新增「3.4 登录页外观」章节（跟随系统 / 浅色 / 暗色 + 本地持久化）',
              proposedMarkdown: AUTH_PROPOSED_REV3,
              status: 'pending',
            },
          },
        ],
      },
      {
        id: 'v1.3-doc-qr',
        title: '移动端扫码登录流程',
        status: 'approved',
        updatedAt: '2026-12-16',
        summary: '二维码生成、轮询状态机与超时刷新',
        currentRev: 2,
        revisions: [
          {
            rev: 1,
            updatedAt: '2026-12-15',
            summary: '初版扫码登录流程',
            author: '人工编辑',
            markdown: '## 1. 业务流程\n\n1. Web 端请求生成临时二维码，有效期 60 秒。\n2. 移动端扫码后确认登录。',
          },
          {
            rev: 2,
            updatedAt: '2026-12-16',
            summary: '补充状态流转表与防重放安全要求',
            author: '采纳 AI 建议',
            markdown: `## 1. 业务流程

1. Web 端请求生成临时二维码（含一次性 \`ticket\`），有效期 60 秒。
2. 移动端已登录客户端扫描二维码，展示确认登录页并显示发起端设备/IP。
3. 用户点击确认后，服务端签发 Web 会话并推送状态变更。

## 2. 状态流转

| 状态 | 前端展示 | 说明 |
| --- | --- | --- |
| \`pending\` | 展示二维码 | 等待移动端扫码 |
| \`scanned\` | 展示“已扫码，请在手机端确认” | 防止重复扫码 |
| \`confirmed\` | 自动跳转首页 | 登录成功 |
| \`expired\` | 遮罩提示“二维码已过期” | 点击重新生成 |

## 3. 安全要求

- 单次 \`ticket\` 确认或拒绝后立即作废，不可重放。
- 异常异地登录需提示风险并要求二次验证。`,
          },
        ],
        acceptanceCriteria: [
          { id: 'AC-1', text: '二维码 60 秒过期后显示遮罩并支持一键刷新' },
          { id: 'AC-2', text: '移动端扫码后 Web 端 2 秒内切换为“已扫码待确认”状态' },
          { id: 'AC-3', text: '同一个 ticket 确认或拒绝后不可重复使用' },
        ],
        linkedDevTaskCount: 2,
        linkedTestCaseCount: 5,
        chatMessages: [
          {
            id: 'qr-msg-1',
            role: 'assistant',
            content: '当前文档「移动端扫码登录流程」已定稿（rev.2），你可以直接点击顶部「拆分开发任务」或「生成测试用例」。若继续修改，状态会自动转为「已变更」。',
          },
        ],
      },
      {
        id: 'v1.3-doc-darkmode',
        title: '登录页暗色模式规范',
        status: 'changed',
        updatedAt: '2026-12-16',
        summary: '浅色/暗色/跟随系统三种外观模式',
        currentRev: 2,
        revisions: [
          {
            rev: 1,
            updatedAt: '2026-12-14',
            summary: '定稿版暗色模式规范',
            author: '人工编辑',
            markdown: '## 1. 目标\n\n提供浅色和暗色两种登录页主题。',
          },
          {
            rev: 2,
            updatedAt: '2026-12-16',
            summary: '定稿后补充“跟随系统”模式与 WCAG AA 对比度要求',
            author: '人工编辑',
            markdown: `## 1. 目标

在暗光环境下降低登录页刺眼程度，与主工作区保持一致的主题体验。

## 2. 功能需求

- 支持 **跟随系统**、**浅色**、**暗色** 三种外观模式。
- 首次访问默认跟随系统主题（\`prefers-color-scheme\`）。
- 用户手动切换的外观偏好保存在本地，刷新后保持生效。

## 3. 视觉与无障碍

- 切换外观模式后，登录页背景、输入框、按钮及错误提示对比度符合 WCAG AA 标准。`,
          },
        ],
        acceptanceCriteria: [
          { id: 'AC-1', text: '支持跟随系统、浅色、暗色三种模式切换且即时生效' },
          { id: 'AC-2', text: '刷新页面后保持用户上次手动选择的外观偏好' },
        ],
        linkedDevTaskCount: 1,
        linkedTestCaseCount: 3,
        chatMessages: [
          {
            id: 'dm-msg-1',
            role: 'assistant',
            content: '该需求在定稿后发生了变更（当前状态：已变更），已关联 1 个开发任务和 3 条测试用例，建议重新评审确认。',
          },
        ],
      },
    ],
  },
  {
    id: 'v1.2',
    label: 'v1.2',
    status: 'released',
    goal: '上线第三方 OAuth 登录能力',
    updatedAt: '2026-12-12',
    documents: [
      {
        id: 'v1.2-doc-oauth',
        title: '第三方账号授权对接',
        status: 'done',
        updatedAt: '2026-12-12',
        summary: 'GitHub / Google OAuth 回调与账号绑定',
        currentRev: 1,
        revisions: [
          {
            rev: 1,
            updatedAt: '2026-12-12',
            summary: '发布基线版本',
            author: '人工编辑',
            markdown: `## 1. 支持平台

- GitHub OAuth App
- Google OAuth 2.0

## 2. 账号绑定策略

1. 首次使用第三方登录且邮箱未注册时，自动创建普通用户账号。
2. 若邮箱已存在本地账号，引导用户输入密码完成一次绑定。
3. 支持在个人设置页解绑第三方账号（至少保留一种登录方式）。`,
          },
        ],
        acceptanceCriteria: [
          { id: 'AC-1', text: 'GitHub 与 Google 授权回调均可正常登录并写入用户资料' },
          { id: 'AC-2', text: '仅剩一种登录方式时禁止解绑第三方账号' },
        ],
        linkedDevTaskCount: 3,
        linkedTestCaseCount: 8,
        chatMessages: [
          {
            id: 'oauth-msg-1',
            role: 'assistant',
            content: '该需求已完成并随 v1.2 发布。',
          },
        ],
      },
    ],
  },
  {
    id: 'v1.1',
    label: 'v1.1',
    status: 'archived',
    goal: '基础账号密码登录与安全锁定',
    updatedAt: '2026-12-03',
    documents: [
      {
        id: 'v1.1-doc-base',
        title: '基础登录与权限基线',
        status: 'done',
        updatedAt: '2026-12-03',
        summary: '初版手机号/邮箱登录与基础角色权限',
        currentRev: 1,
        revisions: [
          {
            rev: 1,
            updatedAt: '2026-12-03',
            summary: '归档基线',
            author: '人工编辑',
            markdown: `## 1. 背景与目标

明确用户登录与权限管理的基础需求，作为后续迭代的基线。

## 2. 功能需求

- 支持手机号 + 密码登录
- 支持邮箱 + 密码登录
- 按角色分配基础权限`,
          },
        ],
        acceptanceCriteria: [
          { id: 'AC-1', text: '用户可以使用手机号或邮箱完成登录' },
          { id: 'AC-2', text: '不同角色只能访问其被授权的功能' },
        ],
        linkedDevTaskCount: 2,
        linkedTestCaseCount: 4,
        chatMessages: [],
      },
    ],
  },
]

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

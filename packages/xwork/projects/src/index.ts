/**
 * Cordis Host plugin exposing `/api/xwork/*` REST and SSE routes for Multica-style
 * project & requirement management.
 *
 * @module @xwork/dsh-projects
 */

import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { DshRequirementRunner } from './dsh-runner.ts'
import { XworkGitManager } from './git-manager.ts'
import { OarRequirementRunner, supportedEffortsForTool } from './oar-runner.ts'
import { XworkStore } from './store.ts'
import type {
  CreateProjectInput,
  CreateRequirementInput,
  RequirementRecord,
  UpdateProjectInput,
} from './types.ts'

export { DshRequirementRunner } from './dsh-runner.ts'
export { XworkGitManager } from './git-manager.ts'
export { OarRequirementRunner, defaultLaunchArgsForTool } from './oar-runner.ts'
export { XworkStore } from './store.ts'
export type * from './types.ts'

export const name = 'xwork-projects'
export const inject = ['webServer']

const MAX_BODY_BYTES = 1024 * 1024
const MAX_ATTACHMENT_BODY_BYTES = 20 * 1024 * 1024

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

async function readJsonBody<T>(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<T> {
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer: Uint8Array = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Uint8Array)
    total += buffer.length
    if (total > maxBytes) throw new Error('Request body too large')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {} as T
  return JSON.parse(text) as T
}

export function apply(ctx: Context): void {
  const store = new XworkStore()
  const runner = new OarRequirementRunner(store)
  const dshRunner = new DshRequirementRunner(ctx, store, (event) => { runner.emitEvent(event) })
  const gitManager = new XworkGitManager(store)

  const enrichRequirement = (reqItem: RequirementRecord): RequirementRecord => (
    reqItem.tool === 'dsh-agent' ? dshRunner.enrichRequirement(reqItem) : runner.enrichRequirement(reqItem)
  )
  const probeAllTools = async () => {
    const dshModels = await dshRunner.listAvailableModels()
    return runner.probeTools(dshModels)
  }

  ctx.effect(() => {
    const disposeRoute = ctx.webServer.register({
      kind: 'prefix',
      path: '/api/xwork',
      handler: async (req, res) => {
        const method = (req.method ?? 'GET').toUpperCase()
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const subPath = url.pathname.replace(/^\/api\/xwork\/?/u, '')
        const segments = subPath === '' ? [] : subPath.split('/').map(decodeURIComponent)

        try {
          // GET /api/xwork/tools or POST /api/xwork/tools/detect
          if (
            (method === 'GET' && segments.length === 1 && segments[0] === 'tools')
            || (method === 'POST' && segments.length === 2 && segments[0] === 'tools' && segments[1] === 'detect')
          ) {
            const tools = await probeAllTools()
            sendJson(res, 200, { tools })
            return
          }

          // PUT /api/xwork/tools/:toolId/models
          if (method === 'PUT' && segments.length === 3 && segments[0] === 'tools' && segments[2] === 'models') {
            const toolId = segments[1] ?? ''
            const body = await readJsonBody<{ models?: string[] }>(req)
            await store.setToolModels(toolId, Array.isArray(body.models) ? body.models : [])
            const tools = await probeAllTools()
            sendJson(res, 200, { tools })
            return
          }

          // PUT /api/xwork/tools/:toolId/effort
          if (method === 'PUT' && segments.length === 3 && segments[0] === 'tools' && segments[2] === 'effort') {
            const toolId = segments[1] ?? ''
            const body = await readJsonBody<{ effort?: string | null }>(req)
            const requested = typeof body.effort === 'string' ? body.effort.trim() : ''
            if (requested !== '') {
              const supported = supportedEffortsForTool(toolId)
              if (supported !== undefined && !supported.includes(requested as never)) {
                sendJson(res, 400, { error: `Tool "${toolId}" does not support effort "${requested}"` })
                return
              }
            }
            await store.setToolEffort(toolId, requested === '' ? undefined : requested)
            const tools = await probeAllTools()
            sendJson(res, 200, { tools })
            return
          }

          // POST /api/xwork/attachments
          if (method === 'POST' && segments.length === 1 && segments[0] === 'attachments') {
            const body = await readJsonBody<{ filename?: string; mimeType?: string; dataBase64?: string }>(
              req,
              MAX_ATTACHMENT_BODY_BYTES,
            )
            if (typeof body.dataBase64 !== 'string' || body.dataBase64.trim() === '') {
              sendJson(res, 400, { error: 'Missing image dataBase64' })
              return
            }
            const attachment = await store.saveAttachment({
              filename: body.filename ?? 'pasted-image.png',
              mimeType: body.mimeType ?? 'image/png',
              dataBase64: body.dataBase64,
            })
            sendJson(res, 201, { attachment })
            return
          }

          // GET / POST /api/xwork/projects
          if (segments.length === 1 && segments[0] === 'projects') {
            if (method === 'GET') {
              const projects = await store.listProjects()
              sendJson(res, 200, { projects })
              return
            }
            if (method === 'POST') {
              const body = await readJsonBody<CreateProjectInput>(req)
              const project = await store.createProject(body)
              sendJson(res, 201, { project })
              return
            }
          }

          // PATCH / DELETE /api/xwork/projects/:projectId
          if (segments.length === 2 && segments[0] === 'projects') {
            const projectId = segments[1] ?? ''
            if (method === 'PATCH') {
              const body = await readJsonBody<UpdateProjectInput>(req)
              const project = await store.updateProject(projectId, body)
              if (project === undefined) {
                sendJson(res, 404, { error: 'Project not found' })
                return
              }
              sendJson(res, 200, { project })
              return
            }
            if (method === 'DELETE') {
              const existingReqs = await store.listRequirements(projectId)
              for (const reqItem of existingReqs) {
                await runner.disposeRequirement(reqItem.id)
                await dshRunner.disposeRequirement(reqItem.id)
                await gitManager.cleanupRequirementWorktree(reqItem).catch(() => undefined)
              }
              const deleted = await store.deleteProject(projectId)
              if (!deleted) {
                sendJson(res, 404, { error: 'Project not found' })
                return
              }
              sendJson(res, 200, { ok: true })
              return
            }
          }

          // GET / POST /api/xwork/projects/:projectId/requirements
          if (segments.length === 3 && segments[0] === 'projects' && segments[2] === 'requirements') {
            const projectId = segments[1] ?? ''
            if (method === 'GET') {
              const requirements = (await store.listRequirements(projectId)).map(item => enrichRequirement(item))
              sendJson(res, 200, { requirements })
              return
            }
            if (method === 'POST') {
              const body = await readJsonBody<CreateRequirementInput>(req)
              if (body.useWorktree !== undefined && typeof body.useWorktree !== 'boolean') {
                sendJson(res, 400, { error: 'useWorktree must be a boolean' })
                return
              }
              const project = await store.getProject(projectId)
              if (project === undefined) {
                sendJson(res, 404, { error: 'Project not found' })
                return
              }
              const requirementId = randomUUID()
              const git = await gitManager.createRequirementWorktree(project, requirementId, body.useWorktree)
              let requirement = await store.createRequirement(projectId, {
                ...body,
                id: requirementId,
                git,
              })
              if (body.initialPrompt !== undefined && body.initialPrompt.trim() !== '') {
                requirement = await store.addPendingMessage(projectId, requirement.id, body.initialPrompt)
              }
              sendJson(res, 201, { requirement })
              return
            }
          }

          // GET / DELETE / PATCH /api/xwork/requirements/:requirementId
          if (segments.length === 2 && segments[0] === 'requirements') {
            const requirementId = segments[1] ?? ''
            if (method === 'GET') {
              const found = await store.findRequirement(requirementId)
              if (found === undefined) {
                sendJson(res, 404, { error: 'Requirement not found' })
                return
              }
              sendJson(res, 200, { requirement: enrichRequirement(found.requirement) })
              return
            }
            if (method === 'DELETE') {
              const found = await store.findRequirement(requirementId)
              await runner.disposeRequirement(requirementId)
              await dshRunner.disposeRequirement(requirementId)
              if (found !== undefined) {
                await gitManager.cleanupRequirementWorktree(found.requirement).catch(() => undefined)
              }
              const deleted = await store.deleteRequirement(requirementId)
              if (!deleted) {
                sendJson(res, 404, { error: 'Requirement not found' })
                return
              }
              sendJson(res, 200, { ok: true })
              return
            }
            if (method === 'PATCH') {
              const found = await store.findRequirement(requirementId)
              if (found === undefined) {
                sendJson(res, 404, { error: 'Requirement not found' })
                return
              }
              const body = await readJsonBody<{ dshSessionId?: string; status?: 'idle' | 'running' | 'completed' | 'failed' | 'aborted' }>(req)
              const updated = await store.updateRequirement(found.project.id, requirementId, current => ({
                ...current,
                ...(body.dshSessionId === undefined ? {} : { dshSessionId: body.dshSessionId }),
                ...(body.status === undefined ? {} : { status: body.status }),
              }))
              sendJson(res, 200, { requirement: updated })
              return
            }
          }

          // POST /api/xwork/requirements/:requirementId/messages
          if (segments.length === 3 && segments[0] === 'requirements' && segments[2] === 'messages' && method === 'POST') {
            const requirementId = segments[1] ?? ''
            const found = await store.findRequirement(requirementId)
            if (found === undefined) {
              sendJson(res, 404, { error: 'Requirement not found' })
              return
            }
            const body = await readJsonBody<{ content?: string }>(req)
            const updated = await store.addPendingMessage(found.project.id, requirementId, body.content ?? '')
            runner.notifySnapshot(updated)
            sendJson(res, 201, { requirement: enrichRequirement(updated) })
            return
          }

          // PATCH / DELETE /api/xwork/requirements/:requirementId/messages/:messageId
          if (segments.length === 4 && segments[0] === 'requirements' && segments[2] === 'messages') {
            const requirementId = segments[1] ?? ''
            const messageId = segments[3] ?? ''
            const found = await store.findRequirement(requirementId)
            if (found === undefined) {
              sendJson(res, 404, { error: 'Requirement not found' })
              return
            }
            if (method === 'PATCH') {
              const body = await readJsonBody<{ content?: string }>(req)
              const updated = await store.updatePendingMessage(found.project.id, requirementId, messageId, body.content ?? '')
              if (updated === undefined) {
                sendJson(res, 404, { error: 'Pending message not found' })
                return
              }
              runner.notifySnapshot(updated)
              sendJson(res, 200, { requirement: runner.enrichRequirement(updated) })
              return
            }
            if (method === 'DELETE') {
              const updated = await store.deletePendingMessage(found.project.id, requirementId, messageId)
              if (updated === undefined) {
                sendJson(res, 404, { error: 'Pending message not found' })
                return
              }
              runner.notifySnapshot(updated)
              sendJson(res, 200, { requirement: runner.enrichRequirement(updated) })
              return
            }
          }

          // POST /api/xwork/requirements/:requirementId/run
          if (segments.length === 3 && segments[0] === 'requirements' && segments[2] === 'run' && method === 'POST') {
            const requirementId = segments[1] ?? ''
            const found = await store.findRequirement(requirementId)
            if (found === undefined) {
              sendJson(res, 404, { error: 'Requirement not found' })
              return
            }
            const body = await readJsonBody<{ prompt?: string }>(req)
            const promptText = typeof body.prompt === 'string' ? body.prompt.trim() : ''
            const isDsh = found.requirement.tool === 'dsh-agent'
            const runnable = await gitManager.ensureRequirementWorktree(found.project, found.requirement)
            const requirement = promptText !== ''
              ? (isDsh
                ? await dshRunner.startTurn(found.project, runnable, promptText)
                : await runner.startTurn(found.project, runnable, promptText))
              : (isDsh
                ? await dshRunner.startPendingTurn(found.project, runnable)
                : await runner.startPendingTurn(found.project, runnable))
            sendJson(res, 200, { requirement })
            return
          }

          // POST /api/xwork/requirements/:requirementId/abort
          if (segments.length === 3 && segments[0] === 'requirements' && segments[2] === 'abort' && method === 'POST') {
            const requirementId = segments[1] ?? ''
            const aborted = dshRunner.abort(requirementId) || (await runner.abort(requirementId))
            sendJson(res, 200, { aborted })
            return
          }

          // GET /api/xwork/requirements/:requirementId/git/diff
          if (segments.length === 4 && segments[0] === 'requirements' && segments[2] === 'git' && segments[3] === 'diff' && method === 'GET') {
            const requirementId = segments[1] ?? ''
            const found = await store.findRequirement(requirementId)
            if (found === undefined) {
              sendJson(res, 404, { error: 'Requirement not found' })
              return
            }
            const diff = await gitManager.getRequirementDiff(found.requirement)
            sendJson(res, 200, { diff })
            return
          }

          // POST /api/xwork/requirements/:requirementId/git/merge
          if (segments.length === 4 && segments[0] === 'requirements' && segments[2] === 'git' && segments[3] === 'merge' && method === 'POST') {
            const requirementId = segments[1] ?? ''
            const found = await store.findRequirement(requirementId)
            if (found === undefined) {
              sendJson(res, 404, { error: 'Requirement not found' })
              return
            }
            const body = await readJsonBody<{ repoIds?: string[]; commitMessage?: string; mergeMessage?: string }>(req)
            const result = await gitManager.mergeRequirement(found.project, found.requirement, {
              ...(Array.isArray(body.repoIds) ? { repoIds: body.repoIds } : {}),
              ...(typeof body.commitMessage === 'string' ? { commitMessage: body.commitMessage } : {}),
              ...(typeof body.mergeMessage === 'string' ? { mergeMessage: body.mergeMessage } : {}),
            })
            sendJson(res, result.ok ? 200 : 409, { result })
            return
          }

          // POST /api/xwork/requirements/:requirementId/git/commit-main
          if (segments.length === 4 && segments[0] === 'requirements' && segments[2] === 'git' && segments[3] === 'commit-main' && method === 'POST') {
            const requirementId = segments[1] ?? ''
            const found = await store.findRequirement(requirementId)
            if (found === undefined) {
              sendJson(res, 404, { error: 'Requirement not found' })
              return
            }
            const body = await readJsonBody<{ repoIds?: string[]; commitMessage?: string }>(req)
            const result = await gitManager.commitMainRepos(found.project, found.requirement, {
              ...(Array.isArray(body.repoIds) ? { repoIds: body.repoIds } : {}),
              ...(typeof body.commitMessage === 'string' ? { commitMessage: body.commitMessage } : {}),
            })
            sendJson(res, result.ok ? 200 : 409, { result })
            return
          }

          // POST /api/xwork/requirements/:requirementId/git/discard
          if (segments.length === 4 && segments[0] === 'requirements' && segments[2] === 'git' && segments[3] === 'discard' && method === 'POST') {
            const requirementId = segments[1] ?? ''
            const found = await store.findRequirement(requirementId)
            if (found === undefined) {
              sendJson(res, 404, { error: 'Requirement not found' })
              return
            }
            await runner.disposeRequirement(requirementId)
            await dshRunner.disposeRequirement(requirementId)
            const updated = await gitManager.discardRequirementWorktree(found.project, found.requirement)
            sendJson(res, 200, { requirement: updated })
            return
          }

          // GET /api/xwork/requirements/:requirementId/stream (SSE)
          if (segments.length === 3 && segments[0] === 'requirements' && segments[2] === 'stream' && method === 'GET') {
            const requirementId = segments[1] ?? ''
            const found = await store.findRequirement(requirementId)
            if (found === undefined) {
              sendJson(res, 404, { error: 'Requirement not found' })
              return
            }
            res.writeHead(200, {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              'connection': 'keep-alive',
            })
            const writeEvent = (payload: unknown): void => {
              if (!res.writableEnded) {
                res.write(`data: ${JSON.stringify(payload)}\n\n`)
              }
            }
            writeEvent({ type: 'snapshot', requirementId, requirement: enrichRequirement(found.requirement) })
            const unsubscribe = runner.subscribe(requirementId, writeEvent)
            const heartbeat = setInterval(() => {
              if (!res.writableEnded) res.write(': keepalive\n\n')
            }, 15_000)
            req.once('close', () => {
              clearInterval(heartbeat)
              unsubscribe()
            })
            return
          }

          sendJson(res, 404, { error: `Unknown xwork endpoint: ${method} /api/xwork/${subPath}` })
        } catch (error: unknown) {
          sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    })

    return () => {
      disposeRoute()
      void runner.disposeAll()
      void dshRunner.disposeAll()
    }
  }, 'xwork-projects: webserver routes & OAR runner')
}

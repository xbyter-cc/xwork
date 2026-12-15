import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultLaunchArgsForTool, OarRequirementRunner, resolveAgyCliModelFlag, supportedEffortsForTool } from '../src/oar-runner.ts'
import { XworkStore } from '../src/store.ts'

describe('XworkStore', () => {
  const dirs: string[] = []

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
  })

  it('persists projects and requirements CRUD cleanly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xwork-store-test-'))
    dirs.push(dir)
    const store = new XworkStore(dir)

    const project = await store.createProject({
      name: 'Demo Repo',
      workspaceDir: dir,
      defaultTool: 'codex',
      defaultModel: 'gpt-5.3-codex',
      defaultEffort: 'high',
    })
    expect(project.name).toBe('Demo Repo')
    expect(project.defaultTool).toBe('codex')

    const updated = await store.updateProject(project.id, { defaultTool: 'claude', defaultEffort: 'medium' })
    expect(updated?.defaultTool).toBe('claude')
    expect(updated?.defaultEffort).toBe('medium')

    const requirement = await store.createRequirement(project.id, {
      title: 'Add README badge',
      tool: 'antigravity',
      model: 'gemini-2.5-pro',
      effort: 'high',
    })
    expect(requirement.status).toBe('idle')

    const { turn } = await store.appendTurn(project.id, requirement.id, 'Update README')
    const finished = await store.finishTurn(project.id, requirement.id, turn.id, {
      output: 'Done!',
      status: 'completed',
    })
    expect(finished?.status).toBe('completed')
    expect(finished?.turns[0]?.output).toBe('Done!')

    const listed = await store.listRequirements(project.id)
    expect(listed).toHaveLength(1)
    expect(listed[0]?.id).toBe(requirement.id)

    expect(await store.deleteProject(project.id)).toBe(true)
    expect(await store.listProjects()).toHaveLength(0)
  })

  it('returns safe non-interactive launch args for external OAR tools', () => {
    expect(defaultLaunchArgsForTool('codex')).toEqual(['-c', 'sandbox_mode="workspace-write"'])
    expect(defaultLaunchArgsForTool('claude')).toEqual(['--permission-mode', 'acceptEdits', '--permission-prompts', 'none'])
    expect(defaultLaunchArgsForTool('antigravity')).toEqual([])
  })

  it('persists and resets custom AI tool model lists', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xwork-models-test-'))
    dirs.push(dir)
    const store = new XworkStore(dir)

    const saved = await store.setToolModels('antigravity', ['gemini-3-pro', 'claude-opus-4-6', 'gemini-3-pro'])
    expect(saved).toEqual(['gemini-3-pro', 'claude-opus-4-6'])
    expect((await store.getToolModels()).antigravity).toEqual(['gemini-3-pro', 'claude-opus-4-6'])

    await store.setToolModels('antigravity', [])
    expect((await store.getToolModels()).antigravity).toBeUndefined()
  })

  it('maps clean Antigravity model names and effort levels to agy CLI slugs', () => {
    expect(resolveAgyCliModelFlag('Gemini 4 Neon', 'medium')).toBe('gemini-4-neon-medium')
    expect(resolveAgyCliModelFlag('Gemini 4 Neon', 'xhigh')).toBe('gemini-4-neon-xhigh')
    expect(resolveAgyCliModelFlag('Gemini 4 Carbon', 'xhigh')).toBe('gemini-4-carbon-high')
    expect(resolveAgyCliModelFlag('Gemini 4 Hydrogen', 'low')).toBe('gemini-4-hydrogen-low')
    expect(resolveAgyCliModelFlag('Orchestrator', 'medium')).toBe('gemini-pro-orchestrator')
    expect(resolveAgyCliModelFlag('Orchestrator', 'high')).toBe('gemini-pro-orchestrator-neon')
    expect(resolveAgyCliModelFlag('Claude Opus 5.5', 'medium')).toBe('claude-opus-5-5-medium')
    expect(resolveAgyCliModelFlag('Claude Sonnet 5.5', 'high')).toBe('claude-sonnet-5-5-high')
    expect(resolveAgyCliModelFlag('custom-model-slug', 'medium')).toBe('custom-model-slug')
  })

  it('persists and resets custom AI tool default effort levels and exposes them via probeTools', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xwork-efforts-test-'))
    dirs.push(dir)
    const store = new XworkStore(dir)
    const runner = new OarRequirementRunner(store)

    expect(await store.getToolEfforts()).toEqual({})
    expect(supportedEffortsForTool('antigravity')).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(supportedEffortsForTool('claude')).toEqual(['low', 'medium', 'high'])

    const initialTools = await runner.probeTools()
    const initialAgy = initialTools.find(item => item.id === 'antigravity')
    expect(initialAgy?.defaultEffort).toBe('medium')
    expect(initialAgy?.effortSource).toBe('default')

    const saved = await store.setToolEffort('antigravity', 'low')
    expect(saved).toBe('low')
    expect((await store.getToolEfforts()).antigravity).toBe('low')

    const customTools = await runner.probeTools()
    const customAgy = customTools.find(item => item.id === 'antigravity')
    expect(customAgy?.defaultEffort).toBe('low')
    expect(customAgy?.effortSource).toBe('custom')

    await store.setToolEffort('antigravity', undefined)
    expect((await store.getToolEfforts()).antigravity).toBeUndefined()

    const resetTools = await runner.probeTools()
    const resetAgy = resetTools.find(item => item.id === 'antigravity')
    expect(resetAgy?.defaultEffort).toBe('medium')
    expect(resetAgy?.effortSource).toBe('default')
  })
})

/**
 * Browser half of `@xwork/dsh-client-ui-projects`:
 * - Occupies `shell.rail` with the narrow 44px right-edge icon rail (Projects & Settings).
 * - Contributes the `xwork-projects` panel into `main` keyed slot.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ShortcutCommandId, ShortcutContext } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { ProjectsPanel, type ProjectsPanelInjected } from './ProjectsPanel.tsx'
import { RightIconRail, XWORK_PROJECTS_PANEL_ID, type RightIconRailInjected } from './RightIconRail.tsx'
import { SettingsPanel, XWORK_SETTINGS_PANEL_ID, type SettingsPanelInjected } from './SettingsPanel.tsx'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    'xwork-projects': true
  }
}

export const inject = ['slots', 'layout', 'shortcuts', 'sessions', 'uiWorkspace']

const ACTIVE_PANEL_STORAGE_KEY = 'xwork:active-panel'

type XworkPanelId = typeof XWORK_PROJECTS_PANEL_ID | typeof XWORK_SETTINGS_PANEL_ID

function isXworkPanelId(id: string | null): id is XworkPanelId {
  return id === XWORK_PROJECTS_PANEL_ID || id === XWORK_SETTINGS_PANEL_ID
}

function loadStoredActivePanel(): XworkPanelId | null {
  try {
    const raw = globalThis.sessionStorage.getItem(ACTIVE_PANEL_STORAGE_KEY)
    return raw !== null && isXworkPanelId(raw) ? raw : null
  } catch {
    return null
  }
}

function saveStoredActivePanel(id: string | null): void {
  try {
    if (isXworkPanelId(id)) {
      globalThis.sessionStorage.setItem(ACTIVE_PANEL_STORAGE_KEY, id)
    } else {
      globalThis.sessionStorage.removeItem(ACTIVE_PANEL_STORAGE_KEY)
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
}

export function apply(ctx: ClientContext): void {
  const desktopPicker = (globalThis as typeof globalThis & {
    __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> }
  }).__DSH_DIRECTORY_PICKER__

  const pickDirectory = async (): Promise<string | null> => {
    if (desktopPicker !== undefined) return desktopPicker.pick()
    return ctx.uiWorkspace.pickDirectory()
  }

  const launchDshAgentSession = async (cwd: string, prompt: string): Promise<string> => {
    const sessionId = await ctx.sessions.create({ cwd })
    await ctx.sessions.using(sessionId, { source: 'xwork-projects' }, async (ref) => {
      const binding = await ref.ready
      const sent = await binding.session.prompt([{ type: 'text', text: prompt }], 'queue')
      if (!sent.ok) {
        throw new Error(sent.error.message || '发送提示词到 DSH 会话失败')
      }
    })
    return sessionId
  }

  const openDshSession = (sessionId: string): void => {
    ctx.uiWorkspace.openSession(sessionId as SessionId)
    ctx.layout.selectPanel(null)
  }

  const toggleProjects = (): void => {
    const panelId = XWORK_PROJECTS_PANEL_ID as MainPanelId
    const current = ctx.layout.panelInfo.getSnapshot().activePanelId
    ctx.layout.selectPanel(current === panelId ? null : panelId)
  }

  const toggleSettings = (): void => {
    const panelId = XWORK_SETTINGS_PANEL_ID as MainPanelId
    const current = ctx.layout.panelInfo.getSnapshot().activePanelId
    ctx.layout.selectPanel(current === panelId ? null : panelId)
  }

  const openNativeDshSettings = (): void => {
    const shortcuts = ctx.shortcuts as typeof ctx.shortcuts & {
      invoke?: (id: ShortcutCommandId, context: ShortcutContext) => void
    }
    if (typeof shortcuts.invoke === 'function') {
      shortcuts.invoke('settings.open' as ShortcutCommandId, {
        source: 'menu',
        region: 'page',
        modal: null,
        target: null,
      })
      return
    }
    const binding = ctx.shortcuts.catalog.getSnapshot().find(entry => entry.id === 'settings.open')?.binding
    if (binding !== null && binding !== undefined) {
      window.dispatchEvent(new KeyboardEvent('keydown', {
        code: binding.code,
        metaKey: binding.modifiers.includes('meta'),
        ctrlKey: binding.modifiers.includes('control'),
        altKey: binding.modifiers.includes('alt'),
        shiftKey: binding.modifiers.includes('shift'),
        bubbles: true,
        cancelable: true,
      }))
    }
  }

  ctx.effect(() => {
    const disposeRail = ctx.slots.inject('shell.rail', () => ctx.slots.register({
      name: 'shell.rail',
      inject: (): RightIconRailInjected => ({ toggleProjects, toggleSettings }),
    }, RightIconRail))

    const disposeProjects = ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: XWORK_PROJECTS_PANEL_ID,
      inject: (): ProjectsPanelInjected => ({ pickDirectory, launchDshAgentSession, openDshSession }),
    }, ProjectsPanel))

    const disposeSettings = ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: XWORK_SETTINGS_PANEL_ID,
      inject: (): SettingsPanelInjected => ({ openNativeDshSettings }),
    }, SettingsPanel))

    // A client-plugin rebuild (for example after a requirement branch is merged and the
    // dev watcher republishes the bundle) unregisters and re-registers these panels, which
    // clears the layout's active panel. Restore the panel the user was looking at so a
    // rebuilt plugin keeps them on the current requirement page instead of the home view.
    const storedPanel = loadStoredActivePanel()
    if (storedPanel !== null && ctx.layout.panelInfo.getSnapshot().activePanelId === null) {
      ctx.layout.selectPanel(storedPanel as MainPanelId)
    }
    const disposePanelTracking = ctx.layout.panelInfo.subscribe(() => {
      saveStoredActivePanel(ctx.layout.panelInfo.getSnapshot().activePanelId)
    })

    return () => {
      // Unsubscribe before unregistering the panels: the unregistration clears the active
      // panel on purpose, and that transient state must not erase the user's last panel.
      disposePanelTracking()
      disposeSettings()
      disposeProjects()
      disposeRail()
    }
  }, 'xwork-ui-projects: rail, projects & settings panels')
}

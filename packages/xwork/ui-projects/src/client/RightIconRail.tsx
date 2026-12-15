import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './Projects.module.css'
import { XWORK_SETTINGS_PANEL_ID } from './SettingsPanel.tsx'

export const XWORK_PROJECTS_PANEL_ID = 'xwork-projects'

export interface RightIconRailInjected {
  toggleProjects: () => void
  toggleSettings: () => void
}

export type RightIconRailProps = PropsRuntime<'shell.rail'> & InjectFace<RightIconRailInjected>

function FolderKanbanIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
      <path d="M8 10v4" />
      <path d="M12 10v2" />
      <path d="M16 10v6" />
    </svg>
  )
}

function SettingsGearIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

/** Narrow 44px icon-only rail pinned to the right edge of AppFrame. */
export function RightIconRail({ usePanelInfo, toggleProjects, toggleSettings }: RightIconRailProps) {
  const activePanelId = usePanelInfo(info => info.activePanelId)
  const projectsActive = activePanelId === XWORK_PROJECTS_PANEL_ID
  const settingsActive = activePanelId === XWORK_SETTINGS_PANEL_ID

  return (
    <nav className={css.rail} aria-label="快捷导航">
      <div className={css.railGroup}>
        <button
          type="button"
          className={css.railButton}
          data-active={projectsActive}
          title={projectsActive ? '返回对话' : '项目'}
          aria-label="项目"
          onClick={toggleProjects}
        >
          <FolderKanbanIcon />
        </button>
      </div>
      <div className={css.railGroup}>
        <button
          type="button"
          className={css.railButton}
          data-active={settingsActive}
          title={settingsActive ? '返回对话' : '设置'}
          aria-label="设置"
          onClick={toggleSettings}
        >
          <SettingsGearIcon />
        </button>
      </div>
    </nav>
  )
}

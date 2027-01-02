import { createRoot } from 'react-dom/client'
import './styles.css'
import { currentWindowKind } from './lib/tauri'
import { OverlayWindow } from './windows/overlay/OverlayWindow'
import { PanelWindow } from './windows/panel/PanelWindow'
import { PetView } from './windows/pet/PetView'
import { QuickAskWindow } from './windows/quick-ask/QuickAskWindow'

const kind = currentWindowKind()
document.body.classList.add(`window-${kind}`)
document.documentElement.dataset.window = kind

function Root() {
  switch (kind) {
    case 'pet':
      return <PetView />
    case 'overlay':
      return <OverlayWindow />
    case 'quick-ask':
      return <QuickAskWindow />
    case 'panel':
    default:
      return <PanelWindow />
  }
}

const rootEl = document.getElementById('root')
if (rootEl) {
  createRoot(rootEl).render(<Root />)
}

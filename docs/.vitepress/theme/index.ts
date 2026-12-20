import DefaultTheme from 'vitepress/theme'
import BayanHome from './components/BayanHome.vue'
import DownloadButtons from './components/DownloadButtons.vue'
import './style.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('BayanHome', BayanHome)
    app.component('DownloadButtons', DownloadButtons)
  },
}

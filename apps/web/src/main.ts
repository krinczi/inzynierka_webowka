import { createPinia } from 'pinia';
import PrimeVue from 'primevue/config';
import Aura from '@primeuix/themes/aura';
import { createApp } from 'vue';
import 'primeicons/primeicons.css';
import './styles.css';
import './sage-titanium.css';
import './moya-ops-theme.css';
import App from './App.vue';
import { router } from './router';

document.documentElement.dataset.uiTheme = 'moya-ops';

createApp(App)
  .use(createPinia())
  .use(router)
  .use(PrimeVue, {
    theme: {
      preset: Aura,
      options: {
        darkModeSelector: '[data-theme="dark"]'
      }
    }
  })
  .mount('#app');

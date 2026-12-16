import { theme } from '../config/theme';

// Placeholder until step 2 (hot-seat prototype).
document.title = theme.strings.title;
document.querySelector('#app')!.textContent = `${theme.strings.title}: host screen coming in step 2.`;

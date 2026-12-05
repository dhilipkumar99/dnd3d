import '@fontsource/cinzel/600.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import './styles.css';
import { App } from './app';

const app = new App();
if (import.meta.env.DEV) (window as unknown as { app: App }).app = app;
void app.start();

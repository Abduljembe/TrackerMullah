import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installAuthenticatedFetch } from './utils/apiClient.ts';

installAuthenticatedFetch();

createRoot(document.getElementById('root')!).render(<App />);

